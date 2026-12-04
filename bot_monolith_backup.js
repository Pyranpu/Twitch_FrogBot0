require('dotenv').config();
const { 
    Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, MessageFlags, 
    ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionFlagsBits, 
    ModalBuilder, TextInputBuilder, TextInputStyle, ChannelSelectMenuBuilder, ChannelType, 
    RoleSelectMenuBuilder, StringSelectMenuBuilder, AttachmentBuilder 
} = require('discord.js');
const express = require('express');
const axios = require('axios');
const fs = require('fs');
const tmi = require('tmi.js');

// --- GLOBAL CRASH PREVENTION ---
process.on('unhandledRejection', error => { console.error('Unhandled promise rejection:', error); });

// --- DATABASES ---
const DB_FILE = './user_mappings.json';
let userMappings = {};
if (fs.existsSync(DB_FILE)) userMappings = JSON.parse(fs.readFileSync(DB_FILE));
function saveDB() { fs.writeFileSync(DB_FILE, JSON.stringify(userMappings, null, 2)); }

const GIVEAWAYS_FILE = './giveaways.json';
let giveawaysDB = {};
if (fs.existsSync(GIVEAWAYS_FILE)) giveawaysDB = JSON.parse(fs.readFileSync(GIVEAWAYS_FILE));
function saveGiveawaysDB() { fs.writeFileSync(GIVEAWAYS_FILE, JSON.stringify(giveawaysDB, null, 2)); }

const MANUAL_ROLES_FILE = './manual_roles.json';
let manualRolesDB = {};
if (fs.existsSync(MANUAL_ROLES_FILE)) manualRolesDB = JSON.parse(fs.readFileSync(MANUAL_ROLES_FILE));
function saveManualRoles() { fs.writeFileSync(MANUAL_ROLES_FILE, JSON.stringify(manualRolesDB, null, 2)); }

const TWITCH_NAMES_FILE = './twitch_names.json';
let twitchNamesCache = {};
if (fs.existsSync(TWITCH_NAMES_FILE)) twitchNamesCache = JSON.parse(fs.readFileSync(TWITCH_NAMES_FILE));
function saveTwitchNames() { fs.writeFileSync(TWITCH_NAMES_FILE, JSON.stringify(twitchNamesCache, null, 2)); }

const POSTED_CLIPS_FILE = './posted_clips.json';
let postedClipsDB = [];
if (fs.existsSync(POSTED_CLIPS_FILE)) postedClipsDB = JSON.parse(fs.readFileSync(POSTED_CLIPS_FILE));
function savePostedClips() { fs.writeFileSync(POSTED_CLIPS_FILE, JSON.stringify(postedClipsDB, null, 2)); }

const POSTED_HIGHLIGHTS_FILE = './posted_highlights.json';
let postedHighlightsDB = [];
if (fs.existsSync(POSTED_HIGHLIGHTS_FILE)) postedHighlightsDB = JSON.parse(fs.readFileSync(POSTED_HIGHLIGHTS_FILE));
function savePostedHighlights() { fs.writeFileSync(POSTED_HIGHLIGHTS_FILE, JSON.stringify(postedHighlightsDB, null, 2)); }

const TEMP_ROLES_FILE = './temp_roles.json';
let tempRolesDB = [];
if (fs.existsSync(TEMP_ROLES_FILE)) tempRolesDB = JSON.parse(fs.readFileSync(TEMP_ROLES_FILE));
function saveTempRoles() { fs.writeFileSync(TEMP_ROLES_FILE, JSON.stringify(tempRolesDB, null, 2)); }

const TICKET_COUNTS_FILE = './ticket_counts.json';
let ticketCountsDB = {};
if (fs.existsSync(TICKET_COUNTS_FILE)) ticketCountsDB = JSON.parse(fs.readFileSync(TICKET_COUNTS_FILE));
function saveTicketCounts() { fs.writeFileSync(TICKET_COUNTS_FILE, JSON.stringify(ticketCountsDB, null, 2)); }

const CUSTOM_CMDS_FILE = './custom_commands.json';
let customCommandsDB = {};
if (fs.existsSync(CUSTOM_CMDS_FILE)) customCommandsDB = JSON.parse(fs.readFileSync(CUSTOM_CMDS_FILE));
function saveCustomCommands() { fs.writeFileSync(CUSTOM_CMDS_FILE, JSON.stringify(customCommandsDB, null, 2)); }

const AUTOMESSAGES_FILE = './automessages.json';
let automessagesDB = {};
if (fs.existsSync(AUTOMESSAGES_FILE)) automessagesDB = JSON.parse(fs.readFileSync(AUTOMESSAGES_FILE));
function saveAutomessages() { fs.writeFileSync(AUTOMESSAGES_FILE, JSON.stringify(automessagesDB, null, 2)); }

const USER_PROFILES_FILE = './user_profiles.json'; 
let userProfilesDB = {};
if (fs.existsSync(USER_PROFILES_FILE)) userProfilesDB = JSON.parse(fs.readFileSync(USER_PROFILES_FILE));
function saveUserProfiles() { fs.writeFileSync(USER_PROFILES_FILE, JSON.stringify(userProfilesDB, null, 2)); }

const CHAT_STATS_FILE = './chat_stats.json'; 
let chatStatsDB = {};
if (fs.existsSync(CHAT_STATS_FILE)) chatStatsDB = JSON.parse(fs.readFileSync(CHAT_STATS_FILE));
function saveChatStats() { fs.writeFileSync(CHAT_STATS_FILE, JSON.stringify(chatStatsDB, null, 2)); }

const QUOTES_FILE = './quotes.json'; 
let quotesDB = [];
if (fs.existsSync(QUOTES_FILE)) quotesDB = JSON.parse(fs.readFileSync(QUOTES_FILE));
function saveQuotes() { fs.writeFileSync(QUOTES_FILE, JSON.stringify(quotesDB, null, 2)); }

const DONATOR_BOOSTS_FILE = './donator_boosts.json';
let donatorBoostsDB = {};
if (fs.existsSync(DONATOR_BOOSTS_FILE)) donatorBoostsDB = JSON.parse(fs.readFileSync(DONATOR_BOOSTS_FILE));
function saveDonatorBoosts() { fs.writeFileSync(DONATOR_BOOSTS_FILE, JSON.stringify(donatorBoostsDB, null, 2)); }

const TWITCH_TIMERS_FILE = './twitch_timers.json'; 
let twitchTimersDB = { global: [], independent: [], globalIndex: 0, nextGlobal: Date.now() };
if (fs.existsSync(TWITCH_TIMERS_FILE)) {
    const rawData = JSON.parse(fs.readFileSync(TWITCH_TIMERS_FILE));
    if (Array.isArray(rawData)) twitchTimersDB.global = rawData; else twitchTimersDB = rawData;
}
function saveTwitchTimers() { fs.writeFileSync(TWITCH_TIMERS_FILE, JSON.stringify(twitchTimersDB, null, 2)); }

const AUTO_RESPONSES_FILE = './auto_responses.json'; 
let autoResponsesDB = {};
if (fs.existsSync(AUTO_RESPONSES_FILE)) { autoResponsesDB = JSON.parse(fs.readFileSync(AUTO_RESPONSES_FILE)); } 
else { autoResponsesDB = {}; saveAutoResponses(); } 
function saveAutoResponses() { fs.writeFileSync(AUTO_RESPONSES_FILE, JSON.stringify(autoResponsesDB, null, 2)); }

const BADGE_CONFIG_FILE = './badge_config.json';
let badgeConfigDB = { categories: [] };
if (fs.existsSync(BADGE_CONFIG_FILE)) { badgeConfigDB = JSON.parse(fs.readFileSync(BADGE_CONFIG_FILE)); }

const QUEUE_FILE = './queue.json';
let queueDB = { 
    isOpen: false, 
    priorityMode: false, 
    randomMode: false, 
    lobbyMode: false, 
    itemWarn: true,      // Toggleable via !q warn
    trackItems: true,    // Toggleable via !q track (auto-records items to borrowsDB on !next/!pick)
    smartMatch: true,    // Toggleable via !q smart (Option 1: includes [HAS] holders automatically in !match)
    waitTimePerPerson: 5, 
    joinMsg: '', 
    whisperMsg: '', 
    nextUpMsg: '', 
    rejectMsg: '', 
    list: [] 
};

if (fs.existsSync(QUEUE_FILE)) {
    const rawQueue = JSON.parse(fs.readFileSync(QUEUE_FILE));
    queueDB = { ...queueDB, ...rawQueue };
}
function saveQueue() { fs.writeFileSync(QUEUE_FILE, JSON.stringify(queueDB, null, 2)); }

function sortQueue() {
    if (queueDB.randomMode || queueDB.lobbyMode) {
        saveQueue();
        return; // Do not sort positional line in Random or Lobby mode
    }
    
    queueDB.list.sort((a, b) => {
        // Universal Hierarchy: Donators (6) & Skippasses (5) always at the absolute front
        if (a.score >= 5 || b.score >= 5) {
            if (a.score !== b.score) return b.score - a.score;
            return a.timestamp - b.timestamp; 
        }
        
        // Priority Mode: VIP (4) > Sub (3) > Follower (2) > Viewer (1)
        if (queueDB.priorityMode) {
            if (a.score !== b.score) return b.score - a.score;
        }
        
        // Default Tiebreaker: First come, first serve
        return a.timestamp - b.timestamp;
    });
    saveQueue();
}

const BORROWS_FILE = './borrows.json';
let borrowsDB = { nextId: 1, items: {} };
if (fs.existsSync(BORROWS_FILE)) borrowsDB = JSON.parse(fs.readFileSync(BORROWS_FILE));
function saveBorrows() { fs.writeFileSync(BORROWS_FILE, JSON.stringify(borrowsDB, null, 2)); }

let activeMatch = null; // Stores the planned matchmaking round

// --- CHEST COUNTER & SPOTTER POLL SYSTEM ---
const CHESTS_FILE = './chests.json';
let chestsDB = {
    count: 0,
    dailyChests: 0,
    currentDay: new Date().toLocaleDateString('en-CA'), // YYYY-MM-DD for auto daily reset
    odds: 1562500,
    allowViewerPolls: true,     // Toggle via !chestpolls
    pollCooldownSec: 20,        // Cooldown between viewer-triggered polls
    milestoneEvery: 100,        // Fires OBS milestone animation every X chests
    customMilestones: [1, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 50000, 100000],
    lifetimeSpotters: {},       // { username: totalChestsSpotted }
    dailySpotters: {},          // { username: chestsSpottedToday }
    history: [],                // Last 10 states for !undochest
    activePoll: null,
    lastEvent: {
        type: 'none',           // 'increment' | 'milestone' | 'jackpot' | 'set'
        amount: 0,
        timestamp: 0
    },
    obsStyle: {
        fontFamily: 'Orbitron', // Changeable live via !chestfont [Google Font]
        fontSize: 54,
        textColor: '#ffffff',
        accentColor: '#a8d64d', // FrogBot Green
        label: 'CHESTS OPENED'
    }
};

if (fs.existsSync(CHESTS_FILE)) {
    try {
        const loaded = JSON.parse(fs.readFileSync(CHESTS_FILE, 'utf8'));
        chestsDB = { ...chestsDB, ...loaded, obsStyle: { ...chestsDB.obsStyle, ...(loaded.obsStyle || {}) } };
        chestsDB.activePoll = null;
    } catch (e) {
        console.error('⚠️ Error loading chests.json:', e.message);
    }
}

function saveChests() {
    fs.writeFileSync(CHESTS_FILE, JSON.stringify(chestsDB, null, 2));
}

// --- HOURLY DISCORD VC CHEST COUNTER SYNC ---
const CHEST_VC_ID = '1567703574518038650';

async function updateChestVC() {
    if (!client || !client.isReady()) return;
    try {
        const channel = await client.channels.fetch(CHEST_VC_ID).catch(() => null);
        if (!channel) return;

        const newName = `Chests Opened: ${chestsDB.count.toLocaleString()}`;
        if (channel.name !== newName) {
            await channel.setName(newName);
            console.log(`[Discord VC Sync] Channel name updated to: "${newName}"`);
        }
    } catch (e) {
        console.error('⚠️ Chest VC Sync Error:', e.message);
    }
}

function checkDailyChestReset() {
    const todayStr = new Date().toLocaleDateString('en-CA');
    if (chestsDB.currentDay !== todayStr) {
        chestsDB.currentDay = todayStr;
        chestsDB.dailyChests = 0;
        chestsDB.dailySpotters = {};
        saveChests();
    }
}

function modifyChestCount(newAmount, isIncrement = false, spotterUsername = null) {
    checkDailyChestReset();
    const prevCount = chestsDB.count;
    const targetCount = Math.max(0, parseInt(newAmount, 10) || 0);
    const diff = targetCount - prevCount;

    // Save undo history (up to 10 steps)
    if (!Array.isArray(chestsDB.history)) chestsDB.history = [];
    chestsDB.history.push({ count: prevCount, dailyChests: chestsDB.dailyChests || 0 });
    if (chestsDB.history.length > 10) chestsDB.history.shift();

    chestsDB.count = targetCount;

    if (diff !== 0) {
        chestsDB.dailyChests = Math.max(0, (chestsDB.dailyChests || 0) + diff);
    }

    if (diff > 0 && spotterUsername) {
        const uKey = spotterUsername.toLowerCase();
        if (!chestsDB.lifetimeSpotters) chestsDB.lifetimeSpotters = {};
        if (!chestsDB.dailySpotters) chestsDB.dailySpotters = {};
        chestsDB.lifetimeSpotters[uKey] = (chestsDB.lifetimeSpotters[uKey] || 0) + diff;
        chestsDB.dailySpotters[uKey] = (chestsDB.dailySpotters[uKey] || 0) + diff;
    }

    // Check if we hit or crossed a milestone
    const hitInterval = chestsDB.milestoneEvery > 0 && targetCount > prevCount &&
        Math.floor(targetCount / chestsDB.milestoneEvery) > Math.floor(prevCount / chestsDB.milestoneEvery);
    const hitCustom = (chestsDB.customMilestones || []).some(m => m > prevCount && m <= targetCount);

    if (targetCount > prevCount && (hitInterval || hitCustom)) {
        chestsDB.lastEvent = { type: 'milestone', amount: diff, timestamp: Date.now() };
    } else if (isIncrement && diff > 0) {
        chestsDB.lastEvent = { type: 'increment', amount: diff, timestamp: Date.now() };
    } else {
        chestsDB.lastEvent = { type: 'set', amount: diff, timestamp: Date.now() };
    }

    saveChests();
    return chestsDB.lastEvent.type === 'milestone';
}

// Batches rapid + / - keystrokes over 1 second so chat gets one clean confirmation message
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

        const prob = ((1 - Math.pow(1 - (1 / chestsDB.odds), chestsDB.count)) * 100).toFixed(4);
        const mText = milestoneFlag ? ` 🎉 MILESTONE REACHED!` : '';
        const statusMsg = finalDelta > 0
            ? `🧰 +${finalDelta} Chest${finalDelta > 1 ? 's' : ''} opened! Total: ${chestsDB.count.toLocaleString()} (Today: ${chestsDB.dailyChests.toLocaleString()}) | 🍀 Luck: ${prob}%${mText}`
            : `🧰 -${Math.abs(finalDelta)} Chest${Math.abs(finalDelta) > 1 ? 's' : ''} removed. Total: ${chestsDB.count.toLocaleString()} (Today: ${chestsDB.dailyChests.toLocaleString()})`;

        // If Quiet Mode is ON, post ONLY to Discord #twitch-logs (zero Twitch chat spam)
        if (chestsDB.quietMode) {
            logTwitchAction(statusMsg);
            return;
        }

        // If Quiet Mode is OFF, post to Twitch chat (which also logs to Discord)
        if (twitchChatClient && cachedBroadcasterProfile.login) {
            twitchChatClient.say(`#${cachedBroadcasterProfile.login}`, statusMsg).catch(() => {});
        }
    }, 1000);
}

// 15-Second Viewer Poll Engine
let lastChestPollEnd = 0;
let chatFallbackVotes = { yes: new Set(), no: new Set() };

async function startViewerChestPoll(channel, proposerDisplayName, proposedAmount) {
    if (chestsDB.activePoll) return;
    const amount = Math.min(5, Math.max(1, parseInt(proposedAmount, 10) || 1));
    const proposerKey = proposerDisplayName.toLowerCase();

    chestsDB.activePoll = {
        proposer: proposerDisplayName,
        amount: amount,
        endsAt: Date.now() + 15000
    };
    chatFallbackVotes = { yes: new Set([proposerKey]), no: new Set() };
    saveChests();

    const headers = {
        'Client-ID': process.env.TWITCH_CLIENT_ID,
        'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}`,
        'Content-Type': 'application/json'
    };

    let pollId = null;
    try {
        const res = await axios.post('https://api.twitch.tv/helix/polls', {
            broadcaster_id: process.env.TWITCH_BROADCASTER_ID,
            title: `🧰 Add +${amount} chest${amount > 1 ? 's' : ''}? (Spotted by @${proposerDisplayName})`,
            choices: [
                { title: `Yes (+${amount})` },
                { title: 'No (Missed/Fake)' }
            ],
            duration: 15
        }, { headers });
        pollId = res.data?.data?.[0]?.id || null;
        twitchChatClient.say(
            channel,
            `🗳️ @${proposerDisplayName} spotted +${amount} chest${amount > 1 ? 's' : ''}! Vote in the 15s Twitch Poll (or type !yes / !no) to add to the counter!`
        ).catch(() => {});
    } catch (err) {
        // Fallback if Helix Poll API is unavailable or on cooldown
        twitchChatClient.say(
            channel,
            `🗳️ [CHEST POLL] @${proposerDisplayName} spotted +${amount} chest${amount > 1 ? 's' : ''}! Type !yes or !no in chat within 15 seconds to verify!`
        ).catch(() => {});
    }

    setTimeout(async () => {
        let yesVotes = chatFallbackVotes.yes.size;
        let noVotes = chatFallbackVotes.no.size;

        if (pollId) {
            try {
                const checkRes = await axios.get(
                    `https://api.twitch.tv/helix/polls?broadcaster_id=${process.env.TWITCH_BROADCASTER_ID}&id=${pollId}`,
                    { headers }
                );
                const choices = checkRes.data?.data?.[0]?.choices || [];
                yesVotes += (choices[0]?.votes || 0);
                noVotes += (choices[1]?.votes || 0);
            } catch (e) {}
        }

        chestsDB.activePoll = null;
        lastChestPollEnd = Date.now();

        if (yesVotes > noVotes) {
            const hitMilestone = modifyChestCount(chestsDB.count + amount, true, proposerKey);
            const dailyTotal = chestsDB.dailySpotters?.[proposerKey] || amount;
            const lifeTotal = chestsDB.lifetimeSpotters?.[proposerKey] || amount;
            twitchChatClient.say(
                channel,
                `✅ Poll passed (${yesVotes}-${noVotes})! +${amount} Chest${amount > 1 ? 's' : ''} added! Total: ${chestsDB.count.toLocaleString()} (Spotted by @${proposerDisplayName} — Today: ${dailyTotal} | Lifetime: ${lifeTotal})${hitMilestone ? ' 🎉 MILESTONE REACHED!' : ''}`
            ).catch(() => {});
        } else {
            saveChests();
            twitchChatClient.say(
                channel,
                `❌ Poll did not pass (${yesVotes}-${noVotes}). Counter remains at ${chestsDB.count.toLocaleString()}.`
            ).catch(() => {});
        }
    }, 16500);
}

const giveawayBuilders = new Map();
const automessageBuilders = new Map();

// --- HARDCODED ROLE IDs & TOGGLES ---
const ROLE_TWITCH_REGULAR = process.env.ROLE_TWITCH_REGULAR || '1526662142936481943';
const ROLE_SKIPPASS = '1534611119086374952';
const IMMUNE_MOD_ROLES = [process.env.ROLE_MODERATOR, process.env.ROLE_ADMIN, process.env.ROLE_HEADADMIN].filter(Boolean);

let isAutoSyncEnabled = true;
let isStreamLive = false;
let recentChatMessages = 0;
const activeLurkers = new Set(); // Tracks users currently lurking

let cachedBroadcasterProfile = { avatarUrl: null, login: 'pyranpu', displayName: 'pyranpu', currentGame: 'Just Chatting' };
let cachedTwitchRoles = { subs: [], vips: [], mods: [], lastUpdated: null }; 
let twitchChatClient = null;

// --- ERROR CLASSIFICATION ENGINE ---
function explainTwitchError(error) {
    if (!error.response) return `Network Error: ${error.message} (Unable to reach Twitch servers)`;
    const status = error.response.status;
    const detail = error.response.data?.message || error.response.statusText || 'Unknown issue';
    switch (status) {
        case 400: return `[HTTP 400 Bad Request]: The request sent to Twitch was malformed. (${detail})`;
        case 401: return `[HTTP 401 Unauthorized]: Twitch Token expired or revoked. (${detail})\nFix: Ensure TWITCH_CLIENT_SECRET and TWITCH_REFRESH_TOKEN are valid in .env to allow automatic token refresh.`;
        case 403: return `[HTTP 403 Forbidden]: Missing required OAuth scopes on broadcaster token. (${detail})\nFix: Regenerate the token with all required scopes (subscriptions, vips, followers, moderation).`;
        case 404: return `[HTTP 404 Not Found]: The requested channel, schedule segment, or user could not be found. (${detail})`;
        case 429: return `[HTTP 429 Rate Limit]: Exceeded Twitch API rate limits. Slowing down requests. (${detail})`;
        case 500: return `[HTTP 500 Internal Server Error]: Twitch platform internal error. (${detail})`;
        case 503: return `[HTTP 503 Service Unavailable]: Twitch Helix API is temporarily unavailable or undergoing maintenance.`;
        default: return `[HTTP ${status} API Error]: ${detail}`;
    }
}

// --- TWITCH AUTO-REFRESH ENGINE ---
let isRefreshing = false;
let failedQueue = [];

const processQueueReq = (error, token = null) => {
    failedQueue.forEach(prom => { if (error) prom.reject(error); else prom.resolve(token); });
    failedQueue = [];
};

axios.interceptors.response.use(response => response, async error => {
    const originalRequest = error.config;
    if (error.response && error.response.status === 401 && !originalRequest._retry && originalRequest.url.includes('twitch.tv/helix')) {
        if (isRefreshing) {
            return new Promise(function(resolve, reject) { failedQueue.push({ resolve, reject }); })
                .then(token => { originalRequest.headers['Authorization'] = 'Bearer ' + token; return axios(originalRequest); })
                .catch(err => { return Promise.reject(err); });
        }
        originalRequest._retry = true; isRefreshing = true;

        try {
            if (!process.env.TWITCH_REFRESH_TOKEN || !process.env.TWITCH_CLIENT_SECRET) throw new Error("Missing Refresh Token or Client Secret in .env");

            const res = await axios.post('https://id.twitch.tv/oauth2/token', new URLSearchParams({
                client_id: process.env.TWITCH_CLIENT_ID, client_secret: process.env.TWITCH_CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: process.env.TWITCH_REFRESH_TOKEN
            }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });

            const newAccessToken = res.data.access_token; const newRefreshToken = res.data.refresh_token || process.env.TWITCH_REFRESH_TOKEN;
            process.env.TWITCH_BROADCASTER_ACCESS_TOKEN = newAccessToken; process.env.TWITCH_REFRESH_TOKEN = newRefreshToken;

            let envFile = fs.readFileSync('.env', 'utf8');
            if (/^TWITCH_BROADCASTER_ACCESS_TOKEN=.*$/m.test(envFile)) { envFile = envFile.replace(/^TWITCH_BROADCASTER_ACCESS_TOKEN=.*$/m, `TWITCH_BROADCASTER_ACCESS_TOKEN=${newAccessToken}`); } 
            else { envFile += `\nTWITCH_BROADCASTER_ACCESS_TOKEN=${newAccessToken}`; }
            if (/^TWITCH_REFRESH_TOKEN=.*$/m.test(envFile)) { envFile = envFile.replace(/^TWITCH_REFRESH_TOKEN=.*$/m, `TWITCH_REFRESH_TOKEN=${newRefreshToken}`); } 
            else { envFile += `\nTWITCH_REFRESH_TOKEN=${newRefreshToken}`; }
            fs.writeFileSync('.env', envFile);

            console.log("✅ Successfully auto-refreshed Twitch Access Token!");
            await logToDiscord(`🔄 **Token Refreshed:** FrogBot automatically renewed its Twitch Access Token.`);

            processQueueReq(null, newAccessToken); originalRequest.headers['Authorization'] = 'Bearer ' + newAccessToken;
            isRefreshing = false; return axios(originalRequest);
        } catch (refreshErr) {
            processQueueReq(refreshErr, null); isRefreshing = false;
            console.error("Failed to refresh token.");
            await logToDiscord(`❌ **Token Refresh Failed:** FrogBot tried to renew its Twitch token automatically but failed. Check your Dev credentials.`);
            return Promise.reject(refreshErr);
        }
    }
    return Promise.reject(error);
});

// --- WEB SERVER ---
const app = express(); const PORT = 3000;
function sendHtmlResponse(res, title, message, isSuccess, fixMessage = null) {
    const bgLightBlue = '#b3e5f2'; const accentBlue = '#87bdd8'; const frogGreen = '#a8d64d'; const darkPurple = '#424075'; const heartPink = '#f08198';
    const color = isSuccess ? frogGreen : heartPink; const icon = isSuccess ? '🐸' : '💔';
    const swampSvg = encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><rect width="200" height="200" fill="${bgLightBlue}" opacity="0.6"/><path d="M 20 50 Q 40 40 60 50 T 100 50" fill="none" stroke="${accentBlue}" stroke-width="2" stroke-linecap="round" opacity="0.5"/><path d="M 120 150 Q 140 140 160 150 T 200 150" fill="none" stroke="${accentBlue}" stroke-width="2" stroke-linecap="round" opacity="0.4"/><path d="M -20 100 Q 0 90 20 100 T 60 100" fill="none" stroke="${accentBlue}" stroke-width="2" stroke-linecap="round" opacity="0.4"/><circle cx="150" cy="40" r="15" fill="none" stroke="${accentBlue}" stroke-width="2" opacity="0.4"/><circle cx="40" cy="160" r="25" fill="none" stroke="${accentBlue}" stroke-width="2" opacity="0.4"/><g transform="translate(40, 130) rotate(-20)"><path d="M 0 0 L 15 -25 A 30 30 0 1 0 25 -15 Z" fill="${frogGreen}" stroke="${darkPurple}" stroke-width="2.5" stroke-linejoin="round" opacity="0.9"/></g><g transform="translate(160, 60) rotate(45)"><path d="M 0 0 L 10 -15 A 20 20 0 1 0 15 -10 Z" fill="#8fba3f" stroke="${darkPurple}" stroke-width="2" stroke-linejoin="round" opacity="0.8"/></g></svg>`.trim().replace(/\s+/g, ' '));

    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no"><title>${title}</title><style>body { margin: 0; padding: 0; background-color: ${bgLightBlue}; color: ${darkPurple}; font-family: 'Courier New', Courier, monospace; display: flex; justify-content: center; align-items: center; min-height: 100vh; font-weight: bold; overflow-x: hidden; } .swamp-bg { position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background-image: url("data:image/svg+xml,${swampSvg}"); background-size: 200px 200px; z-index: -2; } @media (min-width: 769px) { .swamp-bg { animation: riverFlow 20s linear infinite; will-change: background-position; transform: translateZ(0); } } @keyframes riverFlow { from { background-position: 0 0; } to { background-position: -200px 200px; } } .container { background-color: white; padding: 40px; border: 6px solid ${darkPurple}; border-radius: 16px; box-shadow: 8px 8px 0px ${accentBlue}; text-align: center; max-width: 450px; width: 85%; animation: float 3.5s ease-in-out infinite; margin: 20px; z-index: 10; position: relative; } h1 { color: ${darkPurple}; margin-top: 0; font-size: 28px; text-transform: uppercase; letter-spacing: 2px; text-shadow: 2px 2px 0px ${color}; } p { font-size: 18px; line-height: 1.6; margin-bottom: 0; color: ${darkPurple}; } .icon { font-size: 60px; margin-bottom: 15px; animation: bounce 2s infinite; display: inline-block; } b { color: ${darkPurple}; background-color: ${color}; padding: 2px 6px; border-radius: 4px; border: 2px solid ${darkPurple}; } .fix-box { background-color: #fce4e8; border: 3px dashed ${heartPink}; border-radius: 8px; padding: 15px; margin-top: 25px; text-align: left; } .fix-box h3 { margin-top: 0; margin-bottom: 10px; font-size: 18px; text-shadow: none; }</style></head><body><div class="swamp-bg"></div><div class="container"><div class="icon">${icon}</div><h1>${title}</h1><p>${message}</p>${!isSuccess && fixMessage ? `<div class="fix-box"><h3>🛠️ How to Fix It</h3><p>${fixMessage}</p></div>` : ''}</div></body></html>`;
    res.send(html);
}

app.get('/', (req, res) => sendHtmlResponse(res, 'Bot is Online!', 'FrogBot is successfully running and listening for Twitch connections.', true));

app.get('/auth/discord/callback', async (req, res) => {
    const code = req.query.code;
    if (!code) return sendHtmlResponse(res, 'Missing Code', 'No authorization code was provided.', false);

    try {
        const tokenResponse = await axios.post('https://discord.com/api/oauth2/token', new URLSearchParams({ client_id: process.env.DISCORD_CLIENT_ID, client_secret: process.env.DISCORD_CLIENT_SECRET, grant_type: 'authorization_code', code: code, redirect_uri: process.env.DISCORD_OAUTH_REDIRECT }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
        const accessToken = tokenResponse.data.access_token;
        const userResponse = await axios.get('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${accessToken}` } });
        const discordId = userResponse.data.id;
        const connectionsResponse = await axios.get('https://discord.com/api/users/@me/connections', { headers: { Authorization: `Bearer ${accessToken}` } });
        const twitchConnection = connectionsResponse.data.find(c => c.type === 'twitch');
        
        if (!twitchConnection) {
            await logToDiscord(`⚠️ **Link Attempt:** <@${discordId}> tried to link their account, but no Twitch connection was found on their Discord profile.`);
            return sendHtmlResponse(res, 'No Twitch Linked', 'We could not find a Twitch account connected to your Discord profile.', false, 'Go to your personal Discord <b>User Settings</b> (the gear icon) ➡️ <b>Connections</b> ➡️ click the Twitch logo and log in. Once connected, click the <b>Sync Roles</b> button again!');
        }

        userMappings[discordId] = twitchConnection.id; saveDB();
        await logToDiscord(`🔗 **New Link:** <@${discordId}> linked their Discord to Twitch account ID: \`${twitchConnection.id}\``);
        sendHtmlResponse(res, 'Successfully Linked!', 'Your Twitch account has been connected to the bot. You can safely close this page and click the <b>Sync Roles</b> button in the server!', true);
    } catch (error) {
        console.error("OAuth Error:", error.response ? error.response.data : error);
        sendHtmlResponse(res, 'Linking Error', 'An error occurred communicating with Discord or Twitch.', false, 'Please wait a few minutes and try clicking the <b>Sync Roles</b> button again. If the issue persists, contact a Moderator.');
    }
});

app.get('/test/success', (req, res) => sendHtmlResponse(res, 'Successfully Linked!', 'Your Twitch account has been connected to the bot. You can safely close this page and click the <b>Sync Roles</b> button in the server!', true));
app.get('/test/failure', (req, res) => sendHtmlResponse(res, 'No Twitch Linked', 'We could not find a Twitch account connected to your Discord profile.', false, 'Go to your personal Discord <b>User Settings</b> ➡️ <b>Connections</b> ➡️ click the Twitch logo and log in. Once connected, click the <b>Sync Roles</b> button again!'));

app.use(express.json());

// Allow local chest_obs.html file in OBS to read live chest state directly
app.use('/api/chests', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') return res.sendStatus(200);
    next();
});

// 1. Live State Poller for OBS Overlay
app.get('/api/chests', (req, res) => {
    checkDailyChestReset();
    res.json(chestsDB);
});

// 2. Webhook for Keyboard + / - Hotkeys
app.post('/api/chests/action', (req, res) => {
    const { action, value } = req.body || {};
    const amt = Math.max(1, parseInt(value, 10) || 1);

    if (action === 'add') {
        const hitMilestone = modifyChestCount(chestsDB.count + amt, true);
        queueHotkeyChatConfirmation(amt, hitMilestone);
    } else if (action === 'remove') {
        if (chestsDB.count > 0) {
            const actualRemoved = Math.min(chestsDB.count, amt);
            modifyChestCount(chestsDB.count - actualRemoved, false);
            queueHotkeyChatConfirmation(-actualRemoved, false);
        }
    }
    res.json({ success: true, count: chestsDB.count, dailyChests: chestsDB.dailyChests });
});

// 1-Click Twitch Broadcaster Token Upgrader (Adds Native Twitch Polls Scope)
app.get('/auth/twitch', (req, res) => {
    const redirectUri = 'https://frogbot0.work.gd/auth/twitch/callback';
    const scopes = [
        'moderator:read:followers',
        'channel:read:subscriptions',
        'channel:read:vips',
        'moderation:read',
        'channel:manage:polls' // <-- Required for Native Twitch Polls
    ].join(' ');

    const authUrl = `https://id.twitch.tv/oauth2/authorize?client_id=${process.env.TWITCH_CLIENT_ID}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=${encodeURIComponent(scopes)}`;
    res.redirect(authUrl);
});

app.get('/auth/twitch/callback', async (req, res) => {
    const code = req.query.code;
    if (!code) return sendHtmlResponse(res, 'Missing Code', 'No Twitch authorization code provided.', false);

    try {
        const tokenRes = await axios.post('https://id.twitch.tv/oauth2/token', new URLSearchParams({
            client_id: process.env.TWITCH_CLIENT_ID,
            client_secret: process.env.TWITCH_CLIENT_SECRET,
            code: code,
            grant_type: 'authorization_code',
            redirect_uri: 'https://frogbot0.work.gd/auth/twitch/callback'
        }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });

        const newAccess = tokenRes.data.access_token;
        const newRefresh = tokenRes.data.refresh_token || process.env.TWITCH_REFRESH_TOKEN;

        process.env.TWITCH_BROADCASTER_ACCESS_TOKEN = newAccess;
        process.env.TWITCH_REFRESH_TOKEN = newRefresh;

        let envFile = fs.readFileSync('.env', 'utf8');
        envFile = envFile.replace(/^TWITCH_BROADCASTER_ACCESS_TOKEN=.*$/m, `TWITCH_BROADCASTER_ACCESS_TOKEN=${newAccess}`);
        envFile = envFile.replace(/^TWITCH_REFRESH_TOKEN=.*$/m, `TWITCH_REFRESH_TOKEN=${newRefresh}`);
        fs.writeFileSync('.env', envFile);

        sendHtmlResponse(res, 'Twitch Polls Enabled!', 'Your Broadcaster Token now has the <b>channel:manage:polls</b> scope and has been saved to .env!', true);
    } catch (e) {
        console.error('Twitch OAuth Error:', e.response?.data || e.message);
        sendHtmlResponse(res, 'Twitch Auth Error', 'Could not exchange code. Make sure https://frogbot0.work.gd/auth/twitch/callback is added to your OAuth Redirect URLs in the Twitch Developer Console.', false);
    }
});

app.listen(PORT, () => console.log(`🌍 Web server running on port ${PORT}`));

// --- DISCORD BOT SETUP ---
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildPresences] });

async function logToDiscord(message, files = [], specificChannelId = null) {
    try {
        const channelToUse = specificChannelId || process.env.CHANNEL_LOGS;
        if (!channelToUse) return;
        const logChannel = await client.channels.fetch(channelToUse);
        if (logChannel) {
            const unixTimestamp = Math.floor(Date.now() / 1000);
            await logChannel.send({ content: `**[<t:${unixTimestamp}:t>]** ${message}`, files: files });
        }
    } catch (error) {}
}

async function logTwitchAction(actionMsg) {
    try {
        if (!process.env.CHANNEL_TWITCH_LOGS) return;
        const channel = await client.channels.fetch(process.env.CHANNEL_TWITCH_LOGS).catch(()=>null);
        if (channel) await channel.send(`🟣 **Twitch Log:** ${actionMsg}`);
    } catch (e) {}
}

async function closeTicket(channel, triggerUser) {
    await channel.send({ content: 'Generating transcript and permanently preserving evidence images...\n*(This channel will close in a few seconds)*' });
    try {
        let allMessages = []; let lastId;
        for (let i = 0; i < 5; i++) {
            const options = { limit: 100 }; if (lastId) options.before = lastId;
            const msgs = await channel.messages.fetch(options).catch(() => null);
            if (!msgs || msgs.size === 0) break;
            allMessages.push(...msgs.values()); lastId = msgs.last().id;
            if (msgs.size < 100) break;
        }

        const transcriptArr = []; const allAttachments = [];
        allMessages.reverse().forEach(m => {
            const embeds = m.embeds.length > 0 ? ` [Embed]` : '';
            let attachmentText = '';
            if (m.attachments.size > 0) {
                attachmentText = ` [${m.attachments.size} Attachment(s) Saved]`;
                m.attachments.forEach(a => allAttachments.push({ url: a.url, name: a.name }));
            }
            transcriptArr.push(`[${new Date(m.createdTimestamp).toLocaleString()}] ${m.author.tag}: ${m.content}${embeds}${attachmentText}`);
        });

        const attachment = new AttachmentBuilder(Buffer.from(transcriptArr.join('\n'), 'utf-8'), { name: `${channel.name}-transcript.txt` });
        
        const openerId = channel.permissionOverwrites.cache.find(pw => pw.type === 1 && pw.id !== client.user.id)?.id;
        if (openerId) {
            const opener = await client.users.fetch(openerId).catch(() => null);
            if (opener) await opener.send({ content: `🎫 **Ticket Closed:** Your support ticket \`${channel.name}\` has been closed. Here is a copy of your transcript and evidence for your records!`, files: [attachment] }).catch(()=>{});
        }

        const targetLogChannelId = process.env.CHANNEL_TICKET_LOGS || process.env.CHANNEL_LOGS;
        if (targetLogChannelId) {
            const logChannel = await client.channels.fetch(targetLogChannelId).catch(() => null);
            if (logChannel) {
                await logChannel.send({ content: `🔒 **Ticket Closed:** \`${channel.name}\` was closed by <@${triggerUser.id}>.\nAttached is the full text transcript.`, files: [attachment] });
                if (allAttachments.length > 0) {
                    await logChannel.send({ content: `📁 **Preserved Evidence for \`${channel.name}\`:**` });
                    for (let i = 0; i < allAttachments.length; i += 10) {
                        const chunk = allAttachments.slice(i, i + 10);
                        const filesToUpload = chunk.map(a => new AttachmentBuilder(a.url, { name: a.name }));
                        try { await logChannel.send({ files: filesToUpload }); } catch (err) { await logChannel.send({ content: `⚠️ *Could not preserve some files in this chunk.*` }); }
                    }
                }
            }
        }
    } catch (e) {}
    setTimeout(() => { channel.delete().catch(() => {}); }, 5000);
}

function processCrossPlatformAutoResponses(messageText, username, isTwitch = false, replyFunc) {
    if (messageText.startsWith('!') || messageText.startsWith('-')) return; 
    const msgLower = messageText.toLowerCase();
    
    for (const [trigger, data] of Object.entries(autoResponsesDB)) {
        const triggerLower = trigger.toLowerCase();
        let isMatch = false;
        
        if (data.exact) {
            if (msgLower === triggerLower) isMatch = true;
        } else {
            const regex = new RegExp(`\\b${triggerLower}\\b`, 'i');
            if (regex.test(msgLower)) isMatch = true;
        }

        if (isMatch) {
            if (Date.now() - (data.lastUsed || 0) > 15000) {
                data.lastUsed = Date.now(); saveAutoResponses();
                let replyStr = data.response.replace(/{user}/gi, isTwitch ? `@${username}` : `<@${username}>`);
                replyFunc(replyStr);
                return; 
            }
        }
    }
}

function buildQueueSettingsPayload() {
    const waitTime = queueDB.waitTimePerPerson || 5;
    const pendingCount = Object.values(borrowsDB.items).filter(i => i.status !== 'returned').length;
    const currentMode = queueDB.lobbyMode ? '🎮 Lobby Mode' : (queueDB.randomMode ? '🎲 Random Mode' : '⏱️ Position Mode');

    const embed = new EmbedBuilder().setColor('#a8d64d').setTitle('🛠️ Twitch Queue, Lobby & Match Settings').addFields(
        { name: 'Queue Status', value: queueDB.isOpen ? '🟢 OPEN' : '🔴 CLOSED', inline: true },
        { name: 'Active Mode', value: currentMode, inline: true },
        { name: 'Priority Toggle (!prio)', value: queueDB.priorityMode ? '🟢 ON (Pos + Lobby Tickets)' : '🔴 OFF', inline: true },
        { name: 'Item Warnings (!q warn)', value: queueDB.itemWarn ? '🟢 ON' : '🔴 OFF', inline: true },
        { name: 'Record Items (!q track)', value: queueDB.trackItems ? '🟢 ON' : '🔴 OFF', inline: true },
        { name: 'Smart Match (!q smart)', value: queueDB.smartMatch ? '🟢 ON (Option 1)' : '🔴 OFF', inline: true },
        { name: 'Wait Time Per Person', value: `⏱️ ${waitTime} Minutes`, inline: true },
        { name: 'Users Waiting', value: `${queueDB.list.length} people`, inline: true },
        { name: 'Active Tracker Items', value: `${pendingCount} items`, inline: true },
        { name: 'Whisper: On Join', value: queueDB.joinMsg ? '✅ Set' : '❌ Not Set', inline: true },
        { name: 'Whisper: Chosen', value: queueDB.whisperMsg ? '✅ Set' : '❌ Not Set', inline: true },
        { name: 'Whisper: Next Up / Reject', value: `${queueDB.nextUpMsg ? '✅' : '❌'} / ${queueDB.rejectMsg ? '✅' : '❌'}`, inline: true }
    ).setTimestamp();
    
    const row1 = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_q_toggle_open').setLabel(queueDB.isOpen ? 'Close Queue' : 'Open Queue').setStyle(queueDB.isOpen ? ButtonStyle.Danger : ButtonStyle.Success).setEmoji('🚪'),
        new ButtonBuilder().setCustomId('btn_q_toggle_prio').setLabel(`Priority: ${queueDB.priorityMode ? 'ON' : 'OFF'}`).setStyle(queueDB.priorityMode ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji('⭐'),
        new ButtonBuilder().setCustomId('btn_q_toggle_random').setLabel(`Random: ${queueDB.randomMode ? 'ON' : 'OFF'}`).setStyle(queueDB.randomMode ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji('🎲'),
        new ButtonBuilder().setCustomId('btn_q_toggle_lobby').setLabel(`Lobby: ${queueDB.lobbyMode ? 'ON' : 'OFF'}`).setStyle(queueDB.lobbyMode ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji('🎮')
    );

    const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_q_toggle_warn').setLabel(`Item Warns: ${queueDB.itemWarn ? 'ON' : 'OFF'}`).setStyle(queueDB.itemWarn ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji('⚠️'),
        new ButtonBuilder().setCustomId('btn_q_toggle_track').setLabel(`Track Items: ${queueDB.trackItems ? 'ON' : 'OFF'}`).setStyle(queueDB.trackItems ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji('📋'),
        new ButtonBuilder().setCustomId('btn_q_toggle_smart').setLabel(`Smart Match: ${queueDB.smartMatch ? 'ON' : 'OFF'}`).setStyle(queueDB.smartMatch ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji('🧠'),
        new ButtonBuilder().setCustomId('btn_q_edit_wait').setLabel('Wait Time').setStyle(ButtonStyle.Primary).setEmoji('⏱️'),
        new ButtonBuilder().setCustomId('btn_q_edit_msgs').setLabel('Whispers').setStyle(ButtonStyle.Primary).setEmoji('✉️')
    );

    return { embeds: [embed], components: [row1, row2] };
}
const commands = [
    new SlashCommandBuilder().setName('link').setDescription('Get the link to connect your Twitch account to the bot.'),
    new SlashCommandBuilder().setName('sync-roles').setDescription('Update your server roles based on your Twitch status.'),
    new SlashCommandBuilder().setName('streaminfo').setDescription('Check the current live status and stats of the stream.'),
    new SlashCommandBuilder().setName('profile').setDescription('View a user\'s Frog Pond Museum and stats.')
        .addUserOption(opt => opt.setName('user').setDescription('The user to look up (defaults to you)').setRequired(false))
        .addBooleanOption(opt => opt.setName('share').setDescription('Share this profile publicly in chat? (defaults to false)').setRequired(false)),
    new SlashCommandBuilder().setName('daily').setDescription('Search the pond for your daily Frog Coins!'),
    new SlashCommandBuilder().setName('buy-badge').setDescription('Buy a missed Event Badge from the config shop!'),
    new SlashCommandBuilder().setName('profile-color').setDescription('Customize your profile card color! (VIP/Subscriber Only)')
        .addStringOption(opt => opt.setName('hex').setDescription('Hex color code (e.g., #ff0000)').setRequired(true)),
    new SlashCommandBuilder().setName('leaderboard').setDescription('View the Frog Pond leaderboards.')
        .addStringOption(opt => opt.setName('category').setDescription('Category').setRequired(true).addChoices({name:'Chat Messages', value:'messages'}, {name:'Emotes Spammed', value:'emotes'}, {name:'Frog Coins', value:'coins'}, {name:'Giveaway Wins', value:'wins'})),
    new SlashCommandBuilder().setName('ticket-add-user').setDescription('Ticket: Add a user to view and chat in the current ticket.')
        .addUserOption(opt => opt.setName('user').setDescription('The user to add').setRequired(true)),
    new SlashCommandBuilder().setName('ticket-close').setDescription('Ticket: Permanently close a ticket and save the transcript.')
        .addChannelOption(opt => opt.setName('channel').setDescription('Specific ticket channel to close').addChannelTypes(ChannelType.GuildText).setRequired(false)),
    
    new SlashCommandBuilder().setName('admin-award-badge').setDescription('Admin: Manually award a special badge to a user.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addUserOption(opt => opt.setName('user').setDescription('Target User').setRequired(true)).addStringOption(opt => opt.setName('badge_key').setDescription('Exact Badge Key from config').setRequired(true)),
    new SlashCommandBuilder().setName('admin-add-stats').setDescription('Admin: Manually add bits or gift subs to a user.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addUserOption(opt => opt.setName('user').setDescription('The user to modify').setRequired(true))
        .addIntegerOption(opt => opt.setName('bits').setDescription('Amount of bits to add').setRequired(false))
        .addIntegerOption(opt => opt.setName('gifts').setDescription('Amount of gifted subs to add').setRequired(false)),
    new SlashCommandBuilder().setName('admin-recalc-giveaways').setDescription('Admin: Retroactively recalculate all user giveaway entries & wins.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('admin-link-user').setDescription('Admin: Manually link a user to a Twitch account.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addUserOption(opt => opt.setName('user').setDescription('The user').setRequired(true)).addStringOption(opt => opt.setName('twitch_name').setDescription('Exact Twitch username').setRequired(true)),
    new SlashCommandBuilder().setName('admin-sync-user').setDescription('Admin: Force sync roles for a specific user.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addUserOption(opt => opt.setName('user').setDescription('The user').setRequired(true)),
    new SlashCommandBuilder().setName('admin-chat-reconnect').setDescription('Admin: Force the bot to reconnect to Twitch Chat.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('admin-queue-settings').setDescription('Admin: View the current Twitch Queue and Bot settings.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('sync-schedule').setDescription('Admin: Manually pull the Twitch schedule.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('sync-auto-toggle').setDescription('Admin: Enable or disable the background schedule auto-sync.')
        .addBooleanOption(opt => opt.setName('enabled').setDescription('Turn auto-sync on or off').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('sync-full-schedule').setDescription('Admin: Wipe and freshly sync the Twitch schedule.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('sync-all-nicknames').setDescription('Admin: Mass sync all linked users to their Twitch nicknames.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('spawn-sync-menu').setDescription('Admin: Spawn the role sync button menu.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator).addChannelOption(opt => opt.setName('channel').setDescription('Channel').addChannelTypes(ChannelType.GuildText).setRequired(false)),
    new SlashCommandBuilder().setName('spawn-ticket-menu').setDescription('Admin: Spawn the ticket support menu.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator).addChannelOption(opt => opt.setName('channel').setDescription('Channel').addChannelTypes(ChannelType.GuildText).setRequired(false)),
    new SlashCommandBuilder().setName('preview-landing').setDescription('Admin: Get links to preview the success and failure web pages.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('preview-streaminfo').setDescription('Admin: Preview the live and offline stream info embeds.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('preview-announcement').setDescription('Admin: Preview the Go-Live announcement (live and offline states).').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('giveaway-start').setDescription('Admin: Launch the Giveaway Builder.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('giveaway-reroll').setDescription('Admin: Reroll a specific giveaway.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addStringOption(opt => opt.setName('message_id').setDescription('Target message ID').setRequired(true)).addIntegerOption(opt => opt.setName('amount').setDescription('Number of winners to reroll').setRequired(false)),
    new SlashCommandBuilder().setName('manual-twitch-role').setDescription('Admin: Override Twitch roles.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(sub => sub.setName('assign').setDescription('Assign a manual Twitch role override.').addUserOption(opt => opt.setName('user').setDescription('User').setRequired(true)).addStringOption(opt => opt.setName('role').setDescription('Role').setRequired(true).addChoices({name: 'Follower', value: 'ROLE_FOLLOWER'}, {name: 'Subscriber', value: 'ROLE_SUBSCRIBER'}, {name: 'VIP', value: 'ROLE_VIP'}, {name: 'Moderator', value: 'ROLE_MODERATOR'}, {name: 'Twitch Regular', value: 'ROLE_TWITCH_REGULAR'})))
        .addSubcommand(sub => sub.setName('remove').setDescription('Remove manual Twitch role overrides.').addUserOption(opt => opt.setName('user').setDescription('User').setRequired(true))),
    new SlashCommandBuilder().setName('custom-command').setDescription('Admin: Manage cross-platform text commands.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(sub => sub.setName('create').setDescription('Create a custom command.').addStringOption(opt => opt.setName('trigger').setDescription('Trigger (e.g., !test)').setRequired(true)).addStringOption(opt => opt.setName('response').setDescription('Reply (use {user} to ping)').setRequired(true)))
        .addSubcommand(sub => sub.setName('delete').setDescription('Delete a custom command.').addStringOption(opt => opt.setName('trigger').setDescription('The trigger to delete').setRequired(true)))
        .addSubcommand(sub => sub.setName('list').setDescription('List all custom commands.')),
    new SlashCommandBuilder().setName('auto-responder').setDescription('Admin: Manage smart frog text triggers.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(sub => sub.setName('add').setDescription('Add an auto-response trigger.').addStringOption(opt => opt.setName('trigger').setDescription('Word to listen for').setRequired(true)).addStringOption(opt => opt.setName('response').setDescription('Bot reply').setRequired(true)).addBooleanOption(opt => opt.setName('exact_match').setDescription('Exact word match?').setRequired(false)))
        .addSubcommand(sub => sub.setName('delete').setDescription('Delete an auto-response trigger.').addStringOption(opt => opt.setName('trigger').setDescription('Trigger to delete').setRequired(true)))
        .addSubcommand(sub => sub.setName('list').setDescription('List all auto-response triggers.')),
    new SlashCommandBuilder().setName('automessage').setDescription('Admin: Manage repeating embeds.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(sub => sub.setName('create').setDescription('Launch Automessage Builder.'))
        .addSubcommand(sub => sub.setName('delete').setDescription('Delete an automessage.').addStringOption(opt => opt.setName('name').setDescription('Name').setRequired(true)))
        .addSubcommand(sub => sub.setName('list').setDescription('List active automessages.')),
    new SlashCommandBuilder().setName('quote').setDescription('Admin: Manage unified quotes.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(sub => sub.setName('add').setDescription('Add a quote.').addStringOption(opt => opt.setName('text').setDescription('Text').setRequired(true)).addStringOption(opt => opt.setName('who').setDescription('Who said it').setRequired(true)))
        .addSubcommand(sub => sub.setName('delete').setDescription('Delete quote by ID.').addIntegerOption(opt => opt.setName('id').setDescription('ID').setRequired(true)))
        .addSubcommand(sub => sub.setName('list').setDescription('List all quotes.')),
    new SlashCommandBuilder().setName('twitch-timer').setDescription('Admin: Manage Twitch chat rotation timers.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(sub => sub.setName('add-global').setDescription('Add a timer to global rotation.').addStringOption(opt => opt.setName('message').setDescription('Message').setRequired(true)))
        .addSubcommand(sub => sub.setName('add-independent').setDescription('Add an independent timer.').addStringOption(opt => opt.setName('message').setDescription('Message').setRequired(true)).addIntegerOption(opt => opt.setName('interval').setDescription('Interval in mins').setRequired(true)))
        .addSubcommand(sub => sub.setName('delete').setDescription('Delete a timer.').addStringOption(opt => opt.setName('type').setDescription('Timer type').setRequired(true).addChoices({name: 'Global', value: 'global'}, {name: 'Independent', value: 'independent'})).addIntegerOption(opt => opt.setName('index').setDescription('List index (1-based)').setRequired(true)))
        .addSubcommand(sub => sub.setName('list').setDescription('List all Twitch timers.'))
].map(command => command.toJSON());

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

client.once('clientReady', async () => {
    console.log(`🤖 Logged in as ${client.user.tag}!`);
    await logToDiscord(`🟢 **Bot Online:** Logged in and running.`);
    try {
        await rest.put(Routes.applicationCommands(process.env.DISCORD_CLIENT_ID), { body: [] });
        await rest.put(Routes.applicationGuildCommands(process.env.DISCORD_CLIENT_ID, process.env.DISCORD_GUILD_ID), { body: commands });
        runBackgroundTasks();
    } catch (error) { console.error(error); }
});

let isInitializingChat = false;
const processedTwitchMsgIds = new Set();

async function fetchBroadcasterProfile() {
    try {
        const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
        const res = await axios.get(`https://api.twitch.tv/helix/users?id=${process.env.TWITCH_BROADCASTER_ID}`, { headers });
        if (res.data.data.length > 0) {
            cachedBroadcasterProfile.avatarUrl = res.data.data[0].profile_image_url;
            cachedBroadcasterProfile.login = res.data.data[0].login;
            cachedBroadcasterProfile.displayName = res.data.data[0].display_name;
        }
        const chRes = await axios.get(`https://api.twitch.tv/helix/channels?broadcaster_id=${process.env.TWITCH_BROADCASTER_ID}`, { headers });
        if (chRes.data.data.length > 0) cachedBroadcasterProfile.currentGame = chRes.data.data[0].game_name || 'Just Chatting';

        if (!twitchChatClient && !isInitializingChat && process.env.TWITCH_BOT_USERNAME && process.env.TWITCH_BOT_CHAT_TOKEN) {
            isInitializingChat = true;
            let chatToken = process.env.TWITCH_BOT_CHAT_TOKEN;
            if (!chatToken.startsWith('oauth:')) chatToken = `oauth:${chatToken}`;

            twitchChatClient = new tmi.Client({
                options: { debug: false },
                connection: { reconnect: true, secure: true },
                identity: { username: process.env.TWITCH_BOT_USERNAME, password: chatToken },
                channels: [ cachedBroadcasterProfile.login ]
            });
            
            // --- Discord Chat Mirroring ---
            const originalSay = twitchChatClient.say.bind(twitchChatClient);
            twitchChatClient.say = function(chan, msg) {
                logTwitchAction(`🤖 **Bot:** ${msg}`);
                return originalSay(chan, msg);
            };

            twitchChatClient.connect().catch(e => {
                const errStr = typeof e === 'string' ? e : (e.message || 'Unknown Error');
                console.error("Twitch Chat Initial Connect Error:", errStr);
                logToDiscord(`⚠️ **Twitch Chat Connect Error:** Failed to establish connection to Twitch Chat. Reason: \`${errStr}\``);
            });
            
            // --- UNIFIED DONATION, SUB & BITS STATS HANDLER ---
            const ensureUserStats = (uid, uname) => {
                if (!chatStatsDB[uid]) {
                    chatStatsDB[uid] = { username: uname ? uname.toLowerCase() : '', messages: 0, emotesUsed: 0, badges: {}, historicalBadges: {}, bits: 0, gifts: 0 };
                } else if (uname) {
                    chatStatsDB[uid].username = uname.toLowerCase();
                }
                if (!chatStatsDB[uid].historicalBadges) chatStatsDB[uid].historicalBadges = {};
                return chatStatsDB[uid];
            };

            const syncBadgesAndFloors = (statsObj, badges) => {
                if (!badges) return;
                statsObj.badges = badges;
                const permKeys = ['bits-leader', 'hype-train', 'founder', 'sub-gifter', 'subscriber', 'bits'];
                for (const pk of permKeys) {
                    if (badges[pk]) statsObj.historicalBadges[pk] = badges[pk];
                }
                if (badges['sub-gifter']) {
                    const badgeGifts = parseInt(badges['sub-gifter']) || 0;
                    if (badgeGifts > (statsObj.gifts || 0)) statsObj.gifts = badgeGifts;
                }
                if (badges['bits']) {
                    const badgeBits = parseInt(badges['bits']) || 0;
                    if (badgeBits > (statsObj.bits || 0)) statsObj.bits = badgeBits;
                }
            };

            const handleDonationEvent = (username, reason, tags = {}, { bitsAdded = 0, giftsAdded = 0 } = {}) => {
                if (!username) return;
                const userLower = username.toLowerCase();
                const donorId = tags['user-id'] || Object.keys(chatStatsDB).find(id => chatStatsDB[id].username === userLower);

                // 1. Update chatStatsDB immediately
                if (donorId) {
                    const stats = ensureUserStats(donorId, userLower);
                    syncBadgesAndFloors(stats, tags.badges);

                    if (bitsAdded > 0) stats.bits = (stats.bits || 0) + bitsAdded;
                    if (giftsAdded > 0) {
                        stats.gifts = (stats.gifts || 0) + giftsAdded;
                        const twitchLifetimeGifts = parseInt(tags['msg-param-sender-count']) || 0;
                        if (twitchLifetimeGifts > stats.gifts) stats.gifts = twitchLifetimeGifts;
                    }
                    saveChatStats();
                }

                // 2. Apply Queue Priority Boost
                const idx = queueDB.list.findIndex(u => u.username.toLowerCase() === userLower);
                if (idx !== -1) {
                    queueDB.list[idx].isDonator = true;
                    queueDB.list[idx].score = 6;
                    sortQueue();
                    let msg = `🚀 🐸 Thank you for ${reason}, @${username}! You have been boosted to the top of the queue!`;
                    if (queueDB.itemWarn && (!queueDB.list[idx].items || queueDB.list[idx].items.length === 0)) {
                        msg += ` ⚠️ Please type !join [item] to choose the item(s) you want to claim!`;
                    }
                    twitchChatClient.say(`#${cachedBroadcasterProfile.login}`, msg).catch(()=>{});
                } else {
                    donatorBoostsDB[userLower] = Date.now() + (30 * 60 * 1000);
                    saveDonatorBoosts();
                    const itemHint = queueDB.itemWarn ? ' (max 2 items)' : '';
                    const msg = `💬 Thank you for ${reason}, @${username}! You have 30 minutes to !join${itemHint} for an automatic queue boost! 🚀`;
                    twitchChatClient.say(`#${cachedBroadcasterProfile.login}`, msg).catch(()=>{});
                }
            };

            twitchChatClient.on('subscription', (channel, username, method, message, tags) => { handleDonationEvent(username, 'subscribing', tags); });
            twitchChatClient.on('resub', (channel, username, months, message, tags, methods) => { handleDonationEvent(username, 'resubscribing', tags); });
            twitchChatClient.on('subgift', (channel, username, streakMonths, recipient, methods, tags) => { handleDonationEvent(username, 'gifting a sub', tags, { giftsAdded: 1 }); });
            twitchChatClient.on('anonsubgift', (channel, streakMonths, recipient, methods, tags) => {
                if (tags && tags['user-id']) handleDonationEvent(tags.username || 'Anonymous', 'gifting a sub', tags, { giftsAdded: 1 });
            });
            
            twitchChatClient.on('message', async (channel, tags, message, self) => {
                if (self) return;

                // --- PREVENT DUPLICATE SOCKET TRIGGERS ---
                if (tags && tags.id) {
                    if (processedTwitchMsgIds.has(tags.id)) return;
                    processedTwitchMsgIds.add(tags.id);
                    if (processedTwitchMsgIds.size > 500) {
                        const oldestId = processedTwitchMsgIds.values().next().value;
                        processedTwitchMsgIds.delete(oldestId);
                    }
                }
                recentChatMessages++;
                
                const chatUsername = tags.username.toLowerCase();
                const userId = tags['user-id'];

                // --- CROSS-PLATFORM MODERATOR CHECK ---
                let isMod = tags.badges?.broadcaster || tags.badges?.moderator;
                if (!isMod && userId) {
                    const discordId = Object.keys(userMappings).find(key => userMappings[key] === userId);
                    if (discordId) {
                        try {
                            const guild = await client.guilds.fetch(process.env.DISCORD_GUILD_ID).catch(()=>null);
                            if (guild) {
                                const member = await guild.members.fetch(discordId).catch(()=>null);
                                if (member && (
                                    member.permissions.has(PermissionFlagsBits.Administrator) ||
                                    IMMUNE_MOD_ROLES.some(r => member.roles.cache.has(r)) ||
                                    member.roles.cache.some(r => r.name.toLowerCase().includes('frogerator') || r.name.toLowerCase().includes('admin'))
                                )) {
                                    isMod = true;
                                }
                            }
                        } catch(e) {}
                    }
                }

                // --- QUEUE AFK TRACKER ---
                const queueUser = queueDB.list.find(u => u.username.toLowerCase() === chatUsername);
                if (queueUser) {
                    if (!queueUser.lastActive || Date.now() - queueUser.lastActive > 60000) {
                        queueUser.lastActive = Date.now();
                        saveQueue();
                    }
                }
                
                // --- STREAMELEMENTS FOLLOWER INTERCEPTOR ---
                if (chatUsername === 'streamelements' && message.includes('Thank you for following')) {
                    const match = message.match(/Thank you for following (\w+)/i);
                    if (match) {
                        const newFollower = match[1].toLowerCase();
                        const qUser = queueDB.list.find(u => u.username.toLowerCase() === newFollower);
                        if (qUser && !queueDB.randomMode && !queueDB.lobbyMode && qUser.score < 2) {
                            const oldIndex = queueDB.list.indexOf(qUser);
                            qUser.score = 2;
                            sortQueue();
                            saveQueue();
                            const newIndex = queueDB.list.indexOf(qUser);
                            if (newIndex < oldIndex) {
                                const positionsJumped = oldIndex - newIndex;
                                const waitTimeImproved = positionsJumped * (queueDB.waitTimePerPerson || 5);
                                const msg = `🎉 @${newFollower}, thank you for following! Your priority jump moved you from #${oldIndex + 1} to #${newIndex + 1} in the queue, improving your wait time by ${waitTimeImproved} minutes!`;
                                twitchChatClient.say(channel, msg).catch(()=>{});
                            }
                        }
                    }
                    return;
                }

                if (userId) {
                    const stats = ensureUserStats(userId, chatUsername);
                    const firstWord = message.trim().toLowerCase().split(' ')[0];
                    const ignoredCommands = ['!fih', '!fish', '!f', '!cast'];
                    if (!ignoredCommands.includes(firstWord)) {
                        stats.messages += 1;
                    }

                    syncBadgesAndFloors(stats, tags.badges);

                    if (tags.emotes) {
                        let count = 0;
                        for (const eId in tags.emotes) count += tags.emotes[eId].length;
                        stats.emotesUsed = (stats.emotesUsed || 0) + count;
                    }

                    const cheeredBits = parseInt(tags.bits || 0);
                    if (cheeredBits > 0) {
                        handleDonationEvent(tags.username, `cheering ${cheeredBits} bits`, tags, { bitsAdded: cheeredBits });
                    }

                    saveChatStats();
                }

                const args = message.trim().split(' '); const trigger = args[0].toLowerCase();

                // --- LURK WELCOME BACK CHECK ---
                if (activeLurkers.has(chatUsername) && trigger !== '!lurk') {
                    activeLurkers.delete(chatUsername);
                    twitchChatClient.say(channel, `🐸 Welcome back to the active pond, @${tags.username}! 💚`).catch(()=>{});
                }

                // --- MOD MANUAL STATS ADJUSTMENT (!addbits, !setbits, !addgifts, !setgifts) ---
                if (isMod && ['!addbits', '!setbits', '!addgifts', '!setgifts'].includes(trigger)) {
                    if (args.length < 3) return twitchChatClient.say(channel, `⚠️ Format: ${trigger} @user [amount]`).catch(()=>{});
                    const targetName = args[1].replace('@', '').toLowerCase();
                    const amount = parseInt(args[2]);
                    if (isNaN(amount)) return twitchChatClient.say(channel, `⚠️ Please provide a valid number!`).catch(()=>{});

                    let targetId = Object.keys(chatStatsDB).find(id => chatStatsDB[id].username === targetName)
                        || Object.keys(twitchNamesCache).find(id => twitchNamesCache[id]?.toLowerCase() === targetName);

                    if (!targetId) {
                        try {
                            const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
                            const uRes = await axios.get(`https://api.twitch.tv/helix/users?login=${targetName}`, { headers });
                            if (uRes.data.data.length > 0) targetId = uRes.data.data[0].id;
                        } catch(e) {}
                    }
                    if (!targetId) targetId = `user_${targetName}`;

                    const stats = ensureUserStats(targetId, targetName);
                    if (trigger === '!addbits') stats.bits = (stats.bits || 0) + amount;
                    if (trigger === '!setbits') stats.bits = Math.max(0, amount);
                    if (trigger === '!addgifts') stats.gifts = (stats.gifts || 0) + amount;
                    if (trigger === '!setgifts') stats.gifts = Math.max(0, amount);
                    saveChatStats();

                    return twitchChatClient.say(channel, `✅ Updated @${targetName}'s stats -> 💎 Bits: ${stats.bits || 0} | 🎁 Gifted Subs: ${stats.gifts || 0}`).catch(()=>{});
                }
                
                if (trigger === '!profile') {
                    let targetId = userId;
                    let targetName = tags.username.toLowerCase();
                    if (args[1]) {
                        targetName = args[1].replace('@', '').toLowerCase();
                        targetId = Object.keys(chatStatsDB).find(id => chatStatsDB[id].username === targetName)
                            || Object.keys(twitchNamesCache).find(id => twitchNamesCache[id]?.toLowerCase() === targetName)
                            || null;
                        if (!targetId) {
                            try {
                                const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
                                const uRes = await axios.get(`https://api.twitch.tv/helix/users?login=${targetName}`, { headers });
                                if (uRes.data.data.length > 0) targetId = uRes.data.data[0].id;
                            } catch(e){}
                        }
                    }

                    const tempKey = `user_${targetName}`;
                    if (targetId && targetId !== tempKey && chatStatsDB[tempKey]) {
                        const realStats = ensureUserStats(targetId, targetName);
                        realStats.bits = (realStats.bits || 0) + (chatStatsDB[tempKey].bits || 0);
                        realStats.gifts = (realStats.gifts || 0) + (chatStatsDB[tempKey].gifts || 0);
                        delete chatStatsDB[tempKey];
                        saveChatStats();
                    }

                    const lookupKey = targetId || tempKey;
                    const discordId = targetId ? Object.keys(userMappings).find(key => userMappings[key] === targetId) : null;
                    let wins = 0; let entries = 0; let hasSkippass = false;
                    if (discordId) {
                        if (userProfilesDB[discordId]) { 
                            wins = userProfilesDB[discordId].giveawaysWon || 0; 
                            entries = userProfilesDB[discordId].giveawaysEntered || 0; 
                        }
                        try {
                            const guild = await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
                            const member = await guild.members.fetch(discordId);
                            if (member && member.roles.cache.has(ROLE_SKIPPASS)) hasSkippass = true;
                        } catch(e){}
                    }

                    let winRate = entries > 0 ? ((wins / entries) * 100).toFixed(1) : 0.0;
                    let msgs = chatStatsDB[lookupKey]?.messages || 0;
                    let bits = chatStatsDB[lookupKey]?.bits || 0;
                    let gifts = chatStatsDB[lookupKey]?.gifts || 0;
                    
                    let subStatus = 'Viewer';
                    let targetBadges = targetId === userId ? tags.badges : chatStatsDB[lookupKey]?.badges;
                    if (targetBadges?.subscriber) subStatus = `Subscriber`;
                    else if (targetBadges?.founder) subStatus = `Founder`;

                    let followText = '';
                    if (targetId) {
                        try {
                            const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
                            const fRes = await axios.get(`https://api.twitch.tv/helix/channels/followers?broadcaster_id=${process.env.TWITCH_BROADCASTER_ID}&user_id=${targetId}`, { headers });
                            if (fRes.data.data.length > 0) {
                                const followedAt = new Date(fRes.data.data[0].followed_at);
                                const days = Math.floor((Date.now() - followedAt.getTime()) / 86400000);
                                const years = Math.floor(days / 365);
                                if (years > 0) followText = ` Followed ${years} year(s) ago.`;
                                else followText = ` Followed ${days} day(s) ago.`;
                            }
                        } catch(e){}
                    }

                    let indexedCount = borrowsDB.stats?.[targetName.toLowerCase()] || 0;
                    let indexedText = ` 🌟 Sprites Indexed: ${indexedCount}.`;
                    let bitsText = bits > 0 ? ` Cheered ${bits} bits.` : '';
                    let giftsText = gifts > 0 ? ` Gifted ${gifts} subs.` : '';
                    let skippassText = hasSkippass ? ` 🎟️ [HAS SPRITE SKIPPASS]` : '';

                    twitchChatClient.say(channel, `🐸 @${targetName} is a ${subStatus} with ${msgs} messages, ${wins} giveaway wins, and a ${winRate}% luck rate!${indexedText}${followText}${bitsText}${giftsText}${skippassText}`).catch(()=>{});
                    return;
                }

                if (trigger === '!usepass') {
                    let targetName = tags.username.toLowerCase();
                    
                    if (args[1]) {
                        const requestedTarget = args[1].replace('@', '').toLowerCase();
                        if (requestedTarget !== chatUsername && !isMod) {
                            return twitchChatClient.say(channel, `❌ You can only redeem your own Sprite Skippass! Type !usepass without arguments.`).catch(()=>{});
                        }
                        targetName = requestedTarget;
                    }

                    let targetId = null;
                    if (targetName === chatUsername) {
                        targetId = tags['user-id'];
                    }
                    
                    if (!targetId) {
                        try {
                            const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
                            const uRes = await axios.get(`https://api.twitch.tv/helix/users?login=${targetName}`, { headers });
                            if (uRes.data.data.length > 0) targetId = uRes.data.data[0].id;
                        } catch(e){}
                    }
            
                    if (!targetId) return twitchChatClient.say(channel, `❌ Could not find Twitch user @${targetName}.`).catch(()=>{});
                    
                    const discordId = Object.keys(userMappings).find(key => userMappings[key] === targetId);
                    if (!discordId) return twitchChatClient.say(channel, `❌ @${targetName} is not linked to the Discord! Link your account using /link in Discord first.`).catch(()=>{});
            
                    try {
                        const guild = await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
                        const member = await guild.members.fetch(discordId);
                        if (member.roles.cache.has(ROLE_SKIPPASS)) {
                            await member.roles.remove(ROLE_SKIPPASS);
                            
                            const qIdx = queueDB.list.findIndex(u => u.username.toLowerCase() === targetName);
                            let passUser;
                            if (qIdx !== -1) {
                                passUser = queueDB.list[qIdx];
                                passUser.score = 5;
                                passUser.isPass = true;
                            } else {
                                passUser = { username: targetName, items: [], score: 5, isPass: true, timestamp: Date.now(), lastActive: Date.now() };
                                queueDB.list.push(passUser);
                            }
                            sortQueue();

                            const actionDesc = targetName === chatUsername ? `redeemed their own Sprite Skippass` : `had their Sprite Skippass redeemed by @${tags.username}`;
                            let passMsg = `🎟️ @${targetName} has ${actionDesc}! They have been boosted in the queue and their Discord pass role has been removed.`;
                            if (queueDB.itemWarn && (!passUser.items || passUser.items.length === 0)) {
                                passMsg += ` ⚠️ NOTE: You don't have any items requested! Type !join [item] to add them without losing your spot!`;
                            }
                            twitchChatClient.say(channel, passMsg).catch(()=>{});
                            await logTwitchAction(`🎟️ Pass redeemed for @${targetName}. Boosted in queue.`);
                        } else {
                            twitchChatClient.say(channel, `⚠️ @${targetName} does not have the Sprite Skippass role in Discord!`).catch(()=>{});
                        }
                    } catch(e) { twitchChatClient.say(channel, `❌ Error accessing @${targetName}'s Discord profile.`).catch(()=>{}); }
                    return;
                }

                if (customCommandsDB[trigger]) {
                    const response = customCommandsDB[trigger].replace(/{user}/gi, `@${tags.username}`);
                    twitchChatClient.say(channel, response).catch(()=>{}); return;
                }

                processCrossPlatformAutoResponses(message, tags.username, true, (replyStr) => {
                    twitchChatClient.say(channel, replyStr).catch(()=>{});
                });

                if (trigger === '!lurk') {
                    activeLurkers.add(chatUsername);
                    twitchChatClient.say(channel, `🐸 @${tags.username} has dipped beneath the lilypads and is now lurking in the pond! Appreciate the support! 💚`).catch(()=>{}); 
                    return;
                }
           
                if (trigger === '!so' && isMod && args[1]) {
                    const target = args[1].replace('@', '').toLowerCase();
                    try {
                        const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
                        const uRes = await axios.get(`https://api.twitch.tv/helix/users?login=${target}`, { headers });
                        if (uRes.data.data.length > 0) {
                            const targetId = uRes.data.data[0].id;
                            const cRes = await axios.get(`https://api.twitch.tv/helix/channels?broadcaster_id=${targetId}`, { headers });
                            const game = cRes.data.data.length > 0 ? cRes.data.data[0].game_name : 'Just Chatting';
                            twitchChatClient.say(channel, `🐸 Check out the amazing @${target}! They were last seen playing ${game} at https://twitch.tv/${target} 💚`).catch(()=>{});
                        }
                    } catch(e) {}
                    return;
                }

// --- INTEGRATED QUEUE & PWV REPLACEMENT ---
if (trigger === '!join') {
                    if (!queueDB.isOpen) return twitchChatClient.say(channel, `⚠️ The ${queueDB.lobbyMode ? 'lobby' : 'queue'} is currently closed.`).catch(()=>{});
                    const fullItemStr = args.slice(1).join(' ').trim();

                    let newRequestedItems = [];
                    if (fullItemStr) {
                        newRequestedItems = fullItemStr.split(/[,|&|/]|\band\b/i).map(i => i.trim()).filter(i => i !== '').slice(0, 2);
                    }
                    const warningSuffix = '';

                    const existingUserIndex = queueDB.list.findIndex(u => u.username.toLowerCase() === chatUsername);
                    
                    if (existingUserIndex !== -1) {
                        let userObj = queueDB.list[existingUserIndex];
                        let currentItemCount = userObj.items ? userObj.items.length : 0;

                        if (newRequestedItems.length === 0) {
                            if (queueDB.itemWarn && currentItemCount === 0) {
                                return twitchChatClient.say(channel, `⚠️ @${tags.username}, you are currently queued with no items requested! Type !join [item] to add them without losing your spot.`).catch(()=>{});
                            }
                            return twitchChatClient.say(channel, `⚠️ You are already in the ${queueDB.lobbyMode ? 'lobby' : 'queue'}, @${tags.username}!`).catch(()=>{});
                        }

                        if (!userObj.items) userObj.items = [];
                        userObj.items.push(...newRequestedItems);
                        
                        let removedItemsMsg = '';
                        if (userObj.items.length > 2) {
                            const removedItems = userObj.items.slice(0, userObj.items.length - 2);
                            removedItemsMsg = ` (Removed: ${removedItems.map(i => `"${i}"`).join(' and ')})`;
                            userObj.items = userObj.items.slice(-2);
                        }
                        
                        saveQueue();

                        const currentPosition = existingUserIndex + 1;
                        const currentItemsText = userObj.items.length > 1 ? `"${userObj.items[0]}" and "${userObj.items[1]}"` : `"${userObj.items[0]}"`;
                        const posText = (queueDB.randomMode || queueDB.lobbyMode) ? `in the ${queueDB.lobbyMode ? 'lobby' : 'pool'}` : `currently #${currentPosition} in line`;
                        const updateMsg = `✅ @${tags.username} updated their request to ${currentItemsText}! You are ${posText}.${removedItemsMsg}${warningSuffix}`;
                        twitchChatClient.say(channel, updateMsg).catch(()=>{});
                        return;
                    }
                    
                    let score = 1;
                    if (tags.badges?.broadcaster || tags.badges?.moderator || tags.badges?.vip) score = 4;
                    else if (tags.badges?.subscriber || tags.badges?.founder) score = 3;
                    else {
                        try {
                            const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
                            const fRes = await axios.get(`https://api.twitch.tv/helix/channels/followers?broadcaster_id=${process.env.TWITCH_BROADCASTER_ID}&user_id=${tags['user-id']}`, { headers });
                            if (fRes.data.data.length > 0) score = 2;
                        } catch(e) {}
                    }
                    
                    let hasDonatorBoost = false;
                    if (donatorBoostsDB[chatUsername] && Date.now() < donatorBoostsDB[chatUsername]) {
                        hasDonatorBoost = true;
                        delete donatorBoostsDB[chatUsername];
                        saveDonatorBoosts();
                        score = 6;
                    }
                    
                    queueDB.list.push({ username: chatUsername, items: newRequestedItems, score: score, isDonator: hasDonatorBoost, isPass: false, timestamp: Date.now(), lastActive: Date.now() });
                    sortQueue();

                    let modeNotice = queueDB.randomMode 
                        ? "🎲 Selection is by random draw." 
                        : (queueDB.lobbyMode 
                            ? (queueDB.priorityMode ? "🎮 Priority Lobby active (Weighted Draw)." : "🎮 Lobby waiting room active.") 
                            : (queueDB.priorityMode ? "⭐ Selection is by priority." : "⏱️ Selection is by position."));

                    if (hasDonatorBoost) {
                        modeNotice = "🚀 [Donator Boost Applied] You've been moved to the front!";
                    }

                    if (newRequestedItems.length === 0) {
                        const note = queueDB.itemWarn ? " ⚠️ NOTE: You did not request to index anything. If you meant to, simply type !join [sprite/item] to add it without losing your spot!" : "";
                        const joinMsg = `✅ @${tags.username} joined the ${queueDB.lobbyMode ? 'lobby' : 'queue'}! ${modeNotice}${note}`;
                        twitchChatClient.say(channel, joinMsg).catch(()=>{});
                    } else {
                        const itemText = newRequestedItems.length > 1 ? `"${newRequestedItems[0]}" and "${newRequestedItems[1]}"` : `"${newRequestedItems[0]}"`;
                        const joinMsg = `✅ @${tags.username} joined the ${queueDB.lobbyMode ? 'lobby' : 'queue'} for ${itemText}! ${modeNotice}${warningSuffix}`;
                        twitchChatClient.say(channel, joinMsg).catch(()=>{});
                    }
                    
                    if (queueDB.lobbyMode && queueDB.joinMsg) {
                        twitchChatClient.whisper(tags.username, queueDB.joinMsg).catch(e => console.error("Join whisper failed:", e.message));
                    }
                    return;
                }

                if (trigger === '!leave') {
                    const idx = queueDB.list.findIndex(u => u.username.toLowerCase() === chatUsername);
                    if (idx === -1) return;
                    queueDB.list.splice(idx, 1);
                    saveQueue();
                    const leaveMsg = `👋 @${tags.username} left the ${queueDB.lobbyMode ? 'lobby' : 'queue'}.`;
                    twitchChatClient.say(channel, leaveMsg).catch(()=>{});
                    return;
                }

                if (trigger === '!position' || trigger === '!pos') {
                    const userObj = queueDB.list.find(u => u.username.toLowerCase() === chatUsername);
                    if (!userObj) {
                        return twitchChatClient.say(channel, `⚠️ You are not currently in the ${queueDB.lobbyMode ? 'lobby' : 'queue'}, @${tags.username}! Type !join to enter.`).catch(()=>{});
                    }

                    if (queueDB.randomMode || queueDB.lobbyMode) {
                        const guaranteedList = queueDB.list.filter(u => u.score >= 5 || u.isDonator || u.isPass);
                        const isGuaranteed = userObj.score >= 5 || userObj.isDonator || userObj.isPass;
                        let posMsg = `🐸 @${tags.username}, total size is ${queueDB.list.length}.`;
                        
                        if (isGuaranteed) {
                            const gIndex = guaranteedList.findIndex(u => u.username.toLowerCase() === chatUsername) + 1;
                            const waitedMins = Math.floor((Date.now() - userObj.timestamp) / 60000);
                            const estWaitMins = (gIndex - 1) * (queueDB.waitTimePerPerson || 5);
                            let waitStr = waitedMins > 0 ? `${waitedMins} mins` : `<1 min`;
                            let estStr = estWaitMins > 0 ? `~${estWaitMins} mins` : `Next up!`;
                            posMsg += ` 🚀 You are guaranteed position #${gIndex} in the Priority Dono/Pass line! Waited: ${waitStr}, Est. time left: ${estStr}.`;
                        } else {
                            posMsg += queueDB.randomMode 
                                ? ` 🎲 Random Mode is active. Guaranteed queue ahead: ${guaranteedList.length} recipient(s) need theirs before normal random picks include you.`
                                : ` 🎮 Lobby Mode active. Waiting for draw! Guaranteed queue ahead: ${guaranteedList.length} player(s).`;
                        }

                        twitchChatClient.say(channel, posMsg).catch(()=>{});
                        return;
                    }

                    let currentPosition = queueDB.list.findIndex(u => u.username.toLowerCase() === chatUsername) + 1;
                    let posMsg = `🐸 @${tags.username}, you are currently #${currentPosition} out of ${queueDB.list.length} in the queue!`;
                    
                    const waitedMins = Math.floor((Date.now() - userObj.timestamp) / 60000);
                    const estWaitMins = (currentPosition - 1) * (queueDB.waitTimePerPerson || 5);
                    
                    let waitStr = waitedMins > 0 ? `${waitedMins} mins` : `<1 min`;
                    let estStr = estWaitMins > 0 ? `~${estWaitMins} mins` : `Next up!`;
                    posMsg += ` You have been waiting for ${waitStr}. Estimated time left: ${estStr}.`;

                    twitchChatClient.say(channel, posMsg).catch(()=>{});
                    return;
                }

                if ((trigger === '!queue' || trigger === '!list' || trigger === '!q') && args.length === 1) {
                    if (queueDB.list.length === 0) return twitchChatClient.say(channel, `📋 The ${queueDB.lobbyMode ? 'lobby' : 'queue'} is empty!`).catch(()=>{});
                    
                    if (queueDB.randomMode || queueDB.lobbyMode) {
                        const guaranteedCount = queueDB.list.filter(u => u.score >= 5 || u.isDonator || u.isPass).length;
                        const regularCount = queueDB.list.length - guaranteedCount;
                        
                        let msg = `🎲 ${queueDB.lobbyMode ? 'Lobby' : 'Random'} Mode Active | Total Users: ${queueDB.list.length} | Guaranteed Queue (Donos/Passes): ${guaranteedCount} | Regular Pool: ${regularCount}`;
                        if (guaranteedCount > 0) {
                            msg += ` ⚠️ Regular users have 0% chance until ${guaranteedCount} guaranteed item(s) are cleared!`;
                        } else if (queueDB.randomMode) {
                            const chance = queueDB.list.length > 0 ? (100 / queueDB.list.length).toFixed(1) : 0;
                            msg += ` ✨ Regular pool active! Each user has a ${chance}% chance to be picked.`;
                        }
                        return twitchChatClient.say(channel, msg).catch(()=>{});
                    }

                    let msg = `📋 Queue (${queueDB.list.length}): `;
                    const names = queueDB.list.map((u, i) => {
                        const itemStr = u.items && u.items.length > 0 ? ` (${u.items.join(', ')})` : '';
                        return `${i+1}. ${u.username}${itemStr}`;
                    }).slice(0, 10).join(' | ');
                    
                    msg += names;
                    if (queueDB.list.length > 10) msg += ` ...and ${queueDB.list.length - 10} more.`;
                    twitchChatClient.say(channel, msg).catch(()=>{});
                    return;
                }

                // --- UNIFIED MOD QUEUE & MATCHMAKING COMMAND PARSER ---
                if (isMod) {
                    let action = null;
                    let subArg = null;

                    if (trigger === '!q') {
                        action = args[1]?.toLowerCase();
                        subArg = args[2];
                    } else if (trigger.startsWith('!')) {
                        action = trigger.substring(1).toLowerCase();
                        subArg = args[1];
                    }

                    if (action === 'clear') {
                        queueDB.list = []; saveQueue(); 
                        const clearMsg = `🗑️ The ${queueDB.lobbyMode ? 'lobby' : 'queue'} has been cleared.`;
                        twitchChatClient.say(channel, clearMsg).catch(()=>{});
                        return;
                    }


                    // --- 3 CORE QUEUE MODES (Position, Random, Lobby) ---
                    if (action === 'position' || action === 'pos' || action === 'posmode') {
                        queueDB.randomMode = false;
                        queueDB.lobbyMode = false;
                        sortQueue();
                        const msg = `⏱️ Position Mode is now ON (${queueDB.priorityMode ? 'Priority line active' : 'First Come, First Serve line active'}).`;
                        twitchChatClient.say(channel, msg).catch(()=>{});
                        return;
                    }

                    if (action === 'random') {
                        queueDB.randomMode = !queueDB.randomMode; 
                        if (queueDB.randomMode) { queueDB.lobbyMode = false; }
                        sortQueue();
                        const msg = `🎲 Random Mode is now ${queueDB.randomMode ? 'ON (!next will pick randomly)' : 'OFF (Position Mode active)'}.`;
                        twitchChatClient.say(channel, msg).catch(()=>{});
                        return;
                    }

                    if (action === 'lobby') {
                        queueDB.lobbyMode = !queueDB.lobbyMode; 
                        if (queueDB.lobbyMode) { 
                            queueDB.randomMode = false; 
                            queueDB.itemWarn = false; // Auto-mutes item warnings when entering Lobby Mode (still toggleable via !q warn)
                        } else {
                            queueDB.itemWarn = true;
                        }
                        sortQueue();
                        const msg = `🎮 Lobby Mode is now ${queueDB.lobbyMode ? `ON (Use !q draw [#] to pull players | Priority Tickets: ${queueDB.priorityMode ? 'ON' : 'OFF'} | Item Warns: OFF)` : 'OFF (Standard Position Queue)'}.`;
                        twitchChatClient.say(channel, msg).catch(()=>{});
                        return;
                    }

                    // --- INDEPENDENT TOGGLES (Priority, Item Warns, Item Tracking, Smart Match) ---
                    if (action === 'priority' || action === 'prio') {
                        queueDB.priorityMode = !queueDB.priorityMode;
                        if (queueDB.priorityMode && queueDB.randomMode) {
                            queueDB.randomMode = false;
                        }
                        sortQueue();
                        const modeContext = queueDB.lobbyMode 
                            ? 'Lobby Weighted Tickets: VIP 4x, Sub 3x, Follower 2x, Viewer 1x' 
                            : 'Line Order: VIP > Sub > Follower > Viewer';
                        const msg = `⭐ Priority is now ${queueDB.priorityMode ? `ON (${modeContext})` : 'OFF (Equal/Chronological)'}.`;
                        twitchChatClient.say(channel, msg).catch(()=>{});
                        return;
                    }

                    if (action === 'warn' || action === 'warns') {
                        queueDB.itemWarn = !queueDB.itemWarn;
                        saveQueue();
                        const msg = `⚠️ Item Request Warnings on !join are now ${queueDB.itemWarn ? '🟢 ON' : '🔴 OFF'}.`;
                        twitchChatClient.say(channel, msg).catch(()=>{});
                        return;
                    }

                    if (action === 'track' || action === 'record') {
                        queueDB.trackItems = !queueDB.trackItems;
                        saveQueue();
                        const msg = `📋 Auto-Recording Queue Items to !pending is now ${queueDB.trackItems ? '🟢 ON' : '🔴 OFF'}.`;
                        twitchChatClient.say(channel, msg).catch(()=>{});
                        return;
                    }

                    if (action === 'smart' || action === 'smartmatch') {
                        queueDB.smartMatch = !queueDB.smartMatch;
                        saveQueue();
                        const msg = `🧠 Smart Party Memory for !match is now ${queueDB.smartMatch ? '🟢 ON (Auto-includes active [HAS] holders + [WANTS] requests)' : '🔴 OFF (Only pulls [WANTS] requests)'}.`;
                        twitchChatClient.say(channel, msg).catch(()=>{});
                        return;
                    }

                    if (action === 'open') { 
                        queueDB.isOpen = true; saveQueue(); 
                        const msg = `🚪 The ${queueDB.lobbyMode ? 'lobby' : 'queue'} is now OPEN! Type !join ${queueDB.itemWarn ? '[item] ' : ''}to enter.`;
                        twitchChatClient.say(channel, msg).catch(()=>{}); 
                        return; 
                    }

                    if (action === 'close') { 
                        queueDB.isOpen = false; saveQueue(); 
                        const msg = `🚪 The ${queueDB.lobbyMode ? 'lobby' : 'queue'} is now CLOSED.`;
                        twitchChatClient.say(channel, msg).catch(()=>{}); 
                        return; 
                    }

                    if (action === 'wait' || action === 'waittime') {
                        const mins = parseInt(subArg, 10);
                        if (isNaN(mins) || mins < 0) return twitchChatClient.say(channel, "⚠️ Format: !wait [minutes] or !q wait [minutes]").catch(()=>{});
                        queueDB.waitTimePerPerson = mins; saveQueue();
                        const msg = `⏱️ Estimated wait time updated to ${mins} minutes per person!`;
                        twitchChatClient.say(channel, msg).catch(()=>{});
                        return;
                    }

                    if (action === 'add' || action === 'a') {
                        const targetUser = subArg?.replace('@', '').toLowerCase();
                        if (!targetUser) return twitchChatClient.say(channel, "⚠️ Format: !add @username or !q add @username").catch(()=>{});
                        if (queueDB.list.some(u => u.username.toLowerCase() === targetUser)) return twitchChatClient.say(channel, `⚠️ @${targetUser} is already in the queue!`).catch(()=>{});
                        queueDB.list.push({ username: targetUser, items: [], score: 1, timestamp: Date.now(), lastActive: Date.now() });
                        sortQueue();
                        let addMsg = `✅ @${targetUser} was manually added to the ${queueDB.lobbyMode ? 'lobby' : 'queue'} by a mod.`;
                        if (queueDB.itemWarn) {
                            addMsg += ` @${targetUser}, please type !join [item] to choose the item(s) you want to claim!`;
                        }
                        twitchChatClient.say(channel, addMsg).catch(()=>{});
                        return;
                    }

                    if (action === 'remove' || (trigger === '!q' && action === 'r')) {
                        const targetUser = subArg?.replace('@', '').toLowerCase();
                        if (!targetUser) return twitchChatClient.say(channel, "⚠️ Format: !remove @username or !q remove @username").catch(()=>{});
                        const idx = queueDB.list.findIndex(u => u.username.toLowerCase() === targetUser);
                        if (idx === -1) return twitchChatClient.say(channel, `⚠️ @${targetUser} is not in the queue!`).catch(()=>{});
                        queueDB.list.splice(idx, 1);
                        saveQueue();
                        twitchChatClient.say(channel, `✅ @${targetUser} was manually removed from the queue.`).catch(()=>{});
                        return;
                    }

                    // NOTE: Removed 'm' from !move so '!m' is exclusively used for '!match'
                    if (action === 'move') {
                        const targetUserStr = trigger === '!q' ? args[2] : args[1];
                        const posStr = trigger === '!q' ? args[3] : args[2];

                        if (!targetUserStr || !posStr) return twitchChatClient.say(channel, "⚠️ Format: !move @username [position] or !q move @username [position]").catch(()=>{});
                        
                        const targetUser = targetUserStr.replace('@', '').toLowerCase();
                        let newPos = parseInt(posStr, 10);
                        
                        if (isNaN(newPos) || newPos < 1) return twitchChatClient.say(channel, "⚠️ Invalid position number!").catch(()=>{});
                        
                        const currentIndex = queueDB.list.findIndex(u => u.username.toLowerCase() === targetUser);
                        if (currentIndex === -1) return twitchChatClient.say(channel, `⚠️ @${targetUser} is not in the queue!`).catch(()=>{});
                        
                        if (newPos > queueDB.list.length) newPos = queueDB.list.length;

                        const [userToMove] = queueDB.list.splice(currentIndex, 1);
                        queueDB.list.splice(newPos - 1, 0, userToMove);
                        
                        if (!queueDB.priorityMode && userToMove.score < 5) {
                            const personAhead = queueDB.list[newPos - 2];
                            const personBehind = queueDB.list[newPos];
                            if (personAhead && personBehind) {
                                userToMove.timestamp = personAhead.timestamp + 1;
                            } else if (personAhead) {
                                userToMove.timestamp = personAhead.timestamp + 1000;
                            } else if (personBehind) {
                                userToMove.timestamp = personBehind.timestamp - 1000;
                            }
                        }
                        
                        saveQueue();
                        twitchChatClient.say(channel, `✅ @${targetUser} has been forcibly moved to position #${newPos}.`).catch(()=>{});
                        return;
                    }

                    if (action === 'broadcast') {
                        if (queueDB.list.length === 0) return twitchChatClient.say(channel, "⚠️ The lobby is empty!").catch(()=>{});
                        if (!queueDB.whisperMsg) return twitchChatClient.say(channel, "⚠️ No broadcast/whisper message is set! Configure it via Discord.").catch(()=>{});
                        
                        twitchChatClient.say(channel, `📢 Broadcasting whisper to all ${queueDB.list.length} players in the lobby!`).catch(()=>{});

                        (async () => {
                            for (const u of queueDB.list) {
                                await twitchChatClient.whisper(u.username, queueDB.whisperMsg).catch(e => console.error("Whisper failed:", e.message));
                                await new Promise(r => setTimeout(r, 300));
                            }
                        })();
                        return;
                    }

                    // --- LOBBY MASS DRAW (!q draw [#] or !draw [#]) ---
                    if (action === 'draw') {
                        if (!queueDB.lobbyMode) {
                            return twitchChatClient.say(channel, "⚠️ !q draw is exclusively for Lobby Mode! Use !next to pull from the queue, or switch to !q lobby first.").catch(()=>{});
                        }
                        if (queueDB.list.length === 0) return twitchChatClient.say(channel, "⚠️ The lobby is empty!").catch(()=>{});
                        
                        let drawCount = parseInt(subArg, 10);
                        if (isNaN(drawCount) || drawCount <= 0) {
                            return twitchChatClient.say(channel, "⚠️ Please specify the number of players to draw! Format: !q draw [# of players]").catch(()=>{});
                        }
                        if (drawCount > 100) drawCount = 100;

                        // 1. Guaranteed Pool: Donators (Score 6) & Skippasses (Score 5)
                        const donatorsAndPasses = queueDB.list
                            .filter(u => u.score >= 5 || u.isDonator || u.isPass)
                            .sort(() => 0.5 - Math.random());

                        let winners = donatorsAndPasses.slice(0, drawCount);
                        let regularPool = queueDB.list.filter(u => u.score < 5 && !u.isDonator && !u.isPass);

                        // 2. Fill Remaining Spots (Option B: Weighted Tickets if Priority ON, else flat random)
                        while (winners.length < drawCount && regularPool.length > 0) {
                            if (queueDB.priorityMode) {
                                // VIP = 4x, Sub = 3x, Follower = 2x, Viewer = 1x
                                let ticketBox = [];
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

                        const winnerNamesSet = new Set(winners.map(w => w.username));
                        const losers = queueDB.list.filter(u => !winnerNamesSet.has(u.username));

                        twitchChatClient.say(channel, `🎲 Drawing ${winners.length} player(s) from the ${queueDB.priorityMode ? 'Priority ' : ''}Lobby! Whispering details now and resetting lobby...`).catch(()=>{});

                        (async () => {
                            if (queueDB.whisperMsg) {
                                for (const w of winners) {
                                    await twitchChatClient.whisper(w.username, queueDB.whisperMsg).catch(e => console.error("Whisper failed:", e.message));
                                    await new Promise(r => setTimeout(r, 300));
                                }
                            }
                            if (queueDB.rejectMsg && losers.length > 0) {
                                for (const l of losers) {
                                    await twitchChatClient.whisper(l.username, queueDB.rejectMsg).catch(e => console.error("Whisper failed:", e.message));
                                    await new Promise(r => setTimeout(r, 300));
                                }
                            }
                        })();

                        // Reset & Empty Lobby (No items tracked to borrowsDB)
                        queueDB.list = [];
                        saveQueue();
                        return;
                    }

                    // --- PULL NEXT OR MANUAL PICK (!next / !pick / !p) ---
                    if (action === 'next' || action === 'pick') {
                        if (queueDB.lobbyMode) {
                            return twitchChatClient.say(channel, "⚠️ Lobby Mode is active! Please use !q draw [# of players] instead.").catch(()=>{});
                        }
                        if (queueDB.list.length === 0) return twitchChatClient.say(channel, "⚠️ The queue is empty!").catch(()=>{});
                        
                        let selectedIndex = 0;
                        let isManualPick = false;
                        let isRandomDraw = false;
                        
                        if (action === 'pick') {
                            const targetUserStr = trigger === '!q' ? args[2] : args[1];
                            if (!targetUserStr) return twitchChatClient.say(channel, "⚠️ Format: !pick @username").catch(()=>{});
                            
                            const targetUser = targetUserStr.replace('@', '').toLowerCase();
                            selectedIndex = queueDB.list.findIndex(u => u.username.toLowerCase() === targetUser);
                            
                            if (selectedIndex === -1) return twitchChatClient.say(channel, `⚠️ @${targetUser} is not in the queue!`).catch(()=>{});
                            isManualPick = true;
                        } else {
                            if (queueDB.randomMode) {
                                const donators = queueDB.list.filter(u => u.score === 6 || u.isDonator);
                                const passes = queueDB.list.filter(u => u.score === 5 || u.isPass);

                                if (donators.length > 0) {
                                    const targetUser = donators[Math.floor(Math.random() * donators.length)];
                                    selectedIndex = queueDB.list.findIndex(u => u.username === targetUser.username);
                                } else if (passes.length > 0) {
                                    const targetUser = passes[Math.floor(Math.random() * passes.length)];
                                    selectedIndex = queueDB.list.findIndex(u => u.username === targetUser.username);
                                } else {
                                    selectedIndex = Math.floor(Math.random() * queueDB.list.length);
                                }
                                isRandomDraw = true; 
                            } else {
                                selectedIndex = 0; 
                            }
                        }
                        
                        const winner = queueDB.list.splice(selectedIndex, 1)[0];
                        const winnerName = winner.username.toLowerCase();
                        saveQueue();
                        
                        const owner = channel.replace('#', '').toLowerCase();
                        let assignedIds = [];
                        
                        // Automated Item Lending Tracking (Toggleable via !q track, never in Lobby Mode)
                        if (queueDB.trackItems && !queueDB.lobbyMode && winner.items && winner.items.length > 0) {
                            let activeIds = Object.keys(borrowsDB.items).filter(k => borrowsDB.items[k].status !== 'returned').map(Number);
                            let nextId = activeIds.length > 0 ? Math.max(...activeIds) + 1 : 1;
                            
                            for (const item of winner.items) {
                                borrowsDB.items[nextId] = { 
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
                            saveBorrows();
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
                        
                        if (queueDB.whisperMsg) {
                            twitchChatClient.whisper(winnerName, queueDB.whisperMsg).catch(e => console.error("Whisper failed:", e.message));
                        }
                        if (!queueDB.randomMode && !queueDB.lobbyMode && queueDB.nextUpMsg && queueDB.list.length > 0) {
                            twitchChatClient.whisper(queueDB.list[0].username, queueDB.nextUpMsg).catch(e => console.error("Whisper failed:", e.message));
                        }
                        
                        twitchChatClient.say(channel, nextMsg).catch(()=>{});
                        return;
                    }

                    // --- MATCHMAKING ENGINE (!match / !m / !comatch / !cm) ---
                    if (action === 'match' || action === 'm' || action === 'comatch' || action === 'cm') {
                        let isCoMatch = (action === 'comatch' || action === 'cm');
                        let rawArgs = trigger === '!q' ? args.slice(2) : args.slice(1);
                        let targetUsers = rawArgs.map(u => u.replace('@', '').toLowerCase()).filter(u => u !== '');
                        
                        let host2 = null;
                        let participants = [];

                        // 1. Identify Host 2 vs Regular Viewers
                        if (isCoMatch) {
                            if (targetUsers.length === 0) return twitchChatClient.say(channel, "⚠️ Format: !comatch @host2 [@viewer1 @viewer2]").catch(()=>{});
                            host2 = targetUsers[0];
                            participants = targetUsers.slice(1);
                        } else {
                            participants = targetUsers;
                        }

                        // 2. Auto-fill Party Pool if names aren't manually specified
                        const maxViewers = isCoMatch ? 2 : 3;
                        if (participants.length === 0) {
                            let uniqueUsers = new Set();

                            // Option 1 (Smart Party Memory): Include anyone currently holding an active [HAS] item first!
                            if (queueDB.smartMatch) {
                                let activeEntries = Object.entries(borrowsDB.items)
                                    .filter(([id, data]) => data.status === 'active')
                                    .sort((a, b) => a[1].date - b[1].date);
                                for (let [id, data] of activeEntries) {
                                    const rec = data.recipient.toLowerCase();
                                    if (rec !== host2) {
                                        uniqueUsers.add(rec);
                                        if (uniqueUsers.size >= maxViewers) break;
                                    }
                                }
                            }

                            // Fill remaining party slots chronologically from inactive [WANTS] requests
                            if (uniqueUsers.size < maxViewers) {
                                let inactiveEntries = Object.entries(borrowsDB.items)
                                    .filter(([id, data]) => data.status === 'inactive')
                                    .sort((a, b) => a[1].date - b[1].date);
                                for (let [id, data] of inactiveEntries) {
                                    const rec = data.recipient.toLowerCase();
                                    if (rec !== host2) {
                                        uniqueUsers.add(rec);
                                        if (uniqueUsers.size >= maxViewers) break; 
                                    }
                                }
                            }
                            participants = Array.from(uniqueUsers);
                        } else {
                            participants = participants.slice(0, maxViewers);
                        }

                        // 3. Assemble the Match Queue (Host 2 included if they have an active or inactive item)
                        let matchQueue = [];
                        if (host2) {
                            let host2HasEntry = Object.entries(borrowsDB.items).some(([id, data]) => 
                                data.recipient.toLowerCase() === host2 && (data.status === 'inactive' || data.status === 'active')
                            );
                            if (host2HasEntry) matchQueue.push(host2);
                        }
                        matchQueue = matchQueue.concat(participants);

                        if (matchQueue.length === 0) return twitchChatClient.say(channel, "⚠️ No active or pending requests found to build a match!").catch(()=>{});

                        activeMatch = { hostSupplies: null, host2Supplies: [], transfers: [], returnsToHost: [], unfulfilled: [], users: matchQueue };
                        let hostHasSupplied = false;
                        let host2SupplyCount = 0;
                        let usedTransferIds = new Set();

                        for (const user of matchQueue) {
                            let userInactiveItems = Object.entries(borrowsDB.items)
                                .filter(([id, data]) => data.recipient.toLowerCase() === user && data.status === 'inactive')
                                .sort((a, b) => a[1].date - b[1].date);
                            let fulfilledThisRound = false;

                            // PASS 1: Aggressively search for a Transfer for ANY of their requested items first
                            for (let [inactiveId, inactiveData] of userInactiveItems) {
                                if (fulfilledThisRound) break;

				const reqName = inactiveData.item.trim().toLowerCase();

				let possibleTransfer = Object.entries(borrowsDB.items).find(([activeId, activeData]) => {
  				  if (activeData.status !== 'active' || usedTransferIds.has(activeId)) return false;
   				 return reqName === activeData.item.trim().toLowerCase();
				});                               
                                if (possibleTransfer) {
                                    usedTransferIds.add(possibleTransfer[0]);
                                    activeMatch.transfers.push({ 
                                        from: possibleTransfer[1].recipient.toLowerCase(), 
                                        to: user, 
                                        item: inactiveData.item, 
                                        oldId: possibleTransfer[0], 
                                        newId: inactiveId 
                                    });
                                    fulfilledThisRound = true;
                                }
                            }

                            // PASS 2: If no transfer is possible, fall back to Host Supply for their earliest chronological item
                            if (!fulfilledThisRound) {
                                for (let [inactiveId, inactiveData] of userInactiveItems) {
                                    if (fulfilledThisRound) break;
                                    
                                    if (user === host2) {
                                        if (!hostHasSupplied) {
                                            activeMatch.hostSupplies = { to: user, item: inactiveData.item, newId: inactiveId };
                                            hostHasSupplied = true;
                                            fulfilledThisRound = true;
                                        }
                                    } else {
                                        if (!hostHasSupplied) {
                                            activeMatch.hostSupplies = { to: user, item: inactiveData.item, newId: inactiveId };
                                            hostHasSupplied = true;
                                            fulfilledThisRound = true;
                                        } else if (host2 && host2SupplyCount < 1) {
                                            activeMatch.host2Supplies.push({ from: host2, to: user, item: inactiveData.item, newId: inactiveId });
                                            host2SupplyCount++;
                                            fulfilledThisRound = true;
                                        }
                                    }
                                }
                            }

                            // Only mark as unfulfilled if they actually wanted an item this round and didn't get one
                            if (!fulfilledThisRound && userInactiveItems.length > 0) {
                                activeMatch.unfulfilled.push(user);
                            }
                        }

                        // 4. Prompt Returns for un-transferred active [HAS] items
                        for (const user of matchQueue) {
                            let userActiveItems = Object.entries(borrowsDB.items)
                                .filter(([id, data]) => data.recipient.toLowerCase() === user && data.status === 'active');
                            for (let [activeId, activeData] of userActiveItems) {
                                if (!usedTransferIds.has(activeId)) {
                                    activeMatch.returnsToHost.push({ 
                                        user: user, 
                                        item: activeData.item, 
                                        oldId: activeId, 
                                        owner: activeData.owner 
                                    });
                                    usedTransferIds.add(activeId); 
                                }
                            }
                        }

                        let planMsg = `⚔️ Match Planned! `;
                        if (activeMatch.hostSupplies) planMsg += `@${channel.replace('#', '')} hands "${activeMatch.hostSupplies.item}" to @${activeMatch.hostSupplies.to}. `;
                        activeMatch.host2Supplies.forEach(h2 => planMsg += `@${h2.from} hands "${h2.item}" to @${h2.to}. `);
                        activeMatch.transfers.forEach(t => planMsg += `@${t.from} passes "${t.item}" to @${t.to}. `);
                        activeMatch.returnsToHost.forEach(r => planMsg += `@${r.user} returns "${r.item}" to @${r.owner}. `); 
                        
                        if (activeMatch.unfulfilled.length > 0) planMsg += `${activeMatch.unfulfilled.map(u => `@${u}`).join(', ')} join(s) but get no new items this round. `;
                        planMsg += `Type !confirm (!c) to execute or !cancel (!x) to abort.`;
                        
                        twitchChatClient.say(channel, planMsg).catch(()=>{});
                        return;
                    }

                    if (action === 'confirm' || action === 'c') {
                        if (!activeMatch) return twitchChatClient.say(channel, "⚠️ No active match to confirm! Type !match (!m) to plan one.").catch(()=>{});
                        if (!borrowsDB.stats) borrowsDB.stats = {};

                        const countItemOnce = (itemId) => {
                            const entry = borrowsDB.items[itemId];
                            if (entry && !entry.counted) {
                                const rec = entry.recipient.toLowerCase();
                                borrowsDB.stats[rec] = (borrowsDB.stats[rec] || 0) + 1;
                                entry.counted = true;
                            }
                        };
                        
                        // Process Host 1 Supply
                        if (activeMatch.hostSupplies) {
                            borrowsDB.items[activeMatch.hostSupplies.newId].status = 'active';
                            countItemOnce(activeMatch.hostSupplies.newId);
                        }
                        
                        // Process Host 2 Supply & Override Ownership
                        if (activeMatch.host2Supplies) {
                            activeMatch.host2Supplies.forEach(h2 => {
                                borrowsDB.items[h2.newId].status = 'active';
                                borrowsDB.items[h2.newId].owner = h2.from;
                                countItemOnce(h2.newId);
                            });
                        }

                        // Process Transfers
                        activeMatch.transfers.forEach(t => {
                            countItemOnce(t.oldId);
                            borrowsDB.items[t.oldId].status = 'returned';
                            borrowsDB.items[t.newId].status = 'active';
                            countItemOnce(t.newId);
                        });

                        // Process Returns to Owners
                        activeMatch.returnsToHost.forEach(r => {
                            countItemOnce(r.oldId);
                            borrowsDB.items[r.oldId].status = 'returned';
                        });

                        saveBorrows();
                        activeMatch = null;
                        twitchChatClient.say(channel, "✅ Match confirmed! Inventories and Lifetime Index stats have been updated.").catch(()=>{});
                        return;
                    }

                    if (action === 'cancel' || action === 'x') {
                        if (!activeMatch) return twitchChatClient.say(channel, "⚠️ No active match to cancel!").catch(()=>{});
                        activeMatch = null;
                        twitchChatClient.say(channel, "❌ Match aborted. Inventories were not changed.").catch(()=>{});
                        return;
                    }

                    if (action === 'settings') {
                        const modeStr = queueDB.lobbyMode ? 'Lobby' : (queueDB.randomMode ? 'Random' : 'Position');
                        const setMsg = `🛠️ Settings: Open: ${queueDB.isOpen ? '✅' : '❌'} | Mode: ${modeStr} | Priority: ${queueDB.priorityMode ? '✅' : '❌'} | Item Warns: ${queueDB.itemWarn ? '✅' : '❌'} | Track Items: ${queueDB.trackItems ? '✅' : '❌'} | Smart Match: ${queueDB.smartMatch ? '✅' : '❌'} | Wait: ${queueDB.waitTimePerPerson || 5}m | In Line: ${queueDB.list.length}`;
                        return twitchChatClient.say(channel, setMsg).catch(()=>{});
                    }
                }

                // --- ITEM TRACKING SYSTEM ---
                if (trigger === '!lend' && isMod) {
                    if (args.length < 3) return twitchChatClient.say(channel, `⚠️ Format: !lend @recipient [item] OR !lend @recipient @owner [item]`).catch(()=>{});
                    
                    const recipient = args[1].replace('@', '').toLowerCase();
                    let owner = channel.replace('#', '').toLowerCase();
                    let itemStartIndex = 2;

                    if (args[2] && args[2].startsWith('@')) {
                        owner = args[2].replace('@', '').toLowerCase();
                        itemStartIndex = 3;
                    }
                    
                    const rawItemInput = args.slice(itemStartIndex).join(' ');
		    const item = rawItemInput.trim();
                    if (!item) return twitchChatClient.say(channel, `⚠️ You must specify an item name!`).catch(()=>{});

                    let activeIds = Object.keys(borrowsDB.items).filter(k => borrowsDB.items[k].status !== 'returned').map(Number);
                    let id = activeIds.length > 0 ? Math.max(...activeIds) + 1 : 1;
                    
                    borrowsDB.items[id] = { recipient, owner, item, status: 'active', counted: false, date: Date.now() };
                    saveBorrows();
                    
                    twitchChatClient.say(channel, `📋 @${recipient} has borrowed "${item}" from @${owner}! (Tracking ID: ${id}) -> Type !return ${id} when given back, or !clearitem ${id} to cancel without counting.`).catch(()=>{});
                    return;
                }

                if ((trigger === '!request' || trigger === '!req') && isMod) {
                    if (args.length < 3) return twitchChatClient.say(channel, `⚠️ Format: !request @recipient [item]`).catch(()=>{});
                    
                    const recipient = args[1].replace('@', '').toLowerCase();
                    let owner = channel.replace('#', '').toLowerCase();
                    let itemStartIndex = 2;

                    if (args[2] && args[2].startsWith('@')) {
                        owner = args[2].replace('@', '').toLowerCase();
                        itemStartIndex = 3;
                    }
                    
                    const rawItemInput = args.slice(itemStartIndex).join(' ');
		    const item = rawItemInput.trim();
                    if (!item) return twitchChatClient.say(channel, `⚠️ You must specify an item name!`).catch(()=>{});

                    let activeIds = Object.keys(borrowsDB.items).filter(k => borrowsDB.items[k].status !== 'returned').map(Number);
                    let id = activeIds.length > 0 ? Math.max(...activeIds) + 1 : 1;
                    
                    borrowsDB.items[id] = { recipient, owner, item, status: 'inactive', counted: false, date: Date.now() };
                    saveBorrows();
                    
                    twitchChatClient.say(channel, `📋 [WANTS] @${recipient} has a pending request for "${item}"! (Tracking ID: ${id}) -> Waiting for !match.`).catch(()=>{});
                    return;
                }

                if (trigger === '!transfer' && isMod) {
                    if (args.length < 3) return twitchChatClient.say(channel, `⚠️ Format: !transfer [ID] @new_recipient`).catch(()=>{});
                    const id = args[1];
                    const newRecipient = args[2].replace('@', '').toLowerCase();
                    
                    if (!borrowsDB.items[id]) return twitchChatClient.say(channel, `⚠️ Invalid ID. Could not find item #${id}.`).catch(()=>{});
                    if (borrowsDB.items[id].status === 'returned') return twitchChatClient.say(channel, `⚠️ Item #${id} was already returned to the owner!`).catch(()=>{});
                    
                    const oldRecipient = borrowsDB.items[id].recipient;
                    borrowsDB.items[id].recipient = newRecipient;
                    borrowsDB.items[id].counted = false; // New recipient gets counted on return/confirm
                    saveBorrows();
                    
                    const transMsg = `🔄 Item #${id} ("${borrowsDB.items[id].item}") has been passed from @${oldRecipient} to @${newRecipient}! It still belongs to @${borrowsDB.items[id].owner}.`;
                    twitchChatClient.say(channel, transMsg).catch(()=>{});
                    return;
                }

                if ((trigger === '!setowner' || trigger === '!owner') && isMod) {
                    if (args.length < 3) return twitchChatClient.say(channel, `⚠️ Format: !setowner [ID] @new_owner`).catch(()=>{});
                    const id = args[1];
                    const newOwner = args[2].replace('@', '').toLowerCase();
                    
                    if (!borrowsDB.items[id]) return twitchChatClient.say(channel, `⚠️ Invalid ID. Could not find item #${id}.`).catch(()=>{});
                    if (borrowsDB.items[id].status === 'returned') return twitchChatClient.say(channel, `⚠️ Item #${id} was already returned!`).catch(()=>{});
                    
                    const oldOwner = borrowsDB.items[id].owner;
                    borrowsDB.items[id].owner = newOwner;
                    saveBorrows();
                    
                    const updateMsg = `✅ Item #${id} ("${borrowsDB.items[id].item}") is now registered as belonging to @${newOwner} (previously @${oldOwner}).`;
                    twitchChatClient.say(channel, updateMsg).catch(()=>{});
                    return;
                }

                // --- !return (!r): Marks items returned AND adds to Lifetime Sprites Indexed ---
                if ((trigger === '!return' || trigger === '!r') && isMod) {
                    const targetStr = args[1]?.trim().toLowerCase();
                    if (!targetStr) return twitchChatClient.say(channel, "⚠️ Format: !return [ID], !return all, or !return @user").catch(()=>{});
                    if (!borrowsDB.stats) borrowsDB.stats = {};

                    const finalizeReturn = (id) => {
                        const entry = borrowsDB.items[id];
                        if (!entry.counted) {
                            const rec = entry.recipient.toLowerCase();
                            borrowsDB.stats[rec] = (borrowsDB.stats[rec] || 0) + 1;
                            entry.counted = true;
                        }
                        entry.status = 'returned';
                    };
            
                    // 1. Return all items for a specific @user (counts toward Lifetime stats)
                    if (targetStr.startsWith('@')) {
                        const targetUser = targetStr.replace('@', '').toLowerCase();
                        const userIds = Object.keys(borrowsDB.items).filter(k => 
                            (borrowsDB.items[k].status === 'active' || borrowsDB.items[k].status === 'inactive') && 
                            borrowsDB.items[k].recipient.toLowerCase() === targetUser
                        );
                        
                        if (userIds.length === 0) return twitchChatClient.say(channel, `⚠️ @${targetUser} has no active or pending items to return!`).catch(()=>{});
                        
                        let returnedItems = [];
                        for (const id of userIds) {
                            finalizeReturn(id);
                            returnedItems.push(borrowsDB.items[id].item);
                        }
                        saveBorrows();
                        
                        twitchChatClient.say(channel, `✅ Returned & counted for @${targetUser} (🌟 Lifetime: ${borrowsDB.stats[targetUser] || 0}): ${returnedItems.join(', ')}`).catch(()=>{});
                        return;
                    }
            
                    // 2. Return ALL active & pending items globally (counts toward Lifetime stats)
                    if (targetStr === 'all') {
                        const activeIds = Object.keys(borrowsDB.items).filter(k => 
                            borrowsDB.items[k].status === 'active' || borrowsDB.items[k].status === 'inactive'
                        );
                        if (activeIds.length === 0) return twitchChatClient.say(channel, "🎒 No active or pending items to return!").catch(()=>{});
                        
                        for (const id of activeIds) {
                            finalizeReturn(id);
                        }
                        saveBorrows();
                        twitchChatClient.say(channel, `✅ ALL ${activeIds.length} active/pending item(s) have been returned and added to Lifetime Index stats!`).catch(()=>{});
                        return;
                    }
            
                    // 3. Return by Tracking ID(s)
                    const idsToReturn = args.slice(1).join(' ').split(',').map(id => parseInt(id.trim(), 10)).filter(id => !isNaN(id));
                    if (idsToReturn.length === 0) return twitchChatClient.say(channel, "⚠️ Invalid ID format! Use !return [ID], !return @user, or !return all.").catch(()=>{});
            
                    let returned = [];
                    for (const id of idsToReturn) {
                        if (borrowsDB.items[id] && (borrowsDB.items[id].status === 'active' || borrowsDB.items[id].status === 'inactive')) {
                            finalizeReturn(id);
                            returned.push(`[ID: ${id}] ${borrowsDB.items[id].item} (@${borrowsDB.items[id].recipient})`);
                        }
                    }
                    
                    if (returned.length > 0) {
                        saveBorrows();
                        twitchChatClient.say(channel, `✅ Returned & counted: ${returned.join(' | ')}`).catch(()=>{});
                    } else {
                        twitchChatClient.say(channel, "⚠️ None of those IDs were found or they are already returned.").catch(()=>{});
                    }
                    return;
                }

                // --- !clearitem (!drop / !wipe): Clears items WITHOUT adding to Lifetime stats ---
                if ((trigger === '!clearitem' || trigger === '!drop' || trigger === '!wipe') && isMod) {
                    const targetStr = args[1]?.trim().toLowerCase();
                    if (!targetStr) return twitchChatClient.say(channel, "⚠️ Format: !clearitem [ID], !clearitem all, or !clearitem @user").catch(()=>{});
                    if (!borrowsDB.stats) borrowsDB.stats = {};

                    const finalizeClearWithoutStat = (id) => {
                        const entry = borrowsDB.items[id];
                        // If the item was already counted in an earlier !confirm, roll back -1 so it isn't counted
                        if (entry.counted) {
                            const rec = entry.recipient.toLowerCase();
                            borrowsDB.stats[rec] = Math.max(0, (borrowsDB.stats[rec] || 1) - 1);
                            entry.counted = false;
                        }
                        entry.status = 'returned';
                    };

                    // 1. Clear all items for a specific @user WITHOUT counting stats
                    if (targetStr.startsWith('@')) {
                        const targetUser = targetStr.replace('@', '').toLowerCase();
                        const userIds = Object.keys(borrowsDB.items).filter(k => 
                            (borrowsDB.items[k].status === 'active' || borrowsDB.items[k].status === 'inactive') && 
                            borrowsDB.items[k].recipient.toLowerCase() === targetUser
                        );
                        
                        if (userIds.length === 0) return twitchChatClient.say(channel, `⚠️ @${targetUser} has no active or pending items to clear!`).catch(()=>{});
                        
                        let clearedItems = [];
                        for (const id of userIds) {
                            finalizeClearWithoutStat(id);
                            clearedItems.push(borrowsDB.items[id].item);
                        }
                        saveBorrows();
                        
                        twitchChatClient.say(channel, `🗑️ Cleared (uncounted) for @${targetUser}: ${clearedItems.join(', ')}`).catch(()=>{});
                        return;
                    }

                    // 2. Clear ALL active & pending items globally WITHOUT counting stats
                    if (targetStr === 'all') {
                        const activeIds = Object.keys(borrowsDB.items).filter(k => 
                            borrowsDB.items[k].status === 'active' || borrowsDB.items[k].status === 'inactive'
                        );
                        if (activeIds.length === 0) return twitchChatClient.say(channel, "🎒 No active or pending items to clear!").catch(()=>{});
                        
                        for (const id of activeIds) {
                            finalizeClearWithoutStat(id);
                        }
                        saveBorrows();
                        twitchChatClient.say(channel, `🗑️ Wiped ALL ${activeIds.length} active/pending item(s) without adding to Lifetime stats!`).catch(()=>{});
                        return;
                    }

                    // 3. Clear by Tracking ID(s) WITHOUT counting stats
                    const idsToClear = args.slice(1).join(' ').split(',').map(id => parseInt(id.trim(), 10)).filter(id => !isNaN(id));
                    if (idsToClear.length === 0) return twitchChatClient.say(channel, "⚠️ Invalid ID format! Use !clearitem [ID], !clearitem @user, or !clearitem all.").catch(()=>{});

                    let cleared = [];
                    for (const id of idsToClear) {
                        if (borrowsDB.items[id] && (borrowsDB.items[id].status === 'active' || borrowsDB.items[id].status === 'inactive')) {
                            finalizeClearWithoutStat(id);
                            cleared.push(`[ID: ${id}] ${borrowsDB.items[id].item} (@${borrowsDB.items[id].recipient})`);
                        }
                    }

                    if (cleared.length > 0) {
                        saveBorrows();
                        twitchChatClient.say(channel, `🗑️ Cleared (uncounted): ${cleared.join(' | ')}`).catch(()=>{});
                    } else {
                        twitchChatClient.say(channel, "⚠️ None of those IDs were found or they are already cleared.").catch(()=>{});
                    }
                    return;
                }

                if (trigger === '!pending' && isMod) {
                    const allItems = Object.entries(borrowsDB.items).filter(([id, data]) => data.status !== 'returned');
                    
                    if (allItems.length === 0) {
                        return twitchChatClient.say(channel, "🎒 No items are pending or active!").catch(()=>{});
                    }
        
                    twitchChatClient.say(channel, `🎒 Item Tracker (${allItems.length}):`).catch(()=>{});
                    
                    for (const [id, data] of allItems) {
                        const statusTag = data.status === 'active' ? '[HAS]' : '[WANTS]';
                        const ownerTag = data.status === 'active' ? ` (Owner: @${data.owner})` : '';
                        const msg = `ID: ${id} ${statusTag} ${data.item} — @${data.recipient}${ownerTag}`;
                        twitchChatClient.say(channel, msg).catch(()=>{});
                    }
                    return;
                }

// --- CHEST COUNTER & SPOTTER LEADERBOARD COMMANDS ---
                if (chestsDB.activePoll && ['!yes', '!no', '!y', '!n'].includes(trigger)) {
                    if (trigger === '!yes' || trigger === '!y') {
                        chatFallbackVotes.no.delete(chatUsername);
                        chatFallbackVotes.yes.add(chatUsername);
                    } else {
                        chatFallbackVotes.yes.delete(chatUsername);
                        chatFallbackVotes.no.add(chatUsername);
                    }
                    return;
                }

const chestCommands = [
    '!chests', '!chest', '!chestcount', '!addchest', '!removechest', '!delchest',
    '!setchests', '!undochest', '!spotters', '!topspotters', '!lifetimespotters',
    '!dailyspotters', '!todayspotters', '!chestfont', '!chestmilestone',
    '!chestpolls', '!resetdailychests', '!jackpot', '!chestchat', '!chestspam'
];
                if (chestCommands.includes(trigger)) {
                    checkDailyChestReset();

                    // 1. View Chest Counter & Luck % (Everyone)
                    if (trigger === '!chests' || trigger === '!chest' || trigger === '!chestcount') {
                        const prob = (1 - Math.pow(1 - (1 / chestsDB.odds), chestsDB.count)) * 100;
                        twitchChatClient.say(
                            channel,
                            `🧰 Chests Opened: ${chestsDB.count.toLocaleString()} (Today: ${chestsDB.dailyChests.toLocaleString()}) | 🍀 Cumulative Luck (1 in ${chestsDB.odds.toLocaleString()}): ${prob.toFixed(4)}%`
                        ).catch(() => {});
                        return;
                    }

                    // 2. Daily & Lifetime Spotter Leaderboards (Everyone)
                    if (['!spotters', '!topspotters', '!lifetimespotters', '!dailyspotters', '!todayspotters'].includes(trigger)) {
                        const isDaily = trigger === '!dailyspotters' || trigger === '!todayspotters' || args[1]?.toLowerCase() === 'daily' || args[1]?.toLowerCase() === 'today';
                        const boardData = isDaily ? (chestsDB.dailySpotters || {}) : (chestsDB.lifetimeSpotters || {});
                        const title = isDaily ? `☀️ Today's Top Chest Spotters` : `🏆 Lifetime Top Chest Spotters`;

                        const sorted = Object.entries(boardData)
                            .filter(([, count]) => count > 0)
                            .sort((a, b) => b[1] - a[1])
                            .slice(0, 5)
                            .map(([user, count], idx) => `#${idx + 1} @${user} (${count.toLocaleString()})`);

                        const listText = sorted.length > 0
                            ? sorted.join(' | ')
                            : `No chests spotted ${isDaily ? 'today' : 'yet'}! Type !addchest when you see me open or break a chest!`;

                        twitchChatClient.say(channel, `${title}: ${listText}`).catch(() => {});
                        return;
                    }

		    // 3. !addchest [amount]
                    if (trigger === '!addchest') {
                        const forcePoll = args[1]?.toLowerCase() === 'poll';
                        const rawAmt = forcePoll ? args[2] : args[1];
                        const amount = rawAmt && !isNaN(parseInt(rawAmt, 10)) ? Math.max(1, parseInt(rawAmt, 10)) : 1;

                        if (isMod && !forcePoll) {
                            const hitMilestone = modifyChestCount(chestsDB.count + amount, true);
                            const msg = `🧰 +${amount} Chest${amount > 1 ? 's' : ''} added! Total: ${chestsDB.count.toLocaleString()} (Today: ${chestsDB.dailyChests.toLocaleString()})${hitMilestone ? ' 🎉 MILESTONE REACHED!' : ''}`;
                            if (chestsDB.quietMode) {
                                logTwitchAction(msg);
                            } else {
                                twitchChatClient.say(channel, msg).catch(() => {});
                            }
                            return;
                        }

                        if (!chestsDB.allowViewerPolls) {
                            return twitchChatClient.say(channel, `⚠️ Viewer !addchest polls are currently paused!`).catch(() => {});
                        }
                        if (chestsDB.activePoll) {
                            return twitchChatClient.say(channel, `🗳️ A chest poll is already active! Vote in the poll or type !yes / !no!`).catch(() => {});
                        }
                        const cooldownRemaining = Math.ceil(((lastChestPollEnd + (chestsDB.pollCooldownSec * 1000)) - Date.now()) / 1000);
                        if (cooldownRemaining > 0) {
                            return twitchChatClient.say(channel, `⏳ Please wait ${cooldownRemaining}s before starting another chest poll!`).catch(() => {});
                        }

                        startViewerChestPoll(channel, tags['display-name'] || tags.username, Math.min(5, amount));
                        return;
                    }

                    // --- MODERATOR & STREAMER ONLY COMMANDS BELOW ---
                    if (!isMod) return;

		    // 4. Remove Chest(s): !removechest [amount] or !delchest [amount]
                    if (trigger === '!removechest' || trigger === '!delchest') {
                        const amount = args[1] && !isNaN(parseInt(args[1], 10)) ? Math.max(1, parseInt(args[1], 10)) : 1;
                        modifyChestCount(chestsDB.count - amount, false);
                        const msg = `🧰 -${amount} Chest${amount > 1 ? 's' : ''} removed. Total: ${chestsDB.count.toLocaleString()} (Today: ${chestsDB.dailyChests.toLocaleString()})`;
                        if (chestsDB.quietMode) {
                            logTwitchAction(msg);
                        } else {
                            twitchChatClient.say(channel, msg).catch(() => {});
                        }
                        return;
                    }

                    // 5. Set Exact Chest Count: !setchests [number]
                    if (trigger === '!setchests') {
                        const exact = parseInt(args[1], 10);
                        if (isNaN(exact) || exact < 0) return twitchChatClient.say(channel, `⚠️ Format: !setchests [number]`).catch(() => {});
                        modifyChestCount(exact, false);
                        twitchChatClient.say(channel, `🧰 Chest count set to ${chestsDB.count.toLocaleString()}.`).catch(() => {});
                        return;
                    }

                    // 6. Undo Last Chest Change: !undochest
                    if (trigger === '!undochest') {
                        if (!chestsDB.history || chestsDB.history.length === 0) {
                            return twitchChatClient.say(channel, `⚠️ No previous chest history to undo!`).catch(() => {});
                        }
                        const prev = chestsDB.history.pop();
                        chestsDB.count = prev.count;
                        chestsDB.dailyChests = prev.dailyChests;
                        chestsDB.lastEvent = { type: 'set', amount: 0, timestamp: Date.now() };
                        saveChests();
                        twitchChatClient.say(channel, `⏪ Undid last change! Chest count restored to ${chestsDB.count.toLocaleString()}.`).catch(() => {});
                        return;
                    }

                    // 7. Change OBS Font Live: !chestfont [Google Font Name]
                    if (trigger === '!chestfont') {
                        const newFont = args.slice(1).join(' ').trim();
                        if (!newFont) return twitchChatClient.say(channel, `⚠️ Format: !chestfont [Google Font Name] (e.g., !chestfont Bangers, !chestfont Press Start 2P)`).catch(() => {});
                        chestsDB.obsStyle.fontFamily = newFont;
                        saveChests();
                        twitchChatClient.say(channel, `🎨 OBS Chest Counter font updated to "${newFont}"!`).catch(() => {});
                        return;
                    }

                    // 8. Change Milestone Interval: !chestmilestone 50
                    if (trigger === '!chestmilestone') {
                        const interval = parseInt(args[1], 10);
                        if (isNaN(interval) || interval < 1) return twitchChatClient.say(channel, `⚠️ Format: !chestmilestone [every X chests] (e.g., !chestmilestone 100)`).catch(() => {});
                        chestsDB.milestoneEvery = interval;
                        saveChests();
                        twitchChatClient.say(channel, `🎉 OBS Milestone celebration set to fire every ${interval.toLocaleString()} chests!`).catch(() => {});
                        return;
                    }

                    // 9. Toggle Viewer Polls On/Off: !chestpolls
                    if (trigger === '!chestpolls') {
                        chestsDB.allowViewerPolls = !chestsDB.allowViewerPolls;
                        saveChests();
                        twitchChatClient.say(channel, `🗳️ Viewer !addchest polls are now ${chestsDB.allowViewerPolls ? '🟢 ENABLED' : '🔴 PAUSED'}.`).catch(() => {});
                        return;
                    }

                    // 10. Manual Daily Reset: !resetdailychests
                    if (trigger === '!resetdailychests') {
                        chestsDB.dailyChests = 0;
                        chestsDB.dailySpotters = {};
                        saveChests();
                        twitchChatClient.say(channel, `☀️ Today's chest counter and daily spotter leaderboard have been reset!`).catch(() => {});
                        return;
                    }

                    // 11. 1-in-700k Jackpot Finale: !jackpot
                    if (trigger === '!jackpot') {
                        const probBeaten = (1 - Math.pow(1 - (1 / chestsDB.odds), chestsDB.count)) * 100;
                        chestsDB.lastEvent = { type: 'jackpot', amount: 0, timestamp: Date.now() };
                        saveChests();
                        twitchChatClient.say(
                            channel,
                            `🏆🚨 JACKPOT HIT ON CHEST #${chestsDB.count.toLocaleString()}! Beat the 1-in-700,000 odds at ${probBeaten.toFixed(4)}% cumulative luck! 🚨🏆`
                        ).catch(() => {});
                        return;
                    }
                }

// 12. Toggle Chat Confirmations: !chestchat or !chestspam
if (trigger === '!chestchat' || trigger === '!chestspam') {
    chestsDB.quietMode = !chestsDB.quietMode;
    saveChests();
    twitchChatClient.say(
        channel,
        `🧰 Chest chat confirmations are now ${chestsDB.quietMode ? '🔴 MUTED (Quiet Mode ON — Ticks update silently on OBS)' : '🟢 ACTIVE (Chat confirmations ON)'}`
    ).catch(() => {});
    return;
}

                if (trigger === '!quote') {
                    if (args[1] === 'add' && isMod) {
                        const quoteParts = message.replace('!quote add', '').trim().split('-');
                        if (quoteParts.length < 2) return twitchChatClient.say(channel, `⚠️ Format: !quote add Funny text - Person`).catch(()=>{});
                        const who = quoteParts.pop().trim(); const text = quoteParts.join('-').trim();
                        quotesDB.push({ text, addedBy: who, submitter: tags.username, date: Date.now(), game: cachedBroadcasterProfile.currentGame });
                        saveQuotes(); twitchChatClient.say(channel, `✅ Quote #${quotesDB.length} added to the pond book!`).catch(()=>{}); return;
                    }
                    if (quotesDB.length === 0) return twitchChatClient.say(channel, `💬 No quotes in the pond yet!`).catch(()=>{});
                    let q; let qIdx = -1;
                    if (args[1] && !isNaN(args[1])) { qIdx = parseInt(args[1]) - 1; if (quotesDB[qIdx]) q = quotesDB[qIdx]; }
                    if (!q) { qIdx = Math.floor(Math.random() * quotesDB.length); q = quotesDB[qIdx]; }
                    const dateStr = new Date(q.date).toLocaleDateString();
                    const gameStr = q.game ? ` [${q.game}]` : '';
                    twitchChatClient.say(channel, `💬 "${q.text}" - ${q.addedBy} (Quote #${qIdx + 1}${gameStr} on ${dateStr})`).catch(()=>{});
                }
            });
        }
    } catch (e) { console.error("Profile Twitch Fetch Error:", explainTwitchError(e)); }
}

async function cacheTwitchRoles() {
    try {
        const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
        const broadcasterId = process.env.TWITCH_BROADCASTER_ID;
        async function fetchAll(endpoint) {
            let results = []; let cursor = '';
            do {
                const url = `https://api.twitch.tv/helix/${endpoint}?broadcaster_id=${broadcasterId}&first=100${cursor ? `&after=${cursor}` : ''}`;
                const res = await axios.get(url, { headers });
                results.push(...res.data.data.map(u => u.user_id));
                cursor = res.data.pagination ? res.data.pagination.cursor : '';
            } while (cursor);
            return results;
        }
        cachedTwitchRoles.subs = await fetchAll('subscriptions');
        cachedTwitchRoles.vips = await fetchAll('channels/vips');
        cachedTwitchRoles.mods = await fetchAll('moderation/moderators');
        cachedTwitchRoles.lastUpdated = Date.now();
    } catch (e) { console.error("Role Caching Error:", explainTwitchError(e)); } 
}

let lastSyncMonth = -1; 
async function runHourlyMaintenance() {
    await fetchBroadcasterProfile(); 
    await cacheTwitchRoles(); await new Promise(res => setTimeout(res, 5000)); 
    await autoSyncSchedule(); await new Promise(res => setTimeout(res, 5000));
    await autoShareClips(); await new Promise(res => setTimeout(res, 5000));
    
    const today = new Date(); 
    if (today.getDate() === 2 && today.getMonth() !== lastSyncMonth) {
        lastSyncMonth = today.getMonth(); await autoSyncAllRoles(); 
    }
}

async function updateGamingVC() {
    if (!process.env.CHANNEL_CURRENT_GAME) return;
    try {
        const channel = await client.channels.fetch(process.env.CHANNEL_CURRENT_GAME).catch(()=>null);
        if (!channel || channel.type !== ChannelType.GuildVoice) return;

        let newName = '〔🎮〕Gaming VC';
        const streamingMember = channel.members.find(m => m.voice.streaming);

        if (streamingMember) {
            const playingActivity = streamingMember.presence?.activities.find(a => a.type === 0);
            if (playingActivity && playingActivity.name) { newName = `🎮 Playing: ${playingActivity.name}`.substring(0, 100); } 
            else { newName = `🎮 Screen Sharing`; }
        }

        if (channel.name !== newName) { await channel.setName(newName); }
    } catch (e) {}
}

async function runBackgroundTasks() {
    await fetchBroadcasterProfile();
    updateChannelStats(); setInterval(updateChannelStats, 15 * 60 * 1000);
    monitorStreamStatus(); setInterval(monitorStreamStatus, 5 * 60 * 1000);
    updateGamingVC(); setInterval(updateGamingVC, 5 * 60 * 1000);
    updateChestVC(); setInterval(updateChestVC, 60 * 60 * 1000);
    setInterval(processGiveaways, 60 * 1000);
    setInterval(processTempRoles, 60 * 1000);
    setInterval(processAutomessages, 60 * 1000);
    setInterval(processTwitchTimers, 60 * 1000);
    setInterval(processQueueAFK, 5 * 60 * 1000);
    runHourlyMaintenance(); setInterval(runHourlyMaintenance, 60 * 60 * 1000);
}

async function processQueueAFK() {
    if (queueDB.list.length === 0) return;
    const now = Date.now();
    const timeoutMs = 30 * 60 * 1000; // 30 minutes
    let removedUsers = [];

    queueDB.list = queueDB.list.filter(user => {
        const lastActive = user.lastActive || user.timestamp; // Fallback to join time
        if (now - lastActive > timeoutMs) { removedUsers.push(user.username); return false; }
        return true;
    });

    if (removedUsers.length > 0) {
        saveQueue();
        const sweepMsg = `🧹 **AFK Sweeper:** Auto-removed ${removedUsers.length} inactive user(s) from the queue (${removedUsers.join(', ')}).`;
        logTwitchAction(sweepMsg);
        
        if (twitchChatClient && cachedBroadcasterProfile.login) {
            twitchChatClient.say(`#${cachedBroadcasterProfile.login}`, `🧹 Swept ${removedUsers.length} inactive frogs from the queue! Please remember to chat at least once every 30 mins to keep your spot.`).catch(()=>{});
        }
    }
}

client.on('messageCreate', async message => {
    if (message.author.bot) return;

    if (process.env.CHANNEL_TWITCH_LOGS && message.channel.id === process.env.CHANNEL_TWITCH_LOGS && message.content.startsWith('!')) {
        if (twitchChatClient) {
            // Checks for Admin Perms, matched .env IDs, OR literal role names!
            const isDiscordMod = message.member && (
                message.member.permissions.has(PermissionFlagsBits.Administrator) || 
                IMMUNE_MOD_ROLES.some(r => message.member.roles.cache.has(r)) ||
                message.member.roles.cache.some(r => r.name.toLowerCase().includes('frogerator') || r.name.toLowerCase().includes('admin'))
            );
            const pseudoTags = { username: message.author.username.replace(/\s+/g, ''), 'user-id': userMappings[message.author.id] || '0', badges: isDiscordMod ? { broadcaster: '1' } : {} };
            twitchChatClient.emit('message', `#${cachedBroadcasterProfile.login}`, pseudoTags, message.content, false);
        }
        return;
    }

    const args = message.content.trim().split(' '); const trigger = args[0].toLowerCase();
    
    if (customCommandsDB[trigger]) {
        const response = customCommandsDB[trigger].replace(/{user}/gi, `<@${message.author.id}>`);
        message.reply(response).catch(()=>{}); return;
    }
    
    processCrossPlatformAutoResponses(message.content, message.author.id, false, (replyStr) => {
        message.reply(replyStr).catch(()=>{});
    });
});

async function processTwitchTimers() {
    if (!isStreamLive || !twitchChatClient || recentChatMessages < 10) return;
    const now = Date.now(); const channelName = cachedBroadcasterProfile.login; let fired = false;

    for (let i = 0; i < twitchTimersDB.independent.length; i++) {
        let t = twitchTimersDB.independent[i];
        if (now >= t.nextPost) {
            twitchChatClient.say(`#${channelName}`, t.message).catch(()=>{});
            t.nextPost = now + (t.intervalMins * 60000); saveTwitchTimers();
            fired = true; break; 
        }
    }
    if (!fired && twitchTimersDB.global.length > 0 && now >= twitchTimersDB.nextGlobal) {
        twitchChatClient.say(`#${channelName}`, twitchTimersDB.global[twitchTimersDB.globalIndex]).catch(()=>{});
        twitchTimersDB.globalIndex = (twitchTimersDB.globalIndex + 1) % twitchTimersDB.global.length;
        twitchTimersDB.nextGlobal = now + (15 * 60000); saveTwitchTimers();
        fired = true;
    }
    if (fired) recentChatMessages = 0; 
}

async function syncUserRoles(discordId, guild) {
    const twitchUserId = userMappings[discordId];
    const member = await guild.members.fetch(discordId).catch(() => null);
    if (!member) return { success: false, reason: "Member not found in server." };
    if (!twitchUserId) return { success: false, reason: "Not linked." };
    if (!cachedTwitchRoles.lastUpdated) await cacheTwitchRoles();

    let status;
    try {
        const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
        const handleApiError = (e) => { if (e.response && e.response.status === 401) throw new Error('TWITCH_UNAUTHORIZED'); };

        let isSub = cachedTwitchRoles.subs.includes(twitchUserId);
        let isVip = cachedTwitchRoles.vips.includes(twitchUserId);
        let isMod = cachedTwitchRoles.mods.includes(twitchUserId);
        let isFollower = false;
        
        try { 
            const fRes = await axios.get(`https://api.twitch.tv/helix/channels/followers?broadcaster_id=${process.env.TWITCH_BROADCASTER_ID}&user_id=${twitchUserId}`, { headers }); 
            if (fRes.data.data.length > 0) isFollower = true; 
        } catch(e) { handleApiError(e); }

        const userRes = await axios.get(`https://api.twitch.tv/helix/users?id=${twitchUserId}`, { headers });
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

    const manualRoles = manualRolesDB[discordId] || [];
    manualRoles.forEach(r => { if (r && !rolesToAdd.includes(r)) rolesToAdd.push(r); });

    const managedRoles = [process.env.ROLE_FOLLOWER, process.env.ROLE_SUBSCRIBER, process.env.ROLE_VIP, process.env.ROLE_MODERATOR, ROLE_TWITCH_REGULAR].filter(Boolean);
    await member.roles.remove(managedRoles).catch(()=>{});
    if (rolesToAdd.length > 0) await member.roles.add(rolesToAdd).catch(()=>{});

    twitchNamesCache[discordId] = status.twitchName; saveTwitchNames();
    const isModRole = IMMUNE_MOD_ROLES.some(r => member.roles.cache.has(r) || rolesToAdd.includes(r));
    const hasVipAccess = rolesToAdd.includes(process.env.ROLE_VIP) || rolesToAdd.includes(ROLE_TWITCH_REGULAR) || isModRole;
    
    let nicknameUpdated = false;
    if (!hasVipAccess) {
        const currentName = member.nickname || member.user.username;
        if (currentName.toLowerCase() !== status.twitchName.toLowerCase()) {
            try { await member.setNickname(status.twitchName); nicknameUpdated = true; } catch (e) {}
        }
    }
    return { success: true, status, manualRoles, nicknameUpdated };
}

client.on('guildMemberUpdate', async (oldMember, newMember) => {
    if (oldMember.nickname === newMember.nickname) return; 
    const twitchId = userMappings[newMember.id]; const twitchName = twitchNamesCache[newMember.id];
    if (!twitchId || !twitchName) return; 
    if (IMMUNE_MOD_ROLES.some(r => newMember.roles.cache.has(r))) return;
    if ((process.env.ROLE_VIP && newMember.roles.cache.has(process.env.ROLE_VIP)) || (process.env.ROLE_TWITCH_REGULAR && newMember.roles.cache.has(ROLE_TWITCH_REGULAR))) return; 

    const currentName = newMember.nickname || newMember.user.username;
    if (currentName.toLowerCase() !== twitchName.toLowerCase()) {
        try { await newMember.setNickname(twitchName); } catch (e) {}
    }
});

async function autoSyncAllRoles() {
    try {
        const guild = await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
        for (const discordId of Object.keys(userMappings)) { await syncUserRoles(discordId, guild); await new Promise(res => setTimeout(res, 1000)); }
    } catch (error) {}
}

async function monitorStreamStatus() {
    // tmi.js handles reconnections automatically
    if (!process.env.CHANNEL_ANNOUNCEMENTS) return;
    const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };

    try {
        const streamRes = await axios.get(`https://api.twitch.tv/helix/streams?user_id=${process.env.TWITCH_BROADCASTER_ID}`, { headers });
        const streamData = streamRes.data.data;
        const channel = await client.channels.fetch(process.env.CHANNEL_ANNOUNCEMENTS).catch(() => null);
        if (!channel) return;

        const messages = await channel.messages.fetch({ limit: 15 });
        const existingMessage = messages.find(m => m.author.id === client.user.id && m.embeds.length > 0 && m.embeds[0].footer?.text.includes('Live Updates Active'));

        if (streamData.length > 0) {
            isStreamLive = true;
            const stream = streamData[0];
            const avatarUrl = cachedBroadcasterProfile.avatarUrl || 'https://static-cdn.jtvnw.net/user-default-pictures-uv/13e5f928-86d4-469b-ad2d-20d046cda62f-profile_image-300x300.png';
            const streamUrl = `https://twitch.tv/${cachedBroadcasterProfile.login || stream.user_login}`;
            const thumbnailUrl = stream.thumbnail_url.replace('{width}', '1280').replace('{height}', '720') + `?t=${Date.now()}`;
            const uptime = Math.floor((Date.now() - new Date(stream.started_at).getTime()) / 60000);
            const uptimeString = Math.floor(uptime / 60) > 0 ? `${Math.floor(uptime / 60)}h ${uptime % 60}m` : `${uptime % 60}m`;

            const liveEmbed = new EmbedBuilder().setColor('#a8d64d').setAuthor({ name: `${stream.user_name} is LIVE on Twitch!`, iconURL: avatarUrl, url: streamUrl }).setTitle(stream.title || 'Untitled Stream').setURL(streamUrl).setImage(thumbnailUrl).addFields({ name: '🎮 Game', value: stream.game_name || 'Just Chatting', inline: true }, { name: '👥 Viewers', value: `${stream.viewer_count}`, inline: true }, { name: '⏰ Uptime', value: uptimeString, inline: true }).setFooter({ text: '🔴 Live Updates Active • Auto-refreshes every 5 mins' }).setTimestamp();
            const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('Watch Stream').setStyle(ButtonStyle.Link).setURL(streamUrl));
            const pingText = process.env.ROLE_ANNOUNCEMENT_PING ? `<@&${process.env.ROLE_ANNOUNCEMENT_PING}>` : '@everyone';
            
            if (existingMessage) await existingMessage.edit({ content: `Hey ${pingText}, **${stream.user_name}** is live! 🐸`, embeds: [liveEmbed], components: [row] });
            else await channel.send({ content: `Hey ${pingText}, **${stream.user_name}** is live! 🐸`, embeds: [liveEmbed], components: [row] });

            try {
                const guild = await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
                const events = await guild.scheduledEvents.fetch();
                const targetEvent = events.find(e => e.entityMetadata?.location?.includes('twitch.tv') && (e.status === 2 || (e.status === 1 && Math.abs(e.scheduledStartTimestamp - Date.now()) < 2 * 60 * 60 * 1000)));
                if (targetEvent) {
                    let updates = {};
                    if (targetEvent.status === 1 && targetEvent.name !== stream.title.substring(0, 100)) updates.name = stream.title.substring(0, 100);
                    if (targetEvent.status === 1) updates.status = 2; 
                    if (targetEvent.status === 2 || updates.status === 2) {
                        if (targetEvent.scheduledEndTimestamp && targetEvent.scheduledEndTimestamp - Date.now() < 60 * 60 * 1000) updates.scheduledEndTime = new Date(Date.now() + 2 * 60 * 60 * 1000);
                    }
                    if (Object.keys(updates).length > 0) await targetEvent.edit(updates);
                }
            } catch (e) {}
        } else {
            isStreamLive = false;
            if (existingMessage) {
                const offlineEmbed = EmbedBuilder.from(existingMessage.embeds[0]).setColor('#36393e').setAuthor({ name: `${existingMessage.embeds[0].author.name.replace('is LIVE', 'was live')}` }).setTitle(`[OFFLINE] ${existingMessage.embeds[0].title}`).setFooter({ text: '⚪ Stream Ended' }).setTimestamp(new Date()); 
                await existingMessage.edit({ content: `*This stream has ended. Catch the next one!*`, embeds: [offlineEmbed], components: [] });
                
                try {
                    const guild = await client.guilds.fetch(process.env.DISCORD_GUILD_ID); const events = await guild.scheduledEvents.fetch();
                    const activeEvent = events.find(e => e.entityMetadata?.location?.includes(`twitch.tv/${cachedBroadcasterProfile.login}`) && e.status === 2);
                    if (activeEvent) await activeEvent.edit({ status: 3 }); 
                } catch (err) {}
            }
        }
    } catch (error) {}
}

async function autoShareClips() {
    if (!process.env.CHANNEL_CLIPS) return;
    try {
        const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
        const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        
        const clipRes = await axios.get(`https://api.twitch.tv/helix/clips?broadcaster_id=${process.env.TWITCH_BROADCASTER_ID}&started_at=${yesterday}&first=10`, { headers });
        const clips = clipRes.data.data.sort((a, b) => b.view_count - a.view_count);
        const newClip = clips.find(c => !postedClipsDB.includes(c.id));
        if (newClip) {
            postedClipsDB.push(newClip.id); if (postedClipsDB.length > 100) postedClipsDB.shift(); savePostedClips();
            const channel = await client.channels.fetch(process.env.CHANNEL_CLIPS).catch(() => null);
            if (channel) {
                let creatorTag = newClip.creator_name;
                try {
                    const uRes = await axios.get(`https://api.twitch.tv/helix/users?login=${newClip.creator_name}`, { headers });
                    if (uRes.data.data.length > 0) {
                        const creatorId = uRes.data.data[0].id;
                        const discordId = Object.keys(userMappings).find(key => userMappings[key] === creatorId);
                        if (discordId) creatorTag = `<@${discordId}>`;
                    }
                } catch(e) {}
                await channel.send(`🎬 **Trending Clip!**\nCaught a great moment: **${newClip.title}** (Clipped by ${creatorTag} • 👁️ ${newClip.view_count} views)\n\n${newClip.url}`);
            }
        }

        const hlRes = await axios.get(`https://api.twitch.tv/helix/videos?user_id=${process.env.TWITCH_BROADCASTER_ID}&type=highlight&first=5`, { headers });
        const newHighlight = hlRes.data.data.find(v => !postedHighlightsDB.includes(v.id));
        if (newHighlight) {
            postedHighlightsDB.push(newHighlight.id); if (postedHighlightsDB.length > 50) postedHighlightsDB.shift(); savePostedHighlights();
            const channel = await client.channels.fetch(process.env.CHANNEL_CLIPS).catch(() => null);
            if (channel) await channel.send(`🎥 **New Stream Highlight!**\nCatch up on the latest edited VOD here: **${newHighlight.title}**\n\n${newHighlight.url}`);
        }
    } catch(error) {}
}

async function updateChannelStats() {
    const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
    try {
        if (process.env.CHANNEL_FOLLOWER_COUNT) {
            const fRes = await axios.get(`https://api.twitch.tv/helix/channels/followers?broadcaster_id=${process.env.TWITCH_BROADCASTER_ID}`, { headers });
            const followerChannel = await client.channels.fetch(process.env.CHANNEL_FOLLOWER_COUNT);
            if (followerChannel && followerChannel.name !== `Followers: ${fRes.data.total}`) await followerChannel.setName(`Followers: ${fRes.data.total}`);
        }
        if (process.env.CHANNEL_SUBSCRIBER_COUNT) {
            const sRes = await axios.get(`https://api.twitch.tv/helix/subscriptions?broadcaster_id=${process.env.TWITCH_BROADCASTER_ID}`, { headers });
            const subChannel = await client.channels.fetch(process.env.CHANNEL_SUBSCRIBER_COUNT);
            if (subChannel && subChannel.name !== `Subscribers: ${sRes.data.total}`) await subChannel.setName(`Subscribers: ${sRes.data.total}`);
        }
    } catch (error) {}
}

async function autoSyncSchedule(interaction = null, manualWipeCount = 0) {
    if (!isAutoSyncEnabled && !interaction && manualWipeCount === 0) return { success: true, added: 0, updated: 0, deleted: 0 };
    try {
        const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
        const schedRes = await axios.get(`https://api.twitch.tv/helix/schedule?broadcaster_id=${process.env.TWITCH_BROADCASTER_ID}&first=20`, { headers });
        const segments = schedRes.data.data.segments || [];
        const guild = await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
        const existingEvents = await guild.scheduledEvents.fetch();
        const targetLocation = `https://twitch.tv/${cachedBroadcasterProfile.login || 'pyranpu'}`;
        let addedCount = 0; let updatedCount = 0; let deletedCount = manualWipeCount; 
        const validTwitchSegments = [];

        for (const segment of segments) {
            const startTime = new Date(segment.start_time);
            if (segment.canceled_until || segment.is_canceled) continue; 
            const daysAway = (startTime.getTime() - Date.now()) / (1000 * 60 * 60 * 24);
            if (daysAway < -1 || (segment.is_recurring && daysAway > 7) || (!segment.is_recurring && daysAway > 20)) continue;
            if (validTwitchSegments.some(s => Math.abs(s.startTime.getTime() - startTime.getTime()) < 15 * 60 * 1000)) continue;
            validTwitchSegments.push({ name: (segment.title || 'Twitch Stream').substring(0, 100), startTime: startTime, endTime: segment.end_time ? new Date(segment.end_time) : new Date(startTime.getTime() + 2 * 60 * 60 * 1000), category: segment.category ? segment.category.name : 'Just Chatting', matchedDiscordEvent: null });
        }

        for (const event of existingEvents.values()) {
            if (event.entityMetadata?.location?.includes(targetLocation) && (event.status === 1 || event.status === 2)) {
                const matchingSegment = validTwitchSegments.find(s => Math.abs(event.scheduledStartTimestamp - s.startTime.getTime()) < 15 * 60 * 1000);
                if (matchingSegment) {
                    if (!matchingSegment.matchedDiscordEvent) {
                        matchingSegment.matchedDiscordEvent = event;
                        if (event.status === 1 && event.name !== matchingSegment.name) { await event.edit({ name: matchingSegment.name }); updatedCount++; }
                    } else if (event.creatorId === client.user.id) { await event.delete(); deletedCount++; }
                } else {
                    const canceledMatch = segments.find(s => (s.canceled_until || s.is_canceled) && Math.abs(event.scheduledStartTimestamp - new Date(s.start_time).getTime()) < 15 * 60 * 1000);
                    if (canceledMatch && event.creatorId === client.user.id && event.status === 1) { await event.delete(); deletedCount++; } 
                }
            }
        }

        for (const segment of validTwitchSegments) {
            if (!segment.matchedDiscordEvent) {
                if (segment.startTime.getTime() <= Date.now() + 60000) continue;
                let safeEndTime = segment.endTime;
                if (safeEndTime.getTime() <= segment.startTime.getTime() + 60000) safeEndTime = new Date(segment.startTime.getTime() + 2 * 60 * 60 * 1000);
                try {
                    await guild.scheduledEvents.create({ name: segment.name, scheduledStartTime: segment.startTime, scheduledEndTime: safeEndTime, privacyLevel: 2, entityType: 3, entityMetadata: { location: targetLocation }, description: `Category: ${segment.category}\n\n*Synced automatically from Twitch schedule.*` });
                    addedCount++;
                } catch (e) { }
            }
        }
        return { success: true, added: addedCount, updated: updatedCount, deleted: deletedCount };
    } catch (error) { 
        let errReason = error.message;
        if (error.response) {
            if (error.response.status === 401) errReason = '401 Unauthorized: Invalid Token.';
            else if (error.response.status === 404) errReason = '404 Not Found: No schedule.';
            else errReason = `${error.response.status} API Error`;
        }
        return { success: false, reason: errReason };
    }
}

client.on('interactionCreate', async interaction => {
    if (interaction.isChatInputCommand()) {
        
        if (interaction.commandName === 'daily') {
            const now = Date.now(); const discordId = interaction.user.id;
            if (!userProfilesDB[discordId]) userProfilesDB[discordId] = { giveawaysEntered: 0, giveawaysWon: 0, manualBadges: [], coins: 0, lastDaily: 0 };
            const lastDaily = userProfilesDB[discordId].lastDaily || 0;
            if (now - lastDaily < 86400000) {
                const remaining = 86400000 - (now - lastDaily); const hours = Math.floor(remaining / 3600000); const mins = Math.floor((remaining % 3600000) / 60000);
                return interaction.reply({ content: `⏳ You have already searched the pond today! Please wait **${hours}h ${mins}m**.`, flags: MessageFlags.Ephemeral });
            }
            const drop = Math.floor(Math.random() * 101);
            userProfilesDB[discordId].coins = (userProfilesDB[discordId].coins || 0) + drop;
            userProfilesDB[discordId].lastDaily = now; saveUserProfiles();
            return interaction.reply({ content: `🐸 **Daily Claimed!** You found **${drop}** <:GreenFrogCoin:1544825879174193184> in the pond! You now have **${userProfilesDB[discordId].coins}** <:GreenFrogCoin:1544825879174193184>.`, flags: MessageFlags.Ephemeral });
        }

        if (interaction.commandName === 'buy-badge') {
            const discordId = interaction.user.id;
            if (!userProfilesDB[discordId]) userProfilesDB[discordId] = { giveawaysEntered: 0, giveawaysWon: 0, manualBadges: [], coins: 0 };
            
            let buyableOptions = [];
            badgeConfigDB.categories.forEach(cat => {
                cat.badges.forEach(b => { 
                    if (b.price) buyableOptions.push({ label: `${b.title} (${b.price} Coins)`, value: b.key, description: `Cost: ${b.price} Frog Coins`, emoji: { id: '1544825879174193184' } }); 
                });
            });

            if (buyableOptions.length === 0) return interaction.reply({ content: `❌ The badge shop is currently empty!`, flags: MessageFlags.Ephemeral });

            const row = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('select_buy_badge').setPlaceholder('Select a badge to purchase...').addOptions(buyableOptions));
            return interaction.reply({ content: `🛍️ **Welcome to the Pond Shop!**\nYou currently have **${userProfilesDB[discordId].coins || 0}** <:GreenFrogCoin:1544825879174193184>. Select a missed badge below to purchase it for your museum!`, components: [row], flags: MessageFlags.Ephemeral });
        }

        if (interaction.commandName === 'profile-color') {
            const member = await interaction.guild.members.fetch(interaction.user.id);
            const isVipOrSub = (process.env.ROLE_VIP && member.roles.cache.has(process.env.ROLE_VIP)) || (process.env.ROLE_SUBSCRIBER && member.roles.cache.has(process.env.ROLE_SUBSCRIBER)) || (ROLE_TWITCH_REGULAR && member.roles.cache.has(ROLE_TWITCH_REGULAR)) || IMMUNE_MOD_ROLES.some(r => member.roles.cache.has(r));
            if (!isVipOrSub) return interaction.reply({ content: '❌ You must be a Subscriber or VIP to customize your profile color!', flags: MessageFlags.Ephemeral });
            
            let hex = interaction.options.getString('hex');
            if (!hex.startsWith('#')) hex = '#' + hex;
            if (!/^#[0-9A-F]{6}$/i.test(hex)) return interaction.reply({ content: '❌ Invalid hex code! Please use a format like `#ff0000`.', flags: MessageFlags.Ephemeral });
            
            if (!userProfilesDB[interaction.user.id]) userProfilesDB[interaction.user.id] = { giveawaysEntered: 0, giveawaysWon: 0, manualBadges: [], coins: 0 };
            userProfilesDB[interaction.user.id].profileColor = hex; saveUserProfiles();
            return interaction.reply({ content: `✅ Profile color successfully changed to **${hex}**!`, flags: MessageFlags.Ephemeral });
        }

        if (interaction.commandName === 'leaderboard') {
            const category = interaction.options.getString('category');
            let dataArr = []; let title = ''; let desc = ''; let color = '#87bdd8';
            
            if (category === 'messages') {
                title = '💬 Top 10 Chatters'; desc = 'Most messages sent in Twitch Chat.';
                for (const [tId, data] of Object.entries(chatStatsDB)) {
                    const dId = Object.keys(userMappings).find(k => userMappings[k] === tId);
                    if (dId) dataArr.push({ id: dId, score: data.messages });
                }
            } else if (category === 'emotes') {
                title = '🐸 Top 10 Emote Spammers'; desc = 'Most emotes dropped in Twitch Chat.';
                for (const [tId, data] of Object.entries(chatStatsDB)) {
                    const dId = Object.keys(userMappings).find(k => userMappings[k] === tId);
                    if (dId) dataArr.push({ id: dId, score: data.emotesUsed || 0 });
                }
            } else if (category === 'wins') {
                title = '🏆 Top 10 Giveaway Winners'; desc = 'Most luck in the pond.';
                for (const [dId, data] of Object.entries(userProfilesDB)) {
                    if (data.giveawaysWon && data.giveawaysWon > 0) dataArr.push({ id: dId, score: data.giveawaysWon });
                }
            } else if (category === 'coins') {
                title = '<:GreenFrogCoin:1544825879174193184> Top 10 Wealthiest Frogs'; desc = 'Highest Frog Coin balances.'; color = '#f1c40f';
                for (const [dId, data] of Object.entries(userProfilesDB)) {
                    if (data.coins && data.coins > 0) dataArr.push({ id: dId, score: data.coins });
                }
            }
            
            dataArr.sort((a, b) => b.score - a.score); dataArr = dataArr.slice(0, 10);
            let listString = '';
            for (let i = 0; i < dataArr.length; i++) { listString += `**${i+1}.** <@${dataArr[i].id}> — **${dataArr[i].score.toLocaleString()}**\n`; }
            if (listString === '') listString = '*No data available yet!*';
            
            const embed = new EmbedBuilder().setColor(color).setTitle(title).setDescription(desc + '\n\n' + listString);
            return interaction.reply({ embeds: [embed] });
        }

        if (interaction.commandName === 'admin-award-badge') {
            const targetUser = interaction.options.getUser('user'); const badgeKey = interaction.options.getString('badge_key');
            if (!userProfilesDB[targetUser.id]) userProfilesDB[targetUser.id] = { giveawaysEntered: 0, giveawaysWon: 0, manualBadges: [], coins: 0 };
            if (!userProfilesDB[targetUser.id].manualBadges.includes(badgeKey)) {
                userProfilesDB[targetUser.id].manualBadges.push(badgeKey); saveUserProfiles();
                return interaction.reply({ content: `✅ Successfully awarded the **${badgeKey}** badge to <@${targetUser.id}>!`, flags: MessageFlags.Ephemeral });
            }
            return interaction.reply({ content: `⚠️ User already has that badge.`, flags: MessageFlags.Ephemeral });
        }

        if (interaction.commandName === 'admin-add-stats') {
            const targetUser = interaction.options.getUser('user'); 
            const bitsToAdd = interaction.options.getInteger('bits') || 0;
            const giftsToAdd = interaction.options.getInteger('gifts') || 0;
            
            const twitchId = userMappings[targetUser.id];
            if (!twitchId) return interaction.reply({ content: `❌ <@${targetUser.id}> is not linked to a Twitch account.`, flags: MessageFlags.Ephemeral });
            
            if (!chatStatsDB[twitchId]) chatStatsDB[twitchId] = { messages: 0, emotesUsed: 0, badges: {}, historicalBadges: {}, bits: 0, gifts: 0 };
            chatStatsDB[twitchId].bits = (chatStatsDB[twitchId].bits || 0) + bitsToAdd;
            chatStatsDB[twitchId].gifts = (chatStatsDB[twitchId].gifts || 0) + giftsToAdd;
            saveChatStats();
            
            return interaction.reply({ content: `✅ Added **${bitsToAdd} Bits** and **${giftsToAdd} Gifts** to <@${targetUser.id}>'s profile!`, flags: MessageFlags.Ephemeral });
        }

        if (interaction.commandName === 'admin-queue-settings') {
            return interaction.reply({ ...buildQueueSettingsPayload(), flags: MessageFlags.Ephemeral });
        }

        if (interaction.commandName === 'admin-recalc-giveaways') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            for (let dId in userProfilesDB) { userProfilesDB[dId].giveawaysEntered = 0; userProfilesDB[dId].giveawaysWon = 0; }
            let totalProcessed = 0;
            for (const [msgId, gw] of Object.entries(giveawaysDB)) {
                if (gw.ended) {
                    totalProcessed++;
                    if (gw.entries) {
                        const entriesObj = Array.isArray(gw.entries) ? Object.fromEntries(gw.entries.map(id => [id, 1])) : gw.entries;
                        for (const userId of Object.keys(entriesObj)) {
                            if (!userProfilesDB[userId]) userProfilesDB[userId] = { giveawaysEntered: 0, giveawaysWon: 0, manualBadges: [], coins: 0 };
                            userProfilesDB[userId].giveawaysEntered++;
                        }
                    }
                    if (gw.pastWinners) {
                        for (const winnerId of gw.pastWinners) {
                            if (!userProfilesDB[winnerId]) userProfilesDB[winnerId] = { giveawaysEntered: 0, giveawaysWon: 0, manualBadges: [], coins: 0 };
                            userProfilesDB[winnerId].giveawaysWon++;
                        }
                    }
                }
            }
            saveUserProfiles();
            return interaction.editReply(`✅ Retroactive sync complete! Scanned ${totalProcessed} ended giveaways and fully recalculated all profile entries and wins.`);
        }

        if (interaction.commandName === 'profile') {
            const targetUser = interaction.options.getUser('user') || interaction.user;
            const share = interaction.options.getBoolean('share') || false;
            await interaction.deferReply({ flags: share ? undefined : MessageFlags.Ephemeral });

            const member = await interaction.guild.members.fetch(targetUser.id).catch(()=>null);
            if (!member) return interaction.editReply('❌ User not found in server.');

            const twitchId = userMappings[targetUser.id];
            let twitchNameDisplay = twitchNamesCache[targetUser.id];
            
            let wins = 0; let entries = 0; let coins = 0; let manualBadges = []; let pColor = '#a8d64d';
            if (userProfilesDB[targetUser.id]) {
                wins = userProfilesDB[targetUser.id].giveawaysWon || 0;
                entries = userProfilesDB[targetUser.id].giveawaysEntered || 0;
                coins = userProfilesDB[targetUser.id].coins || 0;
                manualBadges = userProfilesDB[targetUser.id].manualBadges || [];
                if (userProfilesDB[targetUser.id].profileColor) pColor = userProfilesDB[targetUser.id].profileColor;
            }

            let winRate = entries > 0 ? ((wins / entries) * 100).toFixed(1) : '0.0';

            let ticketMultiplier = '1x Ticket';
            if (process.env.ROLE_VIP && member.roles.cache.has(process.env.ROLE_VIP)) { ticketMultiplier = '5x Tickets'; }
            else if (process.env.ROLE_SUBSCRIBER && member.roles.cache.has(process.env.ROLE_SUBSCRIBER)) { ticketMultiplier = '4x Tickets'; }
            else if (ROLE_TWITCH_REGULAR && member.roles.cache.has(ROLE_TWITCH_REGULAR)) { ticketMultiplier = '3x Tickets'; }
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

            let msgs = 0; let emotes = 0; let bits = 0; let gifts = 0; 
            let rawBadges = {}; let histBadges = {};
            if (twitchId && chatStatsDB[twitchId]) {
                msgs = chatStatsDB[twitchId].messages || 0;
                emotes = chatStatsDB[twitchId].emotesUsed || 0;
                bits = chatStatsDB[twitchId].bits || 0;
                gifts = chatStatsDB[twitchId].gifts || 0;
                if (chatStatsDB[twitchId].badges) rawBadges = { ...chatStatsDB[twitchId].badges };
                if (chatStatsDB[twitchId].historicalBadges) histBadges = { ...chatStatsDB[twitchId].historicalBadges };
            }
            
            let mergedBadges = { ...rawBadges, ...histBadges };

            let tAvatar = null; let creationDate = 'Unknown'; let followDate = 'Not Following'; let subTierStr = 'None';
            if (twitchId) {
                try {
                    const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
                    const userRes = await axios.get(`https://api.twitch.tv/helix/users?id=${twitchId}`, { headers });
                    if (userRes.data.data.length > 0) {
                        tAvatar = userRes.data.data[0].profile_image_url;
                        creationDate = new Date(userRes.data.data[0].created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
                    }
                    try {
                        const fRes = await axios.get(`https://api.twitch.tv/helix/channels/followers?broadcaster_id=${process.env.TWITCH_BROADCASTER_ID}&user_id=${twitchId}`, { headers });
                        if (fRes.data.data.length > 0) { followDate = new Date(fRes.data.data[0].followed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
                    } catch(e) {}
                    try {
                        const sRes = await axios.get(`https://api.twitch.tv/helix/subscriptions?broadcaster_id=${process.env.TWITCH_BROADCASTER_ID}&user_id=${twitchId}`, { headers });
                        if (sRes.data.data.length > 0) {
                            const tierMap = { '1000': 'Tier 1 ⭐', '2000': 'Tier 2 ⭐⭐', '3000': 'Tier 3 ⭐⭐⭐' };
                            subTierStr = tierMap[sRes.data.data[0].tier] || 'Active Sub';
                        }
                    } catch(e) {}
                } catch(e) { console.error("Profile Twitch Fetch Error:", explainTwitchError(e)); }
            }

            let twitchLinkDisplay = twitchId ? (twitchNameDisplay ? `[${twitchNameDisplay}](https://twitch.tv/${twitchNameDisplay})` : `\`Linked (Awaiting Sync)\``) : '\`Not Linked\`';	
            let userUnlockedKeys = new Set();
            for (const [badgeKey, badgeVersion] of Object.entries(mergedBadges)) {
                if (badgeKey === 'subscriber') {
                    let subMonths = parseInt(badgeVersion);
                    if (isNaN(subMonths)) {
                        if (badgeVersion === '12' || badgeVersion.includes('1y')) subMonths = 12;
                        else subMonths = 0;
                    }
                    const subTiers = [
                        { t: 0, k: 'subscriber_base' }, { t: 2, k: 'subscriber_2m' }, { t: 3, k: 'subscriber_3m' }, 
                        { t: 6, k: 'subscriber_6m' }, { t: 9, k: 'subscriber_9m' }, { t: 12, k: 'subscriber_1y' }
                    ];
                    subTiers.forEach(tier => { if (subMonths >= tier.t || (tier.t === 0 && subMonths === 0)) { userUnlockedKeys.add(tier.k); } });
                    continue;
                }

                if (badgeKey === 'bits') {
                    let bitAmount = parseInt(badgeVersion);
                    if (!isNaN(bitAmount)) {
                        const bitTiers = [1, 100, 1000, 5000, 10000, 25000, 50000];
                        bitTiers.forEach(tier => { if (bitAmount >= tier) userUnlockedKeys.add(`bits_${tier}`); });
                    }
                    continue;
                }
                
                let searchKey = badgeKey;
                if (badgeKey === 'premium') searchKey = 'prime';
                else if (badgeKey !== 'broadcaster' && badgeKey !== 'moderator' && badgeKey !== 'vip' && badgeKey !== 'founder') {
                    searchKey = `${badgeKey}_${badgeVersion}`;
                }
                userUnlockedKeys.add(searchKey);
                userUnlockedKeys.add(badgeKey);
            }
            manualBadges.forEach(bKey => userUnlockedKeys.add(bKey));

            let totalBadgesCollected = 0;
            badgeConfigDB.categories.forEach(cat => {
                cat.badges.forEach(b => { if (userUnlockedKeys.has(b.key)) totalBadgesCollected++; });
            });


            const embedSummary = new EmbedBuilder().setColor(pColor).setAuthor({ name: targetUser.tag, iconURL: targetUser.displayAvatarURL() }).setTitle('🐸 The Frog Pond Profile Card').setDescription(`Here is how <@${targetUser.id}> is doing in the pond.`).addFields(
                { name: '🔗 Twitch Account', value: twitchLinkDisplay, inline: true },
                { name: '🤝 Followed On', value: followDate, inline: true },
                { name: '🎖️ Museum Badges', value: `**${totalBadgesCollected}** badges`, inline: true },
                { name: '⭐ Reputation', value: `**${userRep}**`, inline: true },
                { name: '🔰 Rank', value: `**${userLevel}**`, inline: true },
                { name: '<:GreenFrogCoin:1544825879174193184> Frog Coins', value: `**${coins}**`, inline: true }
            );
            if (tAvatar) embedSummary.setThumbnail(tAvatar);

            const lookupTwitchName = (twitchNameDisplay || '').toLowerCase();
            const lifetimeIndexed = (lookupTwitchName && borrowsDB.stats?.[lookupTwitchName]) ? borrowsDB.stats[lookupTwitchName] : 0;

            const embedStats = new EmbedBuilder().setColor('#87bdd8').setAuthor({ name: targetUser.tag, iconURL: targetUser.displayAvatarURL() }).setTitle('📊 Detailed Analytics').setDescription(`*Deep dive into chat metrics and support history.*`).addFields(
                { name: '📅 Account Created', value: creationDate, inline: true },
                { name: '🍀 Giveaway Luck', value: `**${winRate}%** (${wins}/${entries})`, inline: true },
                { name: '🎟 Giveaway Multiplier', value: `**${ticketMultiplier}**`, inline: true },
                { name: '💬 Messages Sent', value: `**${msgs.toLocaleString()}** messages`, inline: true },
                { name: '🌟 Bits Cheered', value: `**${bits.toLocaleString()}** bits`, inline: true },
                { name: '🎁 Subs Gifted', value: `**${gifts.toLocaleString()}** gifts`, inline: true },
                { name: '👾 Sprites Indexed', value: `**${lifetimeIndexed.toLocaleString()}** sprites`, inline: true }
            );
            if (tAvatar) embedStats.setThumbnail(tAvatar);

            let catalogList = []; let categoryOrder = [];
            badgeConfigDB.categories.forEach(cat => {
                categoryOrder.push(cat.name);
                cat.badges.forEach(b => { catalogList.push({ category: cat.name, title: b.title, emoji: b.emoji, obtain: b.obtain, key: b.key }); });
            });

            const totalPages = Math.max(1, badgeConfigDB.categories.length);            
            function getEquippedBookEmbed(pageIdx) {
                const embed = new EmbedBuilder().setColor('#f1c40f').setAuthor({ name: `${targetUser.username}'s Collectibles`, iconURL: targetUser.displayAvatarURL() }).setTitle('🖼️ Museum Exhibit: Equipped Badges');
                if (badgeConfigDB.categories.length === 0) { embed.setDescription("📖 *The museum is currently empty!*"); return embed; }
                const cat = badgeConfigDB.categories[pageIdx];
                let desc = `*Category: **${cat.name}***\n\n`;
                let foundAny = false;
                cat.badges.forEach(b => {
                    if (userUnlockedKeys.has(b.key)) {
                        desc += `${b.emoji} **[UNLOCKED] ${b.title}**\n*Curator Note:* ${b.obtain}\n\n`;
                        foundAny = true;
                    }
                });
                if (!foundAny) desc += "📖 *You haven't unlocked any badges in this category yet!*\n\n";
                desc += `\n*Specimen Page ${pageIdx + 1} of ${totalPages}*`;
                embed.setDescription(desc);
                if (tAvatar) embed.setThumbnail(tAvatar);
                return embed;
            }

            function getCatalogBookEmbed(pageIdx) {
                const embed = new EmbedBuilder().setColor('#e67e22').setAuthor({ name: 'The Frog Pond Museum', iconURL: client.user.displayAvatarURL() }).setTitle('📖 Complete Badge Catalog & Museum');
                if (badgeConfigDB.categories.length === 0) { embed.setDescription("📖 *The museum is currently empty!*"); return embed; }
                const cat = badgeConfigDB.categories[pageIdx];
                let desc = `*Category: **${cat.name}***\n\n`;
                cat.badges.forEach(b => { desc += `${b.emoji} **${b.title}**\n• **Obtainment:** ${b.obtain}\n\n`; });
                desc += `\n*Catalog Page ${pageIdx + 1} of ${totalPages}*`;
                embed.setDescription(desc);
                if (tAvatar) embed.setThumbnail(tAvatar);
                return embed;
            }

            function getMainButtons(activeTab, userId) {
                return new ActionRowBuilder().addComponents(
                    new ButtonBuilder().setCustomId(`prof_summary_${userId}`).setLabel('Summary').setStyle(activeTab === 'summary' ? ButtonStyle.Primary : ButtonStyle.Secondary).setEmoji('🐸'),
                    new ButtonBuilder().setCustomId(`prof_stats_${userId}`).setLabel('In-Depth Stats').setStyle(activeTab === 'stats' ? ButtonStyle.Primary : ButtonStyle.Secondary).setEmoji('📊'),
                    new ButtonBuilder().setCustomId(`book_eq_${userId}_0`).setLabel('Equipped Badges').setStyle(activeTab === 'eq' ? ButtonStyle.Primary : ButtonStyle.Secondary).setEmoji('🎖️'),
                    new ButtonBuilder().setCustomId(`book_cat_${userId}_0`).setLabel('Badge Catalog').setStyle(activeTab === 'cat' ? ButtonStyle.Primary : ButtonStyle.Secondary).setEmoji('📖')
                );
            }

            function getBookPaginationRow(mode, pageIdx, tPages, userId) {
                return new ActionRowBuilder().addComponents(
                    new ButtonBuilder().setCustomId(`book_prev_${mode}_${userId}_${pageIdx}`).setLabel('◀ Previous Category').setStyle(ButtonStyle.Success).setDisabled(pageIdx <= 0),
                    new ButtonBuilder().setCustomId(`book_next_${mode}_${userId}_${pageIdx}`).setLabel('Next Category ▶').setStyle(ButtonStyle.Success).setDisabled(pageIdx >= tPages - 1)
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
                    } else if (customId.startsWith('book_eq_') || customId.startsWith('book_prev_eq_') || customId.startsWith('book_next_eq_')) {
                        let page = 0;
                        if (!customId.startsWith('book_eq_')) {
                            const parts = customId.split('_');
                            const currPage = parseInt(parts[parts.length - 1]);
                            page = customId.includes('prev') ? Math.max(0, currPage - 1) : Math.min(Math.max(0, totalPages - 1), currPage + 1);
                        }
                        const embed = getEquippedBookEmbed(page);
                        const mainRow = getMainButtons('eq', targetUser.id);
                        const paginationRow = getBookPaginationRow('eq', page, totalPages, targetUser.id);
                        await i.update({ embeds: [embed], components: [mainRow, paginationRow] });
                    } else if (customId.startsWith('book_cat_') || customId.startsWith('book_prev_cat_') || customId.startsWith('book_next_cat_')) {
                        let page = 0;
                        if (!customId.startsWith('book_cat_')) {
                            const parts = customId.split('_');
                            const currPage = parseInt(parts[parts.length - 1]);
                            page = customId.includes('prev') ? Math.max(0, currPage - 1) : Math.min(Math.max(0, totalPages - 1), currPage + 1);
                        }
                        const embed = getCatalogBookEmbed(page);
                        const mainRow = getMainButtons('cat', targetUser.id);
                        const paginationRow = getBookPaginationRow('cat', page, totalPages, targetUser.id);
                        await i.update({ embeds: [embed], components: [mainRow, paginationRow] });
                    }
                } catch (err) {}
            });
            collector.on('end', () => { replyMsg.edit({ components: [] }).catch(()=>{}); });
        }

        if (interaction.commandName === 'link') {
            const oauthUrl = `https://discord.com/api/oauth2/authorize?client_id=${process.env.DISCORD_CLIENT_ID}&redirect_uri=${encodeURIComponent(process.env.DISCORD_OAUTH_REDIRECT)}&response_type=code&scope=identify%20connections`;
            await interaction.reply({ content: `Click here to link your Twitch to the bot: [Authorize Bot](${oauthUrl})\n\n*(Note: You must have already linked your Twitch account in your personal Discord Settings -> Connections first!)*`, flags: MessageFlags.Ephemeral });
        }
        
        if (interaction.commandName === 'ticket-add-user') {
            const targetUser = interaction.options.getUser('user');
            if (!interaction.channel.name.includes('ticket-')) return interaction.reply({ content: '❌ This command can only be used in an active ticket channel.', flags: MessageFlags.Ephemeral });
            
            await interaction.channel.permissionOverwrites.edit(targetUser.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
            await interaction.reply({ content: `✅ Added <@${targetUser.id}> to the ticket.` });
            await logToDiscord(`🛠️ **Ticket Update:** <@${interaction.user.id}> added <@${targetUser.id}> to \`${interaction.channel.name}\`.`, [], process.env.CHANNEL_TICKET_LOGS);
        }

        if (interaction.commandName === 'ticket-close') {
            const targetChannel = interaction.options.getChannel('channel') || interaction.channel;
            if (!targetChannel.name.includes('ticket-')) return interaction.reply({ content: '❌ The targeted channel is not a valid ticket channel.', flags: MessageFlags.Ephemeral });
            
            await interaction.reply({ content: `✅ Initiating closure sequence for <#${targetChannel.id}>...`, flags: MessageFlags.Ephemeral });
            await closeTicket(targetChannel, interaction.user);
        }

        if (interaction.commandName === 'admin-link-user') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const targetUser = interaction.options.getUser('user');
            const twitchName = interaction.options.getString('twitch_name');

            try {
                const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
                const userRes = await axios.get(`https://api.twitch.tv/helix/users?login=${twitchName}`, { headers });
                if (userRes.data.data.length === 0) return interaction.editReply(`❌ Could not find a Twitch account with the username **${twitchName}**.`);
                
                const twitchId = userRes.data.data[0].id;
                userMappings[targetUser.id] = twitchId; saveDB();
                await logToDiscord(`🔗 **Admin Action:** <@${interaction.user.id}> manually linked <@${targetUser.id}> to Twitch account **${twitchName}** (\`${twitchId}\`) bypassing the website.`);
                
                const result = await syncUserRoles(targetUser.id, interaction.guild);
                if (!result.success) return interaction.editReply(`✅ Successfully linked them to **${twitchName}**! However, their automatic role sync failed: ${result.reason}`);

                let msg = `✅ Successfully linked <@${targetUser.id}> to Twitch account **${twitchName}**!\n\n**Their Current Sync Status:**\nFollower: ${result.status.isFollower}\nSubscriber: ${result.status.isSub}\nVIP: ${result.status.isVip}\nModerator: ${result.status.isMod}`;
                if (result.nicknameUpdated) msg += `\n\n👤 **Nickname Updated:** Their server nickname was updated to match!`;
                interaction.editReply(msg);
            } catch (err) { 
                interaction.editReply(`❌ Twitch API Error: ${explainTwitchError(err)}`); 
            }
        }

        if (interaction.commandName === 'admin-chat-reconnect') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            if (!twitchChatClient) return interaction.editReply('❌ Chat client is not initialized. Check TWITCH_BOT_CHAT_TOKEN in .env!');
            
            try {
                if (twitchChatClient.readyState() === 'OPEN') await twitchChatClient.disconnect();
                await twitchChatClient.connect();
                await logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> manually reconnected the Twitch chat client.`);
                return interaction.editReply(`✅ Successfully forced a reconnect to Twitch Chat!`);
            } catch (e) {
                const errStr = typeof e === 'string' ? e : (e.message || 'Unknown error');
                return interaction.editReply(`❌ Failed to reconnect: ${errStr}\n\n*(If it says "Login authentication failed", your Chat Token is dead. Please generate a non-expiring one via twitchapps.com/tmi)*`);
            }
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
            await logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> manually forced a role sync for <@${targetUser.id}>.`);
            interaction.editReply(msg);
        }

        if (interaction.commandName === 'custom-command') {
            if (interaction.options.getSubcommand() === 'create') {
                const trigger = interaction.options.getString('trigger').toLowerCase();
                const response = interaction.options.getString('response');
                customCommandsDB[trigger] = response; saveCustomCommands();
                await logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> added custom command \`${trigger}\`.`);
                return interaction.reply({ content: `✅ Custom command **${trigger}** has been saved!\n**Response:** ${response}`, flags: MessageFlags.Ephemeral });
            } else if (interaction.options.getSubcommand() === 'delete') {
                const trigger = interaction.options.getString('trigger').toLowerCase();
                if (!customCommandsDB[trigger]) return interaction.reply({ content: `❌ Command **${trigger}** does not exist.`, flags: MessageFlags.Ephemeral });
                delete customCommandsDB[trigger]; saveCustomCommands();
                await logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> deleted custom command \`${trigger}\`.`);
                return interaction.reply({ content: `✅ Custom command **${trigger}** deleted!`, flags: MessageFlags.Ephemeral });
            } else if (interaction.options.getSubcommand() === 'list') {
                const keys = Object.keys(customCommandsDB);
                if (keys.length === 0) return interaction.reply({ content: 'No custom commands exist.', flags: MessageFlags.Ephemeral });
                const embed = new EmbedBuilder().setColor('#a8d64d').setTitle('Custom Text Commands').setDescription(keys.map(k => `**${k}**`).join('\n'));
                return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
            }
        }
        
        if (interaction.commandName === 'auto-responder') {
            const sub = interaction.options.getSubcommand();
            if (sub === 'add') {
                const trig = interaction.options.getString('trigger'); const resp = interaction.options.getString('response'); const exact = interaction.options.getBoolean('exact_match') || false;
                autoResponsesDB[trig] = { response: resp, exact: exact, lastUsed: 0 }; saveAutoResponses();
                return interaction.reply({ content: `✅ Created Auto-Response! Trigger: **${trig}** (Exact: ${exact})`, flags: MessageFlags.Ephemeral });
            } else if (sub === 'delete') {
                const trig = interaction.options.getString('trigger'); delete autoResponsesDB[trig]; saveAutoResponses();
                return interaction.reply({ content: `✅ Deleted Auto-Response for **${trig}**!`, flags: MessageFlags.Ephemeral });
            } else if (sub === 'list') {
                const list = Object.entries(autoResponsesDB).map(([k,v]) => `\`${k}\` -> "${v.response}" (Exact: ${v.exact})`).join('\n');
                return interaction.reply({ content: `**Auto-Responses:**\n${list || '*None*'}`, flags: MessageFlags.Ephemeral });
            }
        }

        if (interaction.commandName === 'automessage') {
            if (interaction.options.getSubcommand() === 'create') {
                automessageBuilders.set(interaction.user.id, {
                    name: 'Reputation Reminder', channelId: null, intervalHours: 12, deletePrevious: false,
                    title: 'Say thanks to your fellow Indexers!', titleUrl: '',
                    description: 'Give reputation by reacting with the :froggy_rep: emote, thank them in a direct reply, or via the `/reputation user:` command in #bot-commands.\n\nCheck someone\'s reputation before you trade by using `/profile user:` in #bot-commands & by viewing their role.',
                    color: '#a8d64d', authorName: '', authorIcon: '', thumbnailUrl: '', imageUrl: '', footerText: '', footerIcon: ''
                });
                await sendAutomessageBuilder(interaction);
            } else if (interaction.options.getSubcommand() === 'delete') {
                const name = interaction.options.getString('name');
                if (!automessagesDB[name]) return interaction.reply({ content: `❌ Automessage **${name}** does not exist.`, flags: MessageFlags.Ephemeral });
                delete automessagesDB[name]; saveAutomessages();
                await logToDiscord(`🛑 **Automessage Deleted:** <@${interaction.user.id}> deleted timed message \`${name}\`.`);
                return interaction.reply({ content: `✅ Automessage **${name}** deleted!`, flags: MessageFlags.Ephemeral });
            } else if (interaction.options.getSubcommand() === 'list') {
                const keys = Object.keys(automessagesDB);
                if (keys.length === 0) return interaction.reply({ content: 'No active automessages.', flags: MessageFlags.Ephemeral });
                const embed = new EmbedBuilder().setColor('#87bdd8').setTitle('Active Automessages').setDescription(keys.map(k => `**${k}** (Every ${automessagesDB[k].intervalHours}H -> <#${automessagesDB[k].channelId}>)`).join('\n'));
                return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
            }
        }

        if (interaction.commandName === 'quote') {
            const sub = interaction.options.getSubcommand();
            if (sub === 'add') {
                const text = interaction.options.getString('text'); const who = interaction.options.getString('who');
                quotesDB.push({ text: text, addedBy: who, submitter: interaction.user.username, date: Date.now(), game: cachedBroadcasterProfile.currentGame });
                saveQuotes();
                return interaction.reply({ content: `✅ Quote #${quotesDB.length} added!`, flags: MessageFlags.Ephemeral });
            } else if (interaction.options.getSubcommand() === 'delete') {
                const id = interaction.options.getInteger('id') - 1;
                if (!quotesDB[id]) return interaction.reply({ content: `❌ Quote #${id + 1} not found.`, flags: MessageFlags.Ephemeral });
                quotesDB.splice(id, 1); saveQuotes();
                return interaction.reply({ content: `✅ Quote deleted!`, flags: MessageFlags.Ephemeral });
            } else if (interaction.commandName === 'quote' && sub === 'list') {
                let desc = quotesDB.map((q, i) => `**#${i+1}**: "${q.text}" - ${q.addedBy}`).join('\n');
                return interaction.reply({ content: desc.substring(0, 4000) || 'No quotes.', flags: MessageFlags.Ephemeral });
            }
        }

        if (interaction.commandName === 'twitch-timer') {
            const sub = interaction.options.getSubcommand();
            if (sub === 'add-global') {
                twitchTimersDB.global.push(interaction.options.getString('message')); saveTwitchTimers();
                return interaction.reply({ content: `✅ Added to Global Rotation!`, flags: MessageFlags.Ephemeral });
            } else if (sub === 'add-independent') {
                const msg = interaction.options.getString('message'); const ival = interaction.options.getInteger('interval');
                twitchTimersDB.independent.push({ message: msg, intervalMins: ival, nextPost: Date.now() + (ival * 60000) }); saveTwitchTimers();
                return interaction.reply({ content: `✅ Added Independent Timer!`, flags: MessageFlags.Ephemeral });
            } else if (sub === 'delete') {
                const type = interaction.options.getString('type'); const idx = interaction.options.getInteger('index') - 1;
                if (type === 'global') twitchTimersDB.global.splice(idx, 1); else twitchTimersDB.independent.splice(idx, 1);
                saveTwitchTimers(); return interaction.reply({ content: `✅ Timer deleted!`, flags: MessageFlags.Ephemeral });
            } else if (sub === 'list') {
                let desc = '**Global Rotation (15m):**\n' + twitchTimersDB.global.map((t,i) => `${i+1}. ${t}`).join('\n') + '\n\n**Independent:**\n' + twitchTimersDB.independent.map((t,i) => `${i+1}. (${t.intervalMins}m) ${t.message}`).join('\n');
                return interaction.reply({ content: desc.substring(0,4000) || 'None', flags: MessageFlags.Ephemeral });
            }
        }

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
            interaction.editReply(msg);
        }

        if (interaction.commandName === 'manual-twitch-role') {
            const targetUser = interaction.options.getUser('user');
            if (interaction.options.getSubcommand() === 'assign') {
                const roleKey = interaction.options.getString('role');
                const actualRoleId = roleKey === 'ROLE_TWITCH_REGULAR' ? ROLE_TWITCH_REGULAR : process.env[roleKey];
                if (!actualRoleId) return interaction.reply({ content: `❌ Error: The role ${roleKey} is not configured!`, flags: MessageFlags.Ephemeral });
                if (!manualRolesDB[targetUser.id]) manualRolesDB[targetUser.id] = [];
                if (!manualRolesDB[targetUser.id].includes(actualRoleId)) { manualRolesDB[targetUser.id].push(actualRoleId); saveManualRoles(); }
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                await syncUserRoles(targetUser.id, interaction.guild);
                await logToDiscord(`🛠️ **Manual Role:** <@${interaction.user.id}> manually assigned ${roleKey} to <@${targetUser.id}>.`);
                interaction.editReply(`✅ Successfully forced the **${roleKey}** role onto <@${targetUser.id}>. This will not be removed by auto-syncs.`);
            } else if (interaction.options.getSubcommand() === 'remove') {
                delete manualRolesDB[targetUser.id]; saveManualRoles();
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                await syncUserRoles(targetUser.id, interaction.guild);
                await logToDiscord(`🛠️ **Manual Role:** <@${interaction.user.id}> wiped all manual role overrides for <@${targetUser.id}>.`);
                interaction.editReply(`✅ Successfully removed all manual Twitch role overrides for <@${targetUser.id}>. Their roles have been re-synced to their actual Twitch status.`);
            }
        }

        if (interaction.commandName === 'sync-auto-toggle') {
            isAutoSyncEnabled = interaction.options.getBoolean('enabled');
            await logToDiscord(`⚙️ **Settings Changed:** <@${interaction.user.id}> turned Schedule Auto-Sync **${isAutoSyncEnabled ? 'ON' : 'OFF'}**.`);
            return interaction.reply({ content: `✅ Background Schedule Auto-Sync is now **${isAutoSyncEnabled ? 'ON' : 'OFF'}**.`, flags: MessageFlags.Ephemeral });
        }

        if (interaction.commandName === 'sync-schedule') { 
            await interaction.deferReply(); 
            const res = await autoSyncSchedule(interaction); 
            if (res.success) interaction.editReply(`✅ Successfully synced! Scheduled ${res.added}, updated ${res.updated}, and deleted ${res.deleted} events.`);
            else interaction.editReply(`❌ Failed to pull the Twitch schedule.\n**Reason:** ${res.reason}`);
        }
        
        if (interaction.commandName === 'sync-full-schedule') {
            await interaction.deferReply();
            try {
                const guild = await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
                const existingEvents = await guild.scheduledEvents.fetch();
                let deletedCount = 0;
                for (const event of existingEvents.values()) { if (event.creatorId === client.user.id) { await event.delete(); deletedCount++; } }
                await logToDiscord(`🗑️ **Full Sync Initiated:** <@${interaction.user.id}> wiped **${deletedCount}** old events. Pulling fresh schedule...`);
                const res = await autoSyncSchedule(interaction, deletedCount);
                if (res.success) interaction.editReply(`✅ Full sync complete! Wiped ${deletedCount} old events, and scheduled ${res.added} fresh streams.`);
                else interaction.editReply(`⚠️ Wiped ${deletedCount} old events, but failed to pull fresh schedule from Twitch.\n**Reason:** ${res.reason}`);
            } catch (error) { interaction.editReply('❌ Failed to clear old events. Check my permissions!'); }
        }

        if (interaction.commandName === 'sync-all-nicknames') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const members = await interaction.guild.members.fetch();
            const targetMembers = members.filter(m => (process.env.ROLE_FOLLOWER && m.roles.cache.has(process.env.ROLE_FOLLOWER)) || (process.env.ROLE_SUBSCRIBER && m.roles.cache.has(process.env.ROLE_SUBSCRIBER)));
            let checked = 0; let updated = 0; let skippedVipReg = 0; let skippedMod = 0; let skippedImmune = 0; let skippedNoLink = 0;
            
            for (const [id, member] of targetMembers) {
                checked++;
                if ((process.env.ROLE_VIP && member.roles.cache.has(process.env.ROLE_VIP)) || member.roles.cache.has(ROLE_TWITCH_REGULAR)) { skippedVipReg++; continue; }
                if (IMMUNE_MOD_ROLES.some(r => member.roles.cache.has(r)) || (process.env.ROLE_MODERATOR && member.roles.cache.has(process.env.ROLE_MODERATOR))) { skippedMod++; continue; }
                const twitchId = userMappings[id];
                if (!twitchId) { skippedNoLink++; continue; }

                let twitchName = twitchNamesCache[id];
                if (!twitchName) {
                    try {
                        const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
                        const userRes = await axios.get(`https://api.twitch.tv/helix/users?id=${twitchId}`, { headers });
                        twitchName = userRes.data.data[0].display_name;
                        twitchNamesCache[id] = twitchName; saveTwitchNames();
                    } catch (e) { skippedNoLink++; continue; }
                }

                const currentName = member.nickname || member.user.username;
                if (currentName.toLowerCase() !== twitchName.toLowerCase()) {
                    try { await member.setNickname(twitchName); updated++; } catch (e) { skippedImmune++; }
                }
                await new Promise(res => setTimeout(res, 500)); 
            }
            await logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> forced a mass nickname sync. Updated: **${updated}**, Skipped/Errors: **${skippedVipReg + skippedMod + skippedImmune + skippedNoLink}**.`);
            interaction.editReply(`✅ Mass nickname sync complete!\n\n**Checked:** ${checked}\n**Updated:** ${updated}\n**Skipped (VIP/Regular):** ${skippedVipReg}\n**Skipped (Moderator):** ${skippedMod}\n**Skipped (Immune/Owner):** ${skippedImmune}\n**Skipped (Manually Assigned / No Link):** ${skippedNoLink}`);
        }

        if (interaction.commandName === 'streaminfo') {  
            await interaction.deferReply();
            try {
                const headers = { 'Client-ID': process.env.TWITCH_CLIENT_ID, 'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}` };
                const streamRes = await axios.get(`https://api.twitch.tv/helix/streams?user_id=${process.env.TWITCH_BROADCASTER_ID}`, { headers });
                const userRes = await axios.get(`https://api.twitch.tv/helix/users?id=${process.env.TWITCH_BROADCASTER_ID}`, { headers });
                const user = userRes.data.data[0]; const streamData = streamRes.data.data;
                if (streamData.length > 0) {
                    const stream = streamData[0]; const uptime = Math.floor((Date.now() - new Date(stream.started_at).getTime()) / 60000);
                    const hours = Math.floor(uptime / 60); const minutes = uptime % 60;
                    const liveEmbed = new EmbedBuilder().setColor('#a8d64d').setAuthor({ name: `${user.display_name} is LIVE!`, iconURL: user.profile_image_url }).setTitle(stream.title).setURL(`https://twitch.tv/${user.login}`).setImage(stream.thumbnail_url.replace('{width}', '1280').replace('{height}', '720') + `?t=${Date.now()}`).addFields({ name: '🎮 Playing', value: stream.game_name || 'Just Chatting', inline: true }, { name: '👥 Viewers', value: `${stream.viewer_count}`, inline: true }, { name: '⏰ Uptime', value: `${hours}h ${minutes}m`, inline: true });
                    await interaction.editReply({ embeds: [liveEmbed] });
                } else {
                    const offlineEmbed = new EmbedBuilder().setColor('#36393e').setAuthor({ name: `${user.display_name} is currently offline.`, iconURL: user.profile_image_url }).setDescription(`Keep an eye on the [schedule](https://www.twitch.tv/${user.login}/schedule) for the next stream!\n\n📺 [Visit the Channel](https://twitch.tv/${user.login})`);
                    await interaction.editReply({ embeds: [offlineEmbed] });
                }
            } catch (error) { 
                await interaction.editReply(`❌ Failed to fetch stream info from Twitch:\n${explainTwitchError(error)}`); 
            }
        }
        
        if (interaction.commandName === 'spawn-sync-menu') {
            const targetChannel = interaction.options.getChannel('channel') || interaction.channel;
            const embed = new EmbedBuilder().setColor('#43b581').setTitle('🐸 Sync Your Twitch Roles!').setDescription('Click the **Sync Roles** button below to link your Twitch account and automatically receive your roles!\n\n*-# If your subscription or follow status changes in the future, just click the button again to update your profile!*');
            const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('btn_sync_roles').setLabel('Sync Roles').setStyle(ButtonStyle.Success).setEmoji('🔄'));
            await targetChannel.send({ embeds: [embed], components: [row] }); 
            await interaction.reply({ content: `✅ Role Sync menu spawned in <#${targetChannel.id}>`, flags: MessageFlags.Ephemeral });
            await logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> spawned a new Role Sync menu in <#${targetChannel.id}>.`);
        }
        
        if (interaction.commandName === 'spawn-ticket-menu') {
            const targetChannel = interaction.options.getChannel('channel') || interaction.channel;
            const descriptionText = `Need help? Select an option from the dropdown menu below to open a private ticket with our staff team.\n\n**🎫 General Support**\nQuestions or help with the server\n\n**🎁 Giveaway Claim**\nClaim a giveaway prize\n\n**🔗 Link Twitch Account**\nNeed manual help linking your Twitch?\n\n**🚨 Report a User**\nReport a scammer, spam, or rule-breaker\n\n**🐛 Report a Bug With FrogBot0**\nFound a bug? Let us know`;
            const embed = new EmbedBuilder().setColor('#a8d64d').setTitle('🎫 Support Tickets').setDescription(descriptionText);
            const row = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('select_ticket_reason').setPlaceholder('Select a reason to open a ticket').addOptions(
                { label: 'General Support', description: 'Questions or help with the server', value: 'ticket_support', emoji: '🎫' }, 
                { label: 'Giveaway Claim', description: 'Claim a giveaway prize', value: 'ticket_claim', emoji: '🎁' }, 
                { label: 'Link Twitch Account', description: 'Need manual help linking your Twitch?', value: 'ticket_link_twitch', emoji: '🔗' },
                { label: 'Report a User', description: 'Report a scammer, spam, or rule-breaker', value: 'ticket_report_user', emoji: '🚨' }, 
                { label: 'Report a Bug With FrogBot0', description: 'Found a bug? Let us know', value: 'ticket_report_bug', emoji: '🐛' }
            ));
            await targetChannel.send({ embeds: [embed], components: [row] }); 
            await interaction.reply({ content: `✅ Ticket menu spawned in <#${targetChannel.id}>`, flags: MessageFlags.Ephemeral });
            await logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> spawned a new Ticket Support menu in <#${targetChannel.id}>.`);
        }
        
        if (interaction.commandName === 'preview-landing') {
            const baseUrl = new URL(process.env.DISCORD_OAUTH_REDIRECT).origin;
            await interaction.reply({ content: `🔍 **Website Previews:**\n\n🏠 **Base Website:** ${baseUrl}/\n🔗 **OAuth Redirect:** ${process.env.DISCORD_OAUTH_REDIRECT}\n✅ **Success Page:** ${baseUrl}/test/success\n❌ **Failure Page:** ${baseUrl}/test/failure`, flags: MessageFlags.Ephemeral });
        }
        
        if (interaction.commandName === 'preview-streaminfo') {
            const liveEmbed = new EmbedBuilder().setColor('#a8d64d').setAuthor({ name: `[Preview] Streamer is LIVE!`, iconURL: client.user.displayAvatarURL() }).setTitle('Playing an Awesome Game (Placeholder)').setURL(`https://twitch.tv/pyranpu`).setImage('https://static-cdn.jtvnw.net/previews-ttv/live_user_pyranpu-1280x720.jpg').addFields({ name: '🎮 Playing', value: 'Just Chatting', inline: true }, { name: '👥 Viewers', value: `420`, inline: true }, { name: '⏰ Uptime', value: `2h 15m`, inline: true });
            const offlineEmbed = new EmbedBuilder().setColor('#36393e').setAuthor({ name: `[Preview] Streamer is currently offline.`, iconURL: client.user.displayAvatarURL() }).setDescription(`Keep an eye on the [schedule](https://www.twitch.tv/pyranpu/schedule) for the next stream!\n\n📺 [Visit the Channel](https://twitch.tv/pyranpu)`);
            await interaction.reply({ content: '**🔍 Stream Info Previews:**', embeds: [liveEmbed, offlineEmbed], flags: MessageFlags.Ephemeral });
        }
        
        if (interaction.commandName === 'preview-announcement') {
            const avatarUrl = client.user.displayAvatarURL(); const streamUrl = 'https://twitch.tv/pyranpu';
            const liveEmbed = new EmbedBuilder().setColor('#a8d64d').setAuthor({ name: `pyranpu is LIVE on Twitch!`, iconURL: avatarUrl, url: streamUrl }).setTitle('Playing an Awesome Game (Placeholder)').setURL(streamUrl).setImage('https://static-cdn.jtvnw.net/previews-ttv/live_user_pyranpu-1280x720.jpg').addFields({ name: '🎮 Game', value: 'Just Chatting', inline: true }, { name: '👥 Viewers', value: `420`, inline: true }, { name: '⏰ Uptime', value: '2h 15m', inline: true }).setFooter({ text: '🔴 Live Updates Active • Auto-refreshes every 5 mins' }).setTimestamp();
            const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('Watch Stream').setStyle(ButtonStyle.Link).setURL(streamUrl));
            const offlineEmbed = new EmbedBuilder().setColor('#36393e').setAuthor({ name: `pyranpu was live on Twitch!`, iconURL: avatarUrl }).setTitle(`[OFFLINE] Playing an Awesome Game (Placeholder)`).setFooter({ text: '⚪ Stream Ended' }).setTimestamp();
            await interaction.reply({ content: `**🔍 Announcement Previews:**`, flags: MessageFlags.Ephemeral });
            await interaction.followUp({ content: `Hey @everyone, **pyranpu** is live! 🐸`, embeds: [liveEmbed], components: [row], flags: MessageFlags.Ephemeral });
            await interaction.followUp({ content: `*This stream has ended. Catch the next one!*`, embeds: [offlineEmbed], components: [], flags: MessageFlags.Ephemeral });
        }

        if (interaction.commandName === 'giveaway-start') {
            giveawayBuilders.set(interaction.user.id, { prize: 'Mystery Prize', quantity: 1, winners: 1, durationHours: 24, startInHours: 0, description: 'Enter below for a chance to win!', channelId: null, eligibleRoles: [], blacklistedRoles: [], hostId: interaction.user.id, awardRoles: [], awardDurationHours: 0, imageUrl: '', customPing: '' });
            await sendGiveawayBuilder(interaction);
        }

        if (interaction.commandName === 'giveaway-reroll') {
            const messageId = interaction.options.getString('message_id');
            const rerollAmount = interaction.options.getInteger('amount') || 1;
            const gw = giveawaysDB[messageId];
            if (!gw) return interaction.reply({ content: '❌ Could not find a giveaway with that Message ID.', flags: MessageFlags.Ephemeral });
            if (!gw.ended) return interaction.reply({ content: '❌ You can only reroll a giveaway that has already ended!', flags: MessageFlags.Ephemeral });
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            await drawWinners(messageId, interaction.guild, true, interaction, rerollAmount);
            await logToDiscord(`🎲 **Giveaway Reroll:** <@${interaction.user.id}> manually rerolled \`${rerollAmount}\` winner(s) for \`${gw.prize}\`.`);
        }

    } else if (interaction.isButton()) {
        
        if (['btn_q_toggle_open', 'btn_q_toggle_prio', 'btn_q_toggle_random', 'btn_q_toggle_lobby', 'btn_q_toggle_warn', 'btn_q_toggle_track', 'btn_q_toggle_smart'].includes(interaction.customId)) {
            const hasModRole = interaction.member && IMMUNE_MOD_ROLES.some(r => interaction.member.roles.cache.has(r));
            if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator) && !hasModRole) return interaction.reply({ content: '❌ You must be an Administrator or Moderator.', flags: MessageFlags.Ephemeral });
            
            let twitchMsg = ''; let actionMsg = '';
            if (interaction.customId === 'btn_q_toggle_open') {
                queueDB.isOpen = !queueDB.isOpen;
                twitchMsg = queueDB.isOpen ? `🚪 The ${queueDB.lobbyMode ? 'lobby' : 'queue'} is now OPEN! Type !join ${(!queueDB.lobbyMode && queueDB.itemWarn) ? '[item] ' : ''}to enter.` : `🚪 The ${queueDB.lobbyMode ? 'lobby' : 'queue'} is now CLOSED.`;
                actionMsg = `Queue ${queueDB.isOpen ? 'opened' : 'closed'} by @${interaction.user.username}`;
            } else if (interaction.customId === 'btn_q_toggle_prio') {
                queueDB.priorityMode = !queueDB.priorityMode;
                if (queueDB.priorityMode && queueDB.randomMode) queueDB.randomMode = false;
                sortQueue();
                twitchMsg = `⭐ Priority Mode is now ${queueDB.priorityMode ? 'ON (Positional Sort & Lobby Weighted Tickets)' : 'OFF (Chronological / Equal Odds)'}.`;
                actionMsg = `Priority Mode toggled to ${queueDB.priorityMode}`;
            } else if (interaction.customId === 'btn_q_toggle_random') {
                queueDB.randomMode = !queueDB.randomMode;
                if (queueDB.randomMode) { queueDB.lobbyMode = false; }
                sortQueue();
                twitchMsg = `🎲 Random Mode is now ${queueDB.randomMode ? 'ON (!next will pick randomly)' : 'OFF (Normal Position Queue)'}.`;
                actionMsg = `Random Mode toggled to ${queueDB.randomMode}`;
            } else if (interaction.customId === 'btn_q_toggle_lobby') {
                queueDB.lobbyMode = !queueDB.lobbyMode;
                if (queueDB.lobbyMode) { queueDB.randomMode = false; queueDB.itemWarn = false; }
                else { queueDB.itemWarn = true; }
                sortQueue();
                twitchMsg = `   Lobby Mode is now ${queueDB.lobbyMode ? 'ON (Use !q draw [#] to pull players)' : 'OFF (Standard Item Queue)'}.`;
                actionMsg = `Lobby Mode toggled to ${queueDB.lobbyMode}`;
            } else if (interaction.customId === 'btn_q_toggle_warn') {
                queueDB.itemWarn = !queueDB.itemWarn;
                twitchMsg = `⚠️ Item Request Warnings on !join are now ${queueDB.itemWarn ? 'ON' : 'OFF'}.`;
                actionMsg = `Item Warnings toggled to ${queueDB.itemWarn}`;
            } else if (interaction.customId === 'btn_q_toggle_track') {
                queueDB.trackItems = !queueDB.trackItems;
                twitchMsg = `📋 Auto-Recording Queue Items to !pending is now ${queueDB.trackItems ? 'ON' : 'OFF'}.`;
                actionMsg = `Item Tracking toggled to ${queueDB.trackItems}`;
            } else if (interaction.customId === 'btn_q_toggle_smart') {
                queueDB.smartMatch = !queueDB.smartMatch;
                twitchMsg = `🧠 Smart Party Memory for !match is now ${queueDB.smartMatch ? 'ON' : 'OFF'}.`;
                actionMsg = `Smart Match toggled to ${queueDB.smartMatch}`;
            }
            saveQueue();
            
            if (twitchChatClient && cachedBroadcasterProfile.login) {
                twitchChatClient.say(`#${cachedBroadcasterProfile.login}`, twitchMsg).catch(()=>{});
            }
            await logTwitchAction(actionMsg);
            await interaction.update(buildQueueSettingsPayload());
        }

        if (interaction.customId === 'btn_q_edit_wait') {
            const hasModRole = interaction.member && IMMUNE_MOD_ROLES.some(r => interaction.member.roles.cache.has(r));
            if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator) && !hasModRole) return interaction.reply({ content: '❌ You must be an Administrator or Moderator.', flags: MessageFlags.Ephemeral });
            const modal = new ModalBuilder().setCustomId('modal_q_wait').setTitle('Edit Queue Wait Time');
            modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('q_wait_mins').setLabel('Minutes per person').setStyle(TextInputStyle.Short).setValue((queueDB.waitTimePerPerson || 5).toString()).setRequired(true)));
            await interaction.showModal(modal);
        }

        if (interaction.customId === 'btn_q_edit_msgs') {
            const hasModRole = interaction.member && IMMUNE_MOD_ROLES.some(r => interaction.member.roles.cache.has(r));
            if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator) && !hasModRole) return interaction.reply({ content: '❌ You must be an Administrator or Moderator.', flags: MessageFlags.Ephemeral });
            const modal = new ModalBuilder().setCustomId('modal_q_msgs').setTitle('Lobby & Whisper Messages');
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('q_msg_join').setLabel('Message on !join (Lobby Mode Only)').setStyle(TextInputStyle.Paragraph).setValue(queueDB.joinMsg || '').setRequired(false)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('q_msg_whisper').setLabel('Message for Chosen / Broadcast').setStyle(TextInputStyle.Paragraph).setValue(queueDB.whisperMsg || '').setRequired(false)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('q_msg_nextup').setLabel('Message for Next-in-Line').setStyle(TextInputStyle.Paragraph).setValue(queueDB.nextUpMsg || '').setRequired(false)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('q_msg_reject').setLabel('Message for Not Chosen (Draw)').setStyle(TextInputStyle.Paragraph).setValue(queueDB.rejectMsg || '').setRequired(false))
            );
            await interaction.showModal(modal);
        }

        if (interaction.customId === 'btn_sync_roles') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const result = await syncUserRoles(interaction.user.id, interaction.guild);
            if (!result.success) {
                if (result.reason === 'Not linked.') {
                    const oauthUrl = `https://discord.com/api/oauth2/authorize?client_id=${process.env.DISCORD_CLIENT_ID}&redirect_uri=${encodeURIComponent(process.env.DISCORD_OAUTH_REDIRECT)}&response_type=code&scope=identify%20connections`;
                    const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('Link Twitch Account').setStyle(ButtonStyle.Link).setURL(oauthUrl));
                    return interaction.editReply({ content: 'You have not linked your Twitch account to the bot yet!\n\nClick the button below to safely authorize your connection, then come back and click the **Sync Roles** button again!', components: [row] });
                }
                return interaction.editReply(`❌ Failed to fetch data: ${result.reason}`);
            }
            let msg = `✅ Roles Synced! Follower: ${result.status.isFollower} | Sub: ${result.status.isSub} | VIP: ${result.status.isVip} | Mod: ${result.status.isMod}`;
            if (result.nicknameUpdated) msg += `\n\n👤 **Nickname Updated:** Set to **${result.status.twitchName}**!`;
            interaction.editReply(msg);
        }

        if (interaction.customId === 'btn_ticket_close') {
            await interaction.deferReply();
            await closeTicket(interaction.channel, interaction.user);
        }

        if (interaction.customId === 'btn_gw_reroll_admin') {
            const hasModRole = interaction.member && IMMUNE_MOD_ROLES.some(r => interaction.member.roles.cache.has(r));
            if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator) && !hasModRole) return interaction.reply({ content: '❌ You must be an Administrator or Moderator to reroll giveaways.', flags: MessageFlags.Ephemeral });
            const gw = giveawaysDB[interaction.message.id];
            if (!gw) return interaction.reply({ content: '❌ Giveaway data not found.', flags: MessageFlags.Ephemeral });
            
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            await drawWinners(interaction.message.id, interaction.guild, true, interaction, 1);
            await logToDiscord(`🎲 **Giveaway Reroll:** <@${interaction.user.id}> used 1-Click Reroll for \`${gw.prize}\`.`);
        }

        if (interaction.customId === 'btn_gw_edit') {
            const state = giveawayBuilders.get(interaction.user.id); if (!state) return interaction.reply({ content: 'Builder session expired.', flags: MessageFlags.Ephemeral });
            const modal = new ModalBuilder().setCustomId('modal_gw_edit').setTitle('Giveaway Details');
            modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_prize').setLabel('Prize Name').setStyle(TextInputStyle.Short).setValue(state.prize).setRequired(true)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_desc').setLabel('Description').setStyle(TextInputStyle.Paragraph).setValue(state.description).setRequired(false)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_quantity').setLabel('Quantity of Prizes').setStyle(TextInputStyle.Short).setValue(state.quantity.toString()).setRequired(true)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_winners').setLabel('Number of Winners').setStyle(TextInputStyle.Short).setValue(state.winners.toString()).setRequired(true)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_hours').setLabel('Duration (in Hours)').setStyle(TextInputStyle.Short).setValue(state.durationHours.toString()).setRequired(true)));
            await interaction.showModal(modal);
        }
        if (interaction.customId === 'btn_gw_settings') {
            const state = giveawayBuilders.get(interaction.user.id); if (!state) return interaction.reply({ content: 'Builder session expired.', flags: MessageFlags.Ephemeral });
            const modal = new ModalBuilder().setCustomId('modal_gw_advanced').setTitle('Advanced Settings');
            modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_delay_val').setLabel('Delay in Hours (0 to start now)').setStyle(TextInputStyle.Short).setValue(state.startInHours.toString()).setRequired(true)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_host_id').setLabel('Custom Host User ID').setStyle(TextInputStyle.Short).setValue(state.hostId.toString()).setRequired(true)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_role_dur').setLabel('Award Role Duration (Hours) (0=Permanent)').setStyle(TextInputStyle.Short).setValue(state.awardDurationHours ? state.awardDurationHours.toString() : '0').setRequired(true)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_image').setLabel('Image URL (Optional)').setStyle(TextInputStyle.Short).setValue(state.imageUrl || '').setRequired(false)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_ping').setLabel('Custom Ping Text (Optional)').setStyle(TextInputStyle.Short).setValue(state.customPing || '').setRequired(false)));
            await interaction.showModal(modal);
        }
        if (interaction.customId === 'btn_gw_cancel') { 
            giveawayBuilders.delete(interaction.user.id); 
            await interaction.update({ content: '❌ Giveaway cancelled.', embeds: [], components: [] }); 
        }
        if (interaction.customId === 'btn_gw_launch') {
            const state = giveawayBuilders.get(interaction.user.id);
            if (!state || !state.channelId) return interaction.reply({ content: '❌ You must select a Target Channel before launching!', flags: MessageFlags.Ephemeral });
            const targetChannel = await interaction.guild.channels.fetch(state.channelId).catch(() => null);
            if (!targetChannel) return interaction.reply({ content: '❌ Invalid channel selected.', flags: MessageFlags.Ephemeral });

            const startTimeMs = Date.now() + (state.startInHours * 60 * 60 * 1000);
            const endTimeMs = startTimeMs + (state.durationHours * 60 * 60 * 1000);
            const isPending = state.startInHours > 0;

            const embed = new EmbedBuilder().setColor(isPending ? '#f1c40f' : '#a8d64d').setTitle(`${isPending ? '⏳ Scheduled' : '🎁'} Giveaway: ${state.quantity}x ${state.prize}`).setFooter({ text: 'FrogBot Giveaways' });
            const claimText = (state.awardRoles && state.awardRoles.length > 0) ? '\n\n✨ *Prize roles will be automatically awarded to winners!*' : '\n\n🎫 *Winners will need to open a **Giveaway Claim** ticket to receive their prize!*';
            let newDesc = `${state.description}\n\n**Winners:** ${state.winners}\n`;
            if (isPending) newDesc += `**Starts:** <t:${Math.floor(startTimeMs/1000)}:R>\n**Ends:** <t:${Math.floor(endTimeMs/1000)}:R>\n`;
            else newDesc += `**Entries:** 0 (0 participants)\n**Ends:** <t:${Math.floor(endTimeMs/1000)}:R>\n`;
            newDesc += `**Hosted by:** <@${state.hostId}>${claimText}`;
            
            embed.setDescription(newDesc);
            if (state.imageUrl) embed.setImage(state.imageUrl);
            if (state.eligibleRoles.length > 0) embed.addFields({ name: '✅ Required Roles', value: state.eligibleRoles.map(id => `<@&${id}>`).join(' ') });
            if (state.blacklistedRoles.length > 0) embed.addFields({ name: '⛔ Blocked Roles', value: state.blacklistedRoles.map(id => `<@&${id}>`).join(' ') });

            const enterBtn = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('btn_gw_enter').setLabel(isPending ? '🎉 Enter Giveaway (Starts Soon)' : '🎉 Enter Giveaway').setStyle(ButtonStyle.Success).setDisabled(isPending), new ButtonBuilder().setCustomId('btn_gw_leave').setLabel('Leave').setStyle(ButtonStyle.Danger).setDisabled(isPending));
            
            let finalPingText = null;
            if (state.customPing) finalPingText = state.customPing;
            else if (process.env.ROLE_GIVEAWAY_PING) finalPingText = `<@&${process.env.ROLE_GIVEAWAY_PING}>`;
            
            const msg = await targetChannel.send({ content: finalPingText && !isPending ? `${finalPingText} 🎁 A new giveaway has started!` : undefined, embeds: [embed], components: [enterBtn] });

            giveawaysDB[msg.id] = { channelId: state.channelId, prize: state.prize, description: state.description, quantity: state.quantity, winnersCount: state.winners, startTime: startTimeMs, endTime: endTimeMs, status: isPending ? 'pending' : 'active', eligibleRoles: state.eligibleRoles, blacklistedRoles: state.blacklistedRoles, entries: {}, pastWinners: [], ended: false, hostId: state.hostId, awardRoles: state.awardRoles, awardDurationHours: state.awardDurationHours, imageUrl: state.imageUrl, customPing: state.customPing };
            saveGiveawaysDB(); giveawayBuilders.delete(interaction.user.id);
            await interaction.update({ content: `✅ Giveaway successfully ${isPending ? 'scheduled' : 'launched'} in <#${state.channelId}>!`, embeds: [], components: [] });
            await logToDiscord(`🚀 **Giveaway ${isPending ? 'Scheduled' : 'Launched'}:** Setup a giveaway for \`${state.prize}\` in <#${state.channelId}>.`);
        }

        if (interaction.customId === 'btn_gw_enter') {
            const gw = giveawaysDB[interaction.message.id];
            if (!gw || gw.ended) return interaction.reply({ content: '❌ This giveaway has ended or no longer exists.', flags: MessageFlags.Ephemeral });
            const member = await interaction.guild.members.fetch(interaction.user.id);
            if (gw.blacklistedRoles.length > 0 && gw.blacklistedRoles.some(r => member.roles.cache.has(r))) return interaction.reply({ content: '⛔ **Entry Denied:** You have a blacklisted role.', flags: MessageFlags.Ephemeral });
            if (gw.eligibleRoles.length > 0 && !gw.eligibleRoles.some(r => member.roles.cache.has(r))) return interaction.reply({ content: '❌ **Entry Denied:** You do not have the required roles.', flags: MessageFlags.Ephemeral });

            if (Array.isArray(gw.entries)) { const newEntries = {}; gw.entries.forEach(id => newEntries[id] = 1); gw.entries = newEntries; }
            let highestRoleName = 'None'; let currentTickets = 1;
            
            if (process.env.ROLE_VIP && member.roles.cache.has(process.env.ROLE_VIP)) { currentTickets = 5; highestRoleName = 'VIP'; }
            else if (process.env.ROLE_SUBSCRIBER && member.roles.cache.has(process.env.ROLE_SUBSCRIBER)) { currentTickets = 4; highestRoleName = 'Subscriber'; }
            else if (process.env.ROLE_TWITCH_REGULAR && member.roles.cache.has(process.env.ROLE_TWITCH_REGULAR)) { currentTickets = 3; highestRoleName = 'Twitch Regular'; }
            else if (process.env.ROLE_FOLLOWER && member.roles.cache.has(process.env.ROLE_FOLLOWER)) { currentTickets = 2; highestRoleName = 'Follower'; }

            if (!userProfilesDB[interaction.user.id]) userProfilesDB[interaction.user.id] = { giveawaysEntered: 0, giveawaysWon: 0, manualBadges: [], coins: 0 };
            
            const previousTickets = gw.entries[interaction.user.id] || 0;
            if (previousTickets === 0) {
                userProfilesDB[interaction.user.id].giveawaysEntered = (userProfilesDB[interaction.user.id].giveawaysEntered || 0) + 1; 
                saveUserProfiles();
            }

            if (previousTickets > 0) {
                if (currentTickets > previousTickets) {
                    gw.entries[interaction.user.id] = currentTickets; saveGiveawaysDB(); updateGiveawayLiveEmbed(interaction, gw);
                    return interaction.reply({ content: `✅ **Entries Upgraded!** Upgraded from ${previousTickets} to **${currentTickets} entries**!`, flags: MessageFlags.Ephemeral });
                }
                return interaction.reply({ content: `⚠️ **Already Entered:** You have **${previousTickets} entries**.\n*-# Tip: If you subbed on Twitch, run /sync-roles then click Enter again!*`, flags: MessageFlags.Ephemeral });
            }

            gw.entries[interaction.user.id] = currentTickets; saveGiveawaysDB(); updateGiveawayLiveEmbed(interaction, gw);
            interaction.reply({ content: `🎉 **Successfully entered!** Your highest role is **${highestRoleName}**, granting you **${currentTickets} entry ticket(s)**!`, flags: MessageFlags.Ephemeral });
        }
        if (interaction.customId === 'btn_gw_leave') {
            const gw = giveawaysDB[interaction.message.id];
            if (!gw || gw.ended) return interaction.reply({ content: '❌ This giveaway has ended.', flags: MessageFlags.Ephemeral });
            if (Array.isArray(gw.entries)) { const newEntries = {}; gw.entries.forEach(id => newEntries[id] = 1); gw.entries = newEntries; }
            if (!gw.entries[interaction.user.id]) return interaction.reply({ content: '⚠️ You haven\'t entered!', flags: MessageFlags.Ephemeral });
            delete gw.entries[interaction.user.id]; saveGiveawaysDB(); updateGiveawayLiveEmbed(interaction, gw);
            interaction.reply({ content: '✅ **You left the giveaway.**', flags: MessageFlags.Ephemeral });
        }

        // Automessage Builder Buttons
        if (interaction.customId === 'btn_am_toggle_clean') {
            const state = automessageBuilders.get(interaction.user.id); if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
            state.deletePrevious = !state.deletePrevious;
            await sendAutomessageBuilder(interaction, true);
        }
        if (interaction.customId === 'btn_am_basics') {
            const state = automessageBuilders.get(interaction.user.id); if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
            const modal = new ModalBuilder().setCustomId('modal_am_basics').setTitle('Automessage Settings');
            modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_name').setLabel('Message Name (Admin Reference)').setStyle(TextInputStyle.Short).setValue(state.name).setRequired(true)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_hours').setLabel('Repeating Interval (In Hours)').setStyle(TextInputStyle.Short).setValue(state.intervalHours.toString()).setRequired(true)));
            await interaction.showModal(modal);
        }
        if (interaction.customId === 'btn_am_text') {
            const state = automessageBuilders.get(interaction.user.id); if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
            const modal = new ModalBuilder().setCustomId('modal_am_text').setTitle('Embed Text & Color');
            modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_title').setLabel('Title (Optional)').setStyle(TextInputStyle.Short).setValue(state.title || '').setRequired(false)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_url').setLabel('Title URL (Optional)').setStyle(TextInputStyle.Short).setValue(state.titleUrl || '').setRequired(false)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_desc').setLabel('Description (Optional)').setStyle(TextInputStyle.Paragraph).setValue(state.description || '').setRequired(false)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_color').setLabel('Hex Color Code (Optional)').setStyle(TextInputStyle.Short).setValue(state.color || '').setRequired(false)));
            await interaction.showModal(modal);
        }
        if (interaction.customId === 'btn_am_author') {
            const state = automessageBuilders.get(interaction.user.id); if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
            const modal = new ModalBuilder().setCustomId('modal_am_author').setTitle('Author & Footer');
            modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_author_name').setLabel('Author Name (Optional)').setStyle(TextInputStyle.Short).setValue(state.authorName || '').setRequired(false)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_author_icon').setLabel('Author Icon URL (Optional)').setStyle(TextInputStyle.Short).setValue(state.authorIcon || '').setRequired(false)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_footer_text').setLabel('Footer Text (Optional)').setStyle(TextInputStyle.Short).setValue(state.footerText || '').setRequired(false)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_footer_icon').setLabel('Footer Icon URL (Optional)').setStyle(TextInputStyle.Short).setValue(state.footerIcon || '').setRequired(false)));
            await interaction.showModal(modal);
        }
        if (interaction.customId === 'btn_am_images') {
            const state = automessageBuilders.get(interaction.user.id); if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
            const modal = new ModalBuilder().setCustomId('modal_am_images').setTitle('Images');
            modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_thumb').setLabel('Thumbnail URL (Small Right Image) (Optional)').setStyle(TextInputStyle.Short).setValue(state.thumbnailUrl || '').setRequired(false)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_image').setLabel('Large Image URL (Optional)').setStyle(TextInputStyle.Short).setValue(state.imageUrl || '').setRequired(false)));
            await interaction.showModal(modal);
        }
        if (interaction.customId === 'btn_am_cancel') { 
            automessageBuilders.delete(interaction.user.id); 
            await interaction.update({ content: '❌ Automessage cancelled.', embeds: [], components: [] }); 
        }
        if (interaction.customId === 'btn_am_launch') {
            const state = automessageBuilders.get(interaction.user.id);
            if (!state || !state.channelId) return interaction.reply({ content: '❌ You must select a Target Channel before launching!', flags: MessageFlags.Ephemeral });
            if (!state.description && !state.title && !state.imageUrl) return interaction.reply({ content: '❌ The embed must have at least a Title, Description, or an Image to send.', flags: MessageFlags.Ephemeral });
            
            const firstPost = Date.now() + (state.intervalHours * 60 * 60 * 1000);
            automessagesDB[state.name] = { channelId: state.channelId, intervalHours: state.intervalHours, deletePrevious: state.deletePrevious, lastMessageId: null, nextPostTime: firstPost, title: state.title, titleUrl: state.titleUrl, description: state.description, color: state.color, authorName: state.authorName, authorIcon: state.authorIcon, thumbnailUrl: state.thumbnailUrl, imageUrl: state.imageUrl, footerText: state.footerText, footerIcon: state.footerIcon };
            saveAutomessages(); automessageBuilders.delete(interaction.user.id);
            await interaction.update({ content: `✅ Automessage **${state.name}** is active! It will post to <#${state.channelId}> every ${state.intervalHours} hour(s).`, embeds: [], components: [] });
            await logToDiscord(`🚀 **Automessage Launched:** Scheduled \`${state.name}\` to run every ${state.intervalHours} hours.`);
        }

    } else if (interaction.isModalSubmit()) {
        
        if (interaction.customId === 'modal_q_wait') {
            const mins = parseInt(interaction.fields.getTextInputValue('q_wait_mins'));
            if (isNaN(mins) || mins < 0) return interaction.reply({ content: '❌ Invalid number.', flags: MessageFlags.Ephemeral });
            queueDB.waitTimePerPerson = mins; saveQueue();
            
            await interaction.update(buildQueueSettingsPayload());
            await logToDiscord(`⏱️ **Settings Changed:** <@${interaction.user.id}> updated the Queue estimated wait time to ${mins} mins per person via Discord Dashboard.`);
        }

        if (interaction.customId === 'modal_q_msgs') {
            queueDB.joinMsg = interaction.fields.getTextInputValue('q_msg_join') || '';
            queueDB.whisperMsg = interaction.fields.getTextInputValue('q_msg_whisper') || '';
            queueDB.nextUpMsg = interaction.fields.getTextInputValue('q_msg_nextup') || '';
            queueDB.rejectMsg = interaction.fields.getTextInputValue('q_msg_reject') || '';
            saveQueue();
            
            await interaction.update(buildQueueSettingsPayload());
            await logToDiscord(`✉️ **Settings Changed:** <@${interaction.user.id}> updated the Queue Whisper messages.`);
        }

        if (interaction.customId === 'modal_gw_edit') {
            const state = giveawayBuilders.get(interaction.user.id); if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
            state.prize = interaction.fields.getTextInputValue('gw_prize'); state.description = interaction.fields.getTextInputValue('gw_desc') || 'Enter below for a chance to win!';
            state.quantity = parseInt(interaction.fields.getTextInputValue('gw_quantity')) || 1; state.winners = parseInt(interaction.fields.getTextInputValue('gw_winners')) || 1;
            state.durationHours = parseFloat(interaction.fields.getTextInputValue('gw_hours')) || 24;
            await sendGiveawayBuilder(interaction, true);
        }

        if (interaction.customId === 'modal_gw_advanced') {
            const state = giveawayBuilders.get(interaction.user.id); if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
            state.startInHours = parseFloat(interaction.fields.getTextInputValue('gw_delay_val')) || 0;
            const hostInput = interaction.fields.getTextInputValue('gw_host_id');
            if (/^\d{17,20}$/.test(hostInput)) state.hostId = hostInput; else state.hostId = interaction.user.id;
            state.awardDurationHours = parseFloat(interaction.fields.getTextInputValue('gw_role_dur')) || 0;
            state.imageUrl = interaction.fields.getTextInputValue('gw_image') || '';
            state.customPing = interaction.fields.getTextInputValue('gw_ping') || '';
            await sendGiveawayBuilder(interaction, true);
        }

        if (interaction.customId.startsWith('modal_am_')) {
            const state = automessageBuilders.get(interaction.user.id); if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
            if (interaction.customId === 'modal_am_basics') {
                state.name = interaction.fields.getTextInputValue('am_name');
                state.intervalHours = parseFloat(interaction.fields.getTextInputValue('am_hours')) || 12;
            } else if (interaction.customId === 'modal_am_text') {
                state.title = interaction.fields.getTextInputValue('am_title') || '';
                state.titleUrl = interaction.fields.getTextInputValue('am_url') || '';
                state.description = interaction.fields.getTextInputValue('am_desc') || '';
                let colorIn = interaction.fields.getTextInputValue('am_color') || '';
                if (colorIn && !colorIn.startsWith('#')) colorIn = '#' + colorIn;
                state.color = colorIn;
            } else if (interaction.customId === 'modal_am_author') {
                state.authorName = interaction.fields.getTextInputValue('am_author_name') || '';
                state.authorIcon = interaction.fields.getTextInputValue('am_author_icon') || '';
                state.footerText = interaction.fields.getTextInputValue('am_footer_text') || '';
                state.footerIcon = interaction.fields.getTextInputValue('am_footer_icon') || '';
            } else if (interaction.customId === 'modal_am_images') {
                state.thumbnailUrl = interaction.fields.getTextInputValue('am_thumb') || '';
                state.imageUrl = interaction.fields.getTextInputValue('am_image') || '';
            }
            await sendAutomessageBuilder(interaction, true);
        }
        
        if (interaction.customId.startsWith('modal_ticket_')) {
            const subject = interaction.fields.getTextInputValue('ticket_subject');
            const details = interaction.fields.getTextInputValue('ticket_details');
            const reason = interaction.customId.replace('modal_ticket_', '');
            let reasonLabel = 'Support';
            let field1Name = 'Subject';
            let field2Name = 'Details';

            if (reason === 'support') reasonLabel = 'General Support'; 
            if (reason === 'claim') reasonLabel = 'Giveaway Claim'; 
            if (reason === 'link_twitch') { reasonLabel = 'Twitch Link Request'; field1Name = 'Twitch Username'; field2Name = 'Error Description'; }
            if (reason === 'report_user') reasonLabel = 'Report a User'; 
            if (reason === 'report_bug') reasonLabel = 'Bug Report';
            
            if (!ticketCountsDB[reason]) ticketCountsDB[reason] = 0; ticketCountsDB[reason]++; saveTicketCounts();
            const ticketNumStr = String(ticketCountsDB[reason]).padStart(4, '0');
            const safeChannelName = `ticket-${reason}-${ticketNumStr}`.substring(0, 100);

            const permissionOverwrites = [{ id: interaction.guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] }, { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] }, { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] }];
            if (process.env.ROLE_MODERATOR) permissionOverwrites.push({ id: process.env.ROLE_MODERATOR, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });

            try {
                const ticketChannel = await interaction.guild.channels.create({ name: safeChannelName, type: ChannelType.GuildText, parent: interaction.channel.parentId, permissionOverwrites: permissionOverwrites });
                const embed = new EmbedBuilder().setColor('#a8d64d').setAuthor({ name: `${interaction.user.tag}`, iconURL: interaction.user.displayAvatarURL() }).setTitle(`🎫 Ticket #${ticketNumStr}: ${reasonLabel}`).setDescription(`**${field1Name}:**\n${subject}\n\n**${field2Name}:**\n${details}`).setFooter({ text: 'FrogBot Support System' }).setTimestamp();
                const closeBtn = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('btn_ticket_close').setLabel('🔒 Close Ticket').setStyle(ButtonStyle.Danger));
                const modPing = process.env.ROLE_MODERATOR ? `<@&${process.env.ROLE_MODERATOR}>` : '';
                
                let welcomeMsg = `Welcome <@${interaction.user.id}>! ${modPing} A staff member will be with you shortly to help.`;
                if (reason === 'link_twitch') welcomeMsg += `\n\n*Staff: You can use \`/admin-link-user user:@${interaction.user.username} twitch_name:${subject}\` to instantly connect this user!*`;

                await ticketChannel.send({ content: welcomeMsg, embeds: [embed], components: [closeBtn] });
                await interaction.reply({ content: `✅ Ticket successfully created! Head over to <#${ticketChannel.id}>`, flags: MessageFlags.Ephemeral });
                await logToDiscord(`🎫 **New Ticket:** <@${interaction.user.id}> opened **${safeChannelName}** -> <#${ticketChannel.id}>`, [], process.env.CHANNEL_TICKET_LOGS);
            } catch (err) { await interaction.reply({ content: '❌ Failed to create ticket channel.', flags: MessageFlags.Ephemeral }); }
        }

    } else if (interaction.isAnySelectMenu()) {
        
        if (interaction.customId === 'select_buy_badge') {
            const selectedKey = interaction.values[0]; const discordId = interaction.user.id;
            let matchedBadge = null;
            for (const cat of badgeConfigDB.categories) {
                matchedBadge = cat.badges.find(b => b.key === selectedKey);
                if (matchedBadge) break;
            }
            if (!matchedBadge || !matchedBadge.price) return interaction.reply({ content: '❌ Badge unavailable.', flags: MessageFlags.Ephemeral });
            if ((userProfilesDB[discordId]?.coins || 0) < matchedBadge.price) return interaction.reply({ content: `❌ Not enough coins!`, flags: MessageFlags.Ephemeral });
            if ((userProfilesDB[discordId].manualBadges || []).includes(selectedKey)) return interaction.reply({ content: `⚠️ You already own this badge!`, flags: MessageFlags.Ephemeral });
            
            userProfilesDB[discordId].coins -= matchedBadge.price;
            userProfilesDB[discordId].manualBadges = userProfilesDB[discordId].manualBadges || [];
            userProfilesDB[discordId].manualBadges.push(selectedKey);
            saveUserProfiles();
            return interaction.reply({ content: `🎉 Purchased **${matchedBadge.title}**!`, flags: MessageFlags.Ephemeral });
        }

        if (interaction.customId === 'select_ticket_reason') {
            const reason = interaction.values[0].replace('ticket_', ''); 
            let reasonLabel = 'Open a Ticket'; let input1Label = 'Subject'; let input1Placeholder = 'A short summary of what you need'; let input2Label = 'Details'; let input2Placeholder = 'Describe your question or issue in detail';

            if (reason === 'support') reasonLabel = 'General Support'; 
            if (reason === 'claim') reasonLabel = 'Giveaway Claim'; 
            if (reason === 'link_twitch') { reasonLabel = 'Twitch Link Request'; input1Label = 'Exact Twitch Username'; input1Placeholder = 'e.g., pyranpu'; input2Label = 'What error are you getting?'; input2Placeholder = 'e.g., The website says ERR_CONNECTION_RESET'; }
            if (reason === 'report_user') reasonLabel = 'Report a User'; 
            if (reason === 'report_bug') reasonLabel = 'Report a Bug With FrogBot0';
            
            const modal = new ModalBuilder().setCustomId(`modal_ticket_${reason}`).setTitle(reasonLabel);
            modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ticket_subject').setLabel(input1Label).setPlaceholder(input1Placeholder).setStyle(TextInputStyle.Short).setRequired(true)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ticket_details').setLabel(input2Label).setPlaceholder(input2Placeholder).setStyle(TextInputStyle.Paragraph).setRequired(true)));
            await interaction.showModal(modal); return;
        }

        const gwState = giveawayBuilders.get(interaction.user.id);
        if (gwState) {
            if (interaction.customId === 'select_gw_channel') { gwState.channelId = interaction.values[0]; await sendGiveawayBuilder(interaction, true); } 
            else if (interaction.customId === 'select_gw_eligible') { gwState.eligibleRoles = interaction.values; await sendGiveawayBuilder(interaction, true); } 
            else if (interaction.customId === 'select_gw_blacklist') { gwState.blacklistedRoles = interaction.values; await sendGiveawayBuilder(interaction, true); }
            else if (interaction.customId === 'select_gw_award_roles') { gwState.awardRoles = interaction.values; await sendGiveawayBuilder(interaction, true); }
            return;
        }

        const amState = automessageBuilders.get(interaction.user.id);
        if (amState) {
            if (interaction.customId === 'select_am_channel') { amState.channelId = interaction.values[0]; await sendAutomessageBuilder(interaction, true); }
        }
    }
});

async function sendGiveawayBuilder(interaction, isUpdate = false) {
    const state = giveawayBuilders.get(interaction.user.id);
    if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });

    const embed = new EmbedBuilder().setColor('#87bdd8').setTitle('🛠️ Giveaway Builder').setDescription('Use the menus below to configure your giveaway.').addFields(
        { name: 'Prize', value: `${state.quantity}x ${state.prize}`, inline: true }, { name: 'Winners', value: `${state.winners}`, inline: true }, { name: 'Duration', value: `${state.durationHours} Hours`, inline: true },
        { name: 'Target Channel', value: state.channelId ? `<#${state.channelId}>` : '`Not Selected`', inline: true }, { name: 'Starts In', value: state.startInHours > 0 ? `${state.startInHours} Hours` : '`Immediately`', inline: true }, { name: 'Host', value: `<@${state.hostId}>`, inline: true },
        { name: 'Eligible Roles', value: state.eligibleRoles.length > 0 ? state.eligibleRoles.map(id => `<@&${id}>`).join(' ') : '`Everyone`' }, { name: 'Blocked Roles', value: state.blacklistedRoles.length > 0 ? state.blacklistedRoles.map(id => `<@&${id}>`).join(' ') : '`None`' },
        { name: 'Auto-Award Roles', value: state.awardRoles.length > 0 ? state.awardRoles.map(id => `<@&${id}>`).join(' ') : '`None`', inline: true }, { name: 'Role Duration', value: state.awardDurationHours > 0 ? `${state.awardDurationHours} Hours` : '`Permanent`', inline: true }
    );
    const row1 = new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId('select_gw_channel').setPlaceholder('Select Target Channel').setChannelTypes(ChannelType.GuildText));
    const row2 = new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId('select_gw_eligible').setPlaceholder('Select Eligible Roles (Optional)').setMinValues(0).setMaxValues(10));
    const row3 = new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId('select_gw_blacklist').setPlaceholder('Select Blacklisted Roles (Optional)').setMinValues(0).setMaxValues(10));
    const row4 = new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId('select_gw_award_roles').setPlaceholder('Select Roles to Auto-Award Winners (Optional)').setMinValues(0).setMaxValues(5));
    const row5 = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('btn_gw_edit').setLabel('📝 Edit Details').setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId('btn_gw_settings').setLabel('⚙️ Advanced').setStyle(ButtonStyle.Secondary), new ButtonBuilder().setCustomId('btn_gw_launch').setLabel('🚀 Launch').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId('btn_gw_cancel').setLabel('Cancel').setStyle(ButtonStyle.Danger));
    
    if (isUpdate) await interaction.update({ embeds: [embed], components: [row1, row2, row3, row4, row5] });
    else await interaction.reply({ embeds: [embed], components: [row1, row2, row3, row4, row5], flags: MessageFlags.Ephemeral });
}

async function sendAutomessageBuilder(interaction, isUpdate = false) {
    const state = automessageBuilders.get(interaction.user.id);
    if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
    
    const previewEmbed = new EmbedBuilder().setDescription(state.description || '*Empty Description*');
    if (state.title) previewEmbed.setTitle(state.title);
    if (state.titleUrl) previewEmbed.setURL(state.titleUrl);
    if (state.color) previewEmbed.setColor(state.color);
    if (state.authorName) previewEmbed.setAuthor({ name: state.authorName, iconURL: state.authorIcon || undefined });
    if (state.thumbnailUrl) previewEmbed.setThumbnail(state.thumbnailUrl);
    if (state.imageUrl) previewEmbed.setImage(state.imageUrl);
    if (state.footerText) previewEmbed.setFooter({ text: state.footerText, iconURL: state.footerIcon || undefined });

    const controlEmbed = new EmbedBuilder().setColor('#424075').setTitle('⚙️ Automessage Builder').setDescription(`**Name:** ${state.name}\n**Interval:** Every ${state.intervalHours} Hours\n**Target Channel:** ${state.channelId ? '<#'+state.channelId+'>' : '`Not Selected`'}`);

    const row1 = new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId('select_am_channel').setPlaceholder('Select Target Channel').setChannelTypes(ChannelType.GuildText));
    const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_am_basics').setLabel('⚙️ Basics').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('btn_am_text').setLabel('📝 Text & Color').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('btn_am_author').setLabel('👤 Author/Footer').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('btn_am_images').setLabel('🖼️ Images').setStyle(ButtonStyle.Secondary)
    );
    const row3 = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_am_toggle_clean').setLabel(`🧹 Clean Old: ${state.deletePrevious ? 'ON' : 'OFF'}`).setStyle(state.deletePrevious ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('btn_am_launch').setLabel('🚀 Save & Start Loop').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('btn_am_cancel').setLabel('Cancel').setStyle(ButtonStyle.Danger)
    );

    const payload = { content: '**LIVE PREVIEW:**', embeds: [previewEmbed, controlEmbed], components: [row1, row2, row3] };
    if (isUpdate) await interaction.update(payload);
    else await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
}

function updateGiveawayLiveEmbed(interaction, gw) {
    if (gw.status === 'pending') return; 
    let totalTickets = Object.values(gw.entries || {}).reduce((a, b) => a + b, 0);
    const claimText = (gw.awardRoles && gw.awardRoles.length > 0) ? '\n\n✨ *Prize roles will be automatically awarded to winners!*' : '\n\n🎫 *Winners will need to open a **Giveaway Claim** ticket to receive their prize!*';
    const newDesc = `${gw.description || 'Enter below for a chance to win!'}\n\n**Winners:** ${gw.winnersCount}\n**Entries:** ${totalTickets}\n**Ends:** <t:${Math.floor(gw.endTime/1000)}:R>\n**Hosted by:** <@${gw.hostId}>${claimText}`;
    const updatedEmbed = EmbedBuilder.from(interaction.message.embeds[0]).setDescription(newDesc);
    interaction.message.edit({ embeds: [updatedEmbed] }).catch(() => {});
}

async function processGiveaways() {
    const now = Date.now();
    for (const [messageId, gw] of Object.entries(giveawaysDB)) {
        if (!gw.ended) {
            try {
                if (gw.status === 'pending' && now >= gw.startTime) {
                    gw.status = 'active'; saveGiveawaysDB();
                    const channel = await client.channels.fetch(gw.channelId).catch(() => null);
                    if (channel) {
                        const message = await channel.messages.fetch(messageId).catch(() => null);
                        if (message) {
                            const claimText = (gw.awardRoles && gw.awardRoles.length > 0) ? '\n\n✨ *Prize roles will be automatically awarded to winners!*' : '\n\n🎫 *Winners will need to open a **Giveaway Claim** ticket to receive their prize!*';
                            const newDesc = `${gw.description || 'Enter below!'}\n\n**Winners:** ${gw.winnersCount}\n**Entries:** 0 (0 participants)\n**Ends:** <t:${Math.floor(gw.endTime/1000)}:R>\n**Hosted by:** <@${gw.hostId}>${claimText}`;
                            const updatedEmbed = EmbedBuilder.from(message.embeds[0]).setColor('#a8d64d').setTitle(`🎁 Giveaway: ${gw.quantity}x ${gw.prize}`).setDescription(newDesc);
                            const enterBtn = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('btn_gw_enter').setLabel('🎉 Enter Giveaway').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId('btn_gw_leave').setLabel('Leave').setStyle(ButtonStyle.Danger));
                            await message.edit({ embeds: [updatedEmbed], components: [enterBtn] });
                            
                            let finalPingText = null;
                            if (gw.customPing) finalPingText = gw.customPing;
                            else if (process.env.ROLE_GIVEAWAY_PING) finalPingText = `<@&${process.env.ROLE_GIVEAWAY_PING}>`;
                            
                            const text = finalPingText ? `${finalPingText} 🎉 The delayed giveaway for **${gw.quantity}x ${gw.prize}** has officially started! Click the green button to enter!` : `🎉 The delayed giveaway for **${gw.quantity}x ${gw.prize}** has officially started! Click the green button to enter!`;
                            await message.reply(text);
                        }
                    }
                } else if ((gw.status === 'active' || gw.status === undefined) && now >= gw.endTime) {
                    const guild = await client.guilds.fetch(process.env.DISCORD_GUILD_ID); await drawWinners(messageId, guild);
                }
            } catch (err) {}
        }
    }
}

async function processAutomessages() {
    const now = Date.now();
    let changed = false;

    for (const [msgName, am] of Object.entries(automessagesDB)) {
        if (now >= am.nextPostTime) {
            try {
                const channel = await client.channels.fetch(am.channelId).catch(()=>null);
                if (channel) {
                    
                    // 1. Fetch the most recent message in the channel
                    const lastMsgs = await channel.messages.fetch({ limit: 1 }).catch(()=>null);
                    const lastMsg = lastMsgs ? lastMsgs.first() : null;

                    // 2. Dead-Chat Prevention: If the automessage is already the most recent message, don't spam.
                    if (lastMsg && lastMsg.id === am.lastMessageId) {
                        // Snooze for 5 minutes instead of reposting/deleting
                        am.nextPostTime = now + (5 * 60 * 1000); 
                        changed = true;
                        continue;
                    }

                    // 3. Clean-Up: Delete the previous message if toggle is ON
                    if (am.deletePrevious && am.lastMessageId) {
                        const oldMsg = await channel.messages.fetch(am.lastMessageId).catch(()=>null);
                        if (oldMsg) await oldMsg.delete().catch(()=>{});
                    }

                    // 4. Build the full embed with all stored configuration
                    const embed = new EmbedBuilder().setDescription(am.description || ' ');
                    if (am.title) embed.setTitle(am.title);
                    if (am.titleUrl) embed.setURL(am.titleUrl);
                    if (am.color) embed.setColor(am.color);
                    if (am.authorName) embed.setAuthor({ name: am.authorName, iconURL: am.authorIcon || undefined });
                    if (am.thumbnailUrl) embed.setThumbnail(am.thumbnailUrl);
                    if (am.imageUrl) embed.setImage(am.imageUrl);
                    if (am.footerText) embed.setFooter({ text: am.footerText, iconURL: am.footerIcon || undefined });

                    const sentMsg = await channel.send({ embeds: [embed] });
                    
                    // 5. Update ID and set the timer for the full standard interval
                    am.lastMessageId = sentMsg.id;
                    am.nextPostTime = now + (am.intervalHours * 60 * 60 * 1000);
                    changed = true;
                }
            } catch(e) { 
                console.error(`Automessage ${msgName} failed:`, e); 
            }
        }
    }
    
    if (changed) saveAutomessages();
}

async function processTempRoles() {
    if (tempRolesDB.length === 0) return;
    const now = Date.now(); let changed = false; let activeRoles = [];
    for (const item of tempRolesDB) {
        if (now >= item.expiresAt) {
            try {
                const guild = await client.guilds.fetch(process.env.DISCORD_GUILD_ID).catch(()=>null);
                if (guild) { const member = await guild.members.fetch(item.userId).catch(()=>null); if (member) await member.roles.remove(item.roleId).catch(()=>{}); }
            } catch (e) {}
            changed = true;
        } else { activeRoles.push(item); }
    }
    if (changed) { tempRolesDB = activeRoles; saveTempRoles(); }
}

async function drawWinners(messageId, guild, isReroll = false, adminInteraction = null, rerollAmount = 1) {
    const gw = giveawaysDB[messageId]; if (!gw) return;
    const channel = await guild.channels.fetch(gw.channelId).catch(() => null); if (!channel) return;
    const message = await channel.messages.fetch(messageId).catch(() => null);

    let pool = []; if (!gw.pastWinners) gw.pastWinners = []; 
    const entriesObj = Array.isArray(gw.entries) ? Object.fromEntries(gw.entries.map(id => [id, 1])) : (gw.entries || {});
    let totalTickets = 0; let participantCount = Object.keys(entriesObj).length;
    for (const [userId, tickets] of Object.entries(entriesObj)) { totalTickets += tickets; for(let i=0; i<tickets; i++) pool.push(userId); }
    pool = pool.filter(id => !gw.pastWinners.includes(id));

    let winners = []; const drawCount = isReroll ? rerollAmount : gw.winnersCount;
    for(let i=0; i < drawCount; i++) {
        if (pool.length === 0) break;
        const winnerId = pool[Math.floor(Math.random() * pool.length)];
        winners.push(winnerId); gw.pastWinners.push(winnerId); pool = pool.filter(id => id !== winnerId); 
    }

    if (!isReroll && message) {
        gw.ended = true; saveGiveawaysDB();
        const winnerMentions = winners.length > 0 ? winners.map(id => `<@${id}>`).join(', ') : 'None';
        const claimText = (gw.awardRoles && gw.awardRoles.length > 0) ? '\n\n✨ *Your prize role has been automatically awarded!*' : '\n\n🎫 *Winners must open a claim ticket!*';
        const endedEmbed = new EmbedBuilder().setColor('#2b2d31').setTitle('Giveaway Ended').setDescription(`**${gw.quantity}x ${gw.prize}**\n\n**Winners:** ${winnerMentions}\n**Entries:** ${totalTickets} (${participantCount} participants)\n**Hosted by:** <@${gw.hostId}>${claimText}`).setFooter({ text: `Giveaway ID: ${messageId}` });
        if (gw.imageUrl) endedEmbed.setImage(gw.imageUrl);
        
        await message.edit({ embeds: [endedEmbed], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('btn_gw_ended_dummy').setLabel('Giveaway Ended').setStyle(ButtonStyle.Secondary).setDisabled(true), new ButtonBuilder().setCustomId('btn_gw_reroll_admin').setLabel('🎲 1-Click Reroll (Admin)').setStyle(ButtonStyle.Primary))]});
    } else if (isReroll) { saveGiveawaysDB(); }

    if (winners.length > 0) {
        if (gw.awardRoles && gw.awardRoles.length > 0) {
            const expiresAt = gw.awardDurationHours > 0 ? Date.now() + (gw.awardDurationHours * 60 * 60 * 1000) : null;
            let tempRolesAdded = false;
            for (const wId of winners) {
                const mem = await guild.members.fetch(wId).catch(()=>null);
                if (mem) {
                    await mem.roles.add(gw.awardRoles).catch(()=>{});
                    if (expiresAt) { gw.awardRoles.forEach(rId => { tempRolesDB.push({ userId: wId, roleId: rId, expiresAt: expiresAt }); }); tempRolesAdded = true; }
                }
            }
            if (tempRolesAdded) saveTempRoles();
        }
        
        const winnerMentions = winners.map(id => `<@${id}>`).join(', ');
        const actionText = (gw.awardRoles && gw.awardRoles.length > 0) ? `✨ Your prize role has been automatically awarded!` : `   Please open a **Giveaway Claim** ticket to collect your prize from <@${gw.hostId}>!`;
        const text = isReroll ? `🎲 **Giveaway Reroll!**\nThe new winner(s) for the **${gw.prize}** are ${winnerMentions}!\n${actionText}` : `🎉 **Giveaway Ended!**\nCongratulations ${winnerMentions}! You won **${gw.prize}**!\n${actionText}`;
        await channel.send({ content: text, reply: { messageReference: messageId } });
        if (adminInteraction) adminInteraction.editReply(`✅ Successfully rerolled ${winners.length} winner(s)!`);
        await logToDiscord(`🎉 **Giveaway Drawn:** Selected winner(s) for \`${gw.prize}\`.`);
    } else {
        await channel.send({ content: isReroll ? `❌ Could not reroll. No valid entries left.` : `❌ **Giveaway Ended!**\nUnfortunately, no valid entries were found.`, reply: { messageReference: messageId } });
        if (adminInteraction) adminInteraction.editReply('❌ No valid entries left to reroll from.');
    }
}

client.login(process.env.DISCORD_TOKEN);