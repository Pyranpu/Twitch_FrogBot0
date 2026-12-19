'use strict';
const tmi = require('tmi.js');
const { PermissionFlagsBits } = require('discord.js');
const db        = require('../lib/db');
const constants = require('../lib/constants');
const api       = require('../lib/twitch-api');
const utils     = require('../lib/utils');

let ctx; // { client, state }
let _modules = {}; // { queue, itemTracking, roles }

let twitchChatClient = null;
let isInitializingChat = false;
let chatStatsSaveTimer = null;
let chatStatsDirty = false;
const processedTwitchMsgIds = new Set();
const activeLurkers = new Set();
const userCommandCooldowns = new Map();
const inFlightUsePass = new Set();

function scheduleChatStatsSave() {
    chatStatsDirty = true;
    if (chatStatsSaveTimer) return;
    chatStatsSaveTimer = setTimeout(() => {
        chatStatsSaveTimer = null;
        if (chatStatsDirty) {
            chatStatsDirty = false;
            db.chatStats.save();
        }
    }, 5000);
}

function flushChatStats() {
    if (chatStatsSaveTimer) {
        clearTimeout(chatStatsSaveTimer);
        chatStatsSaveTimer = null;
    }
    if (chatStatsDirty) {
        chatStatsDirty = false;
        db.chatStats.save();
    }
}

// Outgoing chat rate limiter (spaces bursts by 300ms to stay within IRC limits)
const sayQueue = [];
let isSendingChat = false;

function queueChatSay(originalSay, chan, msg) {
    return new Promise((resolve, reject) => {
        sayQueue.push({ originalSay, chan, msg, resolve, reject });
        processSayQueue();
    });
}

async function processSayQueue() {
    if (isSendingChat || sayQueue.length === 0) return;
    isSendingChat = true;
    while (sayQueue.length > 0) {
        const item = sayQueue.shift();
        try {
            const res = await item.originalSay(item.chan, item.msg);
            utils.logTwitchAction(`🤖 **Bot:** ${item.msg}`);
            item.resolve(res);
        } catch (err) {
            item.reject(err);
        }
        if (sayQueue.length > 0) await new Promise(r => setTimeout(r, 300));
    }
    isSendingChat = false;
}

const cachedBroadcasterProfile = {
    avatarUrl: 'https://static-cdn.jtvnw.net/jtv_user_pictures/default_profile_image-300x300.png',
    login: '',
    displayName: '',
    currentGame: 'Just Chatting'
};

function init(_ctx, modules = {}) {
    ctx = _ctx;
    _modules = modules;
    if (ctx.state) {
        ctx.state.twitchChatClient = twitchChatClient;
        ctx.state.cachedBroadcasterProfile = cachedBroadcasterProfile;
        ctx.state.activeLurkers = activeLurkers;
        ctx.state.recentChatMessages = ctx.state.recentChatMessages || 0;
    }
}

function markMsgSeen(id) {
    if (!id) return false;
    if (processedTwitchMsgIds.has(id)) return true;
    processedTwitchMsgIds.add(id);
    if (processedTwitchMsgIds.size > 500) {
        processedTwitchMsgIds.delete(processedTwitchMsgIds.values().next().value);
    }
    return false;
}

function touchQueueActivity(userId, login) {
    const queueUser = db.queue.data.list.find(u => (userId && u.userId === userId) || u.username?.toLowerCase() === login);
    if (queueUser && (!queueUser.lastActive || Date.now() - queueUser.lastActive > 60000)) {
        queueUser.lastActive = Date.now();
        db.queue.save();
    }
}

function countEmotes(emotesObj) {
    let count = 0;
    for (const eId in emotesObj) count += emotesObj[eId].length;
    return count;
}

async function resolveTwitchUserId(login) {
    const foundDiscordId = Object.keys(db.twitchNames.data).find(id => db.twitchNames.data[id]?.toLowerCase() === login);
    let targetId = Object.keys(db.chatStats.data).find(id => db.chatStats.data[id]?.username === login)
        || (foundDiscordId ? db.userMappings.data[foundDiscordId] : null);
    if (!targetId) {
        try {
            const uRes = await api.helixGet('users', { login });
            if (uRes.data?.data?.length > 0) targetId = uRes.data.data[0].id;
        } catch (e) {}
    }
    return targetId || null;
}

const ensureUserStats = (uid, uname) => {
    if (!db.chatStats.data[uid]) {
        db.chatStats.data[uid] = { username: uname ? uname.toLowerCase() : '', messages: 0, emotesUsed: 0, badges: {}, historicalBadges: {}, bits: 0, gifts: 0 };
    } else if (uname) {
        db.chatStats.data[uid].username = uname.toLowerCase();
    }
    if (!db.chatStats.data[uid].historicalBadges) db.chatStats.data[uid].historicalBadges = {};
    return db.chatStats.data[uid];
};

const syncBadgesAndFloors = (statsObj, badges) => {
    if (!badges) return;
    statsObj.badges = badges;
    const permKeys = ['bits-leader', 'hype-train', 'founder', 'sub-gifter', 'subscriber', 'bits'];
    for (const pk of permKeys) {
        if (badges[pk]) statsObj.historicalBadges[pk] = badges[pk];
    }
    if (badges['sub-gifter']) {
        const badgeGifts = parseInt(badges['sub-gifter'], 10) || 0;
        if (badgeGifts > (statsObj.gifts || 0)) statsObj.gifts = badgeGifts;
    }
    if (badges['bits']) {
        const badgeBits = parseInt(badges['bits'], 10) || 0;
        if (badgeBits > (statsObj.bits || 0)) statsObj.bits = badgeBits;
    }
};

function syncTwitchSubToDiscord(twitchUserId) {
    if (!twitchUserId) return;
    const uid = String(twitchUserId);
    if (ctx?.state?.cachedTwitchRoles) {
        if (!Array.isArray(ctx.state.cachedTwitchRoles.subs)) ctx.state.cachedTwitchRoles.subs = [];
        if (!ctx.state.cachedTwitchRoles.subs.includes(uid)) {
            ctx.state.cachedTwitchRoles.subs.push(uid);
        }
    }
    const discordId = Object.keys(db.userMappings.data).find(key => db.userMappings.data[key] === uid);
    if (!discordId || !_modules.roles?.syncUserRoles || !ctx?.client || !process.env.DISCORD_GUILD_ID) return;
    ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID)
        .then(guild => guild ? _modules.roles.syncUserRoles(discordId, guild) : null)
        .catch(() => {});
}

const handleDonationEvent = (username, reason, tags = {}, { bitsAdded = 0, giftsAdded = 0 } = {}, channel = null) => {
    try {
        const loginName = (tags?.login || tags?.username || username || '').toLowerCase().trim();
        if (!loginName) return;
        const displayLabel = tags?.['display-name'] || username || loginName;
        const targetChannel = channel || (cachedBroadcasterProfile.login ? `#${cachedBroadcasterProfile.login}` : (process.env.TWITCH_BOT_USERNAME ? `#${process.env.TWITCH_BOT_USERNAME}` : ''));

        if (loginName === 'anonymous' || loginName === 'ananonymousgifter' || loginName === 'ananonymouscheerer') {
            if (twitchChatClient && targetChannel) {
                twitchChatClient.say(targetChannel, `💬 Thank you to an Anonymous supporter for ${reason}! 💚`).catch(() => {});
            }
            return;
        }

        const mappedDiscordId = Object.keys(db.twitchNames.data || {}).find(dId => db.twitchNames.data[dId]?.toLowerCase() === loginName);
        const donorId =
            tags?.['user-id'] ||
            Object.keys(db.chatStats.data).find(id => !id.startsWith('user_') && db.chatStats.data[id]?.username === loginName) ||
            (mappedDiscordId ? db.userMappings.data[mappedDiscordId] : null) ||
            null;

        if (donorId) {
            utils.mergeSyntheticChatStats(donorId, loginName, false);
        }

        // 1. Update chatStats immediately
        if (donorId || bitsAdded > 0 || giftsAdded > 0 || tags?.badges) {
            const stats = ensureUserStats(donorId || `user_${loginName}`, loginName);
            if (bitsAdded > 0) stats.bits = (stats.bits || 0) + bitsAdded;
            if (giftsAdded > 0) {
                stats.gifts = (stats.gifts || 0) + giftsAdded;
                const twitchLifetimeGifts = parseInt(tags?.['msg-param-sender-count'], 10) || 0;
                if (twitchLifetimeGifts > stats.gifts) stats.gifts = twitchLifetimeGifts;
            }
            if (tags?.badges) syncBadgesAndFloors(stats, tags.badges);
            chatStatsDirty = false;
            db.chatStats.save();
        }

        // 2. Apply Queue Priority Boost
        if (!Array.isArray(db.queue.data.list)) db.queue.data.list = [];
        const idx = db.queue.data.list.findIndex(u =>
            (tags?.['user-id'] && u.userId === tags['user-id']) ||
            u.username?.toLowerCase() === loginName ||
            u.username?.toLowerCase() === username?.toLowerCase()
        );
        if (idx !== -1) {
            const entry = db.queue.data.list[idx];
            entry.isDonator = true;
            entry.score = 6;
            entry.userId = tags?.['user-id'] || entry.userId;
            entry.username = loginName || entry.username;
            if (_modules.queue) _modules.queue.sortQueue();
            else db.queue.save();
            let msg = `🚀 🐸 Thank you for ${reason}, @${displayLabel}! You have been boosted to the top of the queue!`;
            if (db.queue.data.itemWarn && (!entry.items || entry.items.length === 0)) {
                msg += ` ⚠️ Please type !join [item] to choose the item(s) you want to claim!`;
            }
            if (twitchChatClient && targetChannel) {
                twitchChatClient.say(targetChannel, msg).catch(() => {});
            }
        } else {
            if (!db.donatorBoosts.data) db.donatorBoosts.data = {};
            const exp = Date.now() + (30 * 60 * 1000);
            db.donatorBoosts.data[loginName] = exp;
            if (tags?.['user-id']) db.donatorBoosts.data['id:' + tags['user-id']] = exp;
            db.donatorBoosts.save();
            const itemHint = db.queue.data.itemWarn ? ' (max 2 items)' : '';
            const msg = `💬 Thank you for ${reason}, @${displayLabel}! You have 30 minutes to !join${itemHint} for an automatic queue boost! 🚀`;
            if (twitchChatClient && targetChannel) {
                twitchChatClient.say(targetChannel, msg).catch(() => {});
            }
        }
    } catch (err) {
        console.error('Error handling donation event:', err.message);
    }
};

async function fetchBroadcasterProfile() {
    try {
        const res = await api.helixGet('users', { id: process.env.TWITCH_BROADCASTER_ID });
        if (res.data?.data?.length > 0) {
            cachedBroadcasterProfile.avatarUrl = res.data.data[0].profile_image_url;
            cachedBroadcasterProfile.login = res.data.data[0].login;
            cachedBroadcasterProfile.displayName = res.data.data[0].display_name;
        }
        const chRes = await api.helixGet('channels', { broadcaster_id: process.env.TWITCH_BROADCASTER_ID });
        if (chRes.data?.data?.length > 0) {
            cachedBroadcasterProfile.currentGame = chRes.data.data[0].game_name || 'Just Chatting';
        }
    } catch (e) {
        console.error('Fetch Broadcaster Profile Error:', e.message);
    }

    // Join channel if client was connected before profile login resolved
    if (twitchChatClient && twitchChatClient.readyState() === 'OPEN' && cachedBroadcasterProfile.login) {
        const joined = twitchChatClient.getChannels ? twitchChatClient.getChannels() : [];
        if (!joined.includes('#' + cachedBroadcasterProfile.login.toLowerCase())) {
            twitchChatClient.join(cachedBroadcasterProfile.login).catch(() => {});
        }
    }

    if (!twitchChatClient && !isInitializingChat && process.env.TWITCH_BOT_USERNAME && process.env.TWITCH_BOT_CHAT_TOKEN) {
        isInitializingChat = true;
        let chatToken = process.env.TWITCH_BOT_CHAT_TOKEN;
        if (!chatToken.startsWith('oauth:')) chatToken = `oauth:${chatToken}`;
        const targetChan = cachedBroadcasterProfile.login || process.env.TWITCH_BOT_USERNAME;

        try {
            twitchChatClient = new tmi.Client({
                options: { debug: false },
                connection: { reconnect: true, secure: true },
                identity: { username: process.env.TWITCH_BOT_USERNAME, password: chatToken },
                channels: targetChan ? [ targetChan ] : []
            });

            // Discord Chat Mirroring with rate-limited outgoing queue
            const originalSay = twitchChatClient.say.bind(twitchChatClient);
            twitchChatClient.say = function(chan, msg) {
                return queueChatSay(originalSay, chan, msg);
            };

            if (ctx?.state) {
                ctx.state.twitchChatClient = twitchChatClient;
            }

            twitchChatClient.connect().then(() => {
                isInitializingChat = false;
                console.log('✅ Twitch Chat connected successfully.');
            }).catch(e => {
                isInitializingChat = false;
                const errStr = typeof e === 'string' ? e : (e.message || 'Unknown Error');
                console.error('Twitch Chat Connect Error (will auto-retry):', errStr);
                utils.logToDiscord(`⚠️ **Twitch Chat Connect Error:** Failed to establish connection to Twitch Chat. Reason: \`${errStr}\``);
            });

            attachChatEventHandlers();
        } catch (err) {
            isInitializingChat = false;
            console.error('Twitch Chat Initialization Exception:', err.message);
        }
    }
}

function attachChatEventHandlers() {
    if (!twitchChatClient) return;

    twitchChatClient.on('connected', () => {
        if (ctx?.state) ctx.state.twitchChatClient = twitchChatClient;
    });

    twitchChatClient.on('disconnected', (reason) => {
        console.warn('⚠️ Twitch Chat Disconnected:', reason);
    });

    twitchChatClient.on('subscription', (channel, username, method, message, tags) => {
        syncTwitchSubToDiscord(tags?.['user-id']);
        handleDonationEvent(username, 'subscribing', tags, {}, channel);
    });

    twitchChatClient.on('resub', (channel, username, months, message, tags) => {
        syncTwitchSubToDiscord(tags?.['user-id']);
        handleDonationEvent(username, 'resubscribing', tags, {}, channel);
    });

    twitchChatClient.on('primepaidupgrade', (channel, username, methods, tags) => {
        syncTwitchSubToDiscord(tags?.['user-id']);
        handleDonationEvent(username, 'upgrading from Prime to a paid sub', tags, {}, channel);
    });

    twitchChatClient.on('giftpaidupgrade', (channel, username, sender, tags) => {
        syncTwitchSubToDiscord(tags?.['user-id']);
        handleDonationEvent(username, 'upgrading their gifted sub', tags, {}, channel);
    });

    twitchChatClient.on('anongiftpaidupgrade', (channel, username, tags) => {
        syncTwitchSubToDiscord(tags?.['user-id']);
        handleDonationEvent(username, 'upgrading their gifted sub', tags, {}, channel);
    });

    twitchChatClient.on('submysterygift', (channel, username, giftSubCount, methods, tags) => {
        handleDonationEvent(username, `gifting ${giftSubCount} community subs`, tags, { giftsAdded: giftSubCount }, channel);
    });

    twitchChatClient.on('anonsubmysterygift', (channel, giftSubCount, methods, tags) => {
        handleDonationEvent(tags?.login || 'Anonymous', `gifting ${giftSubCount} community subs`, tags, { giftsAdded: giftSubCount }, channel);
    });

    twitchChatClient.on('subgift', (channel, username, streakMonths, recipient, methods, tags) => {
        syncTwitchSubToDiscord(tags?.['msg-param-recipient-id']);
        // Skip individual notifications for community mass gifts to avoid rate limit bans
        if (tags?.['msg-param-community-gift-id']) return;
        handleDonationEvent(username, 'gifting a sub', tags, { giftsAdded: 1 }, channel);
    });

    twitchChatClient.on('anonsubgift', (channel, streakMonths, recipient, methods, tags) => {
        syncTwitchSubToDiscord(tags?.['msg-param-recipient-id']);
        if (tags?.['msg-param-community-gift-id']) return;
        handleDonationEvent(tags?.login || tags?.username || 'Anonymous', 'gifting a sub', tags, { giftsAdded: 1 }, channel);
    });

    twitchChatClient.on('raided', async (channel, username, viewers, tags = {}) => {
        try {
            if (markMsgSeen(tags?.id)) return;
            const viewerCount = parseInt(viewers, 10) || 0;
            if (viewerCount < 2) return;
            const raiderLogin = (tags?.['msg-param-login'] || tags?.login || username || '').toLowerCase().trim();
            if (!raiderLogin) return;
            const isAsciiLogin = /^[a-z0-9_]{1,25}$/.test(raiderLogin);
            const raiderDisplay = tags?.['msg-param-displayName'] || username || raiderLogin;
            let game = 'Just Chatting';
            if (isAsciiLogin) {
                try {
                    const uRes = await api.helixGet('users', { login: raiderLogin });
                    if (uRes.data?.data?.length > 0) {
                        const cRes = await api.helixGet('channels', { broadcaster_id: uRes.data.data[0].id });
                        if (cRes.data?.data?.length > 0 && cRes.data.data[0].game_name) {
                            game = cRes.data.data[0].game_name;
                        }
                    }
                } catch (e) {}
            }
            if (twitchChatClient) {
                const urlPart = isAsciiLogin ? ` — check them out at https://twitch.tv/${raiderLogin}` : '';
                twitchChatClient.say(channel, `🐸🎉 RAID ALERT! Welcome @${raiderDisplay} and their ${viewerCount} raiders to the pond! They were last seen playing ${game}${urlPart} 💚`).catch(() => {});
            }
            await utils.logTwitchAction(`🎉 **Raid:** @${raiderDisplay} raided with **${viewerCount}** viewers (Last playing: ${game}).`);
        } catch (raidErr) {
            console.error('Twitch raid handler error:', raidErr.message);
        }
    });

    twitchChatClient.on('cheer', async (channel, tags, message) => {
        try {
            const cheerLogin = (tags?.login || tags?.username || '').toLowerCase().trim();
            if (!cheerLogin) return;
            if (markMsgSeen(tags?.id)) return;
            if (ctx?.state) ctx.state.recentChatMessages = (ctx.state.recentChatMessages || 0) + 1;

            const userId = tags?.['user-id'];
            touchQueueActivity(userId, cheerLogin);

            const cheeredBits = parseInt(tags?.bits || 0, 10);
            if (userId && userId !== '0' && !tags._mockDiscord) {
                const stats = ensureUserStats(userId, cheerLogin);
                stats.messages += 1;
                if (tags.emotes) stats.emotesUsed = (stats.emotesUsed || 0) + countEmotes(tags.emotes);
                if (!(cheeredBits > 0)) {
                    syncBadgesAndFloors(stats, tags.badges);
                    scheduleChatStatsSave();
                }
            }

            if (cheeredBits > 0) {
                handleDonationEvent(tags.login || tags.username, `cheering ${cheeredBits} bits`, tags, { bitsAdded: cheeredBits }, channel);
            }

            const joinMatch = (message || '').match(/(?:^|\s)(!join(?:\s+.*)?)$/i);
            if (joinMatch && _modules.queue && cheerLogin !== 'ananonymouscheerer' && cheerLogin !== 'anonymous') {
                if (!tags.username) tags.username = cheerLogin;
                const cleanedJoin = joinMatch[1].replace(/\bcheer\d+\b/gi, ' ').trim();
                const joinArgs = cleanedJoin.split(/\s+/);
                await _modules.queue.handleJoin(tags, cheerLogin, joinArgs, channel);
            }
        } catch (cheerErr) {
            console.error('Twitch cheer handler error:', cheerErr.message);
        }
    });

    twitchChatClient.on('message', async (channel, tags, message, self) => {
        try {
            if (self) return;
            if (!tags?.username) return;
            if (markMsgSeen(tags.id)) return;
            if (ctx?.state) ctx.state.recentChatMessages = (ctx.state.recentChatMessages || 0) + 1;

            const chatUsername = tags.username.toLowerCase();
            const userId = tags['user-id'];
            const trimmedMsg = message.trim();
            const isBangCommand = trimmedMsg.startsWith('!');
            const firstToken = isBangCommand ? trimmedMsg.split(/\s+/)[0].toLowerCase() : '';

            // Cross-platform Moderator Check (gated behind known mod commands + 5-min TTL cache)
            let isMod = Boolean(tags.badges?.broadcaster || tags.badges?.moderator);
            const MOD_ONLY_COMMANDS = new Set([
                '!addbits', '!setbits', '!addgifts', '!setgifts',
                '!q', '!next', '!done', '!remove', '!kick', '!skip', '!open', '!close', '!clearq', '!priority', '!random', '!lobby',
                '!lend', '!return', '!clearitem', '!drop', '!wipe', '!match', '!transfer', '!borrows', '!items', '!give'
            ]);
            if (!isMod && isBangCommand && userId && MOD_ONLY_COMMANDS.has(firstToken)) {
                const discordId = Object.keys(db.userMappings.data).find(key => db.userMappings.data[key] === userId);
                if (discordId) {
                    if (!ctx.state.discordModCache) ctx.state.discordModCache = new Map();
                    const cached = ctx.state.discordModCache.get(discordId);
                    if (cached && cached.expiresAt > Date.now()) {
                        isMod = cached.isMod;
                    } else {
                        try {
                            const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID).catch(() => null);
                            if (guild) {
                                const member = await guild.members.fetch(discordId).catch(() => null);
                                if (member && (
                                    member.permissions.has(PermissionFlagsBits.Administrator) ||
                                    constants.IMMUNE_MOD_ROLES.some(r => member.roles.cache.has(r)) ||
                                    member.roles.cache.some(r => r.name.toLowerCase().includes('frogerator') || r.name.toLowerCase().includes('admin'))
                                )) {
                                    isMod = true;
                                }
                            }
                            ctx.state.discordModCache.set(discordId, { isMod, expiresAt: Date.now() + 5 * 60 * 1000 });
                        } catch (e) {}
                    }
                }
            }

            touchQueueActivity(userId, chatUsername);

            if (userId && userId !== '0' && !tags._mockDiscord) {
                const stats = ensureUserStats(userId, chatUsername);
                const firstWord = trimmedMsg.toLowerCase().split(/\s+/)[0];
                const ignoredCommands = ['!fih', '!fish', '!f', '!cast'];
                if (!ignoredCommands.includes(firstWord)) {
                    stats.messages += 1;
                }

                syncBadgesAndFloors(stats, tags.badges);
                if (tags.emotes) stats.emotesUsed = (stats.emotesUsed || 0) + countEmotes(tags.emotes);

                const cheeredBits = parseInt(tags.bits || 0, 10);
                if (cheeredBits > 0) {
                    handleDonationEvent(tags.login || tags.username, `cheering ${cheeredBits} bits`, tags, { bitsAdded: cheeredBits }, channel);
                } else {
                    scheduleChatStatsSave();
                }
            }

            // StreamElements Cash Tip Alert Detection
            if (chatUsername === 'streamelements' && tags['message-type'] !== 'whisper') {
                const amtPat = '((?:[A-Z]{0,3}[$€£¥]|[$€£¥])\\s*\\d+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?\\s*(?:USD|CAD|EUR|GBP|AUD|NZD))';
                const seMatch =
                    message.match(new RegExp(`^[^\\w@]*(?:thank\\s+you|thanks),?\\s+@?([a-z0-9_]{2,25})\\s+for\\s+(?:tipping|donating)\\s+${amtPat}`, 'i')) ||
                    message.match(new RegExp(`^[^\\w@]*(?:thank\\s+you|thanks),?\\s+@?([a-z0-9_]{2,25})\\s+for\\s+(?:the\\s+)?${amtPat}\\s+(?:tip|donation)\\b`, 'i')) ||
                    message.match(new RegExp(`^[^\\w@]*@?([a-z0-9_]{2,25})\\s+(?:just\\s+|has\\s+)?(?:tipped|donated)\\s+${amtPat}`, 'i'));
                if (seMatch) {
                    const tipper = seMatch[1];
                    const amount = seMatch[2]?.trim();
                    handleDonationEvent(tipper, amount ? `tipping ${amount}` : 'tipping', {}, {}, channel);
                    return;
                }
            }

            const args = trimmedMsg.split(/\s+/);
            const trigger = args[0].toLowerCase();

            // Viewer command rate limiter (3s per user per command)
            if (!isMod && trigger.startsWith('!')) {
                const cdKey = `${chatUsername}:${trigger}`;
                const now = Date.now();
                if (now - (userCommandCooldowns.get(cdKey) || 0) < 3000) return;
                userCommandCooldowns.set(cdKey, now);
                if (userCommandCooldowns.size > 200) {
                    userCommandCooldowns.delete(userCommandCooldowns.keys().next().value);
                }
            }

            // Lurk Welcome Back Check
            if (activeLurkers.has(chatUsername) && trigger !== '!lurk') {
                activeLurkers.delete(chatUsername);
                if (twitchChatClient) twitchChatClient.say(channel, `🐸 Welcome back to the active pond, @${tags.username}! 💚`).catch(() => {});
            }

            // Mod Manual Stats Adjustment (!addbits, !setbits, !addgifts, !setgifts)
            if (isMod && ['!addbits', '!setbits', '!addgifts', '!setgifts'].includes(trigger)) {
                if (args.length < 3) {
                    if (twitchChatClient) twitchChatClient.say(channel, `⚠️ Format: ${trigger} @user [amount]`).catch(() => {});
                    return;
                }
                const targetName = args[1].replace('@', '').toLowerCase();
                const amount = parseInt(args[2], 10);
                if (isNaN(amount)) {
                    if (twitchChatClient) twitchChatClient.say(channel, `⚠️ Please provide a valid number!`).catch(() => {});
                    return;
                }

                const targetId = (await resolveTwitchUserId(targetName)) || `user_${targetName}`;
                utils.mergeSyntheticChatStats(targetId, targetName, false);
                const stats = ensureUserStats(targetId, targetName);
                if (trigger === '!addbits') stats.bits = Math.max(0, (stats.bits || 0) + amount);
                if (trigger === '!setbits') stats.bits = Math.max(0, amount);
                if (trigger === '!addgifts') stats.gifts = Math.max(0, (stats.gifts || 0) + amount);
                if (trigger === '!setgifts') stats.gifts = Math.max(0, amount);
                chatStatsDirty = false;
                db.chatStats.save();

                if (twitchChatClient) {
                    twitchChatClient.say(channel, `✅ Updated @${targetName}'s stats -> 💎 Bits: ${stats.bits || 0} | 🎁 Gifted Subs: ${stats.gifts || 0}`).catch(() => {});
                }
                return;
            }

            if (trigger === '!profile') {
                let targetId = userId;
                let targetName = chatUsername;
                if (args[1]) {
                    targetName = args[1].replace('@', '').toLowerCase();
                    targetId = await resolveTwitchUserId(targetName);
                }

                const tempKey = `user_${targetName}`;
                if (utils.mergeSyntheticChatStats(targetId, targetName)) {
                    chatStatsDirty = false;
                }

                const lookupKey = targetId || tempKey;
                const discordId = targetId ? Object.keys(db.userMappings.data).find(key => db.userMappings.data[key] === targetId) : null;
                let wins = 0;
                let entries = 0;
                let discordMsgs = 0;
                let hasSkippass = false;

                if (discordId) {
                    if (db.userProfiles.data[discordId]) {
                        wins = db.userProfiles.data[discordId].giveawaysWon || 0;
                        entries = db.userProfiles.data[discordId].giveawaysEntered || 0;
                        discordMsgs = db.userProfiles.data[discordId].discordMessages || 0;
                    }
                    try {
                        const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID);
                        const member = await guild.members.fetch(discordId);
                        if (member && member.roles.cache.has(constants.ROLE_SKIPPASS)) hasSkippass = true;
                    } catch (e) {}
                }

                const winRate = entries > 0 ? ((wins / entries) * 100).toFixed(1) : '0.0';
                const statsEntry = db.chatStats.data[lookupKey];
                const msgs = statsEntry?.messages || 0;
                const bits = statsEntry?.bits || 0;
                const gifts = statsEntry?.gifts || 0;

                const rawBadges = { ...(statsEntry?.badges || {}), ...(targetId === userId ? (tags.badges || {}) : {}) };
                const histBadges = statsEntry?.historicalBadges || {};
                const mergedBadges = { ...rawBadges, ...histBadges };

                const cachedRoles = ctx?.state?.cachedTwitchRoles;
                const activeRoles = [];
                if (targetId && targetId === process.env.TWITCH_BROADCASTER_ID) activeRoles.push('Broadcaster');
                const isActiveMod = cachedRoles?.lastUpdated ? Boolean(targetId && cachedRoles.mods?.includes(targetId)) : (targetId === userId && Boolean(tags.badges?.moderator));
                const isActiveVip = cachedRoles?.lastUpdated ? Boolean(targetId && cachedRoles.vips?.includes(targetId)) : (targetId === userId && Boolean(tags.badges?.vip));
                const isActiveSub = cachedRoles?.lastUpdated ? Boolean(targetId && cachedRoles.subs?.includes(targetId)) : (targetId === userId && Boolean(tags.badges?.subscriber || tags.badges?.founder));
                if (isActiveMod) activeRoles.push('Mod');
                if (isActiveVip) activeRoles.push('VIP');
                if (isActiveSub) activeRoles.push('Subscriber');
                const subStatus = activeRoles.length > 0 ? activeRoles.join(' / ') : 'Viewer';

                const permBadges = [];
                if (mergedBadges.founder) permBadges.push('Founder');
                if (mergedBadges['hype-train']) permBadges.push('Hype Train');
                if (mergedBadges['bits-leader']) permBadges.push('Bits Leader');

                let followText = '';
                if (targetId) {
                    try {
                        const fRes = await api.helixGet('channels/followers', {
                            broadcaster_id: process.env.TWITCH_BROADCASTER_ID,
                            user_id: targetId
                        });
                        if (fRes.data?.data?.length > 0) {
                            const followedAt = new Date(fRes.data.data[0].followed_at);
                            const days = Math.floor((Date.now() - followedAt.getTime()) / 86400000);
                            const years = Math.floor(days / 365);
                            followText = years > 0 ? ` Followed ${years} year(s) ago.` : ` Followed ${days} day(s) ago.`;
                        }
                    } catch (e) {}
                }

                const badgesText = permBadges.length > 0 ? ` 🏅 Badges: ${permBadges.join(', ')}.` : '';
                const bitsText = bits > 0 ? ` Cheered ${bits} bits.` : '';
                const giftsText = gifts > 0 ? ` Gifted ${gifts} subs.` : '';
                const skippassText = hasSkippass ? ` 🎟️ [HAS SKIPPASS]` : '';

                if (twitchChatClient) {
                    twitchChatClient.say(channel, `🐸 @${targetName} is a ${subStatus} with ${msgs} Twitch msgs & ${discordMsgs} Discord msgs, ${wins} giveaway wins, and a ${winRate}% luck rate!${followText}${badgesText}${bitsText}${giftsText}${skippassText}`).catch(() => {});
                }
                return;
            }

            if (trigger === '!usepass') {
                let targetName = chatUsername;

                if (args[1]) {
                    const requestedTarget = args[1].replace('@', '').toLowerCase();
                    if (requestedTarget !== chatUsername && !isMod) {
                        if (twitchChatClient) twitchChatClient.say(channel, `❌ You can only redeem your own SkipPass! Type !usepass without arguments.`).catch(() => {});
                        return;
                    }
                    targetName = requestedTarget;
                }

                let targetId = targetName === chatUsername ? tags['user-id'] : null;
                if (!targetId) {
                    targetId = await resolveTwitchUserId(targetName);
                }

                if (!targetId) {
                    if (twitchChatClient) twitchChatClient.say(channel, `❌ Could not find Twitch user @${targetName}.`).catch(() => {});
                    return;
                }

                const discordId = Object.keys(db.userMappings.data).find(key => db.userMappings.data[key] === targetId);
                if (!discordId) {
                    if (twitchChatClient) twitchChatClient.say(channel, `❌ @${targetName} is not linked to the Discord! Link your account using /link in Discord first.`).catch(() => {});
                    return;
                }

                const passLockKey = targetId || targetName;
                if (inFlightUsePass.has(passLockKey)) {
                    return;
                }

                const qIdx = db.queue.data.list.findIndex(u => (targetId && u.userId === targetId) || u.username?.toLowerCase() === targetName);
                if (qIdx === -1 && !db.queue.data.isOpen && !isMod) {
                    if (twitchChatClient) twitchChatClient.say(channel, `⚠️ The ${db.queue.data.lobbyMode ? 'lobby' : 'queue'} is currently closed. Your SkipPass was not consumed.`).catch(() => {});
                    return;
                }
                if (qIdx !== -1 && (db.queue.data.list[qIdx].isDonator || db.queue.data.list[qIdx].score >= 6)) {
                    if (twitchChatClient) twitchChatClient.say(channel, `⚠️ @${targetName} already has Donator Priority in the queue! Your SkipPass was not consumed.`).catch(() => {});
                    return;
                }
                if (qIdx !== -1 && (db.queue.data.list[qIdx].isPass || db.queue.data.list[qIdx].score >= 5)) {
                    if (twitchChatClient) twitchChatClient.say(channel, `⚠️ @${targetName} already has an active SkipPass in the queue! Your SkipPass was not consumed.`).catch(() => {});
                    return;
                }

                inFlightUsePass.add(passLockKey);
                try {
                    const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID);
                    const member = await guild.members.fetch(discordId);
                    if (member.roles.cache.has(constants.ROLE_SKIPPASS)) {
                        await member.roles.remove(constants.ROLE_SKIPPASS);

                        // Re-resolve queue index post-await so concurrent queue mutations cannot corrupt another user
                        const liveQIdx = db.queue.data.list.findIndex(u => (targetId && u.userId === targetId) || u.username?.toLowerCase() === targetName);
                        let passUser;
                        if (liveQIdx !== -1) {
                            passUser = db.queue.data.list[liveQIdx];
                            passUser.userId = targetId;
                            passUser.username = targetName;
                            passUser.score = Math.max(passUser.score || 0, 5);
                            passUser.isPass = true;
                        } else {
                            passUser = { username: targetName, userId: targetId, items: [], score: 5, isDonator: false, isPass: true, timestamp: Date.now(), lastActive: Date.now() };
                            db.queue.data.list.push(passUser);
                        }
                        if (_modules.queue) _modules.queue.sortQueue();
                        else db.queue.save();

                        const actionDesc = targetName === chatUsername ? `redeemed their own SkipPass` : `had their SkipPass redeemed by @${tags.username}`;
                        let passMsg = `🎟️ @${targetName} has ${actionDesc}! They have been boosted in the queue and their Discord pass role has been removed.`;
                        if (db.queue.data.itemWarn && (!passUser.items || passUser.items.length === 0)) {
                            passMsg += ` ⚠️ NOTE: You do not have any items requested! Type !join [item] to add them without losing your spot!`;
                        }
                        if (twitchChatClient) twitchChatClient.say(channel, passMsg).catch(() => {});
                        await utils.logTwitchAction(`🎟️ Pass redeemed for @${targetName}. Boosted in queue.`);
                    } else {
                        if (twitchChatClient) twitchChatClient.say(channel, `⚠️ @${targetName} does not have the SkipPass role in Discord!`).catch(() => {});
                    }
                } catch (e) {
                    if (twitchChatClient) twitchChatClient.say(channel, `❌ Error accessing @${targetName}'s Discord profile.`).catch(() => {});
                } finally {
                    inFlightUsePass.delete(passLockKey);
                }
                return;
            }

            if (Object.prototype.hasOwnProperty.call(db.customCommands.data, trigger) && typeof db.customCommands.data[trigger] === 'string') {
                const response = db.customCommands.data[trigger].replace(/{user}/gi, `@${tags.username}`);
                if (twitchChatClient) twitchChatClient.say(channel, response).catch(() => {});
                return;
            }

            utils.processCrossPlatformAutoResponses(message, tags.username, true, (replyStr) => {
                if (twitchChatClient) twitchChatClient.say(channel, replyStr).catch(() => {});
            });

            if (trigger === '!lurk') {
                activeLurkers.add(chatUsername);
                if (twitchChatClient) twitchChatClient.say(channel, `🐸 @${tags.username} has dipped beneath the lilypads and is now lurking in the pond! Appreciate the support! 💚`).catch(() => {});
                return;
            }

            if (trigger === '!so' && isMod && args[1]) {
                const target = args[1].replace('@', '').toLowerCase();
                try {
                    const uRes = await api.helixGet('users', { login: target });
                    if (uRes.data?.data?.length > 0) {
                        const targetId = uRes.data.data[0].id;
                        const cRes = await api.helixGet('channels', { broadcaster_id: targetId });
                        const game = cRes.data?.data?.length > 0 ? cRes.data.data[0].game_name : 'Just Chatting';
                        if (twitchChatClient) twitchChatClient.say(channel, `🐸 Check out the amazing @${target}! They were last seen playing ${game} at https://twitch.tv/${target} 💚`).catch(() => {});
                    }
                } catch (e) {}
                return;
            }

            // --- VIEWER QUEUE COMMANDS ---
            if (trigger === '!join') {
                if (_modules.queue) await _modules.queue.handleJoin(tags, chatUsername, args, channel);
                return;
            }

            if (trigger === '!leave') {
                if (_modules.queue) _modules.queue.handleLeave(tags, chatUsername, channel);
                return;
            }

            if (trigger === '!position' || trigger === '!pos') {
                if (_modules.queue) _modules.queue.handlePosition(tags, chatUsername, channel);
                return;
            }

            if ((trigger === '!queue' || trigger === '!list' || trigger === '!q') && args.length === 1) {
                if (_modules.queue) _modules.queue.handleViewQueue(channel);
                return;
            }

            // --- MOD QUEUE & MATCHMAKING DISPATCHER ---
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

                // 1. Try Matchmaking first
                if (_modules.itemTracking && _modules.itemTracking.handleMatchmaking(trigger, action, args, channel, isMod)) {
                    return;
                }

                // 2. Try Queue mod actions
                if (_modules.queue && await _modules.queue.handleModQueueCommand(trigger, action, subArg, args, channel, isMod)) {
                    return;
                }

                // 3. Try Item commands (!lend, !request, !transfer, !return, !clearitem, !pending)
                if (_modules.itemTracking && _modules.itemTracking.handleItemCommands(trigger, args, channel, isMod)) {
                    return;
                }
            }
        } catch (msgErr) {
            console.error('Twitch chat message dispatch error:', msgErr.message);
        }
    });
}

module.exports = {
    init,
    fetchBroadcasterProfile,
    flushChatStats
};
