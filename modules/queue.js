'use strict';
const {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    PermissionFlagsBits,
    MessageFlags
} = require('discord.js');
const db        = require('../lib/db');
const constants = require('../lib/constants');
const api       = require('../lib/twitch-api');
const utils     = require('../lib/utils');

let ctx; // { client, state }
const joiningUsers = new Set();

function clearTimers() {
    if (queueBoardTimer) { clearTimeout(queueBoardTimer); queueBoardTimer = null; }
    if (queueVcTimer) { clearTimeout(queueVcTimer); queueVcTimer = null; }
}

function init(_ctx) {
    clearTimers();
    ctx = _ctx;
    if (ctx && ctx.state) {
        ctx.state.onStreamLiveStatusChange = handleStreamLiveStatusChange;
        ctx.state.updateQueueStatusVC = updateQueueStatusVC;
    }
}

function sendChat(channel, message) {
    if (ctx && ctx.state && ctx.state.twitchChatClient) {
        return ctx.state.twitchChatClient.say(channel, message).catch(() => {});
    }
}

// FB-018: Replaced deprecated tmi.js IRC whispers with Discord DM -> optional Helix POST /whispers -> Twitch chat fallback
async function whisperChat(username, message, fallbackChannel = null) {
    if (!username || !message) return false;
    const cleanName = String(username).replace(/^@/, '').toLowerCase();

    // 1. Try Discord DM if the Twitch user is linked
    try {
        const discordId = Object.keys(db.twitchNames.data || {}).find(
            dId => String(db.twitchNames.data[dId] || '').toLowerCase() === cleanName
        );
        if (discordId && ctx?.client?.users?.fetch) {
            const user = await ctx.client.users.fetch(discordId).catch(() => null);
            if (user) {
                await user.send(`🐸 **FrogBot Queue Notice:**\n${message}`);
                return true;
            }
        }
    } catch (_) {}

    // 2. Try Twitch Helix POST /whispers if explicitly enabled (requires user:manage:whispers scope)
    if (process.env.TWITCH_WHISPERS_ENABLED === 'true' && process.env.TWITCH_BROADCASTER_ID && typeof api.helixPost === 'function') {
        try {
            const userRes = await api.helixGet('users', { login: cleanName });
            const toUserId = userRes.data?.data?.[0]?.id;
            if (toUserId) {
                await api.helixPost('whispers', { message: String(message).slice(0, 500) }, {
                    from_user_id: process.env.TWITCH_BROADCASTER_ID,
                    to_user_id: toUserId
                });
                return true;
            }
        } catch (e) {
            console.error('Helix whisper failed:', e.message || e);
        }
    }

    // 3. Fallback: concise Twitch chat mention so the viewer still sees the notice
    const targetChannel = fallbackChannel || (ctx?.state?.cachedBroadcasterProfile?.login ? `#${ctx.state.cachedBroadcasterProfile.login}` : null);
    if (targetChannel) {
        const shortMsg = String(message).replace(/\s+/g, ' ').slice(0, 380);
        await sendChat(targetChannel, `@${cleanName} ${shortMsg}`);
        return true;
    }
    return false;
}

let queueBoardTimer = null;
let queueVcTimer = null;
let lastVcRenameAt = 0;
let lastVcOpenState = null;
const VC_RENAME_COOLDOWN_MS = 5 * 60 * 1000;

function getQueueStatusVCName() {
    const q = db.queue.data;
    const count = Array.isArray(q.list) ? q.list.length : 0;
    if (!q.isOpen) return '🔴 Queue: CLOSED';
    return `🟢 Queue: OPEN (${count})`;
}

async function updateQueueStatusVC() {
    if (!ctx?.client || !constants.QUEUE_STATUS_VC_ID) return false;
    if (typeof ctx.client.isReady === 'function' && !ctx.client.isReady()) return false;
    try {
        const channel = await ctx.client.channels.fetch(constants.QUEUE_STATUS_VC_ID).catch(() => null);
        if (!channel || typeof channel.setName !== 'function') return false;
        const newName = getQueueStatusVCName();
        lastVcOpenState = Boolean(db.queue.data.isOpen);
        if (channel.name !== newName) {
            await channel.setName(newName);
            lastVcRenameAt = Date.now();
            console.log(`[Discord Queue VC Sync] Channel name updated to: "${newName}"`);
            return true;
        }
    } catch (e) {
        console.error('⚠️ Queue VC Sync Error:', e.message || e);
    }
    return false;
}

function scheduleQueueStatusVCUpdate({ urgent = false } = {}) {
    if (!ctx?.client || !constants.QUEUE_STATUS_VC_ID) return;
    const openChanged = lastVcOpenState !== null && lastVcOpenState !== Boolean(db.queue.data.isOpen);
    const isUrgent = urgent || openChanged || lastVcRenameAt === 0;
    const elapsed = Date.now() - lastVcRenameAt;
    const delayMs = isUrgent ? 1500 : Math.max(1500, VC_RENAME_COOLDOWN_MS - elapsed);

    if (queueVcTimer) clearTimeout(queueVcTimer);
    queueVcTimer = setTimeout(() => {
        queueVcTimer = null;
        updateQueueStatusVC().catch(() => {});
    }, delayMs);
    if (typeof queueVcTimer.unref === 'function') queueVcTimer.unref();
}

async function handleStreamLiveStatusChange(isLive, wasLive) {
    const q = db.queue.data;
    const syncEnabled = q.syncWithStream !== false;
    let stateChanged = false;

    if (syncEnabled) {
        if (isLive && !wasLive && !q.isOpen) {
            q.isOpen = true;
            db.queue.save();
            stateChanged = true;
            const room = q.lobbyMode ? 'lobby' : 'queue';
            const broadcaster = ctx?.state?.cachedBroadcasterProfile;
            if (broadcaster?.login) {
                sendChat(`#${broadcaster.login}`, `🚪 Stream is LIVE! The ${room} is now OPEN - type !join ${(!q.lobbyMode && q.itemWarn) ? '[item] ' : ''}to enter.`);
            }
            utils.logTwitchAction('🔴 Stream went LIVE: Queue auto-opened (Stream Sync ON).');
        } else if (!isLive && wasLive && q.isOpen) {
            q.isOpen = false;
            db.queue.save();
            stateChanged = true;
            utils.logTwitchAction('⚪ Stream went OFFLINE: Queue auto-closed (Stream Sync ON).');
        }
    }

    scheduleQueueBoardUpdate(1000);
    scheduleQueueStatusVCUpdate({ urgent: stateChanged || lastVcRenameAt === 0 });
    return stateChanged;
}

async function getVoiceReadyBadge(twitchUsername, guild) {
    const vcId = db.queue.data.lobbyVoiceChannelId;
    if (!vcId || !guild) return '';
    const cleanName = String(twitchUsername || '').toLowerCase();
    const discordId = Object.keys(db.twitchNames.data || {}).find(
        dId => String(db.twitchNames.data[dId] || '').toLowerCase() === cleanName
    );
    if (!discordId) return ' `⏳ Unlinked`';
    const vc = await guild.channels.fetch(vcId).catch(() => null);
    if (!vc || !vc.members) return '';
    return vc.members.has(discordId) ? ' `🎙️ In Voice`' : ' `⏳ Waiting`';
}

async function buildQueueBoardEmbed(guild) {
    const q = db.queue.data;
    const modeLabel = q.lobbyMode ? 'Lobby Mode' : q.randomMode ? 'Random Mode' : q.priorityMode ? 'Priority Mode' : 'Standard Queue';
    const isLive = Boolean(ctx?.state?.isStreamLive);
    const syncEnabled = q.syncWithStream !== false;
    const streamLabel = `${isLive ? '🔴 LIVE' : '⚪ Off-Stream'} (Sync: ${syncEnabled ? 'ON' : 'OFF'})`;
    const list = q.list || [];
    const lines = [];
    for (let i = 0; i < Math.min(list.length, 20); i++) {
        const u = list[i];
        const tierBadge = u.score >= 6 ? '💎 ' : u.score === 5 ? '🎟️ ' : '';
        const vcBadge = await getVoiceReadyBadge(u.username, guild);
        lines.push(`**${i + 1}.** ${tierBadge}${u.username}${vcBadge}`);
    }
    const lastDrawn = Array.isArray(q.lastDrawn) && q.lastDrawn.length > 0
        ? (await Promise.all(q.lastDrawn.map(async name => `${name}${await getVoiceReadyBadge(name, guild)}`))).join('\n')
        : null;

    const statusBanner = q.isOpen
        ? '```ansi\n\u001b[1;32mQUEUE OPEN - Type !join in Twitch chat or click Join Queue below!\u001b[0m\n```'
        : '```ansi\n\u001b[1;31mQUEUE CLOSED - Check back when the next session opens.\u001b[0m\n```';

    const emptyText = q.isOpen
        ? '*Queue is currently empty. Be the first in line!*'
        : '*No players currently queued.*';

    const embed = new EmbedBuilder()
        .setColor(q.isOpen ? '#a8d64d' : '#e74c3c')
        .setTitle(q.isOpen ? '🟢 QUEUE OPEN • Live Viewer Queue' : '🔴 QUEUE CLOSED • Live Viewer Queue')
        .setDescription(`${statusBanner}\n${lines.length > 0 ? lines.join('\n') : emptyText}`)
        .addFields(
            { name: 'Status', value: q.isOpen ? '🟢 **OPEN**' : '🔴 **CLOSED**', inline: true },
            { name: 'Waiting', value: `${list.length} player(s)`, inline: true },
            { name: 'Mode', value: modeLabel, inline: true },
            { name: 'Stream', value: streamLabel, inline: true },
            ...(q.lobbyVoiceChannelId ? [{ name: 'Lobby Voice', value: `<#${q.lobbyVoiceChannelId}>`, inline: true }] : []),
            ...(lastDrawn ? [{ name: '🎲 Last Drawn / Active Lobby', value: lastDrawn.slice(0, 1024) }] : [])
        )
        .setFooter({ text: 'Auto-updates live • FrogBot Queue' })
        .setTimestamp();
    return embed;
}

function scheduleQueueBoardUpdate(debounceMs = 2000) {
    if (!db.queue.data.boardChannelId || !db.queue.data.boardMessageId || !ctx?.client) return;
    if (queueBoardTimer) clearTimeout(queueBoardTimer);
    queueBoardTimer = setTimeout(async () => {
        queueBoardTimer = null;
        try {
            const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID).catch(() => null);
            const ch = await ctx.client.channels.fetch(db.queue.data.boardChannelId).catch(() => null);
            if (!ch) return;
            const msg = await ch.messages.fetch(db.queue.data.boardMessageId).catch(() => null);
            if (!msg) return;
            const embed = await buildQueueBoardEmbed(guild);
            await msg.edit({ embeds: [embed] }).catch(() => {});
        } catch (_) {}
    }, debounceMs);
    if (typeof queueBoardTimer.unref === 'function') queueBoardTimer.unref();
}

function parseItems(str) {
    if (!str) return [];
    return str.split(/[,|&/\\+]|\band\b/i).map(i => i.trim()).filter(Boolean).slice(0, 2);
}

function formatWait(userObj, pos) {
    const waitedMins = Math.floor((Date.now() - userObj.timestamp) / 60000);
    const estWaitMins = (pos - 1) * (db.queue.data.waitTimePerPerson || 5);
    return {
        waitStr: waitedMins > 0 ? `${waitedMins} mins` : '<1 min',
        estStr: estWaitMins > 0 ? `~${estWaitMins} mins` : 'Next up!'
    };
}

function isQueueMod(interaction) {
    const hasModRole = interaction.member && constants.IMMUNE_MOD_ROLES.some(r => interaction.member.roles?.cache?.has(r));
    const isAdmin = interaction.member?.permissions?.has(PermissionFlagsBits.Administrator);
    return Boolean(isAdmin || hasModRole);
}

function fisherYatesShuffle(arr, rng = Math.random) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

function sortQueue() {
    if (db.queue.data.randomMode || db.queue.data.lobbyMode) {
        db.queue.save();
        scheduleQueueBoardUpdate();
        scheduleQueueStatusVCUpdate();
        return;
    }

    db.queue.data.list.sort((a, b) => {
        // Universal Hierarchy: Donators (6) & Skippasses (5) always at the absolute front
        if (a.score >= 5 || b.score >= 5) {
            if (a.score !== b.score) return b.score - a.score;
            return a.timestamp - b.timestamp;
        }

        // Priority Mode: VIP (4) > Sub (3) > Follower (2) > Viewer (1)
        if (db.queue.data.priorityMode) {
            if (a.score !== b.score) return b.score - a.score;
        }

        // Default Tiebreaker: First come, first served
        return a.timestamp - b.timestamp;
    });
    db.queue.save();
    scheduleQueueBoardUpdate();
    scheduleQueueStatusVCUpdate();
}

function toggleQueueSetting(setting, actorLabel = 'mod') {
    const q = db.queue.data;
    const room = () => (q.lobbyMode ? 'lobby' : 'queue');
    let twitchMsg = '';
    let actionMsg = '';

    if (setting === 'open') {
        q.isOpen = !q.isOpen;
        q.isOpen
            ? (twitchMsg = `🚪 The ${room()} is now OPEN! Type !join ${(!q.lobbyMode && q.itemWarn) ? '[item] ' : ''}to enter.`)
            : (twitchMsg = `🚪 The ${room()} is now CLOSED.`);
        actionMsg = `Queue ${q.isOpen ? 'opened' : 'closed'} by ${actorLabel}`;
        db.queue.save();
        scheduleQueueBoardUpdate(1000);
        scheduleQueueStatusVCUpdate({ urgent: true });
    } else if (setting === 'streamSync') {
        q.syncWithStream = !(q.syncWithStream !== false);
        db.queue.save();
        scheduleQueueBoardUpdate(1000);
        scheduleQueueStatusVCUpdate();
        twitchMsg = `📡 Stream Live Sync is now ${q.syncWithStream ? '🟢 ON (Queue auto-opens/closes with stream)' : '🔴 OFF (Off-stream / manual queuing enabled)'}.`;
        actionMsg = `Stream Live Sync toggled to ${q.syncWithStream} by ${actorLabel}`;
    } else if (setting === 'priority') {
        q.priorityMode = !q.priorityMode;
        if (q.priorityMode && q.randomMode) q.randomMode = false;
        sortQueue();
        const modeContext = q.lobbyMode
            ? 'Lobby Weighted Tickets: VIP 4x, Sub 3x, Follower 2x, Viewer 1x'
            : 'Line Order: VIP > Sub > Follower > Viewer';
        twitchMsg = `⭐ Priority is now ${q.priorityMode ? `ON (${modeContext})` : 'OFF (Equal/Chronological)'}.`;
        actionMsg = `Priority Mode toggled to ${q.priorityMode}`;
    } else if (setting === 'random') {
        q.randomMode = !q.randomMode;
        if (q.randomMode) q.lobbyMode = false;
        sortQueue();
        twitchMsg = `🎲 Random Mode is now ${q.randomMode ? 'ON (!next will pick randomly)' : 'OFF (Position Mode active)'}.`;
        actionMsg = `Random Mode toggled to ${q.randomMode}`;
    } else if (setting === 'lobby') {
        q.lobbyMode = !q.lobbyMode;
        if (q.lobbyMode) {
            q.randomMode = false;
            q.itemWarn = false;
        } else {
            q.itemWarn = true;
        }
        sortQueue();
        twitchMsg = `🎮 Lobby Mode is now ${q.lobbyMode ? `ON (Use !q draw [#] to pull players | Priority Tickets: ${q.priorityMode ? 'ON' : 'OFF'} | Item Warns: OFF)` : 'OFF (Standard Position Queue)'}.`;
        actionMsg = `Lobby Mode toggled to ${q.lobbyMode}`;
    } else if (setting === 'warn') {
        q.itemWarn = !q.itemWarn;
        db.queue.save();
        twitchMsg = `⚠️ Item Request Warnings on !join are now ${q.itemWarn ? '🟢 ON' : '🔴 OFF'}.`;
        actionMsg = `Item Warnings toggled to ${q.itemWarn}`;
    } else if (setting === 'track') {
        q.trackItems = !q.trackItems;
        db.queue.save();
        twitchMsg = `📋 Auto-Recording Queue Items to !pending is now ${q.trackItems ? '🟢 ON' : '🔴 OFF'}.`;
        actionMsg = `Item Tracking toggled to ${q.trackItems}`;
    } else if (setting === 'smart') {
        q.smartMatch = !q.smartMatch;
        db.queue.save();
        twitchMsg = `🧠 Smart Party Memory for !match is now ${q.smartMatch ? '🟢 ON (Auto-includes active [HAS] holders + [WANTS] requests)' : '🔴 OFF (Only pulls [WANTS] requests)'}.`;
        actionMsg = `Smart Match toggled to ${q.smartMatch}`;
    }

    return { twitchMsg, actionMsg };
}

function buildQueueSettingsPayload() {
    const waitTime = db.queue.data.waitTimePerPerson || 5;
    const pendingCount = Object.values(db.borrows.data.items || {}).filter(i => i.status !== 'returned').length;
    const currentMode = db.queue.data.lobbyMode ? '🎮 Lobby Mode' : (db.queue.data.randomMode ? '🎲 Random Mode' : '⏱️ Position Mode');
    const syncEnabled = db.queue.data.syncWithStream !== false;

    const embed = new EmbedBuilder().setColor(db.queue.data.isOpen ? '#2ecc71' : '#e74c3c').setTitle('🛠️ Twitch Queue, Lobby & Match Settings').addFields(
        { name: 'Queue Status', value: db.queue.data.isOpen ? '🟢 OPEN' : '🔴 CLOSED', inline: true },
        { name: 'Stream Sync (!q stream)', value: syncEnabled ? '🟢 ON (Follows Live)' : '🔴 OFF (Off-Stream OK)', inline: true },
        { name: 'Active Mode', value: currentMode, inline: true },
        { name: 'Priority Toggle (!prio)', value: db.queue.data.priorityMode ? '🟢 ON (Pos + Lobby Tickets)' : '🔴 OFF', inline: true },
        { name: 'Item Warnings (!q warn)', value: db.queue.data.itemWarn ? '🟢 ON' : '🔴 OFF', inline: true },
        { name: 'Record Items (!q track)', value: db.queue.data.trackItems ? '🟢 ON' : '🔴 OFF', inline: true },
        { name: 'Smart Match (!q smart)', value: db.queue.data.smartMatch ? '🟢 ON (Option 1)' : '🔴 OFF', inline: true },
        { name: 'Wait Time Per Person', value: `⏱️ ${waitTime} Minutes`, inline: true },
        { name: 'Users Waiting', value: `${db.queue.data.list.length} people`, inline: true },
        { name: 'Active Tracker Items', value: `${pendingCount} items`, inline: true },
        { name: 'Whisper: On Join / Chosen', value: `${db.queue.data.joinMsg ? '✅' : '❌'} / ${db.queue.data.whisperMsg ? '✅' : '❌'}`, inline: true },
        { name: 'Whisper: Next Up / Reject', value: `${db.queue.data.nextUpMsg ? '✅' : '❌'} / ${db.queue.data.rejectMsg ? '✅' : '❌'}`, inline: true }
    ).setTimestamp();

    const row1 = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_q_toggle_open').setLabel(db.queue.data.isOpen ? 'Close Queue' : 'Open Queue').setStyle(db.queue.data.isOpen ? ButtonStyle.Danger : ButtonStyle.Success).setEmoji('🚪'),
        new ButtonBuilder().setCustomId('btn_q_toggle_stream_sync').setLabel(`Stream Sync: ${syncEnabled ? 'ON' : 'OFF'}`).setStyle(syncEnabled ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji('📡'),
        new ButtonBuilder().setCustomId('btn_q_toggle_prio').setLabel(`Priority: ${db.queue.data.priorityMode ? 'ON' : 'OFF'}`).setStyle(db.queue.data.priorityMode ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji('⭐'),
        new ButtonBuilder().setCustomId('btn_q_toggle_random').setLabel(`Random: ${db.queue.data.randomMode ? 'ON' : 'OFF'}`).setStyle(db.queue.data.randomMode ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji('🎲'),
        new ButtonBuilder().setCustomId('btn_q_toggle_lobby').setLabel(`Lobby: ${db.queue.data.lobbyMode ? 'ON' : 'OFF'}`).setStyle(db.queue.data.lobbyMode ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji('🎮')
    );

    const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_q_toggle_warn').setLabel(`Item Warns: ${db.queue.data.itemWarn ? 'ON' : 'OFF'}`).setStyle(db.queue.data.itemWarn ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji('⚠️'),
        new ButtonBuilder().setCustomId('btn_q_toggle_track').setLabel(`Track Items: ${db.queue.data.trackItems ? 'ON' : 'OFF'}`).setStyle(db.queue.data.trackItems ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji('📋'),
        new ButtonBuilder().setCustomId('btn_q_toggle_smart').setLabel(`Smart Match: ${db.queue.data.smartMatch ? 'ON' : 'OFF'}`).setStyle(db.queue.data.smartMatch ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji('🧠'),
        new ButtonBuilder().setCustomId('btn_q_edit_wait').setLabel('Wait Time').setStyle(ButtonStyle.Primary).setEmoji('⏱️'),
        new ButtonBuilder().setCustomId('btn_q_edit_msgs').setLabel('Whispers').setStyle(ButtonStyle.Primary).setEmoji('✉️')
    );

    return { embeds: [embed], components: [row1, row2] };
}

async function processQueueAFK() {
    if (db.queue.data.list.length === 0) return;
    const now = Date.now();
    const timeoutMs = 30 * 60 * 1000;
    const removedUsers = [];

    db.queue.data.list = db.queue.data.list.filter(user => {
        if (user.isDonator || user.score >= 5) return true;
        const lastActive = user.lastActive || user.timestamp;
        if (now - lastActive > timeoutMs) {
            removedUsers.push(user.username);
            return false;
        }
        return true;
    });

    if (removedUsers.length > 0) {
        db.queue.save();
        scheduleQueueBoardUpdate();
        scheduleQueueStatusVCUpdate();
        const sweepMsg = `🧹 **AFK Sweeper:** Auto-removed ${removedUsers.length} inactive user(s) from the queue (${removedUsers.join(', ')}).`;
        utils.logTwitchAction(sweepMsg);

        const broadcaster = ctx.state?.cachedBroadcasterProfile;
        if (broadcaster && broadcaster.login) {
            sendChat(`#${broadcaster.login}`, `🧹 Swept ${removedUsers.length} inactive frogs from the queue! Please remember to chat at least once every 30 mins to keep your spot.`);
        }
    }
}

function consumeDonatorBoost(usernameLower, uid) {
    if (!db.donatorBoosts.data) db.donatorBoosts.data = {};
    const now = Date.now();
    let dirty = false;
    for (const [k, exp] of Object.entries(db.donatorBoosts.data)) {
        if (now >= exp) {
            delete db.donatorBoosts.data[k];
            dirty = true;
        }
    }
    const idKey = uid ? 'id:' + uid : null;
    const matched = Boolean(
        (usernameLower && db.donatorBoosts.data[usernameLower] && now < db.donatorBoosts.data[usernameLower]) ||
        (idKey && db.donatorBoosts.data[idKey] && now < db.donatorBoosts.data[idKey])
    );
    if (matched) {
        if (usernameLower) delete db.donatorBoosts.data[usernameLower];
        if (idKey) delete db.donatorBoosts.data[idKey];
        dirty = true;
    }
    if (dirty) db.donatorBoosts.save();
    return matched;
}

async function handleJoin(tags, chatUsername, args, channel) {
    if (!db.queue.data.isOpen) {
        return sendChat(channel, `⚠️ The ${db.queue.data.lobbyMode ? 'lobby' : 'queue'} is currently closed.`);
    }

    const userId = tags?.['user-id'] || null;
    const joinKey = userId || chatUsername;
    if (joiningUsers.has(joinKey)) return;
    joiningUsers.add(joinKey);

    try {
        const fullItemStr = args.slice(1).join(' ').trim();
        const newRequestedItems = parseItems(fullItemStr);

        const existingUserIndex = db.queue.data.list.findIndex(u => (userId && u.userId === userId) || u.username?.toLowerCase() === chatUsername);

        if (existingUserIndex !== -1) {
            const userObj = db.queue.data.list[existingUserIndex];
            userObj.userId = userId || userObj.userId;
            if (chatUsername) userObj.username = chatUsername;
            const boostApplied = consumeDonatorBoost(chatUsername, userId);
            if (boostApplied) {
                userObj.isDonator = true;
                userObj.score = 6;
                sortQueue();
            } else if (userId) {
                db.queue.save();
            }

            const boostSuffix = boostApplied ? ' 🚀 [Donator Boost Applied]' : '';
            const currentItemCount = userObj.items ? userObj.items.length : 0;

            if (newRequestedItems.length === 0) {
                if (boostApplied) {
                    const warnHint = (db.queue.data.itemWarn && currentItemCount === 0)
                        ? ' ⚠️ Type !join [item] to add items without losing your spot!'
                        : '';
                    return sendChat(channel, `✅ @${tags.username} moved to the front of the ${db.queue.data.lobbyMode ? 'lobby' : 'queue'}!${boostSuffix}${warnHint}`);
                }
                if (db.queue.data.itemWarn && currentItemCount === 0) {
                    return sendChat(channel, `⚠️ @${tags.username}, you are currently queued with no items requested! Type !join [item] to add them without losing your spot.`);
                }
                return sendChat(channel, `⚠️ You are already in the ${db.queue.data.lobbyMode ? 'lobby' : 'queue'}, @${tags.username}!`);
            }

            if (!userObj.items) userObj.items = [];
            userObj.items.push(...newRequestedItems);

            let removedItemsMsg = '';
            if (userObj.items.length > 2) {
                const removedItems = userObj.items.slice(0, userObj.items.length - 2);
                removedItemsMsg = ` (Removed: ${removedItems.map(i => `"${i}"`).join(' and ')})`;
                userObj.items = userObj.items.slice(-2);
            }

            db.queue.save();

            const currentPosition = db.queue.data.list.indexOf(userObj) + 1;
            const currentItemsText = userObj.items.length > 1 ? `"${userObj.items[0]}" and "${userObj.items[1]}"` : `"${userObj.items[0]}"`;
            const posText = (db.queue.data.randomMode || db.queue.data.lobbyMode) ? `in the ${db.queue.data.lobbyMode ? 'lobby' : 'pool'}` : `currently #${currentPosition} in line`;
            sendChat(channel, `✅ @${tags.username} updated their request to ${currentItemsText}! You are ${posText}.${removedItemsMsg}${boostSuffix}`);
            return;
        }

        let score = 1;
        const cachedRoles = ctx.state?.cachedTwitchRoles;
        if (
            tags.badges?.broadcaster || tags.badges?.moderator || tags.badges?.vip ||
            (userId && (cachedRoles?.vips?.includes(userId) || cachedRoles?.mods?.includes(userId)))
        ) {
            score = 4;
        } else if (
            tags.badges?.subscriber || tags.badges?.founder ||
            (userId && cachedRoles?.subs?.includes(userId))
        ) {
            score = 3;
        } else if (userId) {
            try {
                const fRes = await api.helixGet('channels/followers', {
                    broadcaster_id: process.env.TWITCH_BROADCASTER_ID,
                    user_id: userId
                });
                if (fRes.data?.data?.length > 0) score = 2;
            } catch (e) {}
        }

        let hasDonatorBoost = false;
        if (consumeDonatorBoost(chatUsername, userId)) {
            hasDonatorBoost = true;
            score = 6;
        }

        db.queue.data.list.push({
            username: chatUsername,
            userId,
            items: newRequestedItems,
            score: score,
            isDonator: hasDonatorBoost,
            isPass: false,
            timestamp: Date.now(),
            lastActive: Date.now()
        });
        sortQueue();

        let modeNotice = db.queue.data.randomMode
            ? '🎲 Selection is by random draw.'
            : (db.queue.data.lobbyMode
                ? (db.queue.data.priorityMode ? '🎮 Priority Lobby active (Weighted Draw).' : '🎮 Lobby waiting room active.')
                : (db.queue.data.priorityMode ? '⭐ Selection is by priority.' : '⏱️ Selection is by position.'));

        if (hasDonatorBoost) {
            modeNotice = '🚀 [Donator Boost Applied] You have been moved to the front!';
        }

        if (newRequestedItems.length === 0) {
            const note = db.queue.data.itemWarn ? ' ⚠️ NOTE: You did not request to index anything. If you meant to, simply type !join [item] to add it without losing your spot!' : '';
            sendChat(channel, `✅ @${tags.username} joined the ${db.queue.data.lobbyMode ? 'lobby' : 'queue'}! ${modeNotice}${note}`);
        } else {
            const itemText = newRequestedItems.length > 1 ? `"${newRequestedItems[0]}" and "${newRequestedItems[1]}"` : `"${newRequestedItems[0]}"`;
            sendChat(channel, `✅ @${tags.username} joined the ${db.queue.data.lobbyMode ? 'lobby' : 'queue'} for ${itemText}! ${modeNotice}`);
        }

        if (db.queue.data.lobbyMode && db.queue.data.joinMsg) {
            whisperChat(tags.username, db.queue.data.joinMsg);
        }
    } finally {
        joiningUsers.delete(joinKey);
    }
}

function handleLeave(tags, chatUsername, channel) {
    const userId = tags?.['user-id'] || null;
    const idx = db.queue.data.list.findIndex(u => (userId && u.userId === userId) || u.username?.toLowerCase() === chatUsername);
    if (idx === -1) return;
    db.queue.data.list.splice(idx, 1);
    db.queue.save();
    scheduleQueueBoardUpdate();
    scheduleQueueStatusVCUpdate();
    sendChat(channel, `👋 @${tags.username} left the ${db.queue.data.lobbyMode ? 'lobby' : 'queue'}.`);
}

function handlePosition(tags, chatUsername, channel) {
    const userId = tags?.['user-id'] || null;
    const userObj = db.queue.data.list.find(u => (userId && u.userId === userId) || u.username?.toLowerCase() === chatUsername);
    if (!userObj) {
        return sendChat(channel, `⚠️ You are not currently in the ${db.queue.data.lobbyMode ? 'lobby' : 'queue'}, @${tags.username}! Type !join to enter.`);
    }

    if (db.queue.data.randomMode || db.queue.data.lobbyMode) {
        const guaranteedList = db.queue.data.list.filter(u => u.score >= 5 || u.isDonator || u.isPass);
        const isGuaranteed = userObj.score >= 5 || userObj.isDonator || userObj.isPass;
        let posMsg = `🐸 @${tags.username}, total size is ${db.queue.data.list.length}.`;

        if (isGuaranteed) {
            const gIndex = guaranteedList.indexOf(userObj) + 1;
            const { waitStr, estStr } = formatWait(userObj, gIndex);
            posMsg += ` 🚀 You are guaranteed position #${gIndex} in the Priority Dono/Pass line! Waited: ${waitStr}, Est. time left: ${estStr}.`;
        } else {
            posMsg += db.queue.data.randomMode
                ? ` 🎲 Random Mode is active. Guaranteed queue ahead: ${guaranteedList.length} recipient(s) need theirs before normal random picks include you.`
                : ` 🎮 Lobby Mode active. Waiting for draw! Guaranteed queue ahead: ${guaranteedList.length} player(s).`;
        }

        sendChat(channel, posMsg);
        return;
    }

    const currentPosition = db.queue.data.list.indexOf(userObj) + 1;
    const { waitStr, estStr } = formatWait(userObj, currentPosition);
    sendChat(channel, `🐸 @${tags.username}, you are currently #${currentPosition} out of ${db.queue.data.list.length} in the queue! You have been waiting for ${waitStr}. Estimated time left: ${estStr}.`);
}

function handleViewQueue(channel) {
    if (db.queue.data.list.length === 0) {
        return sendChat(channel, `📋 The ${db.queue.data.lobbyMode ? 'lobby' : 'queue'} is empty!`);
    }

    if (db.queue.data.randomMode || db.queue.data.lobbyMode) {
        const guaranteedCount = db.queue.data.list.filter(u => u.score >= 5 || u.isDonator || u.isPass).length;
        const regularCount = db.queue.data.list.length - guaranteedCount;

        let msg = `🎲 ${db.queue.data.lobbyMode ? 'Lobby' : 'Random'} Mode Active | Total Users: ${db.queue.data.list.length} | Guaranteed Queue (Donos/Passes): ${guaranteedCount} | Regular Pool: ${regularCount}`;
        if (guaranteedCount > 0) {
            msg += ` ⚠️ Regular users have 0% chance until ${guaranteedCount} guaranteed item(s) are cleared!`;
        } else if (db.queue.data.randomMode) {
            const chance = db.queue.data.list.length > 0 ? (100 / db.queue.data.list.length).toFixed(1) : 0;
            msg += ` ✨ Regular pool active! Each user has a ${chance}% chance to be picked.`;
        }
        return sendChat(channel, msg);
    }

    let msg = `📋 Queue (${db.queue.data.list.length}): `;
    const names = db.queue.data.list.map((u, i) => {
        const itemStr = u.items && u.items.length > 0 ? ` (${u.items.join(', ')})` : '';
        return `${i + 1}. ${u.username}${itemStr}`;
    }).slice(0, 10).join(' | ');

    msg += names;
    if (db.queue.data.list.length > 10) msg += ` ...and ${db.queue.data.list.length - 10} more.`;
    sendChat(channel, msg);
}

const ACTION_TO_SETTING = {
    open: 'open',
    close: 'open',
    stream: 'streamSync',
    streamsync: 'streamSync',
    livesync: 'streamSync',
    priority: 'priority',
    prio: 'priority',
    random: 'random',
    lobby: 'lobby',
    warn: 'warn',
    warns: 'warn',
    track: 'track',
    record: 'track',
    smart: 'smart',
    smartmatch: 'smart'
};

async function handleModQueueCommand(trigger, action, subArg, args, channel, isMod) {
    if (!isMod) return false;

    if (action === 'clear') {
        db.queue.data.list = [];
        db.queue.save();
        scheduleQueueBoardUpdate();
        scheduleQueueStatusVCUpdate();
        sendChat(channel, `🗑️ The ${db.queue.data.lobbyMode ? 'lobby' : 'queue'} has been cleared.`);
        return true;
    }

    if (action === 'posmode' || (trigger === '!q' && (action === 'position' || action === 'pos'))) {
        db.queue.data.randomMode = false;
        db.queue.data.lobbyMode = false;
        sortQueue();
        sendChat(channel, `⏱️ Position Mode is now ON (${db.queue.data.priorityMode ? 'Priority line active' : 'First Come, First Served line active'}).`);
        return true;
    }

    if (action === 'open' || action === 'close') {
        const wantOpen = action === 'open';
        if (db.queue.data.isOpen !== wantOpen) {
            const { twitchMsg } = toggleQueueSetting('open');
            sendChat(channel, twitchMsg);
        } else {
            const room = db.queue.data.lobbyMode ? 'lobby' : 'queue';
            sendChat(channel, wantOpen
                ? `🚪 The ${room} is now OPEN! Type !join ${db.queue.data.itemWarn ? '[item] ' : ''}to enter.`
                : `🚪 The ${room} is now CLOSED.`);
        }
        return true;
    }

    if (ACTION_TO_SETTING[action]) {
        const { twitchMsg } = toggleQueueSetting(ACTION_TO_SETTING[action]);
        sendChat(channel, twitchMsg);
        return true;
    }

    if (action === 'wait' || action === 'waittime') {
        const mins = parseInt(subArg, 10);
        if (isNaN(mins) || mins < 0) {
            sendChat(channel, '⚠️ Format: !wait [minutes] or !q wait [minutes]');
            return true;
        }
        db.queue.data.waitTimePerPerson = mins;
        db.queue.save();
        sendChat(channel, `⏱️ Estimated wait time updated to ${mins} minutes per person!`);
        return true;
    }

    if (action === 'add' || action === 'a') {
        const targetUser = subArg?.replace('@', '').toLowerCase();
        if (!targetUser) {
            sendChat(channel, '⚠️ Format: !add @username or !q add @username');
            return true;
        }
        if (db.queue.data.list.some(u => u.username?.toLowerCase() === targetUser)) {
            sendChat(channel, `⚠️ @${targetUser} is already in the queue!`);
            return true;
        }
        db.queue.data.list.push({
            username: targetUser,
            userId: null,
            items: [],
            score: 1,
            isDonator: false,
            isPass: false,
            timestamp: Date.now(),
            lastActive: Date.now()
        });
        sortQueue();
        let addMsg = `✅ @${targetUser} was manually added to the ${db.queue.data.lobbyMode ? 'lobby' : 'queue'} by a mod.`;
        if (db.queue.data.itemWarn) {
            addMsg += ` @${targetUser}, please type !join [item] to choose the item(s) you want to claim!`;
        }
        sendChat(channel, addMsg);
        return true;
    }

    if (action === 'boost' || action === 'dono') {
        const targetUser = subArg?.replace('@', '').toLowerCase();
        if (!targetUser) {
            sendChat(channel, '⚠️ Format: !boost @username [optional item]');
            return true;
        }
        const itemStr = (trigger === '!q' ? args.slice(3) : args.slice(2)).join(' ').trim();
        const items = parseItems(itemStr);

        const existing = db.queue.data.list.find(u => u.username?.toLowerCase() === targetUser);
        if (existing) {
            consumeDonatorBoost(targetUser, existing.userId || null);
            existing.isDonator = true;
            existing.score = 6;
            if (items.length > 0) {
                if (!existing.items) existing.items = [];
                existing.items.push(...items);
                if (existing.items.length > 2) existing.items = existing.items.slice(-2);
            }
            sortQueue();
            sendChat(channel, `🚀 @${targetUser} has been granted Donator Priority and moved to the front of the queue!`);
            return true;
        }

        if (db.queue.data.isOpen) {
            consumeDonatorBoost(targetUser, null);
            db.queue.data.list.push({
                username: targetUser,
                userId: null,
                items,
                score: 6,
                isDonator: true,
                isPass: false,
                timestamp: Date.now(),
                lastActive: Date.now()
            });
            sortQueue();
            const itemNote = items.length > 0
                ? ` for ${items.length > 1 ? `"${items[0]}" and "${items[1]}"` : `"${items[0]}"`}`
                : '';
            const warnHint = (db.queue.data.itemWarn && items.length === 0)
                ? ` ⚠️ @${targetUser}, please type !join [item] to choose the item(s) you want to claim!`
                : '';
            sendChat(channel, `🚀 @${targetUser} was added to the front of the ${db.queue.data.lobbyMode ? 'lobby' : 'queue'}${itemNote} with Donator Priority!${warnHint}`);
            return true;
        }

        if (!db.donatorBoosts.data) db.donatorBoosts.data = {};
        const exp = Date.now() + 30 * 60 * 1000;
        db.donatorBoosts.data[targetUser] = exp;
        const foundDiscordId = Object.keys(db.twitchNames.data).find(id => db.twitchNames.data[id]?.toLowerCase() === targetUser);
        const resolvedId = Object.keys(db.chatStats.data).find(id => db.chatStats.data[id]?.username === targetUser && !id.startsWith('user_'))
            || (foundDiscordId ? db.userMappings.data[foundDiscordId] : null);
        if (resolvedId) db.donatorBoosts.data['id:' + resolvedId] = exp;
        db.donatorBoosts.save();
        sendChat(channel, `🚀 @${targetUser} has been granted a 30-minute Donator Boost! Type !join when the ${db.queue.data.lobbyMode ? 'lobby' : 'queue'} opens to jump to the front.`);
        return true;
    }

    if (action === 'remove' || (trigger === '!q' && action === 'r')) {
        const targetUser = subArg?.replace('@', '').toLowerCase();
        if (!targetUser) {
            sendChat(channel, '⚠️ Format: !remove @username or !q remove @username');
            return true;
        }
        const idx = db.queue.data.list.findIndex(u => u.username?.toLowerCase() === targetUser);
        if (idx === -1) {
            sendChat(channel, `⚠️ @${targetUser} is not in the queue!`);
            return true;
        }
        db.queue.data.list.splice(idx, 1);
        db.queue.save();
        scheduleQueueBoardUpdate();
        scheduleQueueStatusVCUpdate();
        sendChat(channel, `✅ @${targetUser} was manually removed from the queue.`);
        return true;
    }

    if (action === 'move') {
        const targetUserStr = trigger === '!q' ? args[2] : args[1];
        const posStr = trigger === '!q' ? args[3] : args[2];

        if (!targetUserStr || !posStr) {
            sendChat(channel, '⚠️ Format: !move @username [position] or !q move @username [position]');
            return true;
        }

        const targetUser = targetUserStr.replace('@', '').toLowerCase();
        let newPos = parseInt(posStr, 10);

        if (isNaN(newPos) || newPos < 1) {
            sendChat(channel, '⚠️ Invalid position number!');
            return true;
        }

        const currentIndex = db.queue.data.list.findIndex(u => u.username?.toLowerCase() === targetUser);
        if (currentIndex === -1) {
            sendChat(channel, `⚠️ @${targetUser} is not in the queue!`);
            return true;
        }

        if (newPos > db.queue.data.list.length) newPos = db.queue.data.list.length;

        const [userToMove] = db.queue.data.list.splice(currentIndex, 1);
        db.queue.data.list.splice(newPos - 1, 0, userToMove);

        const personAhead = db.queue.data.list[newPos - 2];
        const personBehind = db.queue.data.list[newPos];
        if (personAhead && personBehind) {
            userToMove.timestamp = Math.floor((personAhead.timestamp + personBehind.timestamp) / 2);
        } else if (personAhead) {
            userToMove.timestamp = personAhead.timestamp + 1000;
        } else if (personBehind) {
            userToMove.timestamp = personBehind.timestamp - 1000;
        }
        const isGuaranteed = Boolean(userToMove.isDonator || userToMove.isPass || userToMove.score >= 5);
        if (db.queue.data.priorityMode && !isGuaranteed) {
            if (personAhead) {
                userToMove.score = Math.min(4, personAhead.score || 1);
            } else if (personBehind) {
                userToMove.score = Math.max(Math.min(4, userToMove.score || 1), Math.min(4, personBehind.score || 1));
            }
        }

        db.queue.save();
        scheduleQueueBoardUpdate();
        sendChat(channel, `✅ @${targetUser} has been forcibly moved to position #${newPos}.`);
        return true;
    }

    if (action === 'broadcast') {
        if (db.queue.data.list.length === 0) {
            sendChat(channel, '⚠️ The lobby is empty!');
            return true;
        }
        if (!db.queue.data.whisperMsg) {
            sendChat(channel, '⚠️ No broadcast/whisper message is set! Configure it via Discord.');
            return true;
        }

        sendChat(channel, `📢 Broadcasting whisper to all ${db.queue.data.list.length} players in the lobby!`);

        const broadcastList = [...db.queue.data.list];
        (async () => {
            for (const u of broadcastList) {
                await whisperChat(u.username, db.queue.data.whisperMsg);
                await new Promise(r => setTimeout(r, 300));
            }
        })().catch(() => {});
        return true;
    }

    if (action === 'draw') {
        if (!db.queue.data.lobbyMode) {
            sendChat(channel, '⚠️ !q draw is exclusively for Lobby Mode! Use !next to pull from the queue, or switch to !q lobby first.');
            return true;
        }
        if (db.queue.data.list.length === 0) {
            sendChat(channel, '⚠️ The lobby is empty!');
            return true;
        }

        let drawCount = parseInt(subArg, 10);
        if (isNaN(drawCount) || drawCount <= 0) {
            sendChat(channel, '⚠️ Please specify the number of players to draw! Format: !q draw [# of players]');
            return true;
        }
        if (drawCount > 100) drawCount = 100;

        const donatorsAndPasses = fisherYatesShuffle(
            db.queue.data.list.filter(u => u.score >= 5 || u.isDonator || u.isPass)
        );

        const winners = donatorsAndPasses.slice(0, drawCount);
        const retainedGuaranteed = donatorsAndPasses.slice(drawCount);
        let regularPool = db.queue.data.list.filter(u => !(u.score >= 5 || u.isDonator || u.isPass));

        while (winners.length < drawCount && regularPool.length > 0) {
            if (db.queue.data.priorityMode) {
                const ticketBox = [];
                for (const u of regularPool) {
                    const tickets = Math.max(1, Math.min(4, u.score || 1));
                    for (let t = 0; t < tickets; t++) ticketBox.push(u);
                }
                const chosen = ticketBox[Math.floor(Math.random() * ticketBox.length)];
                winners.push(chosen);
                regularPool = regularPool.filter(u => u.username !== chosen.username);
            } else {
                const randIdx = Math.floor(Math.random() * regularPool.length);
                const chosen = regularPool.splice(randIdx, 1)[0];
                winners.push(chosen);
            }
        }

        const excludedNamesSet = new Set([...winners, ...retainedGuaranteed].map(u => u.username));
        const losers = db.queue.data.list.filter(u => !excludedNamesSet.has(u.username));

        sendChat(channel, `🎲 Drawing ${winners.length} player(s) from the ${db.queue.data.priorityMode ? 'Priority ' : ''}Lobby! Whispering details now and ${retainedGuaranteed.length > 0 ? `retaining ${retainedGuaranteed.length} guaranteed player(s) for next draw...` : 'resetting lobby...'}`);

        (async () => {
            if (db.queue.data.whisperMsg) {
                for (const w of winners) {
                    await whisperChat(w.username, db.queue.data.whisperMsg);
                    await new Promise(r => setTimeout(r, 300));
                }
            }
            if (db.queue.data.rejectMsg && losers.length > 0) {
                for (const l of losers) {
                    await whisperChat(l.username, db.queue.data.rejectMsg);
                    await new Promise(r => setTimeout(r, 300));
                }
            }
        })().catch(() => {});

        db.queue.data.lastDrawn = winners.map(w => w.username);
        db.queue.data.list = retainedGuaranteed;
        db.queue.save();
        scheduleQueueBoardUpdate();
        scheduleQueueStatusVCUpdate();
        return true;
    }

    if (action === 'next' || action === 'n' || action === 'pick' || action === 'p') {
        if (db.queue.data.lobbyMode) {
            sendChat(channel, '⚠️ Lobby Mode is active! Please use !q draw [# of players] instead.');
            return true;
        }
        if (db.queue.data.list.length === 0) {
            sendChat(channel, '⚠️ The queue is empty!');
            return true;
        }

        let selectedIndex = 0;
        let isManualPick = false;
        let isRandomDraw = false;

        if (action === 'pick' || action === 'p') {
            const targetUserStr = trigger === '!q' ? args[2] : args[1];
            if (!targetUserStr) {
                sendChat(channel, '⚠️ Format: !pick @username');
                return true;
            }

            const targetUser = targetUserStr.replace('@', '').toLowerCase();
            selectedIndex = db.queue.data.list.findIndex(u => u.username?.toLowerCase() === targetUser);

            if (selectedIndex === -1) {
                sendChat(channel, `⚠️ @${targetUser} is not in the queue!`);
                return true;
            }
            isManualPick = true;
        } else {
            if (db.queue.data.randomMode) {
                const donators = db.queue.data.list.filter(u => u.score === 6 || u.isDonator);
                const passes = db.queue.data.list.filter(u => u.score === 5 || u.isPass);

                if (donators.length > 0) {
                    const targetUser = donators[Math.floor(Math.random() * donators.length)];
                    selectedIndex = db.queue.data.list.findIndex(u => u.username === targetUser.username);
                } else if (passes.length > 0) {
                    const targetUser = passes[Math.floor(Math.random() * passes.length)];
                    selectedIndex = db.queue.data.list.findIndex(u => u.username === targetUser.username);
                } else {
                    selectedIndex = Math.floor(Math.random() * db.queue.data.list.length);
                }
                isRandomDraw = true;
            } else {
                selectedIndex = 0;
            }
        }

        const winner = db.queue.data.list.splice(selectedIndex, 1)[0];
        const winnerName = winner.username.toLowerCase();
        db.queue.save();
        scheduleQueueBoardUpdate();
        scheduleQueueStatusVCUpdate();

        const owner = channel.replace('#', '').toLowerCase();
        const assignedIds = [];

        if (db.queue.data.trackItems && !db.queue.data.lobbyMode && winner.items && winner.items.length > 0) {
            const allIds = Object.keys(db.borrows.data.items).map(Number).filter(Number.isFinite);
            let nextId = allIds.length > 0 ? Math.max(...allIds) + 1 : 1;

            for (const item of winner.items) {
                db.borrows.data.items[nextId] = {
                    recipient: winnerName,
                    owner: owner,
                    item: item,
                    status: 'inactive',
                    counted: false,
                    date: Date.now()
                };
                assignedIds.push(nextId);
                nextId++;
            }
            db.borrows.save();
        }

        let nextMsg = '';
        if (isManualPick) nextMsg = `🎯 @${winnerName} was MANUALLY picked from the queue!`;
        else if (isRandomDraw) nextMsg = `🎲 @${winnerName} was RANDOMLY drawn from the queue!`;
        else nextMsg = `🎉 @${winnerName} is up next!`;

        if (assignedIds.length > 0) {
            const idsString = assignedIds.join(' and ');
            const itemsString = winner.items.length > 1 ? `"${winner.items[0]}" and "${winner.items[1]}"` : `"${winner.items[0]}"`;
            nextMsg += ` They require ${itemsString}! (IDs: ${idsString}) -> Waiting for !match.`;
        }

        if (db.queue.data.whisperMsg) {
            whisperChat(winnerName, db.queue.data.whisperMsg);
        }
        if (!db.queue.data.randomMode && !db.queue.data.lobbyMode && db.queue.data.nextUpMsg && db.queue.data.list.length > 0) {
            whisperChat(db.queue.data.list[0].username, db.queue.data.nextUpMsg);
        }

        sendChat(channel, nextMsg);
        return true;
    }

    if (action === 'settings') {
        const modeStr = db.queue.data.lobbyMode ? 'Lobby' : (db.queue.data.randomMode ? 'Random' : 'Position');
        const syncEnabled = db.queue.data.syncWithStream !== false;
        sendChat(channel, `🛠️ Settings: Open: ${db.queue.data.isOpen ? '✅' : '❌'} | Stream Sync: ${syncEnabled ? '✅' : '❌'} | Mode: ${modeStr} | Priority: ${db.queue.data.priorityMode ? '✅' : '❌'} | Item Warns: ${db.queue.data.itemWarn ? '✅' : '❌'} | Track Items: ${db.queue.data.trackItems ? '✅' : '❌'} | Smart Match: ${db.queue.data.smartMatch ? '✅' : '❌'} | Wait: ${db.queue.data.waitTimePerPerson || 5}m | In Line: ${db.queue.data.list.length}`);
        return true;
    }

    return false;
}

const BUTTON_TO_SETTING = {
    btn_q_toggle_open: 'open',
    btn_q_toggle_stream_sync: 'streamSync',
    btn_q_toggle_prio: 'priority',
    btn_q_toggle_random: 'random',
    btn_q_toggle_lobby: 'lobby',
    btn_q_toggle_warn: 'warn',
    btn_q_toggle_track: 'track',
    btn_q_toggle_smart: 'smart'
};

async function handleDiscordInteraction(interaction) {
    if (interaction.isButton()) {
        const qButtons = [
            ...Object.keys(BUTTON_TO_SETTING),
            'btn_q_edit_wait', 'btn_q_edit_msgs'
        ];
        if (!qButtons.includes(interaction.customId)) return false;

        if (!isQueueMod(interaction)) {
            await interaction.reply({ content: '❌ You must be an Administrator or Moderator.', flags: MessageFlags.Ephemeral });
            return true;
        }

        if (interaction.customId === 'btn_q_edit_wait') {
            const modal = new ModalBuilder().setCustomId('modal_q_wait').setTitle('Edit Queue Wait Time');
            modal.addComponents(new ActionRowBuilder().addComponents(
                new TextInputBuilder().setCustomId('q_wait_mins').setLabel('Minutes per person').setStyle(TextInputStyle.Short).setValue((db.queue.data.waitTimePerPerson || 5).toString()).setRequired(true)
            ));
            await interaction.showModal(modal);
            return true;
        }

        if (interaction.customId === 'btn_q_edit_msgs') {
            const modal = new ModalBuilder().setCustomId('modal_q_msgs').setTitle('Lobby & Whisper Messages');
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('q_msg_join').setLabel('Message on !join (Lobby Mode Only)').setStyle(TextInputStyle.Paragraph).setValue(db.queue.data.joinMsg || '').setRequired(false)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('q_msg_whisper').setLabel('Message for Chosen / Broadcast').setStyle(TextInputStyle.Paragraph).setValue(db.queue.data.whisperMsg || '').setRequired(false)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('q_msg_nextup').setLabel('Message for Next-in-Line').setStyle(TextInputStyle.Paragraph).setValue(db.queue.data.nextUpMsg || '').setRequired(false)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('q_msg_reject').setLabel('Message for Not Chosen (Draw)').setStyle(TextInputStyle.Paragraph).setValue(db.queue.data.rejectMsg || '').setRequired(false))
            );
            await interaction.showModal(modal);
            return true;
        }

        const { twitchMsg, actionMsg } = toggleQueueSetting(BUTTON_TO_SETTING[interaction.customId], `@${interaction.user.username}`);
        const broadcaster = ctx.state?.cachedBroadcasterProfile;
        if (broadcaster && broadcaster.login) {
            sendChat(`#${broadcaster.login}`, twitchMsg);
        }
        await utils.logTwitchAction(actionMsg);
        await interaction.update(buildQueueSettingsPayload());
        return true;
    }

    if (interaction.isModalSubmit()) {
        if (interaction.customId === 'modal_q_wait' || interaction.customId === 'modal_q_msgs') {
            if (!isQueueMod(interaction)) {
                await interaction.reply({ content: '❌ You must be an Administrator or Moderator.', flags: MessageFlags.Ephemeral });
                return true;
            }
        }

        if (interaction.customId === 'modal_q_wait') {
            const mins = parseInt(interaction.fields.getTextInputValue('q_wait_mins'), 10);
            if (isNaN(mins) || mins < 0) {
                return interaction.reply({ content: '❌ Invalid number.', flags: MessageFlags.Ephemeral });
            }
            db.queue.data.waitTimePerPerson = mins;
            db.queue.save();

            await interaction.update(buildQueueSettingsPayload());
            await utils.logToDiscord(`⏱️ **Settings Changed:** <@${interaction.user.id}> updated the Queue estimated wait time to ${mins} mins per person via Discord Dashboard.`);
            return true;
        }

        if (interaction.customId === 'modal_q_msgs') {
            db.queue.data.joinMsg = interaction.fields.getTextInputValue('q_msg_join') || '';
            db.queue.data.whisperMsg = interaction.fields.getTextInputValue('q_msg_whisper') || '';
            db.queue.data.nextUpMsg = interaction.fields.getTextInputValue('q_msg_nextup') || '';
            db.queue.data.rejectMsg = interaction.fields.getTextInputValue('q_msg_reject') || '';
            db.queue.save();

            await interaction.update(buildQueueSettingsPayload());
            await utils.logToDiscord(`✉️ **Settings Changed:** <@${interaction.user.id}> updated the Queue Whisper messages.`);
            return true;
        }
    }

    if (interaction.isChatInputCommand()) {
        if (interaction.commandName === 'admin-queue-settings') {
            if (!isQueueMod(interaction)) {
                await interaction.reply({ content: '❌ You must be an Administrator or Moderator.', flags: MessageFlags.Ephemeral });
                return true;
            }
            await interaction.reply({ ...buildQueueSettingsPayload(), flags: MessageFlags.Ephemeral });
            return true;
        }

        if (interaction.commandName === 'queue-board') {
            if (!isQueueMod(interaction)) {
                await interaction.reply({ content: '❌ You must be an Administrator or Moderator.', flags: MessageFlags.Ephemeral });
                return true;
            }
            const targetChannel = interaction.options.getChannel('channel') || interaction.channel;
            const voiceChannel = interaction.options.getChannel('voice_channel');
            if (voiceChannel) db.queue.data.lobbyVoiceChannelId = voiceChannel.id;
            const embed = await buildQueueBoardEmbed(interaction.guild);
            const msg = await targetChannel.send({ embeds: [embed] });
            await msg.pin().catch(() => {});
            db.queue.data.boardChannelId = targetChannel.id;
            db.queue.data.boardMessageId = msg.id;
            db.queue.save();
            await interaction.reply({ content: `✅ Live Queue Board posted and pinned in <#${targetChannel.id}>${voiceChannel ? ` (Voice Ready-Check: <#${voiceChannel.id}>)` : ''}!`, flags: MessageFlags.Ephemeral });
            return true;
        }
    }

    return false;
}

module.exports = {
    init,
    clearTimers,
    whisperChat,
    fisherYatesShuffle,
    sortQueue,
    getQueueStatusVCName,
    updateQueueStatusVC,
    scheduleQueueStatusVCUpdate,
    handleStreamLiveStatusChange,
    buildQueueBoardEmbed,
    scheduleQueueBoardUpdate,
    processQueueAFK,
    handleJoin,
    handleLeave,
    handlePosition,
    handleViewQueue,
    handleModQueueCommand,
    handleDiscordInteraction
};
