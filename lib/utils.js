'use strict';
const crypto = require('crypto');
const db = require('./db');

// ---------------------------------------------------------------------------
// Shared utility functions used across modules
// ---------------------------------------------------------------------------

let _client = null;
const DISCORD_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const discordOAuthStates = new Map();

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
        if (channel) await channel.send(`🟣 **Twitch Log:** ${actionMsg}`);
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
function processCrossPlatformAutoResponses(messageText, userRef, isTwitch = false, replyFunc) {
    if (messageText.startsWith('!') || messageText.startsWith('-')) return;
    const msgLower = messageText.toLowerCase();

    for (const [trigger, data] of Object.entries(db.autoResponses.data)) {
        const triggerLower = trigger.toLowerCase();
        let isMatch = false;

        if (data.exact) {
            if (msgLower === triggerLower) isMatch = true;
        } else {
            const escapedTrigger = triggerLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const prefix = /^\w/.test(triggerLower) ? '\\b' : '(?:^|\\s)';
            const suffix = /\w$/.test(triggerLower) ? '\\b' : '(?=$|\\s)';
            const regex = new RegExp(`${prefix}${escapedTrigger}${suffix}`, 'i');
            if (regex.test(msgLower)) isMatch = true;
        }

        if (isMatch) {
            if (Date.now() - (data.lastUsed || 0) > 15000) {
                data.lastUsed = Date.now();
                db.autoResponses.save();
                const mention = isTwitch ? `@${userRef}` : `<@${userRef}>`;
                const replyStr = data.response.replace(/{user}/gi, mention);
                replyFunc(replyStr);
                return;
            }
        }
    }
}

module.exports = {
    init,
    getDiscordOAuthUrl,
    consumeDiscordOAuthState,
    logToDiscord,
    logTwitchAction,
    explainTwitchError,
    processCrossPlatformAutoResponses
};
