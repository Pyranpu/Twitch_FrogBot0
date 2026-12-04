'use strict';
const {
    MessageFlags,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle
} = require('discord.js');
const db        = require('../lib/db');
const constants = require('../lib/constants');
const api       = require('../lib/twitch-api');
const utils     = require('../lib/utils');

let ctx; // { client, state }

function init(_ctx) {
    ctx = _ctx;
    if (!ctx.state.cachedTwitchRoles) {
        ctx.state.cachedTwitchRoles = { subs: [], vips: [], mods: [], lastUpdated: null };
    }
}

// BUG FIX #27: Wrap each role fetch in independent try/catch so sub endpoint failure (non-affiliate) doesn't halt VIP/mod caching
async function cacheTwitchRoles() {
    try {
        const broadcasterId = process.env.TWITCH_BROADCASTER_ID;
        async function fetchUserIds(endpoint) {
            let results = [];
            let cursor = '';
            do {
                const res = await api.helixGet(endpoint, {
                    broadcaster_id: broadcasterId,
                    first: 100,
                    ...(cursor ? { after: cursor } : {})
                });
                results.push(...(res.data.data || []).map(u => u.user_id));
                cursor = res.data.pagination?.cursor || '';
            } while (cursor);
            return results;
        }

        try {
            ctx.state.cachedTwitchRoles.subs = await fetchUserIds('subscriptions');
        } catch (e) {
            ctx.state.cachedTwitchRoles.subs = [];
        }

        try {
            ctx.state.cachedTwitchRoles.vips = await fetchUserIds('channels/vips');
        } catch (e) {
            ctx.state.cachedTwitchRoles.vips = [];
        }

        try {
            ctx.state.cachedTwitchRoles.mods = await fetchUserIds('moderation/moderators');
        } catch (e) {
            ctx.state.cachedTwitchRoles.mods = [];
        }

        ctx.state.cachedTwitchRoles.lastUpdated = Date.now();
    } catch (e) {
        console.error('Role Caching Error:', utils.explainTwitchError(e));
    }
}

async function syncBitsLeaderboard() {
    try {
        const res = await api.helixGet('bits/leaderboard', { count: 100, period: 'all' });
        const entries = res.data?.data || [];
        let changed = false;
        for (const entry of entries) {
            if (!entry.user_id || !(entry.score > 0)) continue;
            const uname = (entry.user_login || entry.user_name || '').toLowerCase();
            if (!db.chatStats.data[entry.user_id]) {
                db.chatStats.data[entry.user_id] = { username: uname, messages: 0, emotesUsed: 0, badges: {}, historicalBadges: {}, bits: 0, gifts: 0 };
                changed = true;
            } else if (!db.chatStats.data[entry.user_id].username && uname) {
                db.chatStats.data[entry.user_id].username = uname;
                changed = true;
            }
            const existing = db.chatStats.data[entry.user_id].bits || 0;
            if (entry.score > existing) {
                db.chatStats.data[entry.user_id].bits = Math.max(existing, entry.score);
                changed = true;
            }
        }
        if (changed) db.chatStats.save();
    } catch (e) {}
}

async function syncUserRoles(discordId, guild) {
    const twitchUserId = db.userMappings.data[discordId];
    const member = await guild.members.fetch(discordId).catch(() => null);
    if (!member) return { success: false, reason: 'Member not found in server.' };
    if (!twitchUserId) {
        const manual = db.manualRoles.data[discordId] || [];
        if (manual.length > 0) {
            const rolesToActuallyAdd = manual.filter(r => r && !member.roles.cache.has(r));
            if (rolesToActuallyAdd.length > 0) await member.roles.add(rolesToActuallyAdd).catch(() => {});
            return { success: true, manualRoles: manual };
        }
        return { success: false, reason: 'Not linked.' };
    }
    if (!ctx.state.cachedTwitchRoles?.lastUpdated) await cacheTwitchRoles();

    let status;
    try {
        const handleApiError = (e) => {
            if (e.response && e.response.status === 401) throw new Error('TWITCH_UNAUTHORIZED');
        };

        let isSub = (ctx.state.cachedTwitchRoles.subs || []).includes(twitchUserId);
        let isVip = (ctx.state.cachedTwitchRoles.vips || []).includes(twitchUserId);
        let isMod = (ctx.state.cachedTwitchRoles.mods || []).includes(twitchUserId);
        let isFollower = false;
        
        try { 
            const fRes = await api.helixGet('channels/followers', {
                broadcaster_id: process.env.TWITCH_BROADCASTER_ID,
                user_id: twitchUserId
            });
            if (fRes.data.data && fRes.data.data.length > 0) isFollower = true; 
        } catch (e) {
            handleApiError(e);
        }

        const userRes = await api.helixGet('users', { id: twitchUserId });
        const twitchName = userRes.data.data[0].display_name;
        status = { isFollower, isSub, isVip, isMod, twitchName };
    } catch (e) {
        return { success: false, reason: e.message === 'TWITCH_UNAUTHORIZED' ? 'Token dead' : 'Twitch API error' };
    }

    const rolesToAdd = [];
    if (status.isFollower && process.env.ROLE_FOLLOWER) rolesToAdd.push(process.env.ROLE_FOLLOWER);
    if (status.isSub && process.env.ROLE_SUBSCRIBER) rolesToAdd.push(process.env.ROLE_SUBSCRIBER);
    if (status.isVip && process.env.ROLE_VIP) rolesToAdd.push(process.env.ROLE_VIP);
    if (status.isMod && process.env.ROLE_MODERATOR) rolesToAdd.push(process.env.ROLE_MODERATOR);

    const manual = db.manualRoles.data[discordId] || [];
    manual.forEach(r => { if (r && !rolesToAdd.includes(r)) rolesToAdd.push(r); });

    let managedRoles = [
        process.env.ROLE_FOLLOWER,
        process.env.ROLE_SUBSCRIBER,
        process.env.ROLE_VIP,
        process.env.ROLE_MODERATOR,
        constants.ROLE_TWITCH_REGULAR
    ].filter(Boolean);

    // Protect Discord staff from losing Discord moderator role if they are not Twitch mods
    if (process.env.ROLE_MODERATOR && constants.IMMUNE_MOD_ROLES.some(r => r !== process.env.ROLE_MODERATOR && member.roles.cache.has(r))) {
        managedRoles = managedRoles.filter(r => r !== process.env.ROLE_MODERATOR);
    }

    const rolesToRemove = managedRoles.filter(r => !rolesToAdd.includes(r) && member.roles.cache.has(r));
    const rolesToActuallyAdd = rolesToAdd.filter(r => !member.roles.cache.has(r));

    if (rolesToRemove.length > 0) await member.roles.remove(rolesToRemove).catch(() => {});
    if (rolesToActuallyAdd.length > 0) await member.roles.add(rolesToActuallyAdd).catch(() => {});

    db.twitchNames.data[discordId] = status.twitchName;
    db.twitchNames.save();

    const isModRole = constants.IMMUNE_MOD_ROLES.some(r => member.roles.cache.has(r) || rolesToAdd.includes(r));
    const hasVipAccess = rolesToAdd.includes(process.env.ROLE_VIP) || rolesToAdd.includes(constants.ROLE_TWITCH_REGULAR) || isModRole;
    
    let nicknameUpdated = false;
    if (!hasVipAccess) {
        const currentName = member.nickname || member.user.username;
        if (currentName.toLowerCase() !== status.twitchName.toLowerCase()) {
            try {
                await member.setNickname(status.twitchName);
                nicknameUpdated = true;
            } catch (e) {}
        }
    }
    return { success: true, status, manualRoles: manual, nicknameUpdated };
}

// BUG FIX #23: Use constants.ROLE_TWITCH_REGULAR constant instead of process.env check
async function handleGuildMemberUpdate(oldMember, newMember) {
    if (oldMember.nickname === newMember.nickname) return; 
    const twitchId = db.userMappings.data[newMember.id];
    const twitchName = db.twitchNames.data[newMember.id];
    if (!twitchId || !twitchName) return; 
    if (constants.IMMUNE_MOD_ROLES.some(r => newMember.roles.cache.has(r))) return;
    if ((process.env.ROLE_VIP && newMember.roles.cache.has(process.env.ROLE_VIP)) || (constants.ROLE_TWITCH_REGULAR && newMember.roles.cache.has(constants.ROLE_TWITCH_REGULAR))) return; 

    const currentName = newMember.nickname || newMember.user.username;
    if (currentName.toLowerCase() !== twitchName.toLowerCase()) {
        try { await newMember.setNickname(twitchName); } catch (e) {}
    }
}

async function autoSyncAllRoles() {
    try {
        const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID);
        for (const discordId of Object.keys(db.userMappings.data)) {
            await syncUserRoles(discordId, guild);
            await new Promise(res => setTimeout(res, 1000));
        }
    } catch (error) {}
}

async function handleSlashCommand(interaction) {
    if (interaction.commandName === 'sync-roles') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const result = await syncUserRoles(interaction.user.id, interaction.guild);
        if (!result.success) {
            if (result.reason === 'Not linked.') {
                const oauthUrl = `https://discord.com/api/oauth2/authorize?client_id=${process.env.DISCORD_CLIENT_ID}&redirect_uri=${encodeURIComponent(process.env.DISCORD_OAUTH_REDIRECT)}&response_type=code&scope=identify%20connections`;
                const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('Link Twitch Account').setStyle(ButtonStyle.Link).setURL(oauthUrl));
                return interaction.editReply({ content: 'You have not linked your Twitch account to the bot yet!\n\nClick the button below to safely authorize your connection, then come back and click the **Sync Roles** button again!', components: [row] });
            }
            return interaction.editReply(`❌ Failed to fetch your Twitch data:\n${result.reason}`);
        }
        let msg = `✅ Roles Synced! Your profile is categorized as: \nFollower: ${result.status.isFollower}\nSubscriber: ${result.status.isSub}\nVIP: ${result.status.isVip}\nModerator: ${result.status.isMod}`;
        if (result.manualRoles.length > 0) msg += `\n*(Note: You have manually assigned admin overrides active)*`;
        if (result.nicknameUpdated) msg += `\n\n👤 **Nickname Updated:** Your server nickname was updated to match your official Twitch name: **${result.status.twitchName}**!`;
        await interaction.editReply(msg);
        return true;
    }

    if (interaction.commandName === 'manual-twitch-role') {
        const targetUser = interaction.options.getUser('user');
        if (interaction.options.getSubcommand() === 'assign') {
            const roleKey = interaction.options.getString('role');
            const actualRoleId = roleKey === 'ROLE_TWITCH_REGULAR' ? constants.ROLE_TWITCH_REGULAR : process.env[roleKey];
            if (!actualRoleId) return interaction.reply({ content: `❌ Error: The role ${roleKey} is not configured!`, flags: MessageFlags.Ephemeral });
            if (!db.manualRoles.data[targetUser.id]) db.manualRoles.data[targetUser.id] = [];
            if (!db.manualRoles.data[targetUser.id].includes(actualRoleId)) {
                db.manualRoles.data[targetUser.id].push(actualRoleId);
                db.manualRoles.save();
            }
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            await syncUserRoles(targetUser.id, interaction.guild);
            await utils.logToDiscord(`🛠️ **Manual Role:** <@${interaction.user.id}> manually assigned ${roleKey} to <@${targetUser.id}>.`);
            await interaction.editReply(`✅ Successfully forced the **${roleKey}** role onto <@${targetUser.id}>. This will not be removed by auto-syncs.`);
        } else if (interaction.options.getSubcommand() === 'remove') {
            delete db.manualRoles.data[targetUser.id];
            db.manualRoles.save();
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            await syncUserRoles(targetUser.id, interaction.guild);
            await utils.logToDiscord(`🛠️ **Manual Role:** <@${interaction.user.id}> wiped all manual role overrides for <@${targetUser.id}>.`);
            await interaction.editReply(`✅ Successfully removed all manual Twitch role overrides for <@${targetUser.id}>. Their roles have been re-synced to their actual Twitch status.`);
        }
        return true;
    }

    if (interaction.commandName === 'admin-sync-user') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const targetUser = interaction.options.getUser('user');
        const result = await syncUserRoles(targetUser.id, interaction.guild);
        
        if (!result.success) {
            let errorMsg = `❌ **Failed to sync <@${targetUser.id}>.**\n\n`;
            if (result.reason === 'Not linked.') {
                errorMsg += `**Reason:** The user is not in our database.\n\n**How to fix:**\n1. Tell user to link Twitch under personal Discord Settings -> Connections.\n2. Run \`/link\` in Discord to connect to FrogBot.\n3. Or bypass with \`/admin-link-user user:@User twitch_name:name\`!`;
            } else if (result.reason === 'Member not found in server.') {
                errorMsg += `**Reason:** The user is no longer in this Discord server.`;
            } else {
                errorMsg += `**Reason:** ${result.reason}\n\n*Check that the bot has valid Broadcaster tokens and appropriate bot roles in Discord.*`;
            }
            return interaction.editReply({ content: errorMsg });
        }

        let msg = `✅ **Successfully forced sync for <@${targetUser.id}>!**\n\n**Their Twitch Status:**\nFollower: ${result.status.isFollower}\nSubscriber: ${result.status.isSub}\nVIP: ${result.status.isVip}\nModerator: ${result.status.isMod}`;
        if (result.manualRoles.length > 0) msg += `\n\n*(Note: User has manual admin overrides active)*`;
        if (result.nicknameUpdated) msg += `\n\n👤 **Nickname Updated:** Nickname set to **${result.status.twitchName}**!`;
        await utils.logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> manually forced a role sync for <@${targetUser.id}>.`);
        await interaction.editReply(msg);
        return true;
    }

    if (interaction.commandName === 'sync-all-nicknames') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const members = await interaction.guild.members.fetch();
        const targetMembers = members.filter(m => (process.env.ROLE_FOLLOWER && m.roles.cache.has(process.env.ROLE_FOLLOWER)) || (process.env.ROLE_SUBSCRIBER && m.roles.cache.has(process.env.ROLE_SUBSCRIBER)));
        let checked = 0; let updated = 0; let skippedVipReg = 0; let skippedMod = 0; let skippedImmune = 0; let skippedNoLink = 0;
        
        for (const [id, member] of targetMembers) {
            checked++;
            if ((process.env.ROLE_VIP && member.roles.cache.has(process.env.ROLE_VIP)) || member.roles.cache.has(constants.ROLE_TWITCH_REGULAR)) { skippedVipReg++; continue; }
            if (constants.IMMUNE_MOD_ROLES.some(r => member.roles.cache.has(r)) || (process.env.ROLE_MODERATOR && member.roles.cache.has(process.env.ROLE_MODERATOR))) { skippedMod++; continue; }
            const twitchId = db.userMappings.data[id];
            if (!twitchId) { skippedNoLink++; continue; }

            let twitchName = db.twitchNames.data[id];
            if (!twitchName) {
                try {
                    const userRes = await api.helixGet('users', { id: twitchId });
                    twitchName = userRes.data.data[0].display_name;
                    db.twitchNames.data[id] = twitchName;
                    db.twitchNames.save();
                } catch (e) { skippedNoLink++; continue; }
            }

            const currentName = member.nickname || member.user.username;
            if (currentName.toLowerCase() !== twitchName.toLowerCase()) {
                try { await member.setNickname(twitchName); updated++; } catch (e) { skippedImmune++; }
            }
            await new Promise(res => setTimeout(res, 500)); 
        }
        await utils.logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> forced a mass nickname sync. Updated: **${updated}**, Skipped/Errors: **${skippedVipReg + skippedMod + skippedImmune + skippedNoLink}**.`);
        await interaction.editReply(`✅ Mass nickname sync complete!\n\n**Checked:** ${checked}\n**Updated:** ${updated}\n**Skipped (VIP/Regular):** ${skippedVipReg}\n**Skipped (Moderator):** ${skippedMod}\n**Skipped (Immune/Owner):** ${skippedImmune}\n**Skipped (Manually Assigned / No Link):** ${skippedNoLink}`);
        return true;
    }

    return false;
}

async function handleButton(interaction) {
    if (interaction.customId === 'btn_sync_roles') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const result = await syncUserRoles(interaction.user.id, interaction.guild);
        if (!result.success) {
            if (result.reason === 'Not linked.') {
                const oauthUrl = `https://discord.com/api/oauth2/authorize?client_id=${process.env.DISCORD_CLIENT_ID}&redirect_uri=${encodeURIComponent(process.env.DISCORD_OAUTH_REDIRECT)}&response_type=code&scope=identify%20connections`;
                const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('Link Twitch Account').setStyle(ButtonStyle.Link).setURL(oauthUrl));
                return interaction.editReply({ content: 'You have not linked your Twitch account to the bot yet!\n\nClick the button below to safely authorize your connection, then come back and click this button again!', components: [row] });
            }
            return interaction.editReply(`❌ Failed to sync: ${result.reason}`);
        }
        let msg = `✅ Roles Synced! Follower: ${result.status.isFollower} | Sub: ${result.status.isSub} | VIP: ${result.status.isVip} | Mod: ${result.status.isMod}`;
        if (result.nicknameUpdated) msg += `\n\n👤 **Nickname Updated:** Set to **${result.status.twitchName}**!`;
        await interaction.editReply(msg);
        return true;
    }
    return false;
}

module.exports = {
    init,
    cacheTwitchRoles,
    syncBitsLeaderboard,
    syncUserRoles,
    autoSyncAllRoles,
    handleGuildMemberUpdate,
    handleSlashCommand,
    handleButton
};
