'use strict';
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Dedicated data directory configuration
// ---------------------------------------------------------------------------
const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
}

// ---------------------------------------------------------------------------
// Generic JSON-file-backed store with automatic legacy root migration
// ---------------------------------------------------------------------------
function jsonStore(filePath, defaultValue) {
    const baseName = path.basename(filePath);
    const targetPath = path.join(DATA_DIR, baseName);
    const legacyPath = path.join(__dirname, '..', baseName);

    if (!fs.existsSync(targetPath) && fs.existsSync(legacyPath)) {
        try {
            fs.copyFileSync(legacyPath, targetPath);
        } catch (e) {
            console.error(`⚠️ Error copying legacy ${baseName} to data/:`, e.message);
        }
    }

    let data;
    if (fs.existsSync(targetPath)) {
        try {
            data = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
        } catch (e) {
            console.error(`⚠️ Error loading ${targetPath}:`, e.message);
            data = typeof defaultValue === 'function' ? defaultValue() : JSON.parse(JSON.stringify(defaultValue));
        }
    } else {
        data = typeof defaultValue === 'function' ? defaultValue() : JSON.parse(JSON.stringify(defaultValue));
    }

    return {
        get data() { return data; },
        set data(v) { data = v; },
        save() {
            const tmpPath = `${targetPath}.${Date.now()}.${Math.random().toString(36).substring(2, 6)}.tmp`;
            fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2));
            fs.renameSync(tmpPath, targetPath);
        }
    };
}

// ---------------------------------------------------------------------------
// All active data stores (persisted in data/)
// ---------------------------------------------------------------------------

const userMappings     = jsonStore('user_mappings.json', {});
const giveaways        = jsonStore('giveaways.json', {});
const manualRoles      = jsonStore('manual_roles.json', {});
const twitchNames      = jsonStore('twitch_names.json', {});
const postedClips      = jsonStore('posted_clips.json', []);
const postedHighlights = jsonStore('posted_highlights.json', []);
const tempRoles        = jsonStore('temp_roles.json', []);
const ticketCounts     = jsonStore('ticket_counts.json', {});
const customCommands   = jsonStore('custom_commands.json', {});
const automessages     = jsonStore('automessages.json', {});
const userProfiles     = jsonStore('user_profiles.json', {});
const chatStats        = jsonStore('chat_stats.json', {});
const donatorBoosts    = jsonStore('donator_boosts.json', {});
const autoResponses    = jsonStore('auto_responses.json', {});
const scheduleConfig   = jsonStore('schedule_config.json', { autoSyncEnabled: true });

// --- Twitch Timers: migrate legacy array format to object format ---
const twitchTimers = (function () {
    const defaults = { global: [], independent: [], globalIndex: 0, nextGlobal: Date.now() };
    const store = jsonStore('twitch_timers.json', defaults);
    if (Array.isArray(store.data)) {
        store.data = { ...defaults, global: store.data };
    } else {
        store.data = { ...defaults, ...store.data };
    }
    return store;
})();

// --- Queue: deep-merge with defaults so new fields are always present ---
const queue = (function () {
    const defaults = {
        isOpen: false,
        priorityMode: false,
        randomMode: false,
        lobbyMode: false,
        itemWarn: true,
        trackItems: true,
        smartMatch: true,
        waitTimePerPerson: 5,
        joinMsg: '',
        whisperMsg: '',
        nextUpMsg: '',
        rejectMsg: '',
        list: []
    };
    const store = jsonStore('queue.json', defaults);
    store.data = { ...defaults, ...store.data };
    return store;
})();

// --- Borrows ---
const borrows = jsonStore('borrows.json', { nextId: 1, items: {}, stats: {} });

// --- Chests: deep-merge including nested obsStyle ---
const chests = (function () {
    const defaults = {
        count: 0,
        dailyChests: 0,
        currentDay: new Date().toLocaleDateString('en-CA'),
        odds: 137500,
        allowViewerPolls: false,
        pollCooldownSec: 20,
        milestoneEvery: 50,
        customMilestones: [1, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 50000, 100000],
        lifetimeSpotters: {},
        dailySpotters: {},
        history: [],
        activePoll: null,
        lastEvent: { type: 'none', amount: 0, timestamp: 0 },
        obsStyle: {
            fontFamily: 'Orbitron',
            fontSize: 54,
            textColor: '#ffffff',
            accentColor: '#a8d64d',
            label: 'CHESTS OPENED'
        }
    };
    const store = jsonStore('chests.json', defaults);
    store.data = { ...defaults, ...store.data, obsStyle: { ...defaults.obsStyle, ...(store.data.obsStyle || {}) } };
    store.data.activePoll = null; // Clear stale polls on restart
    if (!store.data.odds || store.data.odds === 700000 || store.data.odds === 1562500) {
        store.data.odds = 137500;
        store.save();
    }
    return store;
})();

module.exports = {
    userMappings,
    giveaways,
    manualRoles,
    twitchNames,
    postedClips,
    postedHighlights,
    tempRoles,
    ticketCounts,
    customCommands,
    automessages,
    userProfiles,
    chatStats,
    donatorBoosts,
    twitchTimers,
    autoResponses,
    queue,
    borrows,
    chests,
    scheduleConfig
};
