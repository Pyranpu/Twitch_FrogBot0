'use strict';
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Dedicated data directory configuration (lazy creation on save only)
// ---------------------------------------------------------------------------
const DATA_DIR = process.env.FROGBOT_DATA_DIR || path.join(__dirname, '..', 'data');

// ---------------------------------------------------------------------------
// Generic JSON-file-backed store with corrupt-DB write guard & atomic saves
// ---------------------------------------------------------------------------
function jsonStore(filePath, defaultValue) {
    const baseName = path.basename(filePath);
    const targetPath = path.join(DATA_DIR, baseName);
    const legacyPath = path.join(__dirname, '..', baseName);

    if (!fs.existsSync(targetPath) && fs.existsSync(legacyPath)) {
        try {
            if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
            fs.copyFileSync(legacyPath, targetPath);
        } catch (e) {
            console.error(`⚠️ Error copying legacy ${baseName} to data/:`, e.message);
        }
    }

    let data;
    let corrupt = false;
    if (fs.existsSync(targetPath)) {
        try {
            data = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
        } catch (e) {
            corrupt = true;
            const backupPath = `${targetPath}.corrupt.${Date.now()}.bak`;
            try {
                fs.copyFileSync(targetPath, backupPath);
            } catch (_) {}
            console.error(`❌ CRITICAL: Failed to parse ${targetPath} (${e.message}). Backed up to ${backupPath}; writes to this store are locked until repaired.`);
            data = JSON.parse(JSON.stringify(defaultValue));
        }
    } else {
        data = JSON.parse(JSON.stringify(defaultValue));
    }

    return {
        get data() { return data; },
        set data(v) { data = v; },
        save() {
            if (corrupt) {
                console.error(`❌ Refusing to overwrite corrupt database file ${targetPath}.`);
                return;
            }
            if (!fs.existsSync(DATA_DIR)) {
                fs.mkdirSync(DATA_DIR, { recursive: true });
            }
            const tmpPath = `${targetPath}.${Date.now()}.${Math.random().toString(36).substring(2, 6)}.tmp`;
            try {
                fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2));
                fs.renameSync(tmpPath, targetPath);
            } catch (err) {
                try {
                    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
                } catch (_) {}
                throw err;
            }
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
        syncWithStream: true,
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
const borrows = jsonStore('borrows.json', { items: {} });

// --- Community Game Poll ---
const gamePoll = (function () {
    const defaults = {
        channelId: null,
        messageId: null,
        games: []
    };
    const store = jsonStore('game_poll.json', defaults);
    store.data = { ...defaults, ...store.data };
    if (!Array.isArray(store.data.games)) store.data.games = [];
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
    scheduleConfig,
    gamePoll
};
