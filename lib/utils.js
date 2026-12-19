'use strict';
const crypto = require('crypto');
const db = require('./db');

// ---------------------------------------------------------------------------
// Shared utility functions used across modules
// ---------------------------------------------------------------------------

let _client = null;
const DISCORD_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const discordOAuthStates = new Map();
const autoResponseCooldowns = new Map();

function init(client) {
    _client = client;
}

function pruneExpiredDiscordOAuthStates() {
    const now = Date.now();
    for (const [key, exp] of discordOAuthStates.entries()) {
        if (now > exp) discordOAuthStates.delete(key);
    }
}

function createDiscordOAuthState() {
    pruneExpiredDiscordOAuthStates();
    const state = crypto.randomBytes(16).toString('hex');
    discordOAuthStates.set(state, Date.now() + DISCORD_OAUTH_STATE_TTL_MS);
    return state;
}

function consumeDiscordOAuthState(state) {
    pruneExpiredDiscordOAuthStates();
    if (typeof state !== 'string' || !state) return false;
    const exp = discordOAuthStates.get(state);
    discordOAuthStates.delete(state);
    return Boolean(exp && Date.now() <= exp);
}

function getDiscordOAuthUrl() {
    const state = createDiscordOAuthState();
    return `https://discord.com/api/oauth2/authorize?client_id=${process.env.DISCORD_CLIENT_ID}&redirect_uri=${encodeURIComponent(process.env.DISCORD_OAUTH_REDIRECT || '')}&response_type=code&scope=identify%20connections&state=${encodeURIComponent(state)}`;
}

// ---------------------------------------------------------------------------
// Discord logging
// ---------------------------------------------------------------------------
async function logToDiscord(message, files = [], specificChannelId = null) {
    try {
        const channelToUse = specificChannelId || process.env.CHANNEL_LOGS;
        if (!channelToUse || !_client) return;
        const logChannel = await _client.channels.fetch(channelToUse);
        if (logChannel) {
            const unixTimestamp = Math.floor(Date.now() / 1000);
            const rawContent = `**[<t:${unixTimestamp}:t>]** ${message}`;
            const content = rawContent.length > 2000 ? rawContent.slice(0, 1997) + '...' : rawContent;
            await logChannel.send({ content, files });
        }
    } catch (error) { /* swallow logging errors */ }
}

async function logTwitchAction(actionMsg) {
    try {
        if (!process.env.CHANNEL_TWITCH_LOGS || !_client) return;
        const channel = await _client.channels.fetch(process.env.CHANNEL_TWITCH_LOGS).catch(() => null);
        if (channel) {
            const rawContent = `🟣 **Twitch Log:** ${actionMsg}`;
            const content = rawContent.length > 2000 ? rawContent.slice(0, 1997) + '...' : rawContent;
            await channel.send(content);
        }
    } catch (e) { /* swallow */ }
}

// ---------------------------------------------------------------------------
// Twitch error classification
// ---------------------------------------------------------------------------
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
        default:  return `[HTTP ${status} API Error]: ${detail}`;
    }
}

// ---------------------------------------------------------------------------
// Cross-platform auto-responses (Twitch + Discord)
// ---------------------------------------------------------------------------
const autoResponseRegexCache = new Map();

function clearAutoResponseRegexCache() {
    autoResponseRegexCache.clear();
}

function getAutoResponseRegex(triggerLower) {
    let regex = autoResponseRegexCache.get(triggerLower);
    if (!regex) {
        const escapedTrigger = triggerLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const prefix = /^\w/.test(triggerLower) ? '\\b' : '(?:^|\\s)';
        const suffix = /\w$/.test(triggerLower) ? '\\b' : '(?=$|\\s)';
        regex = new RegExp(`${prefix}${escapedTrigger}${suffix}`, 'i');
        autoResponseRegexCache.set(triggerLower, regex);
    }
    return regex;
}

function processCrossPlatformAutoResponses(messageText, userRef, isTwitch = false, replyFunc) {
    if (messageText.startsWith('!') || messageText.startsWith('-')) return;
    const msgLower = messageText.toLowerCase();

    for (const [trigger, data] of Object.entries(db.autoResponses.data)) {
        const triggerLower = trigger.toLowerCase();
        let isMatch = false;

        if (data.exact) {
            if (msgLower === triggerLower) isMatch = true;
        } else {
            const regex = getAutoResponseRegex(triggerLower);
            if (regex.test(msgLower)) isMatch = true;
        }

        if (isMatch) {
            const now = Date.now();
            const lastUsed = autoResponseCooldowns.get(triggerLower) || 0;
            if (now - lastUsed > 15000) {
                autoResponseCooldowns.set(triggerLower, now);
                const mention = isTwitch ? `@${userRef}` : `<@${userRef}>`;
                const replyStr = data.response.replace(/{user}/gi, mention);
                replyFunc(replyStr);
                return;
            }
        }
    }
}

function mergeSyntheticChatStats(twitchId, loginName, saveNow = true) {
    if (!twitchId || String(twitchId).startsWith('user_') || !loginName) return false;
    const cleanLogin = String(loginName).toLowerCase().trim();
    if (!cleanLogin) return false;

    const synthKey = `user_${cleanLogin}`;
    const synth = db.chatStats.data[synthKey];
    if (!synth) return false;

    if (!db.chatStats.data[twitchId]) {
        db.chatStats.data[twitchId] = {
            username: synth.username || cleanLogin,
            messages: 0,
            emotesUsed: 0,
            bits: 0,
            gifts: 0,
            badges: {}
        };
    }

    const target = db.chatStats.data[twitchId];
    target.messages = (target.messages || 0) + (synth.messages || 0);
    target.emotesUsed = (target.emotesUsed || 0) + (synth.emotesUsed || 0);
    target.bits = (target.bits || 0) + (synth.bits || 0);
    target.gifts = (target.gifts || 0) + (synth.gifts || 0);
    if (!target.username) target.username = synth.username || cleanLogin;
    if (synth.badges && typeof synth.badges === 'object') {
        target.badges = { ...synth.badges, ...(target.badges || {}) };
    }

    delete db.chatStats.data[synthKey];
    if (saveNow) db.chatStats.save();
    return true;
}

function mergeAllSyntheticChatStats() {
    const loginToId = new Map();
    for (const [discordId, name] of Object.entries(db.twitchNames.data || {})) {
        const mappedTwitchId = db.userMappings.data?.[discordId];
        if (mappedTwitchId && !String(mappedTwitchId).startsWith('user_') && name) {
            loginToId.set(String(name).toLowerCase(), mappedTwitchId);
        }
    }
    for (const [id, stats] of Object.entries(db.chatStats.data || {})) {
        if (!String(id).startsWith('user_') && stats && stats.username) {
            loginToId.set(String(stats.username).toLowerCase(), id);
        }
    }

    let mergedCount = 0;
    for (const key of Object.keys(db.chatStats.data || {})) {
        if (!key.startsWith('user_')) continue;
        const login = key.slice(5).toLowerCase();
        const realId = loginToId.get(login);
        if (realId && mergeSyntheticChatStats(realId, login, false)) {
            mergedCount++;
        }
    }

    if (mergedCount > 0) db.chatStats.save();
    return mergedCount;
}

module.exports = {
    init,
    getDiscordOAuthUrl,
    consumeDiscordOAuthState,
    logToDiscord,
    logTwitchAction,
    explainTwitchError,
    processCrossPlatformAutoResponses,
    clearAutoResponseRegexCache,
    mergeSyntheticChatStats,
    mergeAllSyntheticChatStats
};
