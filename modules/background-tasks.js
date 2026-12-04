'use strict';
const { EmbedBuilder } = require('discord.js');
const db = require('../lib/db');

let ctx; // { client, state }
let _moduleTasks = null; // { updateChannelStats, monitorStreamStatus, updateGamingVC, updateChestVC, processGiveaways, processQueueAFK, cacheTwitchRoles, autoSyncSchedule, autoShareClips, autoSyncAllRoles, fetchBroadcasterProfile }

let lastSyncDay = '';

function init(_ctx, moduleTasks = {}) {
    ctx = _ctx;
    _moduleTasks = moduleTasks;
}

// BUG FIX #22: Filter the live tempRoles array directly instead of snapshot overwrite
async function processTempRoles() {
    if (db.tempRoles.data.length === 0) return;
    const now = Date.now();
    let changed = false;

    for (const item of [...db.tempRoles.data]) {
        if (now >= item.expiresAt) {
            try {
                const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID).catch(() => null);
                if (guild) {
                    const member = await guild.members.fetch(item.userId).catch(() => null);
                    if (member) await member.roles.remove(item.roleId).catch(() => {});
                }
            } catch (e) {}
            changed = true;
        }
    }
    if (changed) {
        db.tempRoles.data = db.tempRoles.data.filter(item => Date.now() < item.expiresAt);
        db.tempRoles.save();
    }
}

async function processAutomessages() {
    const now = Date.now();
    let changed = false;

    for (const [msgName, am] of Object.entries(db.automessages.data)) {
        if (now >= am.nextPostTime) {
            try {
                const channel = await ctx.client.channels.fetch(am.channelId).catch(() => null);
                if (channel) {
                    const lastMsgs = await channel.messages.fetch({ limit: 1 }).catch(() => null);
                    const lastMsg = lastMsgs ? lastMsgs.first() : null;

                    if (lastMsg && lastMsg.id === am.lastMessageId) {
                        am.nextPostTime = now + (5 * 60 * 1000); 
                        changed = true;
                        continue;
                    }

                    if (am.deletePrevious && am.lastMessageId) {
                        const oldMsg = await channel.messages.fetch(am.lastMessageId).catch(() => null);
                        if (oldMsg) await oldMsg.delete().catch(() => {});
                    }

                    const embed = new EmbedBuilder().setDescription(am.description || ' ');
                    if (am.title) embed.setTitle(am.title);
                    if (am.titleUrl) embed.setURL(am.titleUrl);
                    if (am.color) embed.setColor(am.color);
                    if (am.authorName) embed.setAuthor({ name: am.authorName, iconURL: am.authorIcon || undefined });
                    if (am.thumbnailUrl) embed.setThumbnail(am.thumbnailUrl);
                    if (am.imageUrl) embed.setImage(am.imageUrl);
                    if (am.footerText) embed.setFooter({ text: am.footerText, iconURL: am.footerIcon || undefined });

                    const sentMsg = await channel.send({ embeds: [embed] });
                    am.lastMessageId = sentMsg.id;
                    am.nextPostTime = now + (am.intervalHours * 60 * 60 * 1000);
                    changed = true;
                }
            } catch (e) {
                console.error(`Automessage ${msgName} failed:`, e);
            }
        }
    }
    if (changed) db.automessages.save();
}

async function processTwitchTimers() {
    if (!ctx.state.isStreamLive || !ctx.state.twitchChatClient || (ctx.state.recentChatMessages || 0) < 10) return;
    const now = Date.now();
    const channelName = ctx.state.cachedBroadcasterProfile?.login;
    if (!channelName) return;
    let fired = false;

    for (let i = 0; i < (db.twitchTimers.data.independent || []).length; i++) {
        let t = db.twitchTimers.data.independent[i];
        if (now >= t.nextPost) {
            ctx.state.twitchChatClient.say(`#${channelName}`, t.message).catch(() => {});
            t.nextPost = now + (t.intervalMins * 60000);
            db.twitchTimers.save();
            fired = true;
            break; 
        }
    }

    if (!fired && (db.twitchTimers.data.global || []).length > 0 && now >= (db.twitchTimers.data.nextGlobal || 0)) {
        const msg = db.twitchTimers.data.global[db.twitchTimers.data.globalIndex];
        if (msg) ctx.state.twitchChatClient.say(`#${channelName}`, msg).catch(() => {});
        db.twitchTimers.data.globalIndex = (db.twitchTimers.data.globalIndex + 1) % db.twitchTimers.data.global.length;
        db.twitchTimers.data.nextGlobal = now + (15 * 60000);
        db.twitchTimers.save();
        fired = true;
    }
    if (fired) ctx.state.recentChatMessages = 0; 
}

async function runHourlyMaintenance() {
    try {
        if (_moduleTasks?.fetchBroadcasterProfile) await _moduleTasks.fetchBroadcasterProfile(); 
        if (_moduleTasks?.cacheTwitchRoles) {
            await _moduleTasks.cacheTwitchRoles();
            await new Promise(res => setTimeout(res, 5000)); 
        }
        if (_moduleTasks?.syncBitsLeaderboard) {
            await _moduleTasks.syncBitsLeaderboard();
        }
        if (_moduleTasks?.autoSyncSchedule) {
            await _moduleTasks.autoSyncSchedule();
            await new Promise(res => setTimeout(res, 5000));
        }
        if (_moduleTasks?.autoShareClips) {
            await _moduleTasks.autoShareClips();
            await new Promise(res => setTimeout(res, 5000));
        }

        const todayKey = new Date().toLocaleDateString('en-CA');
        if (todayKey !== lastSyncDay) {
            lastSyncDay = todayKey;
            if (_moduleTasks?.autoSyncAllRoles) await _moduleTasks.autoSyncAllRoles(); 
        }
    } catch (err) {
        console.error('Hourly maintenance error:', err.message || err);
    }
}

async function runBackgroundTasks() {
    if (_moduleTasks?.fetchBroadcasterProfile) await _moduleTasks.fetchBroadcasterProfile();
    if (_moduleTasks?.syncBitsLeaderboard) await _moduleTasks.syncBitsLeaderboard();

    if (_moduleTasks?.updateChannelStats) {
        _moduleTasks.updateChannelStats();
        setInterval(_moduleTasks.updateChannelStats, 15 * 60 * 1000);
    }
    if (_moduleTasks?.monitorStreamStatus) {
        _moduleTasks.monitorStreamStatus();
        setInterval(_moduleTasks.monitorStreamStatus, 5 * 60 * 1000);
    }
    if (_moduleTasks?.updateGamingVC) {
        _moduleTasks.updateGamingVC();
        setInterval(_moduleTasks.updateGamingVC, 5 * 60 * 1000);
    }
    if (_moduleTasks?.updateChestVC) {
        _moduleTasks.updateChestVC();
        setInterval(_moduleTasks.updateChestVC, 60 * 60 * 1000);
    }
    if (_moduleTasks?.processGiveaways) {
        setInterval(_moduleTasks.processGiveaways, 60 * 1000);
    }
    setInterval(processTempRoles, 60 * 1000);
    setInterval(processAutomessages, 60 * 1000);
    setInterval(processTwitchTimers, 60 * 1000);

    if (_moduleTasks?.processQueueAFK) {
        setInterval(_moduleTasks.processQueueAFK, 5 * 60 * 1000);
    }

    runHourlyMaintenance();
    setInterval(runHourlyMaintenance, 60 * 60 * 1000);
}

module.exports = {
    init,
    processTempRoles,
    processAutomessages,
    processTwitchTimers,
    runHourlyMaintenance,
    runBackgroundTasks
};
