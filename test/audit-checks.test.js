'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'frogbot-audit-'));
const dbDir = path.join(tempRoot, 'db-dir');
const envFile = path.join(tempRoot, '.env');
const repoRoot = path.resolve(__dirname, '..');

process.env.FROGBOT_DATA_DIR = dbDir;
process.env.FROGBOT_ENV_PATH = envFile;
process.env.TWITCH_BROADCASTER_ID = 'b-999';
process.env.TWITCH_CLIENT_ID = 'client-id';
process.env.TWITCH_CLIENT_SECRET = 'client-secret';
process.env.DISCORD_CLIENT_ID = 'discord-client';
process.env.DISCORD_GUILD_ID = 'guild-1';
process.env.DISCORD_OAUTH_REDIRECT = 'https://example.test/auth/discord/callback';

// Pre-seed one corrupt JSON file before db.js loads to test backup + write-lock behavior
fs.mkdirSync(dbDir, { recursive: true });
const corruptPath = path.join(dbDir, 'posted_clips.json');
fs.writeFileSync(corruptPath, '{BROKEN_JSON');
// Now test lazy creation using a separate dir check later via fresh child/clean dir

// Configurable stub state for external packages (no node_modules needed)
const axiosMock = {
    getHandler: async () => ({ data: { data: [] } }),
    postHandler: async () => ({ data: {} })
};
const tmiInstances = [];

class Chainable {
    constructor() {
        return new Proxy(this, {
            get(target, prop, receiver) {
                if (prop in target) return target[prop];
                if (prop === 'then') return undefined;
                if (prop === 'setDescription') return (d) => { target.description = d; return receiver; };
                if (prop === 'setTitle') return (t) => { target.title = t; return receiver; };
                return () => receiver;
            }
        });
    }
}

const expressApps = [];
function createExpressStub() {
    const routes = { GET: new Map(), POST: new Map() };
    const app = {
        _routes: routes,
        get(route, handler) { routes.GET.set(route, handler); },
        post(route, handler) { routes.POST.set(route, handler); },
        use() {},
        listen(_port, cb) { if (cb) cb(); return { close() {} }; }
    };
    expressApps.push(app);
    return app;
}
createExpressStub.json = () => (_req, _res, next) => next();

const axiosStub = Object.assign(
    async (cfg) => {
        if ((cfg.method || 'get').toLowerCase() === 'post') return axiosMock.postHandler(cfg.url, cfg.data, cfg);
        return axiosMock.getHandler(cfg.url, cfg);
    },
    {
        get: (url, cfg) => axiosMock.getHandler(url, cfg),
        post: (url, data, cfg) => axiosMock.postHandler(url, data, cfg),
        interceptors: { response: { use() {} } }
    }
);

class TmiClientStub extends EventEmitter {
    constructor(opts) {
        super();
        this.opts = opts;
        this.sent = [];
        tmiInstances.push(this);
    }
    connect() { return Promise.resolve(); }
    disconnect() { return Promise.resolve(); }
    readyState() { return 'OPEN'; }
    getChannels() { return ['#pyranpu']; }
    say(chan, msg) {
        this.sent.push({ chan, msg });
        return Promise.resolve();
    }
    whisper() { return Promise.resolve(); }
}

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === 'axios') return axiosStub;
    if (request === 'express') return createExpressStub;
    if (request === 'tmi.js') return { Client: TmiClientStub };
    if (request === 'discord.js') {
        return {
            MessageFlags: { Ephemeral: 64 },
            PermissionFlagsBits: { Administrator: 8n },
            ButtonStyle: { Primary: 1, Secondary: 2, Success: 3, Danger: 4, Link: 5 },
            ChannelType: { GuildText: 0, GuildVoice: 2 },
            TextInputStyle: { Short: 1, Paragraph: 2 },
            EmbedBuilder: Object.assign(class extends Chainable {}, { from: () => new Chainable() }),
            ActionRowBuilder: class extends Chainable {},
            ButtonBuilder: class extends Chainable {},
            ModalBuilder: class extends Chainable {},
            TextInputBuilder: class extends Chainable {},
            StringSelectMenuBuilder: class extends Chainable {},
            ChannelSelectMenuBuilder: class extends Chainable {},
            RoleSelectMenuBuilder: class extends Chainable {},
            AttachmentBuilder: class { constructor(buf, opts) { this.buf = buf; this.opts = opts; } }
        };
    }
    return origLoad.apply(this, arguments);
};

after(() => {
    Module._load = origLoad;
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

const db = require('../lib/db');
const api = require('../lib/twitch-api');
const utils = require('../lib/utils');
const constants = require('../lib/constants');
const tickets = require('../modules/tickets');
const webServer = require('../modules/web-server');
const roles = require('../modules/roles');
const queue = require('../modules/queue');
const twitchChat = require('../modules/twitch-chat');
const streamMonitor = require('../modules/stream-monitor');
const scheduleSync = require('../modules/schedule-sync');
const itemTracking = require('../modules/item-tracking');
const giveaways = require('../modules/giveaways');
const adminCommands = require('../modules/admin-commands');
const profiles = require('../modules/profiles');
const gamePoll = require('../modules/game-poll');
const categorySetup = require('../modules/category-setup');

test('db: corrupt JSON creates backup, locks writes, retires chests, and never creates repo data/', () => {
    assert.equal(fs.existsSync(path.join(repoRoot, 'data')), false);
    assert.equal(db.chests, undefined);
    assert.equal(constants.CHEST_VC_ID, undefined);

    const files = fs.readdirSync(dbDir);
    assert.ok(files.some(f => f.startsWith('posted_clips.json.corrupt.') && f.endsWith('.bak')));

    // Attempting to save corrupt store must NOT overwrite original corrupt file
    db.postedClips.data.push('clip-1');
    db.postedClips.save();
    assert.equal(fs.readFileSync(corruptPath, 'utf8'), '{BROKEN_JSON');

    // Normal save writes atomically and leaves no .tmp files
    db.customCommands.data['!hi'] = 'hello';
    db.customCommands.save();
    const saved = JSON.parse(fs.readFileSync(path.join(dbDir, 'custom_commands.json'), 'utf8'));
    assert.equal(saved['!hi'], 'hello');
    assert.equal(fs.readdirSync(dbDir).some(f => f.endsWith('.tmp')), false);
});

test('db: requiring lib/db does not eagerly mkdir FROGBOT_DATA_DIR', () => {
    const freshDir = path.join(tempRoot, 'lazy-nonexistent');
    const prevDir = process.env.FROGBOT_DATA_DIR;
    const dbPath = require.resolve('../lib/db');
    delete require.cache[dbPath];
    process.env.FROGBOT_DATA_DIR = freshDir;
    const lazyDb = require('../lib/db');
    assert.equal(fs.existsSync(freshDir), false);
    lazyDb.scheduleConfig.save();
    assert.equal(fs.existsSync(path.join(freshDir, 'schedule_config.json')), true);

    delete require.cache[dbPath];
    process.env.FROGBOT_DATA_DIR = prevDir;
});

test('twitch-api: persistEnvTokens preserves $ sequences and ignores empty token', () => {
    fs.writeFileSync(envFile, 'TWITCH_BROADCASTER_ACCESS_TOKEN=old\nTWITCH_REFRESH_TOKEN=oldref\n');
    api.persistEnvTokens('', 'ignored');
    assert.match(fs.readFileSync(envFile, 'utf8'), /TWITCH_BROADCASTER_ACCESS_TOKEN=old/);

    const trickyToken = 'abc$$&$1xyz';
    const trickyRefresh = 'ref$&$$def';
    api.persistEnvTokens(trickyToken, trickyRefresh);
    const out = fs.readFileSync(envFile, 'utf8');
    assert.ok(out.includes(`TWITCH_BROADCASTER_ACCESS_TOKEN=${trickyToken}`));
    assert.ok(out.includes(`TWITCH_REFRESH_TOKEN=${trickyRefresh}`));
});

test('utils: Discord auto-responder emits <@userId>, matches :emote:, and clamps logToDiscord', async () => {
    db.autoResponses.data[':frog:'] = { response: 'Ribbit {user}!', exact: false, lastUsed: 0 };
    let replyOut = null;
    utils.processCrossPlatformAutoResponses('hello :frog: world', '9876543210', false, r => { replyOut = r; });
    assert.equal(replyOut, 'Ribbit <@9876543210>!');

    let sentPayload = null;
    utils.init({ channels: { fetch: async () => ({ send: async (p) => { sentPayload = p; } }) } });
    await utils.logToDiscord('x'.repeat(2500), [], 'chan-1');
    assert.ok(sentPayload.content.length <= 2000);
});

test('tickets: enforces staff check and strict ticket-<reason>-<4digits> channel regex', async () => {
    tickets.init({ client: { user: { id: 'bot-1' } } });
    const makeInteraction = ({ cmd, isAdmin, chanName }) => {
        const replies = [];
        return {
            replies,
            commandName: cmd,
            user: { id: 'user-1' },
            member: { permissions: { has: () => isAdmin }, roles: { cache: { has: () => false } } },
            channel: { id: 'c1', name: chanName },
            options: { getChannel: () => null, getUser: () => ({ id: 'u2' }) },
            reply: async (p) => { replies.push(p); }
        };
    };

    const nonStaffClose = makeInteraction({ cmd: 'ticket-close', isAdmin: false, chanName: 'ticket-support-0001' });
    await tickets.handleSlashCommand(nonStaffClose);
    assert.match(nonStaffClose.replies[0].content, /Only staff/);

    const nonStaffAdd = makeInteraction({ cmd: 'ticket-add-user', isAdmin: false, chanName: 'ticket-support-0001' });
    await tickets.handleSlashCommand(nonStaffAdd);
    assert.match(nonStaffAdd.replies[0].content, /Only staff/);

    const staffBadChan = makeInteraction({ cmd: 'ticket-close', isAdmin: true, chanName: 'ticket-logs' });
    await tickets.handleSlashCommand(staffBadChan);
    assert.match(staffBadChan.replies[0].content, /not a valid ticket channel/);
});

test('web-server: chest routes removed and /auth/twitch requires secret, state, and broadcaster match', async () => {
    webServer.init({ client: null }, {});
    const routes = webServer.app._routes;
    assert.equal(routes.GET.has('/api/chests'), false);
    assert.equal(routes.POST.has('/api/chests/action'), false);

    const makeRes = () => {
        const r = { statusCode: 200, body: null, redirected: null };
        r.status = (c) => { r.statusCode = c; return r; };
        r.send = (b) => { r.body = b; return r; };
        r.redirect = (u) => { r.redirected = u; return r; };
        return r;
    };

    // Fail-closed when TWITCH_OAUTH_SECRET unset
    delete process.env.TWITCH_OAUTH_SECRET;
    const rUnset = makeRes();
    routes.GET.get('/auth/twitch')({ query: { key: 'anything' } }, rUnset);
    assert.equal(rUnset.statusCode, 403);

    // Reject wrong key
    process.env.TWITCH_OAUTH_SECRET = 'super-secret-key';
    const rBadKey = makeRes();
    routes.GET.get('/auth/twitch')({ query: { key: 'wrong' } }, rBadKey);
    assert.equal(rBadKey.statusCode, 403);

    // Valid key issues redirect with derived URI & single-use state
    const rOk = makeRes();
    routes.GET.get('/auth/twitch')({ query: { key: 'super-secret-key' } }, rOk);
    assert.ok(rOk.redirected);
    const redirectUrl = new URL(rOk.redirected);
    const issuedState = redirectUrl.searchParams.get('state');
    assert.ok(issuedState);
    assert.equal(redirectUrl.searchParams.get('redirect_uri'), 'https://example.test/auth/twitch/callback');

    // Reject callback with wrong state
    const rBadState = makeRes();
    await routes.GET.get('/auth/twitch/callback')({ query: { code: 'abc', state: 'bad' } }, rBadState);
    assert.equal(rBadState.statusCode, 403);

    // Reject callback when authed user is NOT TWITCH_BROADCASTER_ID
    process.env.TWITCH_BROADCASTER_ACCESS_TOKEN = 'keep-existing';
    axiosMock.postHandler = async () => ({ data: { access_token: 'attacker-tok', refresh_token: 'attacker-ref' } });
    axiosMock.getHandler = async () => ({ data: { data: [{ id: 'attacker-111' }] } });
    const rMismatch = makeRes();
    await routes.GET.get('/auth/twitch/callback')({ query: { code: 'abc', state: issuedState } }, rMismatch);
    assert.equal(rMismatch.statusCode, 403);
    assert.equal(process.env.TWITCH_BROADCASTER_ACCESS_TOKEN, 'keep-existing');

    // Replay of consumed state fails
    const rReplay = makeRes();
    await routes.GET.get('/auth/twitch/callback')({ query: { code: 'abc', state: issuedState } }, rReplay);
    assert.equal(rReplay.statusCode, 403);

    // Valid state + matching TWITCH_BROADCASTER_ID updates tokens & .env
    const rOk2 = makeRes();
    routes.GET.get('/auth/twitch')({ query: { key: 'super-secret-key' } }, rOk2);
    const issuedState2 = new URL(rOk2.redirected).searchParams.get('state');
    axiosMock.postHandler = async () => ({ data: { access_token: 'valid-access', refresh_token: 'valid-refresh' } });
    axiosMock.getHandler = async () => ({ data: { data: [{ id: process.env.TWITCH_BROADCASTER_ID }] } });
    const rMatch = makeRes();
    await routes.GET.get('/auth/twitch/callback')({ query: { code: 'abc', state: issuedState2 } }, rMatch);
    assert.equal(rMatch.statusCode, 200);
    assert.equal(process.env.TWITCH_BROADCASTER_ACCESS_TOKEN, 'valid-access');
});

test('roles: cacheTwitchRoles preserves cache on error, syncUserRoles stores lowercase login & manual status', async () => {
    const state = {};
    roles.init({ client: null, state });

    axiosMock.getHandler = async (url) => {
        if (url.includes('subscriptions')) return { data: { data: [{ user_id: 't-sub-1' }] } };
        if (url.includes('channels/vips')) return { data: { data: [{ user_id: 't-vip-1' }] } };
        if (url.includes('moderation/moderators')) return { data: { data: [{ user_id: 't-mod-1' }] } };
        return { data: { data: [] } };
    };
    await roles.cacheTwitchRoles();
    assert.deepEqual(state.cachedTwitchRoles.subs, ['t-sub-1']);

    // Simulate transient 500 on subscriptions: previous subs must remain intact
    axiosMock.getHandler = async (url) => {
        if (url.includes('subscriptions')) {
            const err = new Error('500');
            err.response = { status: 500, data: { message: 'boom' } };
            throw err;
        }
        return { data: { data: [] } };
    };
    await roles.cacheTwitchRoles();
    assert.deepEqual(state.cachedTwitchRoles.subs, ['t-sub-1']);

    // Unlinked user with manual role returns defined status object
    db.manualRoles.data['d-manual'] = ['role-x'];
    const guild = {
        members: {
            fetch: async (id) => ({
                id,
                user: { username: 'discUser' },
                nickname: null,
                roles: { cache: { has: () => false }, add: async () => {}, remove: async () => {} },
                setNickname: async () => {}
            })
        }
    };
    const manualRes = await roles.syncUserRoles('d-manual', guild);
    assert.equal(manualRes.success, true);
    assert.equal(manualRes.status.isFollower, false);

    // Linked user stores lowercase login, NOT display_name
    db.userMappings.data['d-linked'] = 't-99';
    axiosMock.getHandler = async (url) => {
        if (url.includes('channels/followers')) return { data: { data: [] } };
        if (url.includes('users')) return { data: { data: [{ id: 't-99', login: 'ascii_login', display_name: '日本語Name' }] } };
        return { data: { data: [] } };
    };
    await roles.syncUserRoles('d-linked', guild);
    assert.equal(db.twitchNames.data['d-linked'], 'ascii_login');
});

test('queue & twitch-chat: concurrency lock, !move score cap, NaN borrows, modal authz, timer reset, !usepass & cheer items', async () => {
    const state = {};
    const ctx = {
        client: {
            guilds: {
                fetch: async () => ({
                    members: {
                        fetch: async () => ({
                            roles: { cache: { has: () => true }, remove: async () => {} }
                        })
                    }
                })
            }
        },
        state
    };
    queue.init(ctx);
    twitchChat.init(ctx, { queue, roles });

    // Initialize tmi client via fetchBroadcasterProfile
    process.env.TWITCH_BOT_USERNAME = 'frogbot';
    process.env.TWITCH_BOT_CHAT_TOKEN = 'oauth:test';
    axiosMock.getHandler = async (url) => {
        if (url.includes('users')) return { data: { data: [{ login: 'pyranpu', display_name: 'pyranpu', profile_image_url: '' }] } };
        return { data: { data: [] } };
    };
    await twitchChat.fetchBroadcasterProfile();
    const tmiClient = tmiInstances[tmiInstances.length - 1];

    // Concurrent !join race check
    db.queue.data.isOpen = true;
    db.queue.data.list = [];
    let resolveFollower;
    axiosMock.getHandler = async (url) => {
        if (url.includes('channels/followers')) {
            return new Promise(res => { resolveFollower = () => res({ data: { data: [] } }); });
        }
        return { data: { data: [] } };
    };
    const p1 = queue.handleJoin({ username: 'viewer1', 'user-id': 'u-1', badges: {} }, 'viewer1', ['!join', 'sword'], '#pyranpu');
    const p2 = queue.handleJoin({ username: 'viewer1', 'user-id': 'u-1', badges: {} }, 'viewer1', ['!join', 'sword'], '#pyranpu');
    await new Promise(r => setTimeout(r, 10));
    resolveFollower();
    await Promise.all([p1, p2]);
    assert.equal(db.queue.data.list.length, 1);

    // !move behind donator keeps regular user score <= 4
    db.queue.data.priorityMode = true;
    db.queue.data.list = [
        { username: 'donor1', userId: 'd1', items: [], score: 6, isDonator: true, isPass: false, timestamp: 1000, lastActive: 1000 },
        { username: 'reg1', userId: 'r1', items: [], score: 1, isDonator: false, isPass: false, timestamp: 2000, lastActive: 2000 },
        { username: 'reg2', userId: 'r2', items: [], score: 1, isDonator: false, isPass: false, timestamp: 3000, lastActive: 3000 }
    ];
    await queue.handleModQueueCommand('!move', 'move', null, ['!move', 'reg2', '2'], '#pyranpu', true);
    const movedReg = db.queue.data.list.find(u => u.username === 'reg2');
    assert.ok(movedReg.score <= 4);

    // !next borrow NaN guard
    db.borrows.data.items = { bad_key: { status: 'returned' } };
    db.queue.data.list = [{ username: 'reg1', items: ['Mk2'], score: 1, timestamp: 1000 }];
    await queue.handleModQueueCommand('!next', 'next', null, ['!next'], '#pyranpu', true);
    assert.ok(db.borrows.data.items[1]);
    assert.equal(db.borrows.data.items[NaN], undefined);

    // Modal authz blocks non-mod
    const modalReplies = [];
    await queue.handleDiscordInteraction({
        isButton: () => false,
        isModalSubmit: () => true,
        isChatInputCommand: () => false,
        customId: 'modal_q_wait',
        member: { permissions: { has: () => false }, roles: { cache: { has: () => false } } },
        reply: async (p) => modalReplies.push(p)
    });
    assert.match(modalReplies[0].content, /Administrator or Moderator/);

    // recentChatMessages single-source reset
    state.recentChatMessages = 9;
    tmiClient.emit('message', '#pyranpu', { username: 'chatter', 'user-id': 'c-1', badges: {} }, 'hi there', false);
    await new Promise(r => setTimeout(r, 15));
    assert.equal(state.recentChatMessages, 10);
    state.recentChatMessages = 0;
    tmiClient.emit('message', '#pyranpu', { username: 'chatter', 'user-id': 'c-2', badges: {} }, 'hi again', false);
    await new Promise(r => setTimeout(r, 15));
    assert.equal(state.recentChatMessages, 1);

    // Post-sortQueue donation item warning checks boosted user, not shifted neighbor
    tmiClient.sent = [];
    db.queue.data.itemWarn = true;
    db.queue.data.list = [
        { username: 'first', userId: 'f1', items: ['ItemA'], score: 1, isDonator: false, timestamp: 1000 },
        { username: 'second', userId: 's2', items: [], score: 1, isDonator: false, timestamp: 2000 }
    ];
    tmiClient.emit('cheer', '#pyranpu', { login: 'second', username: 'second', 'user-id': 's2', bits: '100', badges: {} }, 'Cheer100');
    await new Promise(r => setTimeout(r, 15));
    assert.ok(tmiClient.sent.some(m => m.msg.includes('type !join [item]')));

    // Cheer preserves alphanumeric item PS5
    db.queue.data.isOpen = true;
    db.queue.data.list = [];
    axiosMock.getHandler = async () => ({ data: { data: [] } });
    tmiClient.emit('cheer', '#pyranpu', { login: 'ps5fan', username: 'ps5fan', 'user-id': 'u-ps5', bits: '100', badges: {} }, 'Cheer100 !join PS5');
    await new Promise(r => setTimeout(r, 25));
    const ps5Entry = db.queue.data.list.find(u => u.username === 'ps5fan');
    assert.deepEqual(ps5Entry.items, ['PS5']);

    // !usepass refuses to downgrade existing donator
    db.userMappings.data['d-donor'] = 'u-donor';
    db.queue.data.list = [{ username: 'donoruser', userId: 'u-donor', items: ['X'], score: 6, isDonator: true, isPass: false, timestamp: 1000 }];
    tmiClient.sent = [];
    tmiClient.emit('message', '#pyranpu', { username: 'donoruser', 'user-id': 'u-donor', badges: {} }, '!usepass', false);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(db.queue.data.list[0].score, 6);
    assert.ok(tmiClient.sent.some(m => m.msg.includes('already has Donator Priority')));

    twitchChat.flushChatStats();
});

test('stream-monitor: syncs live title & category, creates unscheduled events, and ends active events offline', async () => {
    process.env.CHANNEL_ANNOUNCEMENTS = 'chan-announce';
    const edits = [];
    const createdEvents = [];
    const activeEvent = {
        id: 'evt-active',
        name: 'Old Scheduled Title',
        description: 'Category: Fortnite\n\n*Synced automatically from Twitch schedule.*',
        status: 2,
        entityMetadata: { location: 'twitch.tv/pyranpu' },
        scheduledStartTimestamp: Date.now() - 30 * 60 * 1000,
        scheduledEndTimestamp: Date.now() + 3 * 60 * 60 * 1000,
        edit: async (payload) => {
            edits.push(payload);
            if (payload.name !== undefined) activeEvent.name = payload.name;
            if (payload.description !== undefined) activeEvent.description = payload.description;
            if (payload.status !== undefined) activeEvent.status = payload.status;
        }
    };
    let currentEvents = new Map([['evt-active', activeEvent]]);
    let existingMsg = {
        id: 'msg-live-1',
        author: { id: 'bot-1' },
        embeds: [{ footer: { text: 'Live Updates Active' } }],
        edit: async () => {}
    };
    const state = { cachedBroadcasterProfile: { login: 'pyranpu' }, liveAnnouncementId: 'msg-live-1' };
    streamMonitor.init({
        client: {
            user: { id: 'bot-1' },
            channels: {
                fetch: async () => ({
                    messages: {
                        fetch: async (arg) => (typeof arg === 'string' ? existingMsg : { find: () => existingMsg })
                    },
                    send: async () => existingMsg
                })
            },
            guilds: {
                fetch: async () => ({
                    scheduledEvents: {
                        fetch: async () => currentEvents,
                        create: async (payload) => {
                            const evt = { ...payload, status: 1, edit: async (p) => { evt.status = p.status ?? evt.status; } };
                            createdEvents.push(evt);
                            return evt;
                        }
                    }
                })
            }
        },
        state
    });

    // Helix streams has stale title/game while Helix channels has freshly updated title/game
    axiosMock.getHandler = async (url) => {
        if (url.includes('helix/streams')) {
            return {
                data: {
                    data: [{
                        user_name: 'pyranpu',
                        user_login: 'pyranpu',
                        title: 'Stale Cached Title',
                        game_name: 'Fortnite',
                        viewer_count: 42,
                        started_at: new Date(Date.now() - 600000).toISOString(),
                        thumbnail_url: 'thumb_{width}x{height}.jpg'
                    }]
                }
            };
        }
        if (url.includes('helix/channels')) {
            return {
                data: {
                    data: [{
                        title: 'Updated Mid-Stream Title! -> !join',
                        game_name: 'Just Chatting'
                    }]
                }
            };
        }
        return { data: { data: [] } };
    };

    await streamMonitor.monitorStreamStatus();
    assert.equal(edits.length, 1);
    assert.equal(edits[0].name, 'Updated Mid-Stream Title! -> !join');
    assert.match(edits[0].description, /^Category: Just Chatting/);
    assert.equal(activeEvent.name, 'Updated Mid-Stream Title! -> !join');

    // Second poll with same title/game should not call edit again
    await streamMonitor.monitorStreamStatus();
    assert.equal(edits.length, 1);

    // Subsequent mid-stream title change over 100 chars is truncated cleanly
    const longTitle = 'A'.repeat(120);
    axiosMock.getHandler = async (url) => {
        if (url.includes('helix/streams')) {
            return {
                data: {
                    data: [{
                        user_name: 'pyranpu',
                        user_login: 'pyranpu',
                        title: longTitle,
                        game_name: 'Just Chatting',
                        viewer_count: 50,
                        started_at: new Date(Date.now() - 1200000).toISOString(),
                        thumbnail_url: 'thumb_{width}x{height}.jpg'
                    }]
                }
            };
        }
        if (url.includes('helix/channels')) return { data: { data: [] } };
        return { data: { data: [] } };
    };

    await streamMonitor.monitorStreamStatus();
    assert.equal(edits.length, 2);
    assert.equal(edits[1].name.length, 100);

    // Unscheduled surprise stream creates and starts a new Discord event
    currentEvents = new Map();
    await streamMonitor.monitorStreamStatus();
    assert.equal(createdEvents.length, 1);
    assert.equal(createdEvents[0].status, 2);
    assert.match(createdEvents[0].description, /Synced automatically from live Twitch stream/);

    // Going offline ends active event even if live announcement message is missing and login uncached
    existingMsg = null;
    state.liveAnnouncementId = null;
    state.cachedBroadcasterProfile = null;
    activeEvent.status = 2;
    currentEvents = new Map([['evt-active', activeEvent]]);
    axiosMock.getHandler = async () => ({ data: { data: [] } });
    await streamMonitor.monitorStreamStatus();
    assert.equal(activeEvent.status, 3);
});

test('schedule-sync: updates category & end time and removes stale rescheduled bot events', async () => {
    const now = Date.now();
    const start1 = new Date(now + 24 * 60 * 60 * 1000);
    const end1 = new Date(start1.getTime() + 3 * 60 * 60 * 1000);
    const startOld = new Date(now + 48 * 60 * 60 * 1000);
    const eventEdits = [];
    const deletedIds = [];

    const targetLoc = 'https:/' + '/twitch.tv/pyranpu';
    const matchedEvent = {
        id: 'evt-match',
        creatorId: 'bot-1',
        name: 'Stream 1',
        description: 'Category: Old Game\n\n*Synced automatically from Twitch schedule.*',
        status: 1,
        entityMetadata: { location: targetLoc },
        scheduledStartTimestamp: start1.getTime(),
        scheduledEndTimestamp: start1.getTime() + 2 * 60 * 60 * 1000,
        edit: async (p) => { eventEdits.push(p); },
        delete: async () => { deletedIds.push('evt-match'); }
    };
    const staleMovedEvent = {
        id: 'evt-stale',
        creatorId: 'bot-1',
        name: 'Moved Stream',
        description: 'Category: Fortnite\n\n*Synced automatically from Twitch schedule.*',
        status: 1,
        entityMetadata: { location: targetLoc },
        scheduledStartTimestamp: startOld.getTime(),
        scheduledEndTimestamp: startOld.getTime() + 2 * 60 * 60 * 1000,
        edit: async () => {},
        delete: async () => { deletedIds.push('evt-stale'); }
    };
    const manualEvent = {
        id: 'evt-manual',
        creatorId: 'human-1',
        name: 'Manual Community Night',
        description: 'Custom description',
        status: 1,
        entityMetadata: { location: targetLoc },
        scheduledStartTimestamp: startOld.getTime() + 60 * 60 * 1000,
        scheduledEndTimestamp: startOld.getTime() + 3 * 60 * 60 * 1000,
        edit: async () => {},
        delete: async () => { deletedIds.push('evt-manual'); }
    };

    scheduleSync.init({
        client: {
            user: { id: 'bot-1' },
            guilds: {
                fetch: async () => ({
                    scheduledEvents: {
                        fetch: async () => new Map([
                            ['evt-match', matchedEvent],
                            ['evt-stale', staleMovedEvent],
                            ['evt-manual', manualEvent]
                        ]),
                        create: async () => {}
                    }
                })
            }
        },
        state: { cachedBroadcasterProfile: { login: 'pyranpu' }, isAutoSyncEnabled: true }
    });

    axiosMock.getHandler = async (url) => {
        if (url.includes('helix/schedule')) {
            return {
                data: {
                    data: {
                        segments: [{
                            title: 'Stream 1',
                            start_time: start1.toISOString(),
                            end_time: end1.toISOString(),
                            category: { name: 'Minecraft' },
                            is_recurring: false
                        }],
                        vacation: null
                    }
                }
            };
        }
        return { data: { data: [] } };
    };

    const res = await scheduleSync.autoSyncSchedule();
    assert.equal(res.success, true);
    assert.equal(res.updated, 1);
    assert.equal(res.deleted, 1);
    assert.match(eventEdits[0].description, /^Category: Minecraft/);
    assert.equal(eventEdits[0].scheduledEndTime.getTime(), end1.getTime());
    assert.deepEqual(deletedIds, ['evt-stale']);
});

test('tickets (FB-008): supports hyphenated ticket channel names and grants all staff roles visibility', async () => {
    const prevModRole = process.env.ROLE_MODERATOR;
    const modRole = 'role-mod-1';
    const extraStaffRole = 'role-admin-2';
    process.env.ROLE_MODERATOR = modRole;
    constants.IMMUNE_MOD_ROLES.push(extraStaffRole);

    tickets.init({
        client: {
            user: { id: 'bot-1' },
            users: { fetch: async () => null },
            channels: { fetch: async () => null }
        },
        state: {}
    });

    try {
        const createdChannels = [];
        const modalReplies = [];
        const guildRolesCache = new Map([
            [modRole, { id: modRole }],
            [extraStaffRole, { id: extraStaffRole }]
        ]);

        await tickets.handleModal({
            customId: 'modal_ticket_link_twitch',
            user: { id: 'u-opener', tag: 'opener#0001', username: 'opener', displayAvatarURL: () => 'avatar.png' },
            channel: { parentId: 'cat-1' },
            fields: {
                getTextInputValue: (k) => (k === 'ticket_subject' ? 'pyranpu_fan' : 'Cannot link account')
            },
            guild: {
                roles: { everyone: { id: 'everyone-1' }, cache: guildRolesCache },
                channels: {
                    create: async (opts) => {
                        createdChannels.push(opts);
                        return { id: 'chan-t1', name: opts.name, send: async () => {} };
                    }
                }
            },
            deferReply: async () => {},
            editReply: async (p) => modalReplies.push(p)
        });

        assert.equal(createdChannels.length, 1);
        assert.equal(createdChannels[0].name, 'ticket-link-twitch-0001');
        const overwriteIds = createdChannels[0].permissionOverwrites.map(pw => pw.id);
        assert.ok(overwriteIds.includes(modRole), 'ROLE_MODERATOR must receive ticket overwrite');
        assert.ok(overwriteIds.includes(extraStaffRole), 'IMMUNE_MOD_ROLES must receive ticket overwrite');

        // /ticket-add-user accepts hyphenated ticket names (link-twitch, report-user, report-bug)
        const staffMember = {
            permissions: { has: () => false },
            roles: { cache: { has: (r) => r === extraStaffRole } }
        };
        for (const chanName of ['ticket-link-twitch-0001', 'ticket-report-user-0002', 'ticket-report-bug-0003']) {
            let editedUserId = null;
            const addReplies = [];
            await tickets.handleSlashCommand({
                commandName: 'ticket-add-user',
                user: { id: 'staff-1' },
                member: staffMember,
                channel: {
                    name: chanName,
                    permissionOverwrites: { edit: async (id) => { editedUserId = id; } }
                },
                options: { getUser: () => ({ id: 'u-helper' }) },
                reply: async (p) => addReplies.push(p)
            });
            assert.equal(editedUserId, 'u-helper', `Expected ${chanName} to accept /ticket-add-user`);
            assert.match(addReplies[0].content, /Added <@u-helper>/);
        }

        // Non-ticket channel is still rejected
        const rejectReplies = [];
        await tickets.handleSlashCommand({
            commandName: 'ticket-add-user',
            user: { id: 'staff-1' },
            member: staffMember,
            channel: { name: 'general', permissionOverwrites: { edit: async () => {} } },
            options: { getUser: () => ({ id: 'u-helper' }) },
            reply: async (p) => rejectReplies.push(p)
        });
        assert.match(rejectReplies[0].content, /active ticket channel/);
    } finally {
        const idx = constants.IMMUNE_MOD_ROLES.indexOf(extraStaffRole);
        if (idx !== -1) constants.IMMUNE_MOD_ROLES.splice(idx, 1);
        if (prevModRole === undefined) delete process.env.ROLE_MODERATOR;
        else process.env.ROLE_MODERATOR = prevModRole;
    }
});

test('item-tracking (FB-009): guards !confirm against deleted items, preserves transfer owner, and blocks NaN IDs', () => {
    const sent = [];
    itemTracking.init({
        state: {
            twitchChatClient: {
                say: (chan, msg) => {
                    sent.push({ chan, msg });
                    return Promise.resolve();
                }
            }
        }
    });

    // 1. !lend and !request ignore non-numeric keys instead of generating NaN IDs
    db.borrows.data.items = { corrupt_key: { status: 'returned' } };
    itemTracking.handleItemCommands('!lend', ['!lend', '@alice', '@cohost', 'Golden Rod'], '#pyranpu', true);
    assert.ok(db.borrows.data.items[1], '!lend should assign finite ID 1');
    assert.equal(db.borrows.data.items[NaN], undefined);
    assert.equal(db.borrows.data.items[1].owner, 'cohost');

    itemTracking.handleItemCommands('!request', ['!request', '@bob', 'Golden Rod'], '#pyranpu', true);
    assert.ok(db.borrows.data.items[2], '!request should assign finite ID 2');
    assert.equal(db.borrows.data.items[NaN], undefined);
    assert.equal(db.borrows.data.items[2].owner, 'pyranpu');

    // 2. !match -> !confirm preserves cohost ownership on transfer from alice (#1) to bob (#2)
    sent.length = 0;
    itemTracking.handleMatchmaking('!match', 'match', ['!match'], '#pyranpu', true);
    assert.ok(sent.some(m => m.msg.includes('passes "Golden Rod" to @bob')));
    itemTracking.handleMatchmaking('!confirm', 'confirm', ['!confirm'], '#pyranpu', true);
    assert.equal(db.borrows.data.items[1].status, 'returned');
    assert.equal(db.borrows.data.items[2].status, 'active');
    assert.equal(db.borrows.data.items[2].owner, 'cohost');

    // 3. !confirm does not throw if an item is deleted between !match and !confirm
    db.borrows.data.items = {
        10: { recipient: 'alice', owner: 'pyranpu', item: 'Silver Net', status: 'active', counted: false, date: Date.now() },
        11: { recipient: 'carol', owner: 'pyranpu', item: 'Silver Net', status: 'inactive', counted: false, date: Date.now() }
    };
    sent.length = 0;
    itemTracking.handleMatchmaking('!match', 'match', ['!match'], '#pyranpu', true);
    delete db.borrows.data.items[11];
    assert.doesNotThrow(() => {
        itemTracking.handleMatchmaking('!confirm', 'confirm', ['!confirm'], '#pyranpu', true);
    });
    assert.equal(db.borrows.data.items[10].status, 'returned');
    assert.ok(sent.some(m => m.msg.includes('1 stale/deleted item(s) skipped')));
});

test('twitch-chat (FB-010): !usepass re-resolves queue index post-await and blocks double-redemption', async () => {
    const tmiClient = tmiInstances[tmiInstances.length - 1];
    assert.ok(tmiClient, 'Expected active TmiClientStub from prior twitch-chat init');

    let removeCalls = 0;
    let releaseRemove;
    const removeGate = new Promise(resolve => { releaseRemove = resolve; });

    db.userMappings.data['d-passer'] = 'u-passer';
    db.queue.data.isOpen = true;
    db.queue.data.itemWarn = false;
    db.queue.data.list = [
        { username: 'frontuser', userId: 'u-front', items: ['A'], score: 1, isDonator: false, isPass: false, timestamp: 1000 },
        { username: 'passer', userId: 'u-passer', items: ['B'], score: 1, isDonator: false, isPass: false, timestamp: 2000 },
        { username: 'otheruser', userId: 'u-other', items: ['C'], score: 1, isDonator: false, isPass: false, timestamp: 3000 }
    ];

    const state = {
        cachedBroadcasterProfile: { login: 'pyranpu' },
        twitchChatClient: tmiClient,
        recentChatMessages: 0
    };
    const mockClient = {
        user: { id: 'bot-1' },
        channels: { fetch: async () => null },
        guilds: {
            fetch: async () => ({
                members: {
                    fetch: async () => ({
                        roles: {
                            cache: new Set([constants.ROLE_SKIPPASS]),
                            remove: async () => {
                                removeCalls++;
                                // Mutate queue mid-await (simulate !next removing frontuser while Discord API is pending)
                                db.queue.data.list.shift();
                                await removeGate;
                            }
                        }
                    })
                }
            })
        }
    };
    twitchChat.init({ client: mockClient, state }, { queue });

    tmiClient.sent = [];
    // Fire two concurrent !usepass messages from the same user
    tmiClient.emit('message', '#pyranpu', { username: 'passer', 'user-id': 'u-passer', badges: {} }, '!usepass', false);
    tmiClient.emit('message', '#pyranpu', { username: 'passer', 'user-id': 'u-passer', badges: {} }, '!usepass', false);
    await new Promise(r => setTimeout(r, 15));
    releaseRemove();
    await new Promise(r => setTimeout(r, 25));

    assert.equal(removeCalls, 1, 'In-flight lock must prevent concurrent double role removal');
    const passerEntry = db.queue.data.list.find(u => u.username === 'passer');
    const otherEntry = db.queue.data.list.find(u => u.username === 'otheruser');
    assert.ok(passerEntry && passerEntry.isPass && passerEntry.score === 5, 'passer must be boosted even after queue shifted');
    assert.ok(otherEntry && !otherEntry.isPass && otherEntry.score === 1, 'otheruser must not be corrupted by stale qIdx');

    // Subsequent !usepass when already holding active SkipPass is rejected without removing role (use mod trigger to bypass viewer cooldown)
    tmiClient.sent = [];
    tmiClient.emit('message', '#pyranpu', { username: 'moduser', 'user-id': 'u-mod', mod: true, badges: { moderator: '1' } }, '!usepass @passer', false);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(removeCalls, 1, 'Second !usepass must not call roles.remove');
    assert.ok(tmiClient.sent.some(m => m.msg.includes('already has an active SkipPass')));

    twitchChat.flushChatStats();
});

test('web-server & utils (FB-011): Discord OAuth requires single-use CSRF state, prefers verified Twitch, and escapes HTML', async () => {
    const app = expressApps[expressApps.length - 1];
    assert.ok(app, 'Expected Express stub from web-server init');
    const discordCb = app._routes.GET.get('/auth/discord/callback');
    const twitchCb = app._routes.GET.get('/auth/twitch/callback');
    assert.ok(discordCb && twitchCb);

    function makeRes() {
        const out = { statusCode: 200, body: '' };
        const res = {
            status(code) { out.statusCode = code; return res; },
            send(html) { out.body = html; return res; },
            redirect(u) { out.redirect = u; return res; }
        };
        return { res, out };
    }

    // 1. Missing or invalid state is rejected with 403
    const badRes = makeRes();
    await discordCb({ query: { code: 'abc', state: 'forged-state' } }, badRes.res);
    assert.equal(badRes.out.statusCode, 403);
    assert.match(badRes.out.body, /Invalid State/);

    // 2. Valid state from getDiscordOAuthUrl() links verified Twitch connection (ignoring verified: false) and is single-use
    const oauthUrl = utils.getDiscordOAuthUrl();
    const stateToken = new URL(oauthUrl).searchParams.get('state');
    assert.ok(stateToken && stateToken.length >= 16);

    axiosMock.postHandler = async () => ({ data: { access_token: 'tok-123' } });
    axiosMock.getHandler = async (url) => {
        if (url.endsWith('/users/@me')) return { data: { id: 'disc-fb011' } };
        if (url.endsWith('/connections')) {
            return {
                data: [
                    { type: 'twitch', id: 'tw-unverified', verified: false },
                    { type: 'twitch', id: 'tw-verified', verified: true }
                ]
            };
        }
        return { data: {} };
    };

    const okRes = makeRes();
    await discordCb({ query: { code: 'good-code', state: stateToken } }, okRes.res);
    assert.equal(okRes.out.statusCode, 200);
    assert.equal(db.userMappings.data['disc-fb011'], 'tw-verified');
    assert.match(okRes.out.body, /Successfully Linked/);

    // Replay of the same state is rejected
    const replayRes = makeRes();
    await discordCb({ query: { code: 'good-code', state: stateToken } }, replayRes.res);
    assert.equal(replayRes.out.statusCode, 403);

    // 3. HTML response escapes untrusted script tags while keeping safe <b> tags
    const prevTwitchRedirect = process.env.TWITCH_OAUTH_REDIRECT;
    const prevSecret = process.env.TWITCH_OAUTH_SECRET;
    process.env.TWITCH_OAUTH_SECRET = 'sec-fb011';
    process.env.TWITCH_OAUTH_REDIRECT = '<script>alert(1)</script>';
    try {
        const twitchStart = app._routes.GET.get('/auth/twitch');
        const startRes = makeRes();
        twitchStart({ query: { key: 'sec-fb011' } }, startRes.res);
        const tState = new URL(startRes.out.redirect).searchParams.get('state');
        axiosMock.postHandler = async () => { throw new Error('boom'); };
        const errRes = makeRes();
        await twitchCb({ query: { code: 'bad', state: tState } }, errRes.res);
        assert.ok(!errRes.out.body.includes('<script>alert(1)</script>'), 'Raw script tag must be escaped');
        assert.ok(errRes.out.body.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    } finally {
        if (prevTwitchRedirect === undefined) delete process.env.TWITCH_OAUTH_REDIRECT;
        else process.env.TWITCH_OAUTH_REDIRECT = prevTwitchRedirect;
        if (prevSecret === undefined) delete process.env.TWITCH_OAUTH_SECRET;
        else process.env.TWITCH_OAUTH_SECRET = prevSecret;
    }
});

test('giveaways & admin-commands (FB-012): guards null member fetch, debounces live embed edits, prunes builders, and preserves automessage lastMessageId', async () => {
    const state = {
        giveawayBuilders: new Map([['old-user', { createdAt: Date.now() - 40 * 60 * 1000 }]]),
        automessageBuilders: new Map([['old-admin', { createdAt: Date.now() - 40 * 60 * 1000 }]])
    };
    const mockClient = { user: { id: 'bot-1' }, channels: { fetch: async () => null } };
    giveaways.init({ client: mockClient, state });
    adminCommands.init({ client: mockClient, state });

    // 1. Builder TTL pruning clears entries older than 30 minutes
    giveaways.pruneGiveawayBuilders();
    adminCommands.pruneAutomessageBuilders();
    assert.equal(state.giveawayBuilders.has('old-user'), false);
    assert.equal(state.automessageBuilders.has('old-admin'), false);

    // 2. btn_gw_enter handles rejected guild.members.fetch without throwing
    db.giveaways.data['gw-msg-1'] = {
        prize: 'Prize', status: 'active', ended: false, winnersCount: 1,
        endTime: Date.now() + 60000, hostId: 'host-1', entries: {},
        blacklistedRoles: [], eligibleRoles: [], awardRoles: []
    };
    const enterReplies = [];
    await giveaways.handleButton({
        customId: 'btn_gw_enter',
        user: { id: 'u-missing' },
        message: { id: 'gw-msg-1', embeds: [{}], edit: async () => {} },
        guild: { members: { fetch: async () => { throw new Error('Unknown Member'); } } },
        reply: async (p) => enterReplies.push(p)
    });
    assert.match(enterReplies[0].content, /Could not verify your server membership/);

    // 3. updateGiveawayLiveEmbed debounces rapid calls into a single edit
    let editCalls = 0;
    const fakeInteraction = {
        message: { id: 'gw-msg-1', embeds: [{}], edit: async () => { editCalls++; } }
    };
    giveaways.updateGiveawayLiveEmbed(fakeInteraction, db.giveaways.data['gw-msg-1'], 30);
    giveaways.updateGiveawayLiveEmbed(fakeInteraction, db.giveaways.data['gw-msg-1'], 30);
    giveaways.updateGiveawayLiveEmbed(fakeInteraction, db.giveaways.data['gw-msg-1'], 30);
    await new Promise(r => setTimeout(r, 60));
    assert.equal(editCalls, 1, 'Three rapid updates must coalesce into one message.edit');

    // 4. Automessage launch preserves lastMessageId when updating same name/channel and blocks prototype keys
    db.automessages.data['Promo'] = { channelId: 'ch-1', lastMessageId: 'prev-msg-99', intervalHours: 6 };
    state.automessageBuilders.set('admin-1', {
        name: 'Promo', channelId: 'ch-1', intervalHours: 12, deletePrevious: true,
        title: 'Updated Promo', titleUrl: '', description: 'Body', color: '#a8d64d',
        authorName: '', authorIcon: '', thumbnailUrl: '', imageUrl: '', footerText: '', footerIcon: '',
        createdAt: Date.now()
    });
    await adminCommands.handleButton({
        customId: 'btn_am_launch',
        user: { id: 'admin-1' },
        update: async () => {},
        reply: async () => {}
    });
    assert.equal(db.automessages.data['Promo'].lastMessageId, 'prev-msg-99');

    state.automessageBuilders.set('admin-1', {
        name: '__proto__', channelId: 'ch-1', intervalHours: 12, deletePrevious: false,
        title: 'Bad', description: 'Bad', createdAt: Date.now()
    });
    const badAmReplies = [];
    await adminCommands.handleButton({
        customId: 'btn_am_launch',
        user: { id: 'admin-1' },
        update: async () => {},
        reply: async (p) => badAmReplies.push(p)
    });
    assert.match(badAmReplies[0].content, /Invalid automessage name/);
});

test('FB-013: synthetic user_<login> donation stats merge cleanly into numeric Twitch IDs across /profile and /leaderboard', async () => {
    const origHelixGet = api.helixGet;
    try {
        api.helixGet = async (endpoint) => {
            if (endpoint === 'users') {
                return { data: { data: [{ id: '90013', login: 'frogdonor', display_name: 'FrogDonor', created_at: '2022-01-01T00:00:00Z' }] } };
            }
            return { data: { data: [] } };
        };

        // Seed numeric Twitch ID + synthetic StreamElements user_<login> bucket
        db.userMappings.data['disc-donor-1'] = '90013';
        db.twitchNames.data['disc-donor-1'] = 'frogdonor';
        db.chatStats.data['90013'] = { username: 'frogdonor', messages: 12, emotesUsed: 4, bits: 100, gifts: 1, badges: { subscriber: '1' } };
        db.chatStats.data['user_frogdonor'] = { username: 'FrogDonor', messages: 5, emotesUsed: 3, bits: 250, gifts: 2, badges: { vip: '1' } };

        // 1. Direct merge via /profile folds synthetic bucket into 90013 and deletes user_frogdonor
        profiles.init({ state: { cachedTwitchRoles: { mods: [], vips: [], subs: [], lastUpdated: Date.now() } } });
        let profileEmbed = null;
        await profiles.handleSlashCommand({
            commandName: 'profile',
            user: { id: 'disc-donor-1', username: 'FrogDonor', displayAvatarURL: () => '' },
            options: {
                getUser: () => null,
                getBoolean: () => false
            },
            guild: {
                members: {
                    fetch: async () => ({
                        displayName: 'FrogDonor',
                        joinedTimestamp: Date.now(),
                        roles: { cache: new Map() }
                    })
                }
            },
            deferReply: async () => {},
            editReply: async (payload) => {
                profileEmbed = payload.embeds?.[0];
                return { createMessageComponentCollector: () => ({ on: () => {} }) };
            }
        });

        assert.equal(db.chatStats.data['user_frogdonor'], undefined, 'Synthetic user_<login> key must be deleted after merge');
        assert.equal(db.chatStats.data['90013'].messages, 17);
        assert.equal(db.chatStats.data['90013'].emotesUsed, 7);
        assert.equal(db.chatStats.data['90013'].bits, 350);
        assert.equal(db.chatStats.data['90013'].gifts, 3);
        assert.ok(profileEmbed, '/profile should return an embed');

        // 2. /leaderboard merges any remaining synthetic user_<login> buckets via mergeAllSyntheticChatStats()
        db.userMappings.data['disc-donor-2'] = '90014';
        db.twitchNames.data['disc-donor-2'] = 'pondvip';
        db.chatStats.data['90014'] = { username: 'pondvip', messages: 10, emotesUsed: 2, bits: 0, gifts: 0 };
        db.chatStats.data['user_pondvip'] = { username: 'pondvip', messages: 25, emotesUsed: 8, bits: 50, gifts: 0 };

        let lbPayload = null;
        await profiles.handleSlashCommand({
            commandName: 'leaderboard',
            options: { getString: () => 'messages' },
            reply: async (payload) => { lbPayload = payload; }
        });

        assert.equal(db.chatStats.data['user_pondvip'], undefined, '/leaderboard must fold synthetic keys');
        assert.equal(db.chatStats.data['90014'].messages, 35);
        assert.ok(lbPayload && lbPayload.embeds?.[0], '/leaderboard should return an embed');
        const lbDesc = lbPayload.embeds[0].data?.description || lbPayload.embeds[0].description || '';
        assert.match(lbDesc, /<@disc-donor-2>.*35/, 'Merged total (35) should appear on leaderboard');
    } finally {
        api.helixGet = origHelixGet;
    }
});

test('FB-014: fisherYatesShuffle is unbiased/non-mutating and /admin-queue-settings rejects non-mods', async () => {
    // 1. fisherYatesShuffle returns a new array without mutating input and produces exact Fisher-Yates permutation
    const source = ['a', 'b', 'c', 'd'];
    const rngValues = [0, 0, 0]; // deterministic swaps: i=3<->0, i=2<->0, i=1<->0
    let idx = 0;
    const shuffled = queue.fisherYatesShuffle(source, () => rngValues[idx++]);
    assert.deepEqual(source, ['a', 'b', 'c', 'd'], 'Input array must not be mutated');
    assert.deepEqual(shuffled, ['b', 'c', 'd', 'a']);
    assert.equal(new Set(shuffled).size, 4);

    // 2. Non-mod calling /admin-queue-settings must be rejected ephemerally
    const nonModReplies = [];
    const handledNonMod = await queue.handleDiscordInteraction({
        isButton: () => false,
        isModalSubmit: () => false,
        isChatInputCommand: () => true,
        commandName: 'admin-queue-settings',
        user: { id: 'viewer-1' },
        member: {
            roles: { cache: new Map() },
            permissions: { has: () => false }
        },
        reply: async (payload) => { nonModReplies.push(payload); }
    });
    assert.equal(handledNonMod, true);
    assert.equal(nonModReplies.length, 1);
    assert.match(nonModReplies[0].content, /Administrator or Moderator/);

    // 3. Admin calling /admin-queue-settings succeeds and renders settings payload
    const adminReplies = [];
    const handledAdmin = await queue.handleDiscordInteraction({
        isButton: () => false,
        isModalSubmit: () => false,
        isChatInputCommand: () => true,
        commandName: 'admin-queue-settings',
        user: { id: 'admin-1' },
        member: {
            roles: { cache: new Map() },
            permissions: { has: () => true }
        },
        reply: async (payload) => { adminReplies.push(payload); }
    });
    assert.equal(handledAdmin, true);
    assert.equal(adminReplies.length, 1);
    assert.ok(Array.isArray(adminReplies[0].embeds) && adminReplies[0].embeds.length === 1);
});

test('FB-015: auto-response cooldowns stay in memory without disk writes and logTwitchAction clamps to 2000 chars', async () => {
    // 1. Auto-response cooldown runs in memory without calling db.autoResponses.save()
    const origSave = db.autoResponses.save.bind(db.autoResponses);
    let saveCalls = 0;
    db.autoResponses.save = () => { saveCalls++; };
    db.autoResponses.data['ribbitcheck'] = { response: 'Ribbit {user}!', exact: false };
    try {
        const replies = [];
        utils.processCrossPlatformAutoResponses('ribbitcheck', 'viewer1', true, (r) => replies.push(r));
        utils.processCrossPlatformAutoResponses('ribbitcheck', 'viewer2', true, (r) => replies.push(r));
        assert.equal(replies.length, 1, 'Second trigger within 15s must be suppressed by in-memory cooldown');
        assert.equal(replies[0], 'Ribbit @viewer1!');
        assert.equal(saveCalls, 0, 'Cooldown tracking must not write auto_responses.json to disk');
    } finally {
        db.autoResponses.save = origSave;
        delete db.autoResponses.data['ribbitcheck'];
    }

    // 2. logTwitchAction clamps output to <= 2000 characters
    const origTwitchLogs = process.env.CHANNEL_TWITCH_LOGS;
    process.env.CHANNEL_TWITCH_LOGS = 'ch-twitch-logs';
    const sentMessages = [];
    utils.init({
        channels: {
            fetch: async () => ({
                send: async (msg) => { sentMessages.push(msg); }
            })
        }
    });
    try {
        await utils.logTwitchAction('x'.repeat(2500));
        assert.equal(sentMessages.length, 1);
        assert.equal(sentMessages[0].length, 2000);
        assert.ok(sentMessages[0].endsWith('...'));
    } finally {
        if (origTwitchLogs === undefined) delete process.env.CHANNEL_TWITCH_LOGS;
        else process.env.CHANNEL_TWITCH_LOGS = origTwitchLogs;
    }
});

test('FB-016: Twitch API requests enforce 15s Axios timeout', async () => {
    assert.equal(api.AXIOS_TIMEOUT_MS, 15000);
    let capturedConfig = null;
    const prevHandler = axiosMock.getHandler;
    axiosMock.getHandler = async (url, config) => {
        capturedConfig = config;
        return { data: { data: [] } };
    };
    try {
        await api.helixGet('users', { login: 'pyranpu' });
        assert.equal(capturedConfig?.timeout, 15000);
    } finally {
        axiosMock.getHandler = prevHandler;
    }
});

test('FB-017 & FB-025: ticket description clamps to 4096 chars, orphaned channels are deleted on send failure, and Claim/Active work', async () => {
    const clamped = tickets.formatTicketDescription('Subject', 'A'.repeat(200), 'Details', 'B'.repeat(5000));
    assert.ok(clamped.length <= 4096, 'Ticket description must never exceed 4096 chars');

    let deletedOrphan = false;
    tickets.init({
        client: { user: { id: 'bot-1' }, users: { fetch: async () => null }, channels: { fetch: async () => null } },
        state: {}
    });
    const modalReplies = [];
    await tickets.handleModal({
        customId: 'modal_ticket_support',
        user: { id: 'u-1', tag: 'u#0001', username: 'u', displayAvatarURL: () => 'a.png' },
        channel: { parentId: 'cat-1' },
        fields: { getTextInputValue: () => 'test' },
        guild: {
            roles: { everyone: { id: 'ev' }, cache: new Map() },
            channels: {
                create: async (opts) => ({
                    id: 'orphan-ch',
                    name: opts.name,
                    send: async () => { throw new Error('Discord embed failure'); },
                    delete: async () => { deletedOrphan = true; }
                })
            }
        },
        deferReply: async () => {},
        editReply: async (p) => modalReplies.push(p)
    });
    assert.equal(deletedOrphan, true, 'Orphaned ticket channel must be deleted when welcome send fails');

    let topicUpdated = null;
    let claimUpdated = null;
    const staffMember = { permissions: { has: () => true }, roles: { cache: new Map() } };
    await tickets.handleButton({
        customId: 'btn_ticket_claim',
        user: { id: 'staff-42' },
        member: staffMember,
        channel: {
            name: 'ticket-support-0001',
            topic: 'Ticket Opener: 123456789012345678',
            setTopic: async (t) => { topicUpdated = t; }
        },
        message: { embeds: [{ title: 'Ticket', fields: [{ name: 'Assigned Staff', value: 'Unclaimed' }] }] },
        update: async (p) => { claimUpdated = p; }
    });
    assert.match(topicUpdated, /Claimed By: staff-42/);
    assert.ok(claimUpdated && claimUpdated.embeds.length === 1);
});

test('FB-018 & FB-023: queue whisperChat uses Discord DM for linked users and falls back to Twitch chat', async () => {
    const dmSent = [];
    const chatSent = [];
    db.twitchNames.data['disc-q1'] = 'linkedplayer';
    queue.init({
        client: {
            users: {
                fetch: async (id) => id === 'disc-q1' ? { send: async (m) => dmSent.push(m) } : null
            }
        },
        state: {
            cachedBroadcasterProfile: { login: 'pyranpu' },
            twitchChatClient: {
                say: async (ch, msg) => chatSent.push({ ch, msg }),
                whisper: () => { throw new Error('Deprecated IRC whisper must not be called'); }
            }
        }
    });
    try {
        await queue.whisperChat('linkedplayer', 'Lobby code: FROG');
        assert.equal(dmSent.length, 1);
        assert.match(dmSent[0], /Lobby code: FROG/);

        await queue.whisperChat('unlinkedplayer', 'You are next up!');
        assert.equal(chatSent.length, 1);
        assert.match(chatSent[0].msg, /@unlinkedplayer You are next up!/);
    } finally {
        delete db.twitchNames.data['disc-q1'];
    }
});

test('FB-019 & FB-026: giveaway 1-click Linked Twitch lock, race guard, My Odds, and pause/resume', async () => {
    const state = { giveawayBuilders: new Map() };
    giveaways.init({ client: { channels: { fetch: async () => null } }, state });

    // 1. Toggle requireLinkedTwitch in builder
    state.giveawayBuilders.set('admin-1', {
        prize: 'Nitro', quantity: 1, winners: 1, durationHours: 24, startInHours: 0,
        description: 'Win!', channelId: 'ch-1', eligibleRoles: [], blacklistedRoles: [],
        requireLinkedTwitch: false, hostId: 'admin-1', awardRoles: [], awardDurationHours: 0,
        imageUrl: '', customPing: '', createdAt: Date.now()
    });
    let togglePayload = null;
    await giveaways.handleButton({
        customId: 'btn_gw_toggle_twitch_lock',
        user: { id: 'admin-1' },
        update: async (p) => { togglePayload = p; }
    });
    assert.equal(state.giveawayBuilders.get('admin-1').requireLinkedTwitch, true);
    assert.ok(togglePayload);

    // 2. Unlinked user blocked when requireLinkedTwitch is true
    db.giveaways.data['gw-lock-1'] = {
        channelId: 'ch-1', prize: 'Nitro', description: 'Win!', quantity: 1, winnersCount: 1,
        startTime: Date.now() - 1000, endTime: Date.now() + 60000, status: 'active', paused: false,
        requireLinkedTwitch: true, eligibleRoles: [], blacklistedRoles: [],
        entries: { 'disc-existing': 2 }, pastWinners: [], ended: false, hostId: 'admin-1', awardRoles: []
    };
    const lockReplies = [];
    await giveaways.handleButton({
        customId: 'btn_gw_enter',
        user: { id: 'disc-unlinked' },
        message: { id: 'gw-lock-1', embeds: [] },
        guild: { members: { fetch: async () => ({ roles: { cache: new Map() } }) } },
        reply: async (p) => lockReplies.push(p)
    });
    assert.match(lockReplies[0].content, /Linked Twitch Required/);

    // 3. My Odds reports ticket share
    const oddsReplies = [];
    await giveaways.handleButton({
        customId: 'btn_gw_odds',
        user: { id: 'disc-existing' },
        message: { id: 'gw-lock-1' },
        reply: async (p) => oddsReplies.push(p)
    });
    assert.match(oddsReplies[0].content, /2 \/ 2 tickets/);

    // 4. Pause & Resume extends endTime
    const prevEnd = db.giveaways.data['gw-lock-1'].endTime;
    const pauseReplies = [];
    await giveaways.handleSlashCommand({
        commandName: 'giveaway-pause',
        user: { id: 'admin-1' },
        member: { permissions: { has: () => true }, roles: { cache: new Map() } },
        options: { getString: () => 'gw-lock-1' },
        guild: { channels: { fetch: async () => null } },
        reply: async (p) => pauseReplies.push(p)
    });
    assert.equal(db.giveaways.data['gw-lock-1'].paused, true);
    db.giveaways.data['gw-lock-1'].pausedAt = Date.now() - 5000;
    await giveaways.handleSlashCommand({
        commandName: 'giveaway-resume',
        user: { id: 'admin-1' },
        member: { permissions: { has: () => true }, roles: { cache: new Map() } },
        options: { getString: () => 'gw-lock-1' },
        guild: { channels: { fetch: async () => null } },
        reply: async () => {}
    });
    assert.equal(db.giveaways.data['gw-lock-1'].paused, false);
    assert.ok(db.giveaways.data['gw-lock-1'].endTime >= prevEnd + 4500);
    delete db.giveaways.data['gw-lock-1'];
});

test('FB-021 & FB-024: schedule board formats Discord dynamic timestamps and flips to LIVE NOW', () => {
    const start = new Date(Date.now() + 3600 * 1000);
    scheduleSync.init({ client: {}, state: { isStreamLive: false, cachedBroadcasterProfile: { login: 'pyranpu' } } });
    const offlineEmbed = scheduleSync.buildScheduleBoardEmbed([{ name: 'Cozy Stream', category: 'Minecraft', startTime: start }]);
    const offDesc = offlineEmbed.data?.description || offlineEmbed.description || '';
    assert.match(offDesc, /<t:\d+:F>/);
    assert.match(offDesc, /<t:\d+:R>/);

    scheduleSync.init({ client: {}, state: { isStreamLive: true, cachedBroadcasterProfile: { login: 'pyranpu' } } });
    const liveEmbed = scheduleSync.buildScheduleBoardEmbed([]);
    assert.match(liveEmbed.data?.title || liveEmbed.title || '', /LIVE NOW/);
});

test('FB-022: blocks prototype-pollution keys and handles malformed borrow rows without crashing', async () => {
    const protoReplies = [];
    await adminCommands.handleSlashCommand({
        commandName: 'custom-command',
        user: { id: 'admin-1' },
        options: {
            getSubcommand: () => 'create',
            getString: (k) => (k === 'trigger' ? '__proto__' : 'evil')
        },
        reply: async (p) => protoReplies.push(p)
    });
    assert.match(protoReplies[0].content, /Invalid command trigger/);

    // Malformed borrow row without recipient must not throw on !return @user
    const sent = [];
    itemTracking.init({
        state: { twitchChatClient: { say: (c, m) => { sent.push(m); return Promise.resolve(); } } }
    });
    db.borrows.data.items[9999] = { item: 'GlitchedSword', status: 'active' };
    try {
        const handled = itemTracking.handleItemCommands('!return', ['!return', '@someone'], '#pyranpu', true);
        assert.equal(handled, true);
        assert.match(sent[0], /no active or pending items/);
    } finally {
        delete db.borrows.data.items[9999];
    }
});

test('Queue Status VC (1567703574518038650) & Stream Live Sync toggle', async () => {
    assert.equal(constants.QUEUE_STATUS_VC_ID, '1567703574518038650');
    assert.equal(constants.CHEST_VC_ID, undefined);

    const renamed = [];
    const mockVc = {
        id: '1567703574518038650',
        name: 'Chests Opened: 13,412',
        setName: async (n) => {
            mockVc.name = n;
            renamed.push(n);
        }
    };
    const state = { isStreamLive: false, cachedBroadcasterProfile: { login: 'pyranpu' } };
    queue.init({
        client: {
            isReady: () => true,
            channels: { fetch: async (id) => (id === '1567703574518038650' ? mockVc : null) }
        },
        state
    });

    const prevOpen = db.queue.data.isOpen;
    const prevSync = db.queue.data.syncWithStream;
    const prevList = db.queue.data.list;
    try {
        // 1. Closed queue displays obvious CLOSED name
        db.queue.data.isOpen = false;
        db.queue.data.syncWithStream = true;
        db.queue.data.list = [];
        assert.equal(queue.getQueueStatusVCName(), '🔴 Queue: CLOSED');
        await queue.updateQueueStatusVC();
        assert.equal(mockVc.name, '🔴 Queue: CLOSED');

        // 2. Stream going live auto-opens queue when syncWithStream is ON
        state.isStreamLive = true;
        await queue.handleStreamLiveStatusChange(true, false);
        assert.equal(db.queue.data.isOpen, true);
        db.queue.data.list = [{ username: 'frog1', score: 1 }, { username: 'frog2', score: 1 }];
        assert.equal(queue.getQueueStatusVCName(), '🟢 Queue: OPEN (2)');
        await queue.updateQueueStatusVC();
        assert.equal(mockVc.name, '🟢 Queue: OPEN (2)');

        // 3. Stream going offline auto-closes queue when syncWithStream is ON
        state.isStreamLive = false;
        await queue.handleStreamLiveStatusChange(false, true);
        assert.equal(db.queue.data.isOpen, false);

        // 4. When syncWithStream is OFF (off-stream queuing), offline status does NOT close an open queue
        db.queue.data.syncWithStream = false;
        db.queue.data.isOpen = true;
        await queue.handleStreamLiveStatusChange(false, true);
        assert.equal(db.queue.data.isOpen, true);

        // 5. Queue board embed shows obvious OPEN/CLOSED title, ANSI status banner, and Stream status
        const openEmbed = await queue.buildQueueBoardEmbed(null);
        assert.match(openEmbed.data?.title || openEmbed.title || '', /QUEUE OPEN/);
        assert.match(openEmbed.data?.description || openEmbed.description || '', /```ansi[\s\S]*\u001b\[1;32mQUEUE OPEN/);
        db.queue.data.isOpen = false;
        const closedEmbed = await queue.buildQueueBoardEmbed(null);
        assert.match(closedEmbed.data?.title || closedEmbed.title || '', /QUEUE CLOSED/);
        assert.match(closedEmbed.data?.description || closedEmbed.description || '', /```ansi[\s\S]*\u001b\[1;31mQUEUE CLOSED/);
    } finally {
        queue.clearTimers();
        db.queue.data.isOpen = prevOpen;
        db.queue.data.syncWithStream = prevSync;
        db.queue.data.list = prevList;
        db.queue.save();
    }
});

test('Schedule Board merges manual Discord Scheduled Events and deduplicates Twitch-synced events', () => {
    const t1 = new Date(Date.now() + 3600 * 1000);
    const t2 = new Date(Date.now() + 7200 * 1000);
    scheduleSync.init({ client: {}, state: { isStreamLive: false, cachedBroadcasterProfile: { login: 'pyranpu' } } });

    const twitchSegments = [{ name: 'Ranked Grind', category: 'Valorant', startTime: t1 }];
    const discordEvents = [
        // Duplicate of Twitch-synced event -> must be skipped
        {
            name: 'Ranked Grind',
            status: 1,
            scheduledStartTimestamp: t1.getTime(),
            entityMetadata: { location: 'twitch.tv/pyranpu' },
            description: 'Category: Valorant\n\n*Synced automatically from Twitch schedule.*'
        },
        // Manual Discord-only community event -> must be included
        {
            name: 'Discord Movie Night',
            status: 1,
            scheduledStartTimestamp: t2.getTime(),
            entityMetadata: { location: 'Theater VC' },
            description: 'Bring popcorn!'
        }
    ];

    const merged = scheduleSync.mergeScheduleAndDiscordEvents(twitchSegments, discordEvents);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].source, 'twitch');
    assert.equal(merged[1].source, 'discord');
    assert.equal(merged[1].name, 'Discord Movie Night');

    const embed = scheduleSync.buildScheduleBoardEmbed(twitchSegments, discordEvents);
    const desc = embed.data?.description || embed.description || '';
    assert.match(desc, /Ranked Grind/);
    assert.match(desc, /Discord Movie Night/);
    assert.match(desc, /Theater VC/);
});

test('Twitch Category Self-Setup (1526317119996821720) auto-links boards idempotently and updates Queue VC', async () => {
    assert.equal(constants.TWITCH_CATEGORY_ID, '1526317119996821720');

    const sentMsgs = new Map();
    const editedMsgs = [];
    let vcName = 'Chests Opened: 13,412';
    let msgCounter = 1;

    function makeTextChannel(id, name) {
        return {
            id,
            name,
            type: 0,
            parentId: '1526317119996821720',
            messages: {
                fetch: async (arg) => {
                    if (typeof arg === 'string') return sentMsgs.get(arg) || null;
                    return new Map([...sentMsgs.entries()].filter(([, m]) => m.channelId === id));
                }
            },
            send: async (payload) => {
                const msgId = `msg-${msgCounter++}`;
                const m = {
                    id: msgId,
                    channelId: id,
                    author: { id: 'bot-1' },
                    embeds: payload.embeds,
                    pin: async () => {},
                    edit: async (p) => { m.embeds = p.embeds; editedMsgs.push(msgId); }
                };
                sentMsgs.set(msgId, m);
                return m;
            }
        };
    }

    const qCh = makeTextChannel('ch-q', 'twitch-queue');
    const sCh = makeTextChannel('ch-s', 'twitch-schedule');
    const vcCh = {
        id: '1567703574518038650',
        name: vcName,
        type: 2,
        parentId: '1526317119996821720',
        setName: async (n) => { vcName = n; vcCh.name = n; }
    };

    const mockClient = {
        user: { id: 'bot-1' },
        isReady: () => true,
        channels: { fetch: async (id) => (id === '1567703574518038650' ? vcCh : null) },
        guilds: {
            fetch: async () => ({
                channels: { fetch: async () => new Map([['ch-q', qCh], ['ch-s', sCh], ['1567703574518038650', vcCh]]) },
                scheduledEvents: { fetch: async () => new Map() }
            })
        }
    };
    const state = { isStreamLive: false, cachedBroadcasterProfile: { login: 'pyranpu' }, lastScheduleSegments: [] };
    queue.init({ client: mockClient, state });
    scheduleSync.init({ client: mockClient, state });
    categorySetup.init({ client: mockClient, state }, { queue, scheduleSync });

    const prevQBoard = [db.queue.data.boardChannelId, db.queue.data.boardMessageId, db.queue.data.isOpen];
    const prevSBoard = [db.scheduleConfig.data.boardChannelId, db.scheduleConfig.data.boardMessageId];
    try {
        db.queue.data.boardChannelId = null;
        db.queue.data.boardMessageId = null;
        db.queue.data.isOpen = false;
        db.scheduleConfig.data.boardChannelId = null;
        db.scheduleConfig.data.boardMessageId = null;

        // First run creates and pins both boards and renames VC
        const first = await categorySetup.setupTwitchCategory('1526317119996821720');
        assert.equal(first.queueBoard?.action, 'created');
        assert.equal(first.scheduleBoard?.action, 'created');
        assert.equal(vcName, '🔴 Queue: CLOSED');
        assert.equal(sentMsgs.size, 2);

        // Second run updates in place without creating duplicates
        const second = await categorySetup.setupTwitchCategory('1526317119996821720');
        assert.equal(second.queueBoard?.action, 'updated');
        assert.equal(second.scheduleBoard?.action, 'updated');
        assert.equal(sentMsgs.size, 2);
        assert.equal(editedMsgs.length, 2);
    } finally {
        queue.clearTimers();
        [db.queue.data.boardChannelId, db.queue.data.boardMessageId, db.queue.data.isOpen] = prevQBoard;
        [db.scheduleConfig.data.boardChannelId, db.scheduleConfig.data.boardMessageId] = prevSBoard;
        db.queue.save();
        db.scheduleConfig.save();
    }
});

test('Community Game Poll enforces 5-game cap, 1 submission per user, live vote switching, and Role Perks v3.0 payload', async () => {
    const state = { cachedBroadcasterProfile: { login: 'pyranpu', displayName: 'Pyranpu' } };
    gamePoll.init({ client: { channels: { fetch: async () => null } }, state });
    categorySetup.init({ client: {}, state }, { queue, scheduleSync, gamePoll, roles });

    const prevGames = db.gamePoll.data.games;
    try {
        db.gamePoll.data.games = [];

        // 1. Submit 5 unique games from 5 users
        for (let i = 1; i <= 5; i++) {
            const replies = [];
            await gamePoll.handleModal({
                isModalSubmit: () => true,
                customId: 'modal_gamepoll_submit',
                user: { id: `u-${i}`, username: `user${i}` },
                fields: { getTextInputValue: (k) => (k === 'game_title' ? `Game ${i}` : `Pitch ${i}`) },
                reply: async (p) => replies.push(p)
            });
            assert.match(replies[0].content, new RegExp(`Added \\*\\*Game ${i}\\*\\*`));
        }
        assert.equal(db.gamePoll.data.games.length, 5);

        // 2. 6th user is blocked by 5-game cap
        const capReplies = [];
        await gamePoll.handleButton({
            isButton: () => true,
            customId: 'btn_gamepoll_submit',
            user: { id: 'u-6' },
            reply: async (p) => capReplies.push(p)
        });
        assert.match(capReplies[0].content, /already full/);

        // 3. Removing slot 5 allows checking 1-submission-per-person enforcement on u-1
        db.gamePoll.data.games.pop();
        const dupUserReplies = [];
        await gamePoll.handleButton({
            isButton: () => true,
            customId: 'btn_gamepoll_submit',
            user: { id: 'u-1' },
            reply: async (p) => dupUserReplies.push(p)
        });
        assert.match(dupUserReplies[0].content, /already submitted/);

        // 4. Voting switches cleanly between options and toggles off on second click
        let lastUpdate = null;
        await gamePoll.handleButton({
            isButton: () => true,
            customId: 'btn_gamepoll_vote_0',
            user: { id: 'voter-1' },
            update: async (p) => { lastUpdate = p; }
        });
        assert.deepEqual(db.gamePoll.data.games[0].votes, ['voter-1']);
        assert.ok(lastUpdate && lastUpdate.embeds.length === 1);

        await gamePoll.handleButton({
            isButton: () => true,
            customId: 'btn_gamepoll_vote_1',
            user: { id: 'voter-1' },
            update: async (p) => { lastUpdate = p; }
        });
        assert.deepEqual(db.gamePoll.data.games[0].votes, []);
        assert.deepEqual(db.gamePoll.data.games[1].votes, ['voter-1']);

        // 5. Role Perks v3.0 payload builds cleanly
        const perks = categorySetup.buildRolePerksPayload();
        assert.ok(perks.embeds.length === 1 && perks.components.length === 1);
    } finally {
        db.gamePoll.data.games = prevGames;
        db.gamePoll.save();
    }
});

test('Game Poll auto-syncs Variety Twitch Schedule/Channel title and auto-resets when a Variety stream ends', async () => {
    const origGet = api.helixGet;
    const origPatch = api.helixPatch;
    const origBroadcaster = process.env.TWITCH_BROADCASTER_ID;
    const prevGames = db.gamePoll.data.games;
    const prevApplied = db.gamePoll.data.lastAppliedGame;
    const prevChan = db.gamePoll.data.channelId;

    const patchCalls = [];
    const announced = [];
    let syncCalled = 0;

    process.env.TWITCH_BROADCASTER_ID = 'b-123';
    api.helixGet = async (endpoint) => {
        if (endpoint === 'games') return { data: { data: [{ id: '490744', name: 'Stardew Valley' }] } };
        if (endpoint === 'schedule') {
            return {
                data: {
                    data: {
                        segments: [
                            { id: 'seg-var-1', title: 'Variety Chill Game Stream -> Check in Discord', start_time: new Date(Date.now() + 3600000).toISOString() }
                        ]
                    }
                }
            };
        }
        return { data: { data: [] } };
    };
    api.helixPatch = async (endpoint, data, params) => {
        patchCalls.push({ endpoint, data, params });
        return { data: {} };
    };

    try {
        const mockClient = {
            channels: {
                fetch: async () => ({
                    send: async (msg) => { announced.push(msg); },
                    messages: { fetch: async () => null }
                })
            }
        };
        gamePoll.init({ client: mockClient, state: { cachedBroadcasterProfile: { login: 'pyranpu' } } }, {
            scheduleSync: { autoSyncSchedule: async () => { syncCalled++; } }
        });

        db.gamePoll.data.channelId = 'ch-sched';
        db.gamePoll.data.lastAppliedGame = null;
        db.gamePoll.data.games = [
            { id: '1', title: 'Stardew Valley', votes: ['u1', 'u2'] },
            { id: '2', title: 'Minecraft', votes: ['u3'] }
        ];

        // 1. Applying winner updates both Twitch Schedule segment and live Channel title/category
        const res = await gamePoll.syncWinnerToTwitch({ updateLive: true, force: true });
        assert.equal(res.ok, true);
        assert.equal(res.scheduleUpdated, true);
        assert.equal(res.channelUpdated, true);
        assert.equal(db.gamePoll.data.lastAppliedGame, 'Stardew Valley');
        assert.equal(patchCalls.length, 2);
        assert.equal(patchCalls[0].endpoint, 'schedule/segment');
        assert.equal(patchCalls[0].data.title, 'Variety Chill Game Stream: Stardew Valley');
        assert.equal(patchCalls[0].data.category_id, '490744');
        assert.equal(patchCalls[1].endpoint, 'channels');
        assert.equal(patchCalls[1].data.game_id, '490744');
        assert.equal(syncCalled, 1);

        // 2. Non-variety stream ending must NOT reset the poll
        const nonVar = await gamePoll.handleStreamEnded('Ranked Valorant Grind', 'Valorant');
        assert.equal(nonVar.reset, false);
        assert.equal(db.gamePoll.data.games.length, 2);

        // 3. Variety stream ending immediately resets poll, resets Twitch Schedule title, and notifies channel
        const varEnd = await gamePoll.handleStreamEnded('Variety Chill Game Stream: Stardew Valley', 'Stardew Valley');
        assert.equal(varEnd.reset, true);
        assert.equal(varEnd.scheduleReset, true);
        assert.equal(db.gamePoll.data.games.length, 0);
        assert.equal(db.gamePoll.data.lastAppliedGame, null);
        assert.equal(announced.length, 1);
        assert.equal(patchCalls[2].endpoint, 'schedule/segment');
        assert.equal(patchCalls[2].data.title, gamePoll.VARIETY_DEFAULT_TITLE);
    } finally {
        api.helixGet = origGet;
        api.helixPatch = origPatch;
        process.env.TWITCH_BROADCASTER_ID = origBroadcaster;
        db.gamePoll.data.games = prevGames;
        db.gamePoll.data.lastAppliedGame = prevApplied;
        db.gamePoll.data.channelId = prevChan;
        db.gamePoll.save();
    }
});
