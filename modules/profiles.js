'use strict';
const {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags
} = require('discord.js');
const db        = require('../lib/db');
const constants = require('../lib/constants');
const api       = require('../lib/twitch-api');
const utils     = require('../lib/utils');

let ctx; // { client, state }

function init(_ctx) {
    ctx = _ctx;
}

async function handleSlashCommand(interaction) {
    if (interaction.commandName === 'profile-color') {
        const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
        if (!member) return interaction.reply({ content: '❌ Member not found.', flags: MessageFlags.Ephemeral });
        const isVipOrSub = (process.env.ROLE_VIP && member.roles.cache.has(process.env.ROLE_VIP)) ||
            (process.env.ROLE_SUBSCRIBER && member.roles.cache.has(process.env.ROLE_SUBSCRIBER)) ||
            (constants.ROLE_TWITCH_REGULAR && member.roles.cache.has(constants.ROLE_TWITCH_REGULAR)) ||
            constants.IMMUNE_MOD_ROLES.some(r => member.roles.cache.has(r));
        if (!isVipOrSub) return interaction.reply({ content: '❌ You must be a Subscriber or VIP to customize your profile color!', flags: MessageFlags.Ephemeral });
        
        let hex = interaction.options.getString('hex');
        if (!hex.startsWith('#')) hex = '#' + hex;
        if (!/^#[0-9A-F]{6}$/i.test(hex)) return interaction.reply({ content: '❌ Invalid hex code! Please use a format like `#ff0000`.', flags: MessageFlags.Ephemeral });
        
        if (!db.userProfiles.data[interaction.user.id]) {
            db.userProfiles.data[interaction.user.id] = { giveawaysEntered: 0, giveawaysWon: 0 };
        }
        db.userProfiles.data[interaction.user.id].profileColor = hex;
        db.userProfiles.save();
        return interaction.reply({ content: `✅ Profile color successfully changed to **${hex}**!`, flags: MessageFlags.Ephemeral });
    }

    if (interaction.commandName === 'leaderboard') {
        const category = interaction.options.getString('category');
        let dataArr = []; let title = ''; let desc = ''; let color = '#87bdd8';
        
        if (category === 'messages') {
            title = '💬 Top 10 Twitch Chatters'; desc = 'Most messages sent in Twitch Chat.';
            for (const [tId, data] of Object.entries(db.chatStats.data)) {
                const dId = Object.keys(db.userMappings.data).find(k => db.userMappings.data[k] === tId);
                if (dId) dataArr.push({ id: dId, score: data.messages || 0 });
            }
        } else if (category === 'discord_messages') {
            title = '🔵 Top 10 Discord Chatters'; desc = 'Most messages sent in Discord.';
            for (const [dId, data] of Object.entries(db.userProfiles.data)) {
                if (data.discordMessages && data.discordMessages > 0) dataArr.push({ id: dId, score: data.discordMessages });
            }
        } else if (category === 'emotes') {
            title = '🐸 Top 10 Emote Spammers'; desc = 'Most emotes dropped in Twitch Chat.';
            for (const [tId, data] of Object.entries(db.chatStats.data)) {
                const dId = Object.keys(db.userMappings.data).find(k => db.userMappings.data[k] === tId);
                if (dId) dataArr.push({ id: dId, score: data.emotesUsed || 0 });
            }
        } else if (category === 'wins') {
            title = '🏆 Top 10 Giveaway Winners'; desc = 'Most luck in the pond.';
            for (const [dId, data] of Object.entries(db.userProfiles.data)) {
                if (data.giveawaysWon && data.giveawaysWon > 0) dataArr.push({ id: dId, score: data.giveawaysWon });
            }
        }
        
        dataArr.sort((a, b) => b.score - a.score);
        dataArr = dataArr.slice(0, 10);
        let listString = '';
        for (let i = 0; i < dataArr.length; i++) {
            listString += `**${i+1}.** <@${dataArr[i].id}> : **${dataArr[i].score.toLocaleString()}**\n`;
        }
        if (listString === '') listString = '*No data available yet!*';
        
        const embed = new EmbedBuilder().setColor(color).setTitle(title).setDescription(desc + '\n\n' + listString);
        return interaction.reply({ embeds: [embed] });
    }

    if (interaction.commandName === 'admin-add-stats') {
        const targetUser = interaction.options.getUser('user'); 
        const bitsToAdd = interaction.options.getInteger('bits') || 0;
        const giftsToAdd = interaction.options.getInteger('gifts') || 0;
        
        const twitchId = db.userMappings.data[targetUser.id];
        if (!twitchId) return interaction.reply({ content: `❌ <@${targetUser.id}> is not linked to a Twitch account.`, flags: MessageFlags.Ephemeral });
        
        if (!db.chatStats.data[twitchId]) db.chatStats.data[twitchId] = { messages: 0, emotesUsed: 0, badges: {}, historicalBadges: {}, bits: 0, gifts: 0 };
        db.chatStats.data[twitchId].bits = (db.chatStats.data[twitchId].bits || 0) + bitsToAdd;
        db.chatStats.data[twitchId].gifts = (db.chatStats.data[twitchId].gifts || 0) + giftsToAdd;
        db.chatStats.save();
        
        return interaction.reply({ content: `✅ Added **${bitsToAdd} Bits** and **${giftsToAdd} Gifts** to <@${targetUser.id}>'s profile!`, flags: MessageFlags.Ephemeral });
    }

    if (interaction.commandName === 'admin-recalc-giveaways') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        for (let dId in db.userProfiles.data) {
            db.userProfiles.data[dId].giveawaysEntered = 0;
            db.userProfiles.data[dId].giveawaysWon = 0;
        }
        let totalProcessed = 0;
        for (const [msgId, gw] of Object.entries(db.giveaways.data)) {
            if (gw.ended) {
                totalProcessed++;
                if (gw.entries) {
                    const entriesObj = Array.isArray(gw.entries) ? Object.fromEntries(gw.entries.map(id => [id, 1])) : gw.entries;
                    for (const userId of Object.keys(entriesObj)) {
                        if (!db.userProfiles.data[userId]) db.userProfiles.data[userId] = { giveawaysEntered: 0, giveawaysWon: 0 };
                        db.userProfiles.data[userId].giveawaysEntered++;
                    }
                }
                if (gw.pastWinners) {
                    for (const winnerId of gw.pastWinners) {
                        if (!db.userProfiles.data[winnerId]) db.userProfiles.data[winnerId] = { giveawaysEntered: 0, giveawaysWon: 0 };
                        db.userProfiles.data[winnerId].giveawaysWon++;
                    }
                }
            }
        }
        db.userProfiles.save();
        return interaction.editReply(`✅ Retroactive sync complete! Scanned ${totalProcessed} ended giveaways and fully recalculated all profile entries and wins.`);
    }

    if (interaction.commandName === 'profile') {
        const targetUser = interaction.options.getUser('user') || interaction.user;
        const share = interaction.options.getBoolean('share') || false;
        await interaction.deferReply({ flags: share ? undefined : MessageFlags.Ephemeral });

        const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
        if (!member) return interaction.editReply('❌ User not found in server.');

        const twitchId = db.userMappings.data[targetUser.id];
        let twitchNameDisplay = db.twitchNames.data[targetUser.id];
        
        let wins = 0; let entries = 0; let discordMsgs = 0; let pColor = '#a8d64d';
        if (db.userProfiles.data[targetUser.id]) {
            wins = db.userProfiles.data[targetUser.id].giveawaysWon || 0;
            entries = db.userProfiles.data[targetUser.id].giveawaysEntered || 0;
            discordMsgs = db.userProfiles.data[targetUser.id].discordMessages || 0;
            if (db.userProfiles.data[targetUser.id].profileColor) pColor = db.userProfiles.data[targetUser.id].profileColor;
        }

        let winRate = entries > 0 ? ((wins / entries) * 100).toFixed(1) : '0.0';

        let ticketMultiplier = '1x Ticket';
        if (process.env.ROLE_VIP && member.roles.cache.has(process.env.ROLE_VIP)) { ticketMultiplier = '5x Tickets'; }
        else if (process.env.ROLE_SUBSCRIBER && member.roles.cache.has(process.env.ROLE_SUBSCRIBER)) { ticketMultiplier = '4x Tickets'; }
        else if (constants.ROLE_TWITCH_REGULAR && member.roles.cache.has(constants.ROLE_TWITCH_REGULAR)) { ticketMultiplier = '3x Tickets'; }
        else if (process.env.ROLE_FOLLOWER && member.roles.cache.has(process.env.ROLE_FOLLOWER)) { ticketMultiplier = '2x Tickets'; }

        let userLevel = '`Member [Level 0]`';
        if (process.env.ROLE_LVL_100 && member.roles.cache.has(process.env.ROLE_LVL_100)) userLevel = `<@&${process.env.ROLE_LVL_100}>`;
        else if (process.env.ROLE_LVL_80 && member.roles.cache.has(process.env.ROLE_LVL_80)) userLevel = `<@&${process.env.ROLE_LVL_80}>`;
        else if (process.env.ROLE_LVL_60 && member.roles.cache.has(process.env.ROLE_LVL_60)) userLevel = `<@&${process.env.ROLE_LVL_60}>`;
        else if (process.env.ROLE_LVL_40 && member.roles.cache.has(process.env.ROLE_LVL_40)) userLevel = `<@&${process.env.ROLE_LVL_40}>`;
        else if (process.env.ROLE_LVL_20 && member.roles.cache.has(process.env.ROLE_LVL_20)) userLevel = `<@&${process.env.ROLE_LVL_20}>`;
        else if (process.env.ROLE_LVL_10 && member.roles.cache.has(process.env.ROLE_LVL_10)) userLevel = `<@&${process.env.ROLE_LVL_10}>`;
        else if (process.env.ROLE_LVL_1 && member.roles.cache.has(process.env.ROLE_LVL_1)) userLevel = `<@&${process.env.ROLE_LVL_1}>`;
        else if (process.env.ROLE_LVL_0 && member.roles.cache.has(process.env.ROLE_LVL_0)) userLevel = `<@&${process.env.ROLE_LVL_0}>`;

        let userRep = '`Unranked`';
        if (process.env.ROLE_REP_5_0 && member.roles.cache.has(process.env.ROLE_REP_5_0)) userRep = `<@&${process.env.ROLE_REP_5_0}>`;
        else if (process.env.ROLE_REP_4_5 && member.roles.cache.has(process.env.ROLE_REP_4_5)) userRep = `<@&${process.env.ROLE_REP_4_5}>`;
        else if (process.env.ROLE_REP_4_0 && member.roles.cache.has(process.env.ROLE_REP_4_0)) userRep = `<@&${process.env.ROLE_REP_4_0}>`;
        else if (process.env.ROLE_REP_3_5 && member.roles.cache.has(process.env.ROLE_REP_3_5)) userRep = `<@&${process.env.ROLE_REP_3_5}>`;
        else if (process.env.ROLE_REP_3_0 && member.roles.cache.has(process.env.ROLE_REP_3_0)) userRep = `<@&${process.env.ROLE_REP_3_0}>`;
        else if (process.env.ROLE_REP_2_5 && member.roles.cache.has(process.env.ROLE_REP_2_5)) userRep = `<@&${process.env.ROLE_REP_2_5}>`;
        else if (process.env.ROLE_REP_2_0 && member.roles.cache.has(process.env.ROLE_REP_2_0)) userRep = `<@&${process.env.ROLE_REP_2_0}>`;
        else if (process.env.ROLE_REP_1_5 && member.roles.cache.has(process.env.ROLE_REP_1_5)) userRep = `<@&${process.env.ROLE_REP_1_5}>`;
        else if (process.env.ROLE_REP_1_0 && member.roles.cache.has(process.env.ROLE_REP_1_0)) userRep = `<@&${process.env.ROLE_REP_1_0}>`;
        else if (process.env.ROLE_REP_0_5 && member.roles.cache.has(process.env.ROLE_REP_0_5)) userRep = `<@&${process.env.ROLE_REP_0_5}>`;
        else if (process.env.ROLE_REP_0_0 && member.roles.cache.has(process.env.ROLE_REP_0_0)) userRep = `<@&${process.env.ROLE_REP_0_0}>`;

        let msgs = 0; let bits = 0; let gifts = 0; 
        let rawBadges = {}; let histBadges = {};
        if (twitchId && db.chatStats.data[twitchId]) {
            msgs = db.chatStats.data[twitchId].messages || 0;
            bits = db.chatStats.data[twitchId].bits || 0;
            gifts = db.chatStats.data[twitchId].gifts || 0;
            if (db.chatStats.data[twitchId].badges) rawBadges = { ...db.chatStats.data[twitchId].badges };
            if (db.chatStats.data[twitchId].historicalBadges) histBadges = { ...db.chatStats.data[twitchId].historicalBadges };
        }
        
        let mergedBadges = { ...rawBadges, ...histBadges };

        let tAvatar = null; let creationDate = 'Unknown'; let followDate = 'Not Following'; let subTierStr = 'None';
        if (twitchId) {
            try {
                const userRes = await api.helixGet('users', { id: twitchId });
                if (userRes.data.data?.length > 0) {
                    tAvatar = userRes.data.data[0].profile_image_url;
                    creationDate = new Date(userRes.data.data[0].created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
                }
                try {
                    const fRes = await api.helixGet('channels/followers', { broadcaster_id: process.env.TWITCH_BROADCASTER_ID, user_id: twitchId });
                    if (fRes.data.data?.length > 0) {
                        followDate = new Date(fRes.data.data[0].followed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
                    }
                } catch(e) {}
                try {
                    const sRes = await api.helixGet('subscriptions', { broadcaster_id: process.env.TWITCH_BROADCASTER_ID, user_id: twitchId });
                    if (sRes.data.data?.length > 0) {
                        const tierMap = { '1000': 'Tier 1 ⭐', '2000': 'Tier 2 ⭐⭐', '3000': 'Tier 3 ⭐⭐⭐' };
                        subTierStr = tierMap[sRes.data.data[0].tier] || 'Active Sub';
                    }
                } catch(e) {}
            } catch(e) {
                console.error("Profile Twitch Fetch Error:", utils.explainTwitchError(e));
            }
        }

        let twitchLinkDisplay = twitchId ? (twitchNameDisplay ? `[${twitchNameDisplay}](https://twitch.tv/${twitchNameDisplay})` : `\`Linked (Awaiting Sync)\``) : '`Not Linked`';

        // Verified Twitch standing
        const standingList = [];
        const cachedRoles = ctx.state?.cachedTwitchRoles;
        const manualUserRoles = db.manualRoles.data[targetUser.id] || [];
        const isBroadcaster = Boolean(twitchId && twitchId === process.env.TWITCH_BROADCASTER_ID);
        const isMod = Boolean(twitchId && cachedRoles?.mods?.includes(twitchId)) ||
            Boolean(process.env.ROLE_MODERATOR && manualUserRoles.includes(process.env.ROLE_MODERATOR)) ||
            constants.IMMUNE_MOD_ROLES.some(r => r !== process.env.ROLE_MODERATOR && member.roles.cache.has(r)) ||
            ((!twitchId || !cachedRoles?.lastUpdated) && Boolean(process.env.ROLE_MODERATOR && member.roles.cache.has(process.env.ROLE_MODERATOR)));
        const isVip = Boolean(twitchId && cachedRoles?.vips?.includes(twitchId)) ||
            Boolean(process.env.ROLE_VIP && manualUserRoles.includes(process.env.ROLE_VIP)) ||
            ((!twitchId || !cachedRoles?.lastUpdated) && Boolean(process.env.ROLE_VIP && member.roles.cache.has(process.env.ROLE_VIP)));
        if (subTierStr === 'None' && twitchId && cachedRoles?.subs?.includes(twitchId)) {
            subTierStr = 'Active Sub';
        }

        if (isBroadcaster) standingList.push('Broadcaster');
        if (isMod) standingList.push('Mod');
        if (isVip) standingList.push('VIP');
        if (subTierStr && subTierStr !== 'None') standingList.push(subTierStr);
        if (mergedBadges.founder) standingList.push('Founder');
        if (mergedBadges['hype-train']) standingList.push('Hype Train');
        if (mergedBadges['bits-leader']) standingList.push('Bits Leader');
        if (bits > 0) standingList.push(`${bits.toLocaleString()} Bits`);
        if (gifts > 0) standingList.push(`${gifts.toLocaleString()} Gifts`);

        const twitchStandingDisplay = standingList.length > 0 ? standingList.join(' • ') : (twitchId ? 'Viewer' : 'Not Linked');

        const embedSummary = new EmbedBuilder().setColor(pColor).setAuthor({ name: targetUser.tag, iconURL: targetUser.displayAvatarURL() }).setTitle('🐸 The Frog Pond Profile Card').setDescription(`Here is how <@${targetUser.id}> is doing in the pond.`).addFields(
            { name: '🔗 Twitch Account', value: twitchLinkDisplay, inline: true },
            { name: '🤝 Followed On', value: followDate, inline: true },
            { name: '📺 Verified Standing', value: twitchStandingDisplay, inline: true },
            { name: '⭐ Reputation', value: `**${userRep}**`, inline: true },
            { name: '🔰 Rank', value: `**${userLevel}**`, inline: true }
        );
        if (tAvatar) embedSummary.setThumbnail(tAvatar);

        const embedStats = new EmbedBuilder().setColor('#87bdd8').setAuthor({ name: targetUser.tag, iconURL: targetUser.displayAvatarURL() }).setTitle('📊 Detailed Analytics').setDescription('*Deep dive into chat metrics and support history.*').addFields(
            { name: '📅 Account Created', value: creationDate, inline: true },
            { name: '🍀 Giveaway Luck', value: `**${winRate}%** (${wins}/${entries})`, inline: true },
            { name: '🎟 Giveaway Multiplier', value: `**${ticketMultiplier}**`, inline: true },
            { name: '🟣 Twitch Messages', value: `**${msgs.toLocaleString()}** messages`, inline: true },
            { name: '🔵 Discord Messages', value: `**${discordMsgs.toLocaleString()}** messages`, inline: true },
            { name: '🌟 Bits Cheered', value: `**${bits.toLocaleString()}** bits`, inline: true },
            { name: '🎁 Subs Gifted', value: `**${gifts.toLocaleString()}** gifts`, inline: true }
        );
        if (tAvatar) embedStats.setThumbnail(tAvatar);

        function getMainButtons(activeTab, userId) {
            return new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(`prof_summary_${userId}`).setLabel('Summary').setStyle(activeTab === 'summary' ? ButtonStyle.Primary : ButtonStyle.Secondary).setEmoji('🐸'),
                new ButtonBuilder().setCustomId(`prof_stats_${userId}`).setLabel('In-Depth Stats').setStyle(activeTab === 'stats' ? ButtonStyle.Primary : ButtonStyle.Secondary).setEmoji('📊')
            );
        }

        const initialMainRow = getMainButtons('summary', targetUser.id);
        const replyMsg = await interaction.editReply({ embeds: [embedSummary], components: [initialMainRow] });            
        const collector = replyMsg.createMessageComponentCollector({ time: 300000 }); 
        
        collector.on('collect', async i => {
            if (i.user.id !== interaction.user.id && !share) return i.reply({ content: 'You cannot interact with this private profile menu.', flags: MessageFlags.Ephemeral });
            const customId = i.customId;
            try {
                if (customId.startsWith('prof_summary')) {
                    const mainRow = getMainButtons('summary', targetUser.id);
                    await i.update({ embeds: [embedSummary], components: [mainRow] });
                } else if (customId.startsWith('prof_stats')) {
                    const mainRow = getMainButtons('stats', targetUser.id);
                    await i.update({ embeds: [embedStats], components: [mainRow] });
                }
            } catch (err) {}
        });

        collector.on('end', () => {
            if (share) replyMsg.edit({ components: [] }).catch(() => {});
            else interaction.editReply({ components: [] }).catch(() => {});
        });
        return true;
    }

    return false;
}

async function handleSelectMenu(interaction) {
    return false;
}

module.exports = {
    init,
    handleSlashCommand,
    handleSelectMenu
};
