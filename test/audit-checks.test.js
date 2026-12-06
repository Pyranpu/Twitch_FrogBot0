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
            get(target, prop) {
                if (prop in target) return target[prop];
                return () => target;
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
