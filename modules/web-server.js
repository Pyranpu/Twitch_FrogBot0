'use strict';
const express = require('express');
const axios   = require('axios');
const db      = require('../lib/db');
const api     = require('../lib/twitch-api');
const utils   = require('../lib/utils');

const app  = express();
const PORT = 3000;

let _chestHelpers = null; // { modifyChestCount, queueHotkeyChatConfirmation, checkDailyChestReset }

function sendHtmlResponse(res, title, message, isSuccess, fixMessage = null) {
    const bgLightBlue = '#b3e5f2'; const accentBlue = '#87bdd8'; const frogGreen = '#a8d64d'; const darkPurple = '#424075'; const heartPink = '#f08198';
    const color = isSuccess ? frogGreen : heartPink; const icon = isSuccess ? '🐸' : '💔';
    const swampSvg = encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><rect width="200" height="200" fill="${bgLightBlue}" opacity="0.6"/><path d="M 20 50 Q 40 40 60 50 T 100 50" fill="none" stroke="${accentBlue}" stroke-width="2" stroke-linecap="round" opacity="0.5"/><path d="M 120 150 Q 140 140 160 150 T 200 150" fill="none" stroke="${accentBlue}" stroke-width="2" stroke-linecap="round" opacity="0.4"/><path d="M -20 100 Q 0 90 20 100 T 60 100" fill="none" stroke="${accentBlue}" stroke-width="2" stroke-linecap="round" opacity="0.4"/><circle cx="150" cy="40" r="15" fill="none" stroke="${accentBlue}" stroke-width="2" opacity="0.4"/><circle cx="40" cy="160" r="25" fill="none" stroke="${accentBlue}" stroke-width="2" opacity="0.4"/><g transform="translate(40, 130) rotate(-20)"><path d="M 0 0 L 15 -25 A 30 30 0 1 0 25 -15 Z" fill="${frogGreen}" stroke="${darkPurple}" stroke-width="2.5" stroke-linejoin="round" opacity="0.9"/></g><g transform="translate(160, 60) rotate(45)"><path d="M 0 0 L 10 -15 A 20 20 0 1 0 15 -10 Z" fill="#8fba3f" stroke="${darkPurple}" stroke-width="2" stroke-linejoin="round" opacity="0.8"/></g></svg>`.trim().replace(/\s+/g, ' '));

    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no"><title>${title}</title><style>body { margin: 0; padding: 0; background-color: ${bgLightBlue}; color: ${darkPurple}; font-family: 'Courier New', Courier, monospace; display: flex; justify-content: center; align-items: center; min-height: 100vh; font-weight: bold; overflow-x: hidden; } .swamp-bg { position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background-image: url("data:image/svg+xml,${swampSvg}"); background-size: 200px 200px; z-index: -2; } @media (min-width: 769px) { .swamp-bg { animation: riverFlow 20s linear infinite; will-change: background-position; transform: translateZ(0); } } @keyframes riverFlow { from { background-position: 0 0; } to { background-position: -200px 200px; } } .container { background-color: white; padding: 40px; border: 6px solid ${darkPurple}; border-radius: 16px; box-shadow: 8px 8px 0px ${accentBlue}; text-align: center; max-width: 450px; width: 85%; animation: float 3.5s ease-in-out infinite; margin: 20px; z-index: 10; position: relative; } h1 { color: ${darkPurple}; margin-top: 0; font-size: 28px; text-transform: uppercase; letter-spacing: 2px; text-shadow: 2px 2px 0px ${color}; } p { font-size: 18px; line-height: 1.6; margin-bottom: 0; color: ${darkPurple}; } .icon { font-size: 60px; margin-bottom: 15px; animation: bounce 2s infinite; display: inline-block; } b { color: ${darkPurple}; background-color: ${color}; padding: 2px 6px; border-radius: 4px; border: 2px solid ${darkPurple}; } .fix-box { background-color: #fce4e8; border: 3px dashed ${heartPink}; border-radius: 8px; padding: 15px; margin-top: 25px; text-align: left; } .fix-box h3 { margin-top: 0; margin-bottom: 10px; font-size: 18px; text-shadow: none; }</style></head><body><div class="swamp-bg"></div><div class="container"><div class="icon">${icon}</div><h1>${title}</h1><p>${message}</p>${!isSuccess && fixMessage ? `<div class="fix-box"><h3>🛠️ How to Fix It</h3><p>${fixMessage}</p></div>` : ''}</div></body></html>`;
    res.send(html);
}

function init(ctx, chestHelpers = null) {
    _chestHelpers = chestHelpers;

    app.get('/', (req, res) => sendHtmlResponse(res, 'Bot is Online!', 'FrogBot is successfully running and listening for Twitch connections.', true));

    app.get('/auth/discord/callback', async (req, res) => {
        const code = req.query.code;
        if (!code) return sendHtmlResponse(res, 'Missing Code', 'No authorization code was provided.', false);

        try {
            const tokenResponse = await axios.post('https://discord.com/api/oauth2/token', new URLSearchParams({
                client_id: process.env.DISCORD_CLIENT_ID,
                client_secret: process.env.DISCORD_CLIENT_SECRET,
                grant_type: 'authorization_code',
                code: code,
                redirect_uri: process.env.DISCORD_OAUTH_REDIRECT
            }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });

            const accessToken = tokenResponse.data.access_token;
            const userResponse = await axios.get('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${accessToken}` } });
            const discordId = userResponse.data.id;
            const connectionsResponse = await axios.get('https://discord.com/api/users/@me/connections', { headers: { Authorization: `Bearer ${accessToken}` } });
            const twitchConnection = connectionsResponse.data.find(c => c.type === 'twitch');
            
            if (!twitchConnection) {
                await utils.logToDiscord(`⚠️ **Link Attempt:** <@${discordId}> tried to link their account, but no Twitch connection was found on their Discord profile.`);
                return sendHtmlResponse(res, 'No Twitch Linked', 'We could not find a Twitch account connected to your Discord profile.', false, 'Go to your personal Discord <b>User Settings</b> (the gear icon) ➡️ <b>Connections</b> ➡️ click the Twitch logo and log in. Once connected, click the <b>Sync Roles</b> button again!');
            }

            db.userMappings.data[discordId] = twitchConnection.id;
            db.userMappings.save();

            let synced = false;
            if (_chestHelpers?.syncUserRoles && ctx?.client && process.env.DISCORD_GUILD_ID) {
                const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID).catch(() => null);
                if (guild) {
                    const syncRes = await _chestHelpers.syncUserRoles(discordId, guild).catch(() => null);
                    synced = Boolean(syncRes?.success);
                }
            }

            await utils.logToDiscord(`🔗 **New Link:** <@${discordId}> linked their Discord to Twitch account ID: \`${twitchConnection.id}\`${synced ? ' (Roles auto-synced)' : ''}`);
            const successMsg = synced
                ? 'Your Twitch account has been connected and your <b>Discord roles &amp; nickname</b> have been automatically synced! You can safely close this page.'
                : 'Your Twitch account has been connected to the bot. You can safely close this page and click the <b>Sync Roles</b> button in the server!';
            sendHtmlResponse(res, 'Successfully Linked!', successMsg, true);
        } catch (error) {
            console.error("OAuth Error:", error.response ? error.response.data : error);
            sendHtmlResponse(res, 'Linking Error', 'An error occurred communicating with Discord or Twitch.', false, 'Please wait a few minutes and try clicking the <b>Sync Roles</b> button again. If the issue persists, contact a Moderator.');
        }
    });

    app.get('/test/success', (req, res) => sendHtmlResponse(res, 'Successfully Linked!', 'Your Twitch account has been connected and your <b>Discord roles &amp; nickname</b> have been automatically synced! You can safely close this page.', true));
    app.get('/test/failure', (req, res) => sendHtmlResponse(res, 'No Twitch Linked', 'We could not find a Twitch account connected to your Discord profile.', false, 'Go to your personal Discord <b>User Settings</b> ➡️ <b>Connections</b> ➡️ click the Twitch logo and log in. Once connected, click the <b>Sync Roles</b> button again!'));

    app.use(express.json());

    // Allow local chest_obs.html file in OBS to read live chest state directly
    app.use('/api/chests', (req, res, next) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key');
        if (req.method === 'OPTIONS') return res.sendStatus(200);
        next();
    });

    // 1. Live State Poller for OBS Overlay
    app.get('/api/chests', (req, res) => {
        if (_chestHelpers?.checkDailyChestReset) _chestHelpers.checkDailyChestReset();
        res.json(db.chests.data);
    });

    // 2. Webhook for Keyboard + / - Hotkeys
    app.post('/api/chests/action', (req, res) => {
        if (process.env.CHEST_API_KEY && req.headers['x-api-key'] !== process.env.CHEST_API_KEY) {
            return res.status(401).json({ error: 'Unauthorized' });
        }
        const { action, value } = req.body || {};
        const amt = Math.max(1, parseInt(value, 10) || 1);

        if (action === 'add') {
            const hitMilestone = _chestHelpers?.modifyChestCount
                ? _chestHelpers.modifyChestCount(db.chests.data.count + amt, true)
                : false;
            if (_chestHelpers?.queueHotkeyChatConfirmation) {
                _chestHelpers.queueHotkeyChatConfirmation(amt, hitMilestone);
            }
        } else if (action === 'remove') {
            if (db.chests.data.count > 0) {
                const actualRemoved = Math.min(db.chests.data.count, amt);
                if (_chestHelpers?.modifyChestCount) {
                    _chestHelpers.modifyChestCount(db.chests.data.count - actualRemoved, false);
                }
                if (_chestHelpers?.queueHotkeyChatConfirmation) {
                    _chestHelpers.queueHotkeyChatConfirmation(-actualRemoved, false);
                }
            }
        }
        res.json({ success: true, count: db.chests.data.count, dailyChests: db.chests.data.dailyChests });
    });

    // 1-Click Twitch Broadcaster Token Upgrader
    app.get('/auth/twitch', (req, res) => {
        const redirectUri = 'https://frogbot0.work.gd/auth/twitch/callback';
        const scopes = [
            'moderator:read:followers',
            'channel:read:subscriptions',
            'channel:read:vips',
            'moderation:read',
            'bits:read'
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

            const newAccess  = tokenRes.data.access_token;
            const newRefresh = tokenRes.data.refresh_token || process.env.TWITCH_REFRESH_TOKEN;

            process.env.TWITCH_BROADCASTER_ACCESS_TOKEN = newAccess;
            process.env.TWITCH_REFRESH_TOKEN            = newRefresh;

            // BUG FIX #5: Use persistEnvTokens to safely append if keys are missing
            api.persistEnvTokens(newAccess, newRefresh);
            if (_chestHelpers?.syncBitsLeaderboard) await _chestHelpers.syncBitsLeaderboard();

            sendHtmlResponse(res, 'Twitch Token Upgraded!', 'Your Broadcaster Token now includes all follower, subscriber, VIP, moderator, and <b>bits:read</b> scopes and has been saved to .env!', true);
        } catch (e) {
            console.error('Twitch OAuth Error:', e.response?.data || e.message);
            sendHtmlResponse(res, 'Twitch Auth Error', 'Could not exchange code. Make sure https://frogbot0.work.gd/auth/twitch/callback is added to your OAuth Redirect URLs in the Twitch Developer Console.', false);
        }
    });

    // Return clean 4xx JSON for malformed/unsupported client payloads instead of spamming PM2 error logs
    app.use((err, req, res, next) => {
        if (err.status >= 400 && err.status < 500) {
            return res.status(err.status).json({ error: err.message });
        }
        next(err);
    });
}

function startServer() {
    return app.listen(PORT, () => console.log(`🌍 Web server running on port ${PORT}`));
}

module.exports = {
    init,
    startServer,
    sendHtmlResponse,
    app
};
