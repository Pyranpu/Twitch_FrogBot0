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

function init(_ctx) {
    ctx = _ctx;
}

function sendChat(channel, message) {
    if (ctx && ctx.state && ctx.state.twitchChatClient) {
        return ctx.state.twitchChatClient.say(channel, message).catch(() => {});
    }
}

function whisperChat(username, message) {
    if (ctx && ctx.state && ctx.state.twitchChatClient) {
        return ctx.state.twitchChatClient.whisper(username, message).catch(e => console.error('Whisper failed:', e.message));
    }
}

function sortQueue() {
    if (db.queue.data.randomMode || db.queue.data.lobbyMode) {
        db.queue.save();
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
}

function buildQueueSettingsPayload() {
    const waitTime = db.queue.data.waitTimePerPerson || 5;
    const pendingCount = Object.values(db.borrows.data.items || {}).filter(i => i.status !== 'returned').length;
    const currentMode = db.queue.data.lobbyMode ? '🎮 Lobby Mode' : (db.queue.data.randomMode ? '🎲 Random Mode' : '⏱️ Position Mode');

    const embed = new EmbedBuilder().setColor('#a8d64d').setTitle('🛠️ Twitch Queue, Lobby & Match Settings').addFields(
        { name: 'Queue Status', value: db.queue.data.isOpen ? '🟢 OPEN' : '🔴 CLOSED', inline: true },
        { name: 'Active Mode', value: currentMode, inline: true },
        { name: 'Priority Toggle (!prio)', value: db.queue.data.priorityMode ? '🟢 ON (Pos + Lobby Tickets)' : '🔴 OFF', inline: true },
        { name: 'Item Warnings (!q warn)', value: db.queue.data.itemWarn ? '🟢 ON' : '🔴 OFF', inline: true },
        { name: 'Record Items (!q track)', value: db.queue.data.trackItems ? '🟢 ON' : '🔴 OFF', inline: true },
        { name: 'Smart Match (!q smart)', value: db.queue.data.smartMatch ? '🟢 ON (Option 1)' : '🔴 OFF', inline: true },
        { name: 'Wait Time Per Person', value: `⏱️ ${waitTime} Minutes`, inline: true },
        { name: 'Users Waiting', value: `${db.queue.data.list.length} people`, inline: true },
        { name: 'Active Tracker Items', value: `${pendingCount} items`, inline: true },
        { name: 'Whisper: On Join', value: db.queue.data.joinMsg ? '✅ Set' : '❌ Not Set', inline: true },
        { name: 'Whisper: Chosen', value: db.queue.data.whisperMsg ? '✅ Set' : '❌ Not Set', inline: true },
        { name: 'Whisper: Next Up / Reject', value: `${db.queue.data.nextUpMsg ? '✅' : '❌'} / ${db.queue.data.rejectMsg ? '✅' : '❌'}`, inline: true }
    ).setTimestamp();

    const row1 = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_q_toggle_open').setLabel(db.queue.data.isOpen ? 'Close Queue' : 'Open Queue').setStyle(db.queue.data.isOpen ? ButtonStyle.Danger : ButtonStyle.Success).setEmoji('🚪'),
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
    const timeoutMs = 30 * 60 * 1000; // 30 minutes
    const removedUsers = [];

    db.queue.data.list = db.queue.data.list.filter(user => {
        // Protect paying donators and skippass redeemers from losing their spot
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
    const fullItemStr = args.slice(1).join(' ').trim();
    let newRequestedItems = [];
    if (fullItemStr) {
        newRequestedItems = fullItemStr.split(/[,|&/\\+]|\band\b/i).map(i => i.trim()).filter(i => i !== '').slice(0, 2);
    }
    const warningSuffix = '';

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
        const updateMsg = `✅ @${tags.username} updated their request to ${currentItemsText}! You are ${posText}.${removedItemsMsg}${boostSuffix}${warningSuffix}`;
        sendChat(channel, updateMsg);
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
        ? "🎲 Selection is by random draw."
        : (db.queue.data.lobbyMode
            ? (db.queue.data.priorityMode ? "🎮 Priority Lobby active (Weighted Draw)." : "🎮 Lobby waiting room active.")
            : (db.queue.data.priorityMode ? "⭐ Selection is by priority." : "⏱️ Selection is by position."));

    if (hasDonatorBoost) {
        modeNotice = "🚀 [Donator Boost Applied] You have been moved to the front!";
    }

    if (newRequestedItems.length === 0) {
        const note = db.queue.data.itemWarn ? " ⚠️ NOTE: You did not request to index anything. If you meant to, simply type !join [item] to add it without losing your spot!" : "";
        const joinMsg = `✅ @${tags.username} joined the ${db.queue.data.lobbyMode ? 'lobby' : 'queue'}! ${modeNotice}${note}`;
        sendChat(channel, joinMsg);
    } else {
        const itemText = newRequestedItems.length > 1 ? `"${newRequestedItems[0]}" and "${newRequestedItems[1]}"` : `"${newRequestedItems[0]}"`;
        const joinMsg = `✅ @${tags.username} joined the ${db.queue.data.lobbyMode ? 'lobby' : 'queue'} for ${itemText}! ${modeNotice}${warningSuffix}`;
        sendChat(channel, joinMsg);
    }

    if (db.queue.data.lobbyMode && db.queue.data.joinMsg) {
        whisperChat(tags.username, db.queue.data.joinMsg);
    }
}

function handleLeave(tags, chatUsername, channel) {
    const userId = tags?.['user-id'] || null;
    const idx = db.queue.data.list.findIndex(u => (userId && u.userId === userId) || u.username?.toLowerCase() === chatUsername);
    if (idx === -1) return;
    db.queue.data.list.splice(idx, 1);
    db.queue.save();
    const leaveMsg = `👋 @${tags.username} left the ${db.queue.data.lobbyMode ? 'lobby' : 'queue'}.`;
    sendChat(channel, leaveMsg);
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
            const waitedMins = Math.floor((Date.now() - userObj.timestamp) / 60000);
            const estWaitMins = (gIndex - 1) * (db.queue.data.waitTimePerPerson || 5);
            const waitStr = waitedMins > 0 ? `${waitedMins} mins` : `<1 min`;
            const estStr = estWaitMins > 0 ? `~${estWaitMins} mins` : `Next up!`;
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
    let posMsg = `🐸 @${tags.username}, you are currently #${currentPosition} out of ${db.queue.data.list.length} in the queue!`;

    const waitedMins = Math.floor((Date.now() - userObj.timestamp) / 60000);
    const estWaitMins = (currentPosition - 1) * (db.queue.data.waitTimePerPerson || 5);

    const waitStr = waitedMins > 0 ? `${waitedMins} mins` : `<1 min`;
    const estStr = estWaitMins > 0 ? `~${estWaitMins} mins` : `Next up!`;
    posMsg += ` You have been waiting for ${waitStr}. Estimated time left: ${estStr}.`;

    sendChat(channel, posMsg);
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

async function handleModQueueCommand(trigger, action, subArg, args, channel, isMod) {
    if (!isMod) return false;

    if (action === 'clear') {
        db.queue.data.list = [];
        db.queue.save();
        const clearMsg = `🗑️ The ${db.queue.data.lobbyMode ? 'lobby' : 'queue'} has been cleared.`;
        sendChat(channel, clearMsg);
        return true;
    }

    // BUG FIX #17: Positional mode switch reached via posmode or !q pos / !q position
    if (action === 'posmode' || (trigger === '!q' && (action === 'position' || action === 'pos'))) {
        db.queue.data.randomMode = false;
        db.queue.data.lobbyMode = false;
        sortQueue();
        const msg = `⏱️ Position Mode is now ON (${db.queue.data.priorityMode ? 'Priority line active' : 'First Come, First Served line active'}).`;
        sendChat(channel, msg);
        return true;
    }

    if (action === 'random') {
        db.queue.data.randomMode = !db.queue.data.randomMode;
        if (db.queue.data.randomMode) { db.queue.data.lobbyMode = false; }
        sortQueue();
        const msg = `🎲 Random Mode is now ${db.queue.data.randomMode ? 'ON (!next will pick randomly)' : 'OFF (Position Mode active)'}.`;
        sendChat(channel, msg);
        return true;
    }

    if (action === 'lobby') {
        db.queue.data.lobbyMode = !db.queue.data.lobbyMode;
        if (db.queue.data.lobbyMode) {
            db.queue.data.randomMode = false;
            db.queue.data.itemWarn = false;
        } else {
            db.queue.data.itemWarn = true;
        }
        sortQueue();
        const msg = `🎮 Lobby Mode is now ${db.queue.data.lobbyMode ? `ON (Use !q draw [#] to pull players | Priority Tickets: ${db.queue.data.priorityMode ? 'ON' : 'OFF'} | Item Warns: OFF)` : 'OFF (Standard Position Queue)'}.`;
        sendChat(channel, msg);
        return true;
    }

    if (action === 'priority' || action === 'prio') {
        db.queue.data.priorityMode = !db.queue.data.priorityMode;
        if (db.queue.data.priorityMode && db.queue.data.randomMode) {
            db.queue.data.randomMode = false;
        }
        sortQueue();
        const modeContext = db.queue.data.lobbyMode
            ? 'Lobby Weighted Tickets: VIP 4x, Sub 3x, Follower 2x, Viewer 1x'
            : 'Line Order: VIP > Sub > Follower > Viewer';
        const msg = `⭐ Priority is now ${db.queue.data.priorityMode ? `ON (${modeContext})` : 'OFF (Equal/Chronological)'}.`;
        sendChat(channel, msg);
        return true;
    }

    if (action === 'warn' || action === 'warns') {
        db.queue.data.itemWarn = !db.queue.data.itemWarn;
        db.queue.save();
        const msg = `⚠️ Item Request Warnings on !join are now ${db.queue.data.itemWarn ? '🟢 ON' : '🔴 OFF'}.`;
        sendChat(channel, msg);
        return true;
    }

    if (action === 'track' || action === 'record') {
        db.queue.data.trackItems = !db.queue.data.trackItems;
        db.queue.save();
        const msg = `📋 Auto-Recording Queue Items to !pending is now ${db.queue.data.trackItems ? '🟢 ON' : '🔴 OFF'}.`;
        sendChat(channel, msg);
        return true;
    }

    if (action === 'smart' || action === 'smartmatch') {
        db.queue.data.smartMatch = !db.queue.data.smartMatch;
        db.queue.save();
        const msg = `🧠 Smart Party Memory for !match is now ${db.queue.data.smartMatch ? '🟢 ON (Auto-includes active [HAS] holders + [WANTS] requests)' : '🔴 OFF (Only pulls [WANTS] requests)'}.`;
        sendChat(channel, msg);
        return true;
    }

    if (action === 'open') {
        db.queue.data.isOpen = true;
        db.queue.save();
        const msg = `🚪 The ${db.queue.data.lobbyMode ? 'lobby' : 'queue'} is now OPEN! Type !join ${db.queue.data.itemWarn ? '[item] ' : ''}to enter.`;
        sendChat(channel, msg);
        return true;
    }

    if (action === 'close') {
        db.queue.data.isOpen = false;
        db.queue.save();
        const msg = `🚪 The ${db.queue.data.lobbyMode ? 'lobby' : 'queue'} is now CLOSED.`;
        sendChat(channel, msg);
        return true;
    }

    if (action === 'wait' || action === 'waittime') {
        const mins = parseInt(subArg, 10);
        if (isNaN(mins) || mins < 0) {
            sendChat(channel, "⚠️ Format: !wait [minutes] or !q wait [minutes]");
            return true;
        }
        db.queue.data.waitTimePerPerson = mins;
        db.queue.save();
        const msg = `⏱️ Estimated wait time updated to ${mins} minutes per person!`;
        sendChat(channel, msg);
        return true;
    }

    if (action === 'add' || action === 'a') {
        const targetUser = subArg?.replace('@', '').toLowerCase();
        if (!targetUser) {
            sendChat(channel, "⚠️ Format: !add @username or !q add @username");
            return true;
        }
        if (db.queue.data.list.some(u => u.username?.toLowerCase() === targetUser)) {
            sendChat(channel, `⚠️ @${targetUser} is already in the queue!`);
            return true;
        }
        db.queue.data.list.push({ username: targetUser, items: [], score: 1, timestamp: Date.now(), lastActive: Date.now() });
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
            sendChat(channel, "⚠️ Format: !boost @username [optional item]");
            return true;
        }
        const itemStr = (trigger === '!q' ? args.slice(3) : args.slice(2)).join(' ').trim();
        const items = itemStr
            ? itemStr.split(/[,|&/\\+]|\band\b/i).map(i => i.trim()).filter(i => i !== '').slice(0, 2)
            : [];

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
        db.donatorBoosts.data[targetUser] = Date.now() + 30 * 60 * 1000;
        db.donatorBoosts.save();
        sendChat(channel, `🚀 @${targetUser} has been granted a 30-minute Donator Boost! Type !join when the ${db.queue.data.lobbyMode ? 'lobby' : 'queue'} opens to jump to the front.`);
        return true;
    }

    if (action === 'remove' || (trigger === '!q' && action === 'r')) {
        const targetUser = subArg?.replace('@', '').toLowerCase();
        if (!targetUser) {
            sendChat(channel, "⚠️ Format: !remove @username or !q remove @username");
            return true;
        }
        const idx = db.queue.data.list.findIndex(u => u.username?.toLowerCase() === targetUser);
        if (idx === -1) {
            sendChat(channel, `⚠️ @${targetUser} is not in the queue!`);
            return true;
        }
        db.queue.data.list.splice(idx, 1);
        db.queue.save();
        sendChat(channel, `✅ @${targetUser} was manually removed from the queue.`);
        return true;
    }

    if (action === 'move') {
        const targetUserStr = trigger === '!q' ? args[2] : args[1];
        const posStr = trigger === '!q' ? args[3] : args[2];

        if (!targetUserStr || !posStr) {
            sendChat(channel, "⚠️ Format: !move @username [position] or !q move @username [position]");
            return true;
        }

        const targetUser = targetUserStr.replace('@', '').toLowerCase();
        let newPos = parseInt(posStr, 10);

        if (isNaN(newPos) || newPos < 1) {
            sendChat(channel, "⚠️ Invalid position number!");
            return true;
        }

        const currentIndex = db.queue.data.list.findIndex(u => u.username.toLowerCase() === targetUser);
        if (currentIndex === -1) {
            sendChat(channel, `⚠️ @${targetUser} is not in the queue!`);
            return true;
        }

        if (newPos > db.queue.data.list.length) newPos = db.queue.data.list.length;

        const [userToMove] = db.queue.data.list.splice(currentIndex, 1);
        db.queue.data.list.splice(newPos - 1, 0, userToMove);

        // BUG FIX #19: Interpolate timestamp and sync score tier to preserve position on future sorts
        const personAhead = db.queue.data.list[newPos - 2];
        const personBehind = db.queue.data.list[newPos];
        if (personAhead && personBehind) {
            userToMove.timestamp = Math.floor((personAhead.timestamp + personBehind.timestamp) / 2);
        } else if (personAhead) {
            userToMove.timestamp = personAhead.timestamp + 1000;
        } else if (personBehind) {
            userToMove.timestamp = personBehind.timestamp - 1000;
        }
        if (db.queue.data.priorityMode) {
            if (personAhead) {
                userToMove.score = personAhead.score;
            } else if (personBehind) {
                userToMove.score = Math.max(userToMove.score || 1, personBehind.score || 1);
            }
        }

        db.queue.save();
        sendChat(channel, `✅ @${targetUser} has been forcibly moved to position #${newPos}.`);
        return true;
    }

    if (action === 'broadcast') {
        if (db.queue.data.list.length === 0) {
            sendChat(channel, "⚠️ The lobby is empty!");
            return true;
        }
        if (!db.queue.data.whisperMsg) {
            sendChat(channel, "⚠️ No broadcast/whisper message is set! Configure it via Discord.");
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
            sendChat(channel, "⚠️ !q draw is exclusively for Lobby Mode! Use !next to pull from the queue, or switch to !q lobby first.");
            return true;
        }
        if (db.queue.data.list.length === 0) {
            sendChat(channel, "⚠️ The lobby is empty!");
            return true;
        }

        let drawCount = parseInt(subArg, 10);
        if (isNaN(drawCount) || drawCount <= 0) {
            sendChat(channel, "⚠️ Please specify the number of players to draw! Format: !q draw [# of players]");
            return true;
        }
        if (drawCount > 100) drawCount = 100;

        const donatorsAndPasses = db.queue.data.list
            .filter(u => u.score >= 5 || u.isDonator || u.isPass)
            .sort(() => 0.5 - Math.random());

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

        db.queue.data.list = retainedGuaranteed;
        db.queue.save();
        return true;
    }

    // BUG FIX #18: Added 'n' and 'p' shorthand aliases
    if (action === 'next' || action === 'n' || action === 'pick' || action === 'p') {
        if (db.queue.data.lobbyMode) {
            sendChat(channel, "⚠️ Lobby Mode is active! Please use !q draw [# of players] instead.");
            return true;
        }
        if (db.queue.data.list.length === 0) {
            sendChat(channel, "⚠️ The queue is empty!");
            return true;
        }

        let selectedIndex = 0;
        let isManualPick = false;
        let isRandomDraw = false;

        if (action === 'pick' || action === 'p') {
            const targetUserStr = trigger === '!q' ? args[2] : args[1];
            if (!targetUserStr) {
                sendChat(channel, "⚠️ Format: !pick @username");
                return true;
            }

            const targetUser = targetUserStr.replace('@', '').toLowerCase();
            selectedIndex = db.queue.data.list.findIndex(u => u.username.toLowerCase() === targetUser);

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

        const owner = channel.replace('#', '').toLowerCase();
        const assignedIds = [];

        // BUG FIX #15: Use all IDs when recording items to prevent collisions
        if (db.queue.data.trackItems && !db.queue.data.lobbyMode && winner.items && winner.items.length > 0) {
            const allIds = Object.keys(db.borrows.data.items).map(Number);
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
        const setMsg = `🛠️ Settings: Open: ${db.queue.data.isOpen ? '✅' : '❌'} | Mode: ${modeStr} | Priority: ${db.queue.data.priorityMode ? '✅' : '❌'} | Item Warns: ${db.queue.data.itemWarn ? '✅' : '❌'} | Track Items: ${db.queue.data.trackItems ? '✅' : '❌'} | Smart Match: ${db.queue.data.smartMatch ? '✅' : '❌'} | Wait: ${db.queue.data.waitTimePerPerson || 5}m | In Line: ${db.queue.data.list.length}`;
        sendChat(channel, setMsg);
        return true;
    }

    return false;
}

async function handleDiscordInteraction(interaction) {
    if (interaction.isButton()) {
        const qButtons = [
            'btn_q_toggle_open', 'btn_q_toggle_prio', 'btn_q_toggle_random', 'btn_q_toggle_lobby',
            'btn_q_toggle_warn', 'btn_q_toggle_track', 'btn_q_toggle_smart', 'btn_q_edit_wait', 'btn_q_edit_msgs'
        ];
        if (!qButtons.includes(interaction.customId)) return false;

        // BUG FIX #8: Combined safe permission check
        const hasModRole = interaction.member && constants.IMMUNE_MOD_ROLES.some(r => interaction.member.roles?.cache?.has(r));
        const isAdmin = interaction.member?.permissions?.has(PermissionFlagsBits.Administrator);
        if (!isAdmin && !hasModRole) {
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

        let twitchMsg = '';
        let actionMsg = '';

        if (interaction.customId === 'btn_q_toggle_open') {
            db.queue.data.isOpen = !db.queue.data.isOpen;
            twitchMsg = db.queue.data.isOpen
                ? `🚪 The ${db.queue.data.lobbyMode ? 'lobby' : 'queue'} is now OPEN! Type !join ${(!db.queue.data.lobbyMode && db.queue.data.itemWarn) ? '[item] ' : ''}to enter.`
                : `🚪 The ${db.queue.data.lobbyMode ? 'lobby' : 'queue'} is now CLOSED.`;
            actionMsg = `Queue ${db.queue.data.isOpen ? 'opened' : 'closed'} by @${interaction.user.username}`;
        } else if (interaction.customId === 'btn_q_toggle_prio') {
            db.queue.data.priorityMode = !db.queue.data.priorityMode;
            if (db.queue.data.priorityMode && db.queue.data.randomMode) db.queue.data.randomMode = false;
            sortQueue();
            twitchMsg = `⭐ Priority Mode is now ${db.queue.data.priorityMode ? 'ON (Positional Sort & Lobby Weighted Tickets)' : 'OFF (Chronological / Equal Odds)'}.`;
            actionMsg = `Priority Mode toggled to ${db.queue.data.priorityMode}`;
        } else if (interaction.customId === 'btn_q_toggle_random') {
            db.queue.data.randomMode = !db.queue.data.randomMode;
            if (db.queue.data.randomMode) { db.queue.data.lobbyMode = false; }
            sortQueue();
            twitchMsg = `🎲 Random Mode is now ${db.queue.data.randomMode ? 'ON (!next will pick randomly)' : 'OFF (Normal Position Queue)'}.`;
            actionMsg = `Random Mode toggled to ${db.queue.data.randomMode}`;
        } else if (interaction.customId === 'btn_q_toggle_lobby') {
            db.queue.data.lobbyMode = !db.queue.data.lobbyMode;
            if (db.queue.data.lobbyMode) {
                db.queue.data.randomMode = false;
                db.queue.data.itemWarn = false;
            } else {
                db.queue.data.itemWarn = true;
            }
            sortQueue();
            twitchMsg = `🎮 Lobby Mode is now ${db.queue.data.lobbyMode ? 'ON (Use !q draw [#] to pull players)' : 'OFF (Standard Item Queue)'}.`;
            actionMsg = `Lobby Mode toggled to ${db.queue.data.lobbyMode}`;
        } else if (interaction.customId === 'btn_q_toggle_warn') {
            db.queue.data.itemWarn = !db.queue.data.itemWarn;
            twitchMsg = `⚠️ Item Request Warnings on !join are now ${db.queue.data.itemWarn ? 'ON' : 'OFF'}.`;
            actionMsg = `Item Warnings toggled to ${db.queue.data.itemWarn}`;
        } else if (interaction.customId === 'btn_q_toggle_track') {
            db.queue.data.trackItems = !db.queue.data.trackItems;
            twitchMsg = `📋 Auto-Recording Queue Items to !pending is now ${db.queue.data.trackItems ? 'ON' : 'OFF'}.`;
            actionMsg = `Item Tracking toggled to ${db.queue.data.trackItems}`;
        } else if (interaction.customId === 'btn_q_toggle_smart') {
            db.queue.data.smartMatch = !db.queue.data.smartMatch;
            twitchMsg = `🧠 Smart Party Memory for !match is now ${db.queue.data.smartMatch ? 'ON' : 'OFF'}.`;
            actionMsg = `Smart Match toggled to ${db.queue.data.smartMatch}`;
        }

        db.queue.save();

        const broadcaster = ctx.state?.cachedBroadcasterProfile;
        if (broadcaster && broadcaster.login) {
            sendChat(`#${broadcaster.login}`, twitchMsg);
        }
        await utils.logTwitchAction(actionMsg);
        await interaction.update(buildQueueSettingsPayload());
        return true;
    }

    if (interaction.isModalSubmit()) {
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
            await interaction.reply({ ...buildQueueSettingsPayload(), flags: MessageFlags.Ephemeral });
            return true;
        }
    }

    return false;
}

module.exports = {
    init,
    sortQueue,
    buildQueueSettingsPayload,
    processQueueAFK,
    handleJoin,
    handleLeave,
    handlePosition,
    handleViewQueue,
    handleModQueueCommand,
    handleDiscordInteraction
};
