'use strict';
const { EmbedBuilder } = require('discord.js');
const db = require('../lib/db');

let ctx; // { client, state }
let _moduleTasks = null;

let lastRoleSyncAt = 0;
const runningTasks = new Set();

function init(_ctx, moduleTasks = {}) {
    ctx = _ctx;
    _moduleTasks = moduleTasks;
}

function runSafe(name, fn) {
    if (!fn || runningTasks.has(name)) return Promise.resolve();
    runningTasks.add(name);
    return Promise.resolve()
        .then(() => fn())
        .catch(err => console.error(`Background task "${name}" failed:`, err?.message || err))
        .finally(() => runningTasks.delete(name));
}

async function processTempRoles() {
    if (db.tempRoles.data.length === 0) return;
    const now = Date.now();
    const removed = new Set();

    let guild = null;
    try {
        guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID);
    } catch (e) {
        if (e.code !== 10004) {
            console.error('Temp role guild fetch failed (will retry):', e.message || e);
            return;
        }
    }

    for (const item of [...db.tempRoles.data]) {
        if (now < item.expiresAt) continue;
        if (!guild) {
            removed.add(item);
            continue;
        }
        try {
            const member = await guild.members.fetch(item.userId);
            await member.roles.remove(item.roleId);
            removed.add(item);
        } catch (e) {
            if (e.code === 10007 || e.code === 10004) {
                removed.add(item);
            } else {
                console.error(`Temp role removal failed for ${item.userId} (will retry):`, e.message || e);
            }
        }
    }

    if (removed.size > 0) {
        db.tempRoles.data = db.tempRoles.data.filter(item => !removed.has(item));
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

                    const embed = _moduleTasks?.buildAutomessageEmbed
                        ? _moduleTasks.buildAutomessageEmbed(am)
                        : new EmbedBuilder().setDescription(am.description || ' ');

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
        const t = db.twitchTimers.data.independent[i];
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

        const now = Date.now();
        if (!lastRoleSyncAt || now - lastRoleSyncAt >= 6 * 60 * 60 * 1000) {
            lastRoleSyncAt = now;
            if (_moduleTasks?.autoSyncAllRoles) await _moduleTasks.autoSyncAllRoles();
        }
    } catch (err) {
        console.error('Hourly maintenance error:', err.message || err);
    }
}

async function runBackgroundTasks() {
    if (_moduleTasks?.fetchBroadcasterProfile) {
        await runSafe('fetchBroadcasterProfile', _moduleTasks.fetchBroadcasterProfile);
    }
    if (_moduleTasks?.updateChannelStats) {
        runSafe('updateChannelStats', _moduleTasks.updateChannelStats);
        setInterval(() => runSafe('updateChannelStats', _moduleTasks.updateChannelStats), 15 * 60 * 1000);
    }
    if (_moduleTasks?.monitorStreamStatus) {
        runSafe('monitorStreamStatus', _moduleTasks.monitorStreamStatus);
        setInterval(() => runSafe('monitorStreamStatus', _moduleTasks.monitorStreamStatus), 5 * 60 * 1000);
    }
    if (_moduleTasks?.updateGamingVC) {
        runSafe('updateGamingVC', _moduleTasks.updateGamingVC);
        setInterval(() => runSafe('updateGamingVC', _moduleTasks.updateGamingVC), 5 * 60 * 1000);
    }
    if (_moduleTasks?.processGiveaways) {
        setInterval(() => runSafe('processGiveaways', _moduleTasks.processGiveaways), 60 * 1000);
    }
    setInterval(() => runSafe('processTempRoles', processTempRoles), 60 * 1000);
    setInterval(() => runSafe('processAutomessages', processAutomessages), 60 * 1000);
    setInterval(() => runSafe('processTwitchTimers', processTwitchTimers), 60 * 1000);

    if (_moduleTasks?.processQueueAFK) {
        setInterval(() => runSafe('processQueueAFK', _moduleTasks.processQueueAFK), 5 * 60 * 1000);
    }

    if (_moduleTasks?.setupTwitchCategory) {
        setTimeout(() => runSafe('setupTwitchCategory', _moduleTasks.setupTwitchCategory), 8000).unref();
    }

    runSafe('runHourlyMaintenance', runHourlyMaintenance);
    setInterval(() => runSafe('runHourlyMaintenance', runHourlyMaintenance), 60 * 60 * 1000);
}

module.exports = {
    init,
    runBackgroundTasks
};
