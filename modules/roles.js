'use strict';
const {
    MessageFlags,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    StringSelectMenuBuilder
} = require('discord.js');
const db        = require('../lib/db');
const constants = require('../lib/constants');
const api       = require('../lib/twitch-api');
const utils     = require('../lib/utils');

let ctx; // { client, state }

function init(_ctx) {
    ctx = _ctx;
    if (!ctx.state.cachedTwitchRoles) {
        ctx.state.cachedTwitchRoles = {
            subs: [],
            vips: [],
            mods: [],
            fetched: { subs: false, vips: false, mods: false },
            lastUpdated: null
        };
    } else if (!ctx.state.cachedTwitchRoles.fetched) {
        ctx.state.cachedTwitchRoles.fetched = { subs: false, vips: false, mods: false };
    }
}

async function cacheTwitchRoles() {
    if (!ctx.state.cachedTwitchRoles.fetched) {
        ctx.state.cachedTwitchRoles.fetched = { subs: false, vips: false, mods: false };
    }
    const buckets = [
        ['subs', 'subscriptions'],
        ['vips', 'channels/vips'],
        ['mods', 'moderation/moderators']
    ];
    let anySucceeded = false;

    for (const [key, endpoint] of buckets) {
        try {
            const list = await api.fetchAll(endpoint);
            ctx.state.cachedTwitchRoles[key] = list.map(u => u.user_id);
            ctx.state.cachedTwitchRoles.fetched[key] = true;
            anySucceeded = true;
        } catch (e) {
            ctx.state.cachedTwitchRoles.fetched[key] = false;
            console.error(`Role Caching Error (${endpoint}):`, utils.explainTwitchError(e));
        }
    }

    if (anySucceeded) {
        ctx.state.cachedTwitchRoles.lastUpdated = Date.now();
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
    } catch (e) {
        console.error('Bits Leaderboard Sync Error:', utils.explainTwitchError(e));
    }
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
            return {
                success: true,
                status: { isFollower: false, isSub: false, isVip: false, isMod: false, twitchName: null },
                manualRoles: manual,
                nicknameUpdated: false
            };
        }
        return { success: false, reason: 'Not linked.' };
    }
    if (!ctx.state.cachedTwitchRoles?.lastUpdated) await cacheTwitchRoles();

    let status;
    try {
        const isSub = (ctx.state.cachedTwitchRoles.subs || []).includes(twitchUserId);
        const isVip = (ctx.state.cachedTwitchRoles.vips || []).includes(twitchUserId);
        const isMod = (ctx.state.cachedTwitchRoles.mods || []).includes(twitchUserId);
        let isFollower = Boolean(process.env.ROLE_FOLLOWER && member.roles.cache.has(process.env.ROLE_FOLLOWER));

        try {
            const fRes = await api.helixGet('channels/followers', {
                broadcaster_id: process.env.TWITCH_BROADCASTER_ID,
                user_id: twitchUserId
            });
            isFollower = Boolean(fRes.data?.data?.length > 0);
        } catch (e) {
            if (e.response && e.response.status === 401) throw new Error('TWITCH_UNAUTHORIZED');
            console.error(`Follower check failed for ${twitchUserId}:`, utils.explainTwitchError(e));
        }

        const userRes = await api.helixGet('users', { id: twitchUserId });
        const twitchUser = userRes.data?.data?.[0];
        if (!twitchUser?.login) {
            return { success: false, reason: 'Twitch account not found.' };
        }
        const twitchName = twitchUser.login.toLowerCase();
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

    const fetched = ctx.state.cachedTwitchRoles?.fetched || {};
    let managedRoles = [
        process.env.ROLE_FOLLOWER,
        fetched.subs ? process.env.ROLE_SUBSCRIBER : null,
        fetched.vips ? process.env.ROLE_VIP : null,
        fetched.mods ? process.env.ROLE_MODERATOR : null,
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

    if (db.twitchNames.data[discordId] !== status.twitchName) {
        db.twitchNames.data[discordId] = status.twitchName;
        db.twitchNames.save();
    }

    const isModRole = constants.IMMUNE_MOD_ROLES.some(r => member.roles.cache.has(r) || rolesToAdd.includes(r));
    const hasVipAccess = rolesToAdd.includes(process.env.ROLE_VIP) || rolesToAdd.includes(constants.ROLE_TWITCH_REGULAR) || isModRole;

    let nicknameUpdated = false;
    if (!hasVipAccess) {
        const currentName = member.nickname || member.user.username;
        if (currentName.toLowerCase() !== status.twitchName) {
            try {
                await member.setNickname(status.twitchName);
                nicknameUpdated = true;
            } catch (e) {}
        }
    }
    return { success: true, status, manualRoles: manual, nicknameUpdated };
}

async function handleGuildMemberUpdate(oldMember, newMember) {
    if (oldMember.nickname === newMember.nickname) return;
    const twitchId = db.userMappings.data[newMember.id];
    const twitchName = db.twitchNames.data[newMember.id];
    if (!twitchId || !twitchName) return;
    if (constants.IMMUNE_MOD_ROLES.some(r => newMember.roles.cache.has(r))) return;
    if ((process.env.ROLE_VIP && newMember.roles.cache.has(process.env.ROLE_VIP)) || (constants.ROLE_TWITCH_REGULAR && newMember.roles.cache.has(constants.ROLE_TWITCH_REGULAR))) return;

    const currentName = newMember.nickname || newMember.user.username;
    if (currentName.toLowerCase() !== twitchName.toLowerCase()) {
        try { await newMember.setNickname(twitchName.toLowerCase()); } catch (e) {}
    }
}

async function autoSyncAllRoles() {
    try {
        const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID);
        for (const discordId of Object.keys(db.userMappings.data)) {
            await syncUserRoles(discordId, guild);
            await new Promise(res => setTimeout(res, 1000));
        }
    } catch (error) {
        console.error('Auto-Sync All Roles Error:', error.message || error);
    }
}

function replyNotLinked(interaction, text) {
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setLabel('Link Twitch Account').setStyle(ButtonStyle.Link).setURL(utils.getDiscordOAuthUrl())
    );
    return interaction.editReply({ content: text, components: [row] });
}

function formatSyncResult(result, compact = false) {
    const s = result.status;
    let msg = compact
        ? `✅ Roles Synced! Follower: ${s.isFollower} | Sub: ${s.isSub} | VIP: ${s.isVip} | Mod: ${s.isMod}`
        : `✅ Roles Synced! Your profile is categorized as: \nFollower: ${s.isFollower}\nSubscriber: ${s.isSub}\nVIP: ${s.isVip}\nModerator: ${s.isMod}`;
    if (!compact && result.manualRoles.length > 0) msg += `\n*(Note: You have manually assigned admin overrides active)*`;
    if (result.nicknameUpdated && s.twitchName) {
        msg += compact
            ? `\n\n👤 **Nickname Updated:** Set to **${s.twitchName}**!`
            : `\n\n👤 **Nickname Updated:** Your server nickname was updated to match your official Twitch name: **${s.twitchName}**!`;
    }
    return msg;
}

async function handleSlashCommand(interaction) {
    if (interaction.commandName === 'sync-roles') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const result = await syncUserRoles(interaction.user.id, interaction.guild);
        if (!result.success) {
            if (result.reason === 'Not linked.') {
                return replyNotLinked(interaction, 'You have not linked your Twitch account to the bot yet!\n\nClick the button below to safely authorize your connection, then come back and click the **Sync Roles** button again!');
            }
            return interaction.editReply(`❌ Failed to fetch your Twitch data:\n${result.reason}`);
        }
        await interaction.editReply(formatSyncResult(result, false));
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
        if (result.nicknameUpdated && result.status.twitchName) msg += `\n\n👤 **Nickname Updated:** Nickname set to **${result.status.twitchName}**!`;
        await utils.logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> manually forced a role sync for <@${targetUser.id}>.`);
        await interaction.editReply(msg);
        return true;
    }

    if (interaction.commandName === 'sync-all-nicknames') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const members = await interaction.guild.members.fetch();
        const targetMembers = members.filter(m => (process.env.ROLE_FOLLOWER && m.roles.cache.has(process.env.ROLE_FOLLOWER)) || (process.env.ROLE_SUBSCRIBER && m.roles.cache.has(process.env.ROLE_SUBSCRIBER)));
        let checked = 0; let updated = 0; let skippedVipReg = 0; let skippedMod = 0; let skippedImmune = 0; let skippedNoLink = 0;

        // Pre-batch missing Twitch logins in chunks of up to 100 IDs
        const missingIds = [];
        for (const [id] of targetMembers) {
            const twitchId = db.userMappings.data[id];
            if (twitchId && !db.twitchNames.data[id]) missingIds.push({ discordId: id, twitchId });
        }
        if (missingIds.length > 0) {
            const loginByTwitchId = new Map();
            for (let i = 0; i < missingIds.length; i += 100) {
                const chunkIds = [...new Set(missingIds.slice(i, i + 100).map(x => x.twitchId))];
                try {
                    const userRes = await api.helixGet('users', { id: chunkIds });
                    for (const u of (userRes.data?.data || [])) {
                        if (u?.id && u?.login) loginByTwitchId.set(String(u.id), u.login.toLowerCase());
                    }
                } catch (e) {}
            }
            let namesSaved = false;
            for (const { discordId, twitchId } of missingIds) {
                const login = loginByTwitchId.get(String(twitchId));
                if (login) {
                    db.twitchNames.data[discordId] = login;
                    namesSaved = true;
                }
            }
            if (namesSaved) db.twitchNames.save();
        }

        for (const [id, member] of targetMembers) {
            checked++;
            if ((process.env.ROLE_VIP && member.roles.cache.has(process.env.ROLE_VIP)) || member.roles.cache.has(constants.ROLE_TWITCH_REGULAR)) { skippedVipReg++; continue; }
            if (constants.IMMUNE_MOD_ROLES.some(r => member.roles.cache.has(r))) { skippedMod++; continue; }
            const twitchId = db.userMappings.data[id];
            if (!twitchId) { skippedNoLink++; continue; }

            const twitchName = db.twitchNames.data[id]?.toLowerCase();
            if (!twitchName) { skippedNoLink++; continue; }

            const currentName = member.nickname || member.user.username;
            if (currentName.toLowerCase() !== twitchName) {
                try {
                    await member.setNickname(twitchName);
                    updated++;
                    await new Promise(res => setTimeout(res, 250));
                } catch (e) { skippedImmune++; }
            }
        }
        await utils.logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> forced a mass nickname sync. Updated: **${updated}**, Skipped/Errors: **${skippedVipReg + skippedMod + skippedImmune + skippedNoLink}**.`);
        await interaction.editReply(`✅ Mass nickname sync complete!\n\n**Checked:** ${checked}\n**Updated:** ${updated}\n**Skipped (VIP/Regular):** ${skippedVipReg}\n**Skipped (Moderator):** ${skippedMod}\n**Skipped (Immune/Owner):** ${skippedImmune}\n**Skipped (Manually Assigned / No Link):** ${skippedNoLink}`);
        return true;
    }

    if (interaction.commandName === 'spawn-notif-menu') {
        const targetChannel = interaction.options.getChannel('channel') || interaction.channel;
        const roleOpts = [];
        const streamRole = interaction.options.getRole('stream_role') || (process.env.ROLE_STREAM_NOTIFS ? interaction.guild.roles.cache.get(process.env.ROLE_STREAM_NOTIFS) : null);
        const giveawayRole = interaction.options.getRole('giveaway_role') || (process.env.ROLE_GIVEAWAY_PING ? interaction.guild.roles.cache.get(process.env.ROLE_GIVEAWAY_PING) : null);
        const extraRole = interaction.options.getRole('extra_role');

        if (streamRole) roleOpts.push({ label: streamRole.name, description: 'Get pinged when the stream goes live', value: `notif_${streamRole.id}`, emoji: '🔴' });
        if (giveawayRole) roleOpts.push({ label: giveawayRole.name, description: 'Get pinged when a new giveaway starts', value: `notif_${giveawayRole.id}`, emoji: '🎁' });
        if (extraRole) roleOpts.push({ label: extraRole.name, description: 'Opt-in community notification role', value: `notif_${extraRole.id}`, emoji: '🔔' });

        if (roleOpts.length === 0) {
            await interaction.reply({ content: '❌ Provide at least one role option (or set ROLE_STREAM_NOTIFS / ROLE_GIVEAWAY_PING in .env).', flags: MessageFlags.Ephemeral });
            return true;
        }

        const embed = new EmbedBuilder()
            .setColor('#a8d64d')
            .setTitle('🔔 Opt-In Notification Roles')
            .setDescription('Choose which pings you want to receive! Selecting a role adds it; deselecting removes it.');
        const row = new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
                .setCustomId('select_notif_roles')
                .setPlaceholder('Select your notification roles')
                .setMinValues(0)
                .setMaxValues(roleOpts.length)
                .addOptions(roleOpts)
        );
        await targetChannel.send({ embeds: [embed], components: [row] });
        await interaction.reply({ content: `✅ Opt-in Notification Roles menu spawned in <#${targetChannel.id}>!`, flags: MessageFlags.Ephemeral });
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
                return replyNotLinked(interaction, 'You have not linked your Twitch account to the bot yet!\n\nClick the button below to safely authorize your connection, then come back and click this button again!');
            }
            return interaction.editReply(`❌ Failed to sync: ${result.reason}`);
        }
        await interaction.editReply(formatSyncResult(result, true));
        return true;
    }
    return false;
}

async function handleSelectMenu(interaction) {
    if (interaction.customId === 'select_notif_roles') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
        if (!member) return interaction.editReply('❌ Could not find your server membership.');

        const menu = interaction.component;
        const allMenuRoleIds = (menu?.options || []).map(o => o.value.replace(/^notif_/, '')).filter(Boolean);
        const selectedRoleIds = new Set(interaction.values.map(v => v.replace(/^notif_/, '')));

        const added = [];
        const removed = [];
        for (const rId of allMenuRoleIds) {
            if (selectedRoleIds.has(rId) && !member.roles.cache.has(rId)) {
                await member.roles.add(rId).catch(() => {});
                added.push(`<@&${rId}>`);
            } else if (!selectedRoleIds.has(rId) && member.roles.cache.has(rId)) {
                await member.roles.remove(rId).catch(() => {});
                removed.push(`<@&${rId}>`);
            }
        }
        const summary = [
            added.length > 0 ? `Added: ${added.join(', ')}` : null,
            removed.length > 0 ? `Removed: ${removed.join(', ')}` : null
        ].filter(Boolean).join('\n') || 'No role changes needed.';
        await interaction.editReply(`✅ **Notification Roles Updated**\n${summary}`);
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
    handleButton,
    handleSelectMenu
};
