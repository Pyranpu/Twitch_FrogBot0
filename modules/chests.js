'use strict';
const db        = require('../lib/db');
const constants = require('../lib/constants');
const utils     = require('../lib/utils');

let ctx; // { client, state }

function init(_ctx) {
    ctx = _ctx;
}

async function updateChestVC() {
    if (!ctx.client || !ctx.client.isReady()) return;
    try {
        const channel = await ctx.client.channels.fetch(constants.CHEST_VC_ID).catch(() => null);
        if (!channel) return;
        const newName = `Chests Opened: ${db.chests.data.count.toLocaleString()}`;
        if (channel.name !== newName) {
            await channel.setName(newName);
            console.log(`[Discord VC Sync] Channel name updated to: "${newName}"`);
        }
    } catch (e) {
        console.error('⚠️ Chest VC Sync Error:', e.message);
    }
}

function getChestDayKey(nowMs = Date.now()) {
    // Daily chest reset at 8:00 AM Eastern Time
    return new Date(nowMs - 8 * 60 * 60 * 1000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

function checkDailyChestReset() {
    const todayStr = getChestDayKey();
    if (db.chests.data.currentDay !== todayStr) {
        db.chests.data.currentDay = todayStr;
        db.chests.data.dailyChests = 0;
        db.chests.save();
    }
}

function modifyChestCount(newAmount, isIncrement = false) {
    checkDailyChestReset();
    const prevCount = db.chests.data.count;
    const targetCount = Math.max(0, parseInt(newAmount, 10) || 0);
    const diff = targetCount - prevCount;

    if (!Array.isArray(db.chests.data.history)) db.chests.data.history = [];
    db.chests.data.history.push({ count: prevCount, dailyChests: db.chests.data.dailyChests || 0 });
    if (db.chests.data.history.length > 10) db.chests.data.history.shift();

    db.chests.data.count = targetCount;

    if (diff !== 0) {
        db.chests.data.dailyChests = Math.max(0, (db.chests.data.dailyChests || 0) + diff);
    }

    const hitInterval = db.chests.data.milestoneEvery > 0 && targetCount > prevCount &&
        Math.floor(targetCount / db.chests.data.milestoneEvery) > Math.floor(prevCount / db.chests.data.milestoneEvery);
    const hitCustom = (db.chests.data.customMilestones || []).some(m => m > prevCount && m <= targetCount);

    if (targetCount > prevCount && (hitInterval || hitCustom)) {
        db.chests.data.lastEvent = { type: 'milestone', amount: diff, timestamp: Date.now() };
    } else if (isIncrement && diff > 0) {
        db.chests.data.lastEvent = { type: 'increment', amount: diff, timestamp: Date.now() };
    } else {
        db.chests.data.lastEvent = { type: 'set', amount: diff, timestamp: Date.now() };
    }

    db.chests.save();
    return db.chests.data.lastEvent.type === 'milestone';
}

let pendingHotkeyDelta = 0;
let pendingHotkeyMilestone = false;
let hotkeyConfirmTimer = null;

function queueHotkeyChatConfirmation(delta, hitMilestone) {
    pendingHotkeyDelta += delta;
    if (hitMilestone) pendingHotkeyMilestone = true;

    if (hotkeyConfirmTimer) clearTimeout(hotkeyConfirmTimer);
    hotkeyConfirmTimer = setTimeout(() => {
        const finalDelta = pendingHotkeyDelta;
        const milestoneFlag = pendingHotkeyMilestone;
        pendingHotkeyDelta = 0;
        pendingHotkeyMilestone = false;

        if (finalDelta === 0) return;

        const prob = ((1 - Math.pow(1 - (1 / db.chests.data.odds), db.chests.data.count)) * 100).toFixed(4);
        const mText = milestoneFlag ? ` 🎉 MILESTONE REACHED!` : '';
        const statusMsg = finalDelta > 0
            ? `🧰 +${finalDelta} Chest${finalDelta > 1 ? 's' : ''} opened! Total: ${db.chests.data.count.toLocaleString()} (Today: ${db.chests.data.dailyChests.toLocaleString()}) | 🍀 Luck: ${prob}%${mText}`
            : `🧰 -${Math.abs(finalDelta)} Chest${Math.abs(finalDelta) > 1 ? 's' : ''} removed. Total: ${db.chests.data.count.toLocaleString()} (Today: ${db.chests.data.dailyChests.toLocaleString()})`;

        if (db.chests.data.quietMode) {
            if (milestoneFlag) utils.logTwitchAction(statusMsg);
            return;
        }

        // BUG FIX #3: Guard twitchChatClient with null check
        if (ctx?.state?.twitchChatClient && ctx?.state?.cachedBroadcasterProfile?.login) {
            ctx.state.twitchChatClient.say(`#${ctx.state.cachedBroadcasterProfile.login}`, statusMsg).catch(() => {});
        }
    }, 300);
}

module.exports = {
    init,
    updateChestVC,
    getChestDayKey,
    checkDailyChestReset,
    modifyChestCount,
    queueHotkeyChatConfirmation
};
