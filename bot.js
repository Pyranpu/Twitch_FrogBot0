'use strict';
require('dotenv').config();

const {
    Client,
    GatewayIntentBits,
    REST,
    Routes,
    SlashCommandBuilder,
    ChannelType,
    PermissionFlagsBits,
    MessageFlags
} = require('discord.js');

// Global crash prevention
process.on('unhandledRejection', error => {
    console.error('Unhandled promise rejection:', error);
});

// Infrastructure libraries
const db        = require('./lib/db');
const constants = require('./lib/constants');
const api       = require('./lib/twitch-api');
const utils     = require('./lib/utils');

// Feature modules
const webServer       = require('./modules/web-server');
const itemTracking    = require('./modules/item-tracking');
const queue           = require('./modules/queue');
const twitchChat      = require('./modules/twitch-chat');
const roles           = require('./modules/roles');
const tickets         = require('./modules/tickets');
const streamMonitor   = require('./modules/stream-monitor');
const scheduleSync    = require('./modules/schedule-sync');
const profiles        = require('./modules/profiles');
const giveaways       = require('./modules/giveaways');
const adminCommands   = require('./modules/admin-commands');
const gamePoll        = require('./modules/game-poll');
const categorySetup   = require('./modules/category-setup');
const backgroundTasks = require('./modules/background-tasks');

// Discord client initialization
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildPresences,
        GatewayIntentBits.GuildScheduledEvents
    ]
});

// Initialize logging utility and API with Discord client
utils.init(client);
api.init(utils.logToDiscord);

// Shared context container passed to all modules
const ctx = {
    client,
    state: {}
};

// Initialize modules
itemTracking.init(ctx);
queue.init(ctx);
roles.init(ctx);
twitchChat.init(ctx, { queue, itemTracking, roles });
tickets.init(ctx);
streamMonitor.init(ctx);
scheduleSync.init(ctx);
profiles.init(ctx);
giveaways.init(ctx);
adminCommands.init(ctx, roles.syncUserRoles);
gamePoll.init(ctx, { scheduleSync });
categorySetup.init(ctx, { queue, scheduleSync, gamePoll, roles });

webServer.init(ctx, {
    syncUserRoles: roles.syncUserRoles,
    syncBitsLeaderboard: roles.syncBitsLeaderboard
});
webServer.startServer();

backgroundTasks.init(ctx, {
    updateChannelStats: streamMonitor.updateChannelStats,
    monitorStreamStatus: streamMonitor.monitorStreamStatus,
    updateGamingVC: streamMonitor.updateGamingVC,
    processGiveaways: giveaways.processGiveaways,
    processQueueAFK: queue.processQueueAFK,
    cacheTwitchRoles: roles.cacheTwitchRoles,
    syncBitsLeaderboard: roles.syncBitsLeaderboard,
    autoSyncSchedule: scheduleSync.autoSyncSchedule,
    autoShareClips: streamMonitor.autoShareClips,
    autoSyncAllRoles: roles.autoSyncAllRoles,
    fetchBroadcasterProfile: twitchChat.fetchBroadcasterProfile,
    buildAutomessageEmbed: adminCommands.buildAutomessageEmbed,
    setupTwitchCategory: categorySetup.setupTwitchCategory
});

// Slash command definitions
const commands = [
    new SlashCommandBuilder().setName('link').setDescription('Get the link to connect your Twitch account to the bot.'),
    new SlashCommandBuilder().setName('sync-roles').setDescription('Update your server roles based on your Twitch status.'),
    new SlashCommandBuilder().setName('streaminfo').setDescription('Check the current live status and stats of the stream.'),
    new SlashCommandBuilder().setName('profile').setDescription('View a user\'s Frog Pond profile and stats.')
        .addUserOption(opt => opt.setName('user').setDescription('The user to look up (defaults to you)').setRequired(false))
        .addBooleanOption(opt => opt.setName('share').setDescription('Share this profile publicly in chat? (defaults to false)').setRequired(false)),
    new SlashCommandBuilder().setName('profile-color').setDescription('Customize your profile card color! (VIP/Subscriber Only)')
        .addStringOption(opt => opt.setName('hex').setDescription('Hex color code (e.g., #ff0000)').setRequired(true)),
    new SlashCommandBuilder().setName('leaderboard').setDescription('View the Frog Pond leaderboards.')
        .addStringOption(opt => opt.setName('category').setDescription('Category').setRequired(true).addChoices({ name: 'Twitch Messages', value: 'messages' }, { name: 'Discord Messages', value: 'discord_messages' }, { name: 'Emotes Spammed', value: 'emotes' }, { name: 'Giveaway Wins', value: 'wins' })),
    new SlashCommandBuilder().setName('ticket-add-user').setDescription('Ticket: Add a user to view and chat in the current ticket.')
        .addUserOption(opt => opt.setName('user').setDescription('The user to add').setRequired(true)),
    new SlashCommandBuilder().setName('ticket-close').setDescription('Ticket: Permanently close a ticket and save the transcript.')
        .addChannelOption(opt => opt.setName('channel').setDescription('Specific ticket channel to close').addChannelTypes(ChannelType.GuildText).setRequired(false)),

    new SlashCommandBuilder().setName('admin-add-stats').setDescription('Admin: Manually add bits or gift subs to a user.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addUserOption(opt => opt.setName('user').setDescription('The user to modify').setRequired(true))
        .addIntegerOption(opt => opt.setName('bits').setDescription('Amount of bits to add').setRequired(false))
        .addIntegerOption(opt => opt.setName('gifts').setDescription('Amount of gifted subs to add').setRequired(false)),
    new SlashCommandBuilder().setName('admin-recalc-giveaways').setDescription('Admin: Retroactively recalculate all user giveaway entries and wins.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('admin-link-user').setDescription('Admin: Manually link a user to a Twitch account.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addUserOption(opt => opt.setName('user').setDescription('The user').setRequired(true)).addStringOption(opt => opt.setName('twitch_name').setDescription('Exact Twitch username').setRequired(true)),
    new SlashCommandBuilder().setName('admin-sync-user').setDescription('Admin: Force sync roles for a specific user.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addUserOption(opt => opt.setName('user').setDescription('The user').setRequired(true)),
    new SlashCommandBuilder().setName('admin-chat-reconnect').setDescription('Admin: Force the bot to reconnect to Twitch Chat.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('admin-twitch-auth').setDescription('Admin: Get a private 1-click link to upgrade Twitch Broadcaster OAuth scopes.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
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
    new SlashCommandBuilder().setName('giveaway-reroll').setDescription('Mod/Admin: Reroll a specific giveaway.')
        .addStringOption(opt => opt.setName('message_id').setDescription('Target message ID').setRequired(true)).addIntegerOption(opt => opt.setName('amount').setDescription('Number of winners to reroll').setRequired(false)),
    new SlashCommandBuilder().setName('manual-twitch-role').setDescription('Admin: Override Twitch roles.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(sub => sub.setName('assign').setDescription('Assign a manual Twitch role override.').addUserOption(opt => opt.setName('user').setDescription('User').setRequired(true)).addStringOption(opt => opt.setName('role').setDescription('Role').setRequired(true).addChoices({ name: 'Follower', value: 'ROLE_FOLLOWER' }, { name: 'Subscriber', value: 'ROLE_SUBSCRIBER' }, { name: 'VIP', value: 'ROLE_VIP' }, { name: 'Moderator', value: 'ROLE_MODERATOR' }, { name: 'Twitch Regular', value: 'ROLE_TWITCH_REGULAR' })))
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
    new SlashCommandBuilder().setName('twitch-timer').setDescription('Admin: Manage Twitch chat rotation timers.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(sub => sub.setName('add-global').setDescription('Add a timer to global rotation.').addStringOption(opt => opt.setName('message').setDescription('Message').setRequired(true)))
        .addSubcommand(sub => sub.setName('add-independent').setDescription('Add an independent timer.').addStringOption(opt => opt.setName('message').setDescription('Message').setRequired(true)).addIntegerOption(opt => opt.setName('interval').setDescription('Interval in mins').setRequired(true)))
        .addSubcommand(sub => sub.setName('delete').setDescription('Delete a timer.').addStringOption(opt => opt.setName('type').setDescription('Timer type').setRequired(true).addChoices({ name: 'Global', value: 'global' }, { name: 'Independent', value: 'independent' })).addIntegerOption(opt => opt.setName('index').setDescription('List index (1-based)').setRequired(true)))
        .addSubcommand(sub => sub.setName('list').setDescription('List all Twitch timers.')),
    new SlashCommandBuilder().setName('tickets-active').setDescription('Staff: List all currently open support tickets and claim status.'),
    new SlashCommandBuilder().setName('giveaway-pause').setDescription('Mod/Admin: Pause an active giveaway.').addStringOption(opt => opt.setName('message_id').setDescription('Giveaway Message ID').setRequired(true)),
    new SlashCommandBuilder().setName('giveaway-resume').setDescription('Mod/Admin: Resume a paused giveaway and extend end time.').addStringOption(opt => opt.setName('message_id').setDescription('Giveaway Message ID').setRequired(true)),
    new SlashCommandBuilder().setName('queue-board').setDescription('Mod/Admin: Post and pin a live auto-updating Discord Queue Board.').addChannelOption(opt => opt.setName('channel').setDescription('Channel to post board in (defaults to current)').setRequired(false)).addChannelOption(opt => opt.setName('voice_channel').setDescription('Optional lobby Voice Channel for Ready-Check badges').setRequired(false)),
    new SlashCommandBuilder().setName('spawn-schedule-board').setDescription('Admin: Post and pin an auto-updating local-timezone schedule card.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator).addChannelOption(opt => opt.setName('channel').setDescription('Channel to post schedule card in (defaults to current)').setRequired(false)),
    new SlashCommandBuilder().setName('spawn-notif-menu').setDescription('Admin: Spawn an opt-in Notification Roles dropdown menu.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator).addChannelOption(opt => opt.setName('channel').setDescription('Channel to spawn menu in (defaults to current)').setRequired(false)).addRoleOption(opt => opt.setName('stream_role').setDescription('Stream live ping role').setRequired(false)).addRoleOption(opt => opt.setName('giveaway_role').setDescription('Giveaway ping role').setRequired(false)).addRoleOption(opt => opt.setName('extra_role').setDescription('Optional extra notification role').setRequired(false)),
    new SlashCommandBuilder().setName('setup-twitch-category').setDescription('Admin: Auto-link Queue Board, Schedule Board, Game Poll, Role Perks, and Queue VC.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator).addChannelOption(opt => opt.setName('category').setDescription('Category to scan (defaults to [ Twitch ])').addChannelTypes(ChannelType.GuildCategory).setRequired(false)),
    new SlashCommandBuilder().setName('spawn-role-perks').setDescription('Admin: Post or update the FrogBot v3.0 Role Perks embed.').setDefaultMemberPermissions(PermissionFlagsBits.Administrator).addChannelOption(opt => opt.setName('channel').setDescription('Channel to post in (defaults to current)').setRequired(false)),
    new SlashCommandBuilder().setName('spawn-game-poll').setDescription('Mod/Admin: Post a live 5-game community submission & voting poll.').addChannelOption(opt => opt.setName('channel').setDescription('Channel to post in (defaults to current)').setRequired(false)),
    new SlashCommandBuilder().setName('game-poll-apply').setDescription('Mod/Admin: Push the leading poll game to your Twitch stream title, category, and schedule.'),
    new SlashCommandBuilder().setName('game-poll-remove').setDescription('Mod/Admin: Remove one game slot (1-5) from the live game poll.').addIntegerOption(opt => opt.setName('slot').setDescription('Slot number (1 to 5)').setRequired(true).setMinValue(1).setMaxValue(5)),
    new SlashCommandBuilder().setName('game-poll-reset').setDescription('Mod/Admin: Clear all games and reset the live community game poll.')
].map(command => command.toJSON());

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

// Discord client lifecycle events
client.once('clientReady', async () => {
    console.log(`🤖 Logged in as ${client.user.tag}!`);
    await utils.logToDiscord('\n```ansi\n\u001b[1;32mBot Online: Modular architecture initialized and running.\u001b[0m\n```');
    try {
        await rest.put(Routes.applicationCommands(process.env.DISCORD_CLIENT_ID), { body: [] });
        await rest.put(
            Routes.applicationGuildCommands(process.env.DISCORD_CLIENT_ID, process.env.DISCORD_GUILD_ID),
            { body: commands }
        );
    } catch (error) {
        console.error('Error during command registration:', error);
    } finally {
        backgroundTasks.runBackgroundTasks();
    }
});

// Dispatch interactions across feature modules
client.on('interactionCreate', async interaction => {
    try {
        if (interaction.isChatInputCommand()) {
            if (await tickets.handleSlashCommand(interaction)) return;
            if (await roles.handleSlashCommand(interaction)) return;
            if (await streamMonitor.handleSlashCommand(interaction)) return;
            if (await profiles.handleSlashCommand(interaction)) return;
            if (await giveaways.handleSlashCommand(interaction)) return;
            if (await scheduleSync.handleSlashCommand(interaction)) return;
            if (await gamePoll.handleSlashCommand(interaction)) return;
            if (await categorySetup.handleSlashCommand(interaction)) return;
            if (await queue.handleDiscordInteraction(interaction)) return;
            if (await adminCommands.handleSlashCommand(interaction)) return;
        } else if (interaction.isButton()) {
            if (await tickets.handleButton(interaction)) return;
            if (await roles.handleButton(interaction)) return;
            if (await giveaways.handleButton(interaction)) return;
            if (await gamePoll.handleButton(interaction)) return;
            if (await categorySetup.handleButton(interaction)) return;
            if (await queue.handleDiscordInteraction(interaction)) return;
            if (await adminCommands.handleButton(interaction)) return;
        } else if (interaction.isStringSelectMenu() || interaction.isChannelSelectMenu() || interaction.isRoleSelectMenu()) {
            if (await roles.handleSelectMenu(interaction)) return;
            if (await giveaways.handleSelectMenu(interaction)) return;
            if (await adminCommands.handleSelectMenu(interaction)) return;
            if (await tickets.handleSelectMenu(interaction)) return;
        } else if (interaction.isModalSubmit()) {
            if (await tickets.handleModal(interaction)) return;
            if (await giveaways.handleModal(interaction)) return;
            if (await gamePoll.handleModal(interaction)) return;
            if (await queue.handleDiscordInteraction(interaction)) return;
            if (await adminCommands.handleModal(interaction)) return;
        }
    } catch (err) {
        console.error('Interaction dispatch error:', err);
        const replyPayload = { content: '❌ An error occurred while executing this command.', flags: MessageFlags.Ephemeral };
        if (interaction.deferred && !interaction.replied) {
            await interaction.editReply(replyPayload).catch(() => {});
        } else if (interaction.replied) {
            await interaction.followUp(replyPayload).catch(() => {});
        } else {
            await interaction.reply(replyPayload).catch(() => {});
        }
    }
});

let discordMsgSaveTimer = null;
function scheduleProfileSave() {
    if (discordMsgSaveTimer) return;
    discordMsgSaveTimer = setTimeout(() => {
        discordMsgSaveTimer = null;
        db.userProfiles.save();
    }, 5000);
}

// Discord message event for mock Twitch commands, Discord message counting, and auto-responses
client.on('messageCreate', async message => {
    if (message.author.bot) return;

    if (process.env.CHANNEL_TWITCH_LOGS && message.channel.id === process.env.CHANNEL_TWITCH_LOGS && message.content.startsWith('!')) {
        if (ctx.state.twitchChatClient && ctx.state.cachedBroadcasterProfile?.login) {
            const isDiscordMod = message.member && (
                message.member.permissions.has(PermissionFlagsBits.Administrator) ||
                constants.IMMUNE_MOD_ROLES.some(r => message.member.roles.cache.has(r)) ||
                message.member.roles.cache.some(r => r.name.toLowerCase().includes('frogerator') || r.name.toLowerCase().includes('admin'))
            );
            const mappedTwitchId = db.userMappings.data[message.author.id];
            const mappedName = (db.twitchNames.data[message.author.id] || message.author.username).replace(/\s+/g, '').toLowerCase();
            const pseudoTags = {
                username: mappedName,
                login: mappedName,
                'user-id': mappedTwitchId || null,
                badges: isDiscordMod ? { broadcaster: '1' } : {},
                _mockDiscord: true
            };
            ctx.state.twitchChatClient.emit('message', `#${ctx.state.cachedBroadcasterProfile.login}`, pseudoTags, message.content, false);
        }
        return;
    }

    if (message.guild) {
        if (!db.userProfiles.data[message.author.id]) {
            db.userProfiles.data[message.author.id] = { giveawaysEntered: 0, giveawaysWon: 0, discordMessages: 0 };
        }
        db.userProfiles.data[message.author.id].discordMessages = (db.userProfiles.data[message.author.id].discordMessages || 0) + 1;
        scheduleProfileSave();
    }

    utils.processCrossPlatformAutoResponses(message.content, message.author.id, false, reply => {
        message.reply(reply).catch(() => {});
    });
});

// Discord member update event for nickname synchronization
client.on('guildMemberUpdate', async (oldMember, newMember) => {
    await roles.handleGuildMemberUpdate(oldMember, newMember);
});

// Discord Scheduled Events listeners to keep the pinned Schedule Board live-synced
client.on('guildScheduledEventCreate', () => scheduleSync.scheduleBoardRefresh());
client.on('guildScheduledEventUpdate', () => scheduleSync.scheduleBoardRefresh());
client.on('guildScheduledEventDelete', () => scheduleSync.scheduleBoardRefresh());

let isShuttingDown = false;
async function handleShutdown() {
    if (isShuttingDown) return;
    isShuttingDown = true;

    if (discordMsgSaveTimer) {
        clearTimeout(discordMsgSaveTimer);
        discordMsgSaveTimer = null;
        try { db.userProfiles.save(); } catch (e) { console.error('Shutdown profile save failed:', e.message); }
    }
    try { twitchChat.flushChatStats(); } catch (e) { console.error('Shutdown chatStats save failed:', e.message); }

    if (ctx.state.twitchChatClient && typeof ctx.state.twitchChatClient.disconnect === 'function') {
        try {
            await Promise.race([
                ctx.state.twitchChatClient.disconnect(),
                new Promise(resolve => setTimeout(resolve, 2000).unref())
            ]);
        } catch (e) { console.error('Shutdown Twitch disconnect failed:', e.message); }
    }

    try { client.destroy(); } catch (e) { console.error('Shutdown Discord destroy failed:', e.message); }
    process.exit(0);
}

process.on('SIGINT', handleShutdown);
process.on('SIGTERM', handleShutdown);

// Login
client.login(process.env.DISCORD_TOKEN);
