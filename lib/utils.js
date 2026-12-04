'use strict';
const db = require('./db');

// ---------------------------------------------------------------------------
// Shared utility functions used across modules
// ---------------------------------------------------------------------------

let _client = null;

function init(client) {
    _client = client;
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
            await logChannel.send({ content: `**[<t:${unixTimestamp}:t>]** ${message}`, files });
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
// BUG FIX #3: Escape regex metacharacters from user-defined triggers
// ---------------------------------------------------------------------------
function processCrossPlatformAutoResponses(messageText, username, isTwitch = false, replyFunc) {
    if (messageText.startsWith('!') || messageText.startsWith('-')) return;
    const msgLower = messageText.toLowerCase();

    for (const [trigger, data] of Object.entries(db.autoResponses.data)) {
        const triggerLower = trigger.toLowerCase();
        let isMatch = false;

        if (data.exact) {
            if (msgLower === triggerLower) isMatch = true;
        } else {
            // Escape regex metacharacters to prevent SyntaxError crash
            const escapedTrigger = triggerLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(`\\b${escapedTrigger}\\b`, 'i');
            if (regex.test(msgLower)) isMatch = true;
        }

        if (isMatch) {
            if (Date.now() - (data.lastUsed || 0) > 15000) {
                data.lastUsed = Date.now();
                db.autoResponses.save();
                let replyStr = data.response.replace(/{user}/gi, isTwitch ? `@${username}` : `<@${username}>`);
                replyFunc(replyStr);
                return;
            }
        }
    }
}

module.exports = {
    init,
    logToDiscord,
    logTwitchAction,
    explainTwitchError,
    processCrossPlatformAutoResponses
};
