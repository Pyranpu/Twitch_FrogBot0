'use strict';
const axios = require('axios');
const fs    = require('fs');

// ---------------------------------------------------------------------------
// Twitch Helix helpers  (auto-refreshing 401 interceptor built in)
// ---------------------------------------------------------------------------

let _logToDiscord = null;   // set by init()

function init(logToDiscordFn) {
    _logToDiscord = logToDiscordFn;
}

// --- Token refresh state ---
let isRefreshing = false;
let failedQueue  = [];

function processQueue(error, token = null) {
    failedQueue.forEach(p => { if (error) p.reject(error); else p.resolve(token); });
    failedQueue = [];
}

// --- 401 auto-refresh & 429 rate limit interceptor ---
axios.interceptors.response.use(
    response => response,
    async error => {
        const originalRequest = error.config;
        const errMsg = String(error.response?.data?.message || '').toLowerCase();
        if (
            error.response &&
            error.response.status === 401 &&
            !errMsg.includes('missing scope') &&
            !originalRequest?._retry &&
            originalRequest?.url?.includes('twitch.tv/helix')
        ) {
            if (isRefreshing) {
                return new Promise((resolve, reject) => {
                    failedQueue.push({ resolve, reject });
                })
                .then(token => {
                    // BUG FIX #2: set _retry on queued requests to prevent infinite loops
                    originalRequest._retry = true;
                    if (originalRequest.headers?.set) originalRequest.headers.set('Authorization', 'Bearer ' + token);
                    else { originalRequest.headers = originalRequest.headers || {}; originalRequest.headers['Authorization'] = 'Bearer ' + token; }
                    return axios(originalRequest);
                })
                .catch(err => Promise.reject(err));
            }

            originalRequest._retry = true;
            isRefreshing = true;

            try {
                if (!process.env.TWITCH_REFRESH_TOKEN || !process.env.TWITCH_CLIENT_SECRET) {
                    throw new Error('Missing Refresh Token or Client Secret in .env');
                }

                const res = await axios.post(
                    'https://id.twitch.tv/oauth2/token',
                    new URLSearchParams({
                        client_id:     process.env.TWITCH_CLIENT_ID,
                        client_secret: process.env.TWITCH_CLIENT_SECRET,
                        grant_type:    'refresh_token',
                        refresh_token: process.env.TWITCH_REFRESH_TOKEN
                    }).toString(),
                    { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
                );

                const newAccessToken  = res.data.access_token;
                const newRefreshToken = res.data.refresh_token || process.env.TWITCH_REFRESH_TOKEN;

                process.env.TWITCH_BROADCASTER_ACCESS_TOKEN = newAccessToken;
                process.env.TWITCH_REFRESH_TOKEN            = newRefreshToken;

                // Persist to .env with append fallback (BUG FIX #5)
                persistEnvTokens(newAccessToken, newRefreshToken);

                console.log('✅ Successfully auto-refreshed Twitch Access Token!');

                processQueue(null, newAccessToken);
                if (originalRequest.headers?.set) originalRequest.headers.set('Authorization', 'Bearer ' + newAccessToken);
                else { originalRequest.headers = originalRequest.headers || {}; originalRequest.headers['Authorization'] = 'Bearer ' + newAccessToken; }
                isRefreshing = false;
                return axios(originalRequest);
            } catch (refreshErr) {
                processQueue(refreshErr, null);
                isRefreshing = false;
                console.error('Failed to refresh token.');
                if (_logToDiscord) _logToDiscord('❌ **Token Refresh Failed:** FrogBot tried to renew its Twitch token automatically but failed. Check your Dev credentials.');
                return Promise.reject(refreshErr);
            }
        }

        // Retry Helix 429 rate limit after reset window (capped at 10s)
        if (
            error.response &&
            error.response.status === 429 &&
            !originalRequest?._retry429 &&
            originalRequest?.url?.includes('twitch.tv/helix')
        ) {
            originalRequest._retry429 = true;
            const resetHeader = error.response.headers?.['ratelimit-reset'];
            const resetTime = resetHeader ? parseInt(resetHeader, 10) : 0;
            const waitMs = resetTime ? Math.max(1000, (resetTime * 1000) - Date.now()) : 2000;
            await new Promise(r => setTimeout(r, Math.min(waitMs, 10000)));
            return axios(originalRequest);
        }

        return Promise.reject(error);
    }
);

// ---------------------------------------------------------------------------
// Persist tokens to .env  (append if key doesn't exist)
// ---------------------------------------------------------------------------
function persistEnvTokens(accessToken, refreshToken) {
    try {
        let envFile = fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8') : '';
        if (/^TWITCH_BROADCASTER_ACCESS_TOKEN=.*$/m.test(envFile)) {
            envFile = envFile.replace(/^TWITCH_BROADCASTER_ACCESS_TOKEN=.*$/m, `TWITCH_BROADCASTER_ACCESS_TOKEN=${accessToken}`);
        } else {
            envFile += `\nTWITCH_BROADCASTER_ACCESS_TOKEN=${accessToken}`;
        }
        if (/^TWITCH_REFRESH_TOKEN=.*$/m.test(envFile)) {
            envFile = envFile.replace(/^TWITCH_REFRESH_TOKEN=.*$/m, `TWITCH_REFRESH_TOKEN=${refreshToken}`);
        } else {
            envFile += `\nTWITCH_REFRESH_TOKEN=${refreshToken}`;
        }
        fs.writeFileSync('.env', envFile);
    } catch (e) {
        console.error('⚠️ Failed to persist tokens to .env:', e.message);
    }
}

// ---------------------------------------------------------------------------
// Helix request helpers  (auto-attach Client-ID + Bearer token)
// ---------------------------------------------------------------------------
function getHeaders() {
    return {
        'Client-ID':     process.env.TWITCH_CLIENT_ID,
        'Authorization': `Bearer ${process.env.TWITCH_BROADCASTER_ACCESS_TOKEN}`
    };
}

async function helixGet(endpoint, params = {}) {
    const url = endpoint.startsWith('http') ? endpoint : `https://api.twitch.tv/helix/${endpoint}`;
    return axios.get(url, { headers: getHeaders(), params });
}

async function helixPost(endpoint, body = {}) {
    const url = endpoint.startsWith('http') ? endpoint : `https://api.twitch.tv/helix/${endpoint}`;
    return axios.post(url, body, { headers: getHeaders() });
}

async function helixPatch(endpoint, body = {}) {
    const url = endpoint.startsWith('http') ? endpoint : `https://api.twitch.tv/helix/${endpoint}`;
    return axios.patch(url, body, { headers: getHeaders() });
}

async function helixDelete(endpoint, params = {}) {
    const url = endpoint.startsWith('http') ? endpoint : `https://api.twitch.tv/helix/${endpoint}`;
    return axios.delete(url, { headers: getHeaders(), params });
}

// Paginated fetch (for subs, vips, mods)
async function fetchAll(endpoint) {
    const broadcasterId = process.env.TWITCH_BROADCASTER_ID;
    let results = [];
    let cursor  = '';
    let prevCursor = null;
    do {
        const res = await helixGet(endpoint, {
            broadcaster_id: broadcasterId,
            first: 100,
            ...(cursor ? { after: cursor } : {})
        });
        results = results.concat(res.data?.data || []);
        prevCursor = cursor;
        cursor  = res.data?.pagination?.cursor || '';
        if (cursor === prevCursor) break;
    } while (cursor);
    return results;
}

module.exports = {
    init,
    axios,
    getHeaders,
    helixGet,
    helixPost,
    helixPatch,
    helixDelete,
    fetchAll,
    persistEnvTokens
};
