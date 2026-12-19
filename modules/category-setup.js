'use strict';
const {
    ChannelType,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    PermissionFlagsBits,
    MessageFlags
} = require('discord.js');
const db        = require('../lib/db');
const constants = require('../lib/constants');
const utils     = require('../lib/utils');

let ctx; // { client, state }
let deps = {}; // { queue, scheduleSync, gamePoll, roles }

function init(_ctx, _deps = {}) {
    ctx = _ctx;
    deps = _deps;
}

function buildRolePerksPayload() {
    const profile = ctx?.state?.cachedBroadcasterProfile || {};
    const displayName = profile.displayName || profile.login || 'Pyranpu';
    const streamUrl = profile.login ? `https://twitch.tv/${profile.login}` : undefined;

    const embed = new EmbedBuilder()
        .setColor('#a8d64d')
        .setAuthor({ name: `${displayName} • Twitch Role Perks (v3.0)`, iconURL: profile.avatarUrl || undefined, url: streamUrl })
        .setTitle('🐸 Frog Pond Role Perks & Bot Features')
        .setDescription(
            'Connect your Twitch account once with `/link` to automatically sync your roles, unlock priority perks, and join linked-account giveaways. ' +
            'Linking is 1-to-1 verified to keep giveaways and queues fair.'
        )
        .addFields(
            {
                name: '🌱 Follower Perks',
                value: '> • Synced **Twitch Follower** Discord role\n> • **2x** Priority Queue / Lobby draw weight\n> • Eligible for Linked-Twitch & Follower giveaways'
            },
            {
                name: '⭐ Subscriber & Founder Perks',
                value: '> • Synced **Twitch Subscriber** Discord role\n> • **3x** Priority Queue / Lobby draw weight\n> • Custom `/profile-color` hex accent on your `/profile` card\n> • Bonus giveaway ticket multipliers'
            },
            {
                name: '💎 VIP & Moderator Perks',
                value: '> • Synced **VIP / Mod** Discord role\n> • **4x** Priority Queue / Lobby draw weight\n> • Custom `/profile-color` hex accent on your `/profile` card'
            },
            {
                name: '🚀 Donators & SkipPass Holders',
                value: '> • **Guaranteed Front-of-Line** queue & lobby priority (`!usepass` for SkipPass, or automatic 30-min Donator Boost from Bits / Gift Subs)\n> • **AFK Sweep Immunity** so you never lose your spot'
            },
            {
                name: '✨ New in FrogBot v3.0',
                value: [
                    '> • **🔒 Anti-Alt Giveaways & Private Odds:** Linked Twitch accounts auto-qualify for locked giveaways and can check `📊 My Odds` privately.',
                    '> • **🎮 Live Queue Board & Voice Ready-Check:** Watch your spot live in `#twitch-queue` with `🎙️ In Voice` lobby badges and Discord DM alerts when drawn.',
                    '> • **📅 Local-Time Schedule & Game Poll:** View Twitch + Discord events in your local timezone in `#twitch-schedule`, and submit/vote on up to 5 games for Variety Streams.',
                    '> • **🔔 Self-Serve Ping Roles:** Toggle stream and giveaway pings anytime in `#twitch-roles`.'
                ].join('\n')
            }
        )
        .setFooter({ text: 'Use /link to connect Twitch • Click Sync My Roles below anytime' })
        .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('btn_roleperks_sync')
            .setLabel('Sync My Roles')
            .setEmoji('🔄')
            .setStyle(ButtonStyle.Success),
        ...(streamUrl ? [
            new ButtonBuilder()
                .setLabel('Watch on Twitch')
                .setEmoji('📺')
                .setStyle(ButtonStyle.Link)
                .setURL(streamUrl)
        ] : [])
    );

    return { embeds: [embed], components: [row] };
}

async function ensurePinnedBoard({ channel, savedChannelId, savedMessageId, matchTitleFragment, buildPayload, pin = true }) {
    let msg = null;
    if (savedChannelId === channel.id && savedMessageId) {
        msg = await channel.messages.fetch(savedMessageId).catch(() => null);
    }
    if (!msg && typeof channel.messages?.fetch === 'function') {
        const recent = await channel.messages.fetch({ limit: 20 }).catch(() => null);
        if (recent) {
            const values = typeof recent.values === 'function' ? [...recent.values()] : [];
            msg = values.find(m =>
                m.author?.id === ctx.client.user?.id &&
                Array.isArray(m.embeds) &&
                m.embeds.some(e => String(e.title || '').includes(matchTitleFragment) || String(e.author?.name || '').includes(matchTitleFragment))
            ) || null;
        }
    }

    const payload = await buildPayload();
    if (msg) {
        await msg.edit(payload).catch(() => {});
        return { action: 'updated', channelId: channel.id, messageId: msg.id };
    }

    const sent = await channel.send(payload);
    if (pin) await sent.pin().catch(() => {});
    return { action: 'created', channelId: channel.id, messageId: sent.id };
}

async function setupTwitchCategory(categoryId = constants.TWITCH_CATEGORY_ID) {
    const summary = {
        categoryId,
        queueBoard: null,
        scheduleBoard: null,
        gamePoll: null,
        rolePerks: null,
        queueVc: null,
        errors: []
    };
    if (!ctx?.client || !process.env.DISCORD_GUILD_ID || !categoryId) return summary;

    const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID).catch(() => null);
    if (!guild) {
        summary.errors.push('Could not fetch Discord guild.');
        return summary;
    }

    const allChannels = await guild.channels.fetch().catch(() => null);
    if (!allChannels) {
        summary.errors.push('Could not fetch guild channels.');
        return summary;
    }

    const children = [...allChannels.values()].filter(c => c && c.parentId === categoryId);
    const isText = c => c.type === ChannelType.GuildText || c.type === 0;

    // 1. Auto-link / refresh #twitch-queue
    const queueCh = children.find(c => isText(c) && /queue/i.test(c.name || ''));
    if (queueCh && deps.queue?.buildQueueBoardEmbed) {
        try {
            const res = await ensurePinnedBoard({
                channel: queueCh,
                savedChannelId: db.queue.data.boardChannelId,
                savedMessageId: db.queue.data.boardMessageId,
                matchTitleFragment: 'Live Viewer Queue',
                buildPayload: async () => ({ embeds: [await deps.queue.buildQueueBoardEmbed(guild)] })
            });
            db.queue.data.boardChannelId = res.channelId;
            db.queue.data.boardMessageId = res.messageId;
            db.queue.save();
            summary.queueBoard = res;
        } catch (e) {
            summary.errors.push(`Queue board (${queueCh.name}): ${e.message || e}`);
        }
    }

    // 2. Auto-link / refresh #twitch-schedule (Schedule Board + Community Game Poll)
    const schedCh = children.find(c => isText(c) && /schedule/i.test(c.name || ''));
    if (schedCh && (deps.scheduleSync?.buildScheduleBoardPayload || deps.scheduleSync?.buildScheduleBoardEmbed)) {
        try {
            const eventsMap = guild.scheduledEvents?.fetch ? await guild.scheduledEvents.fetch().catch(() => null) : null;
            const discordEvents = eventsMap ? [...eventsMap.values()] : [];
            const res = await ensurePinnedBoard({
                channel: schedCh,
                savedChannelId: db.scheduleConfig.data.boardChannelId,
                savedMessageId: db.scheduleConfig.data.boardMessageId,
                matchTitleFragment: 'Schedule',
                buildPayload: async () => deps.scheduleSync.buildScheduleBoardPayload
                    ? deps.scheduleSync.buildScheduleBoardPayload(ctx.state.lastScheduleSegments || [], discordEvents)
                    : { embeds: [deps.scheduleSync.buildScheduleBoardEmbed(ctx.state.lastScheduleSegments || [], discordEvents)] }
            });
            db.scheduleConfig.data.boardChannelId = res.channelId;
            db.scheduleConfig.data.boardMessageId = res.messageId;
            db.scheduleConfig.save();
            summary.scheduleBoard = res;
        } catch (e) {
            summary.errors.push(`Schedule board (${schedCh.name}): ${e.message || e}`);
        }

        if (deps.gamePoll?.buildGamePollPayload) {
            try {
                const pollRes = await ensurePinnedBoard({
                    channel: schedCh,
                    savedChannelId: db.gamePoll.data.channelId,
                    savedMessageId: db.gamePoll.data.messageId,
                    matchTitleFragment: 'Community Game Poll',
                    buildPayload: async () => deps.gamePoll.buildGamePollPayload(),
                    pin: false
                });
                db.gamePoll.data.channelId = pollRes.channelId;
                db.gamePoll.data.messageId = pollRes.messageId;
                db.gamePoll.save();
                summary.gamePoll = pollRes;
            } catch (e) {
                summary.errors.push(`Game poll (${schedCh.name}): ${e.message || e}`);
            }
        }
    }

    // 3. Auto-link / refresh #twitch-role-perks
    const perksCh = children.find(c => isText(c) && /role[-_ ]?perks/i.test(c.name || ''));
    if (perksCh) {
        try {
            const res = await ensurePinnedBoard({
                channel: perksCh,
                savedChannelId: db.scheduleConfig.data.rolePerksChannelId,
                savedMessageId: db.scheduleConfig.data.rolePerksMessageId,
                matchTitleFragment: 'Role Perks',
                buildPayload: async () => buildRolePerksPayload(),
                pin: false
            });
            db.scheduleConfig.data.rolePerksChannelId = res.channelId;
            db.scheduleConfig.data.rolePerksMessageId = res.messageId;
            db.scheduleConfig.save();
            summary.rolePerks = res;
        } catch (e) {
            summary.errors.push(`Role perks (${perksCh.name}): ${e.message || e}`);
        }
    }

    // 4. Immediately sync repurposed Queue Status VC counter (1567703574518038650)
    if (deps.queue?.updateQueueStatusVC) {
        try {
            const renamed = await deps.queue.updateQueueStatusVC();
            summary.queueVc = {
                channelId: constants.QUEUE_STATUS_VC_ID,
                name: deps.queue.getQueueStatusVCName(),
                renamed: Boolean(renamed)
            };
        } catch (e) {
            summary.errors.push(`Queue Status VC: ${e.message || e}`);
        }
    }

    return summary;
}

async function handleButton(interaction) {
    if (!interaction.isButton() || interaction.customId !== 'btn_roleperks_sync') return false;
    if (!db.userMappings.data[interaction.user.id]) {
        await interaction.reply({ content: '🔗 Your Twitch account is not linked yet! Run `/link` first to connect your Twitch account and unlock role perks.', flags: MessageFlags.Ephemeral });
        return true;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!deps.roles?.syncUserRoles) {
        await interaction.editReply('⚠️ Role sync is currently unavailable. Please try `/sync-roles`.');
        return true;
    }
    const result = await deps.roles.syncUserRoles(interaction.user.id, interaction.guild);
    if (!result?.success) {
        await interaction.editReply(`❌ Role sync failed: ${result?.reason || 'Unknown error'}`);
        return true;
    }
    const badges = [];
    if (result.status?.isFollower) badges.push('Follower');
    if (result.status?.isSub) badges.push('Subscriber');
    if (result.status?.isVip) badges.push('VIP');
    if (result.status?.isMod) badges.push('Mod');
    const summary = badges.length > 0 ? badges.join(', ') : 'Linked Viewer';
    await interaction.editReply(`✅ **Roles Synced!** Linked Twitch: **${result.status?.twitchName || 'Verified'}** (${summary}).`);
    return true;
}

async function handleSlashCommand(interaction) {
    if (interaction.commandName === 'spawn-role-perks') {
        if (!interaction.member?.permissions?.has(PermissionFlagsBits.Administrator)) {
            await interaction.reply({ content: '❌ You must be an Administrator to run this command.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const targetChannel = interaction.options?.getChannel?.('channel') || interaction.channel;
        const res = await ensurePinnedBoard({
            channel: targetChannel,
            savedChannelId: db.scheduleConfig.data.rolePerksChannelId,
            savedMessageId: db.scheduleConfig.data.rolePerksMessageId,
            matchTitleFragment: 'Role Perks',
            buildPayload: async () => buildRolePerksPayload(),
            pin: false
        });
        db.scheduleConfig.data.rolePerksChannelId = res.channelId;
        db.scheduleConfig.data.rolePerksMessageId = res.messageId;
        db.scheduleConfig.save();
        await interaction.reply({ content: `✅ Role Perks embed ${res.action} in <#${targetChannel.id}>!`, flags: MessageFlags.Ephemeral });
        return true;
    }

    if (interaction.commandName !== 'setup-twitch-category') return false;
    if (!interaction.member?.permissions?.has(PermissionFlagsBits.Administrator)) {
        await interaction.reply({ content: '❌ You must be an Administrator to run this command.', flags: MessageFlags.Ephemeral });
        return true;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const chosenCat = interaction.options?.getChannel?.('category');
    const targetCatId = chosenCat?.id || constants.TWITCH_CATEGORY_ID;

    if (deps.scheduleSync?.autoSyncSchedule) {
        await deps.scheduleSync.autoSyncSchedule(interaction).catch(() => {});
    }
    const res = await setupTwitchCategory(targetCatId);

    const lines = [`✅ **Twitch Category Self-Setup Complete** (<#${targetCatId}>)`];
    lines.push(res.queueBoard
        ? `• **Queue Board:** ${res.queueBoard.action} in <#${res.queueBoard.channelId}>`
        : '• **Queue Board:** No `#*queue*` text channel found in category.');
    lines.push(res.scheduleBoard
        ? `• **Schedule Board:** ${res.scheduleBoard.action} in <#${res.scheduleBoard.channelId}>`
        : '• **Schedule Board:** No `#*schedule*` text channel found in category.');
    lines.push(res.gamePoll
        ? `• **Community Game Poll:** ${res.gamePoll.action} in <#${res.gamePoll.channelId}>`
        : '• **Community Game Poll:** No `#*schedule*` text channel found in category.');
    lines.push(res.rolePerks
        ? `• **Role Perks:** ${res.rolePerks.action} in <#${res.rolePerks.channelId}>`
        : '• **Role Perks:** No `#*role-perks*` text channel found in category.');
    lines.push(res.queueVc
        ? `• **Queue Status VC:** <#${res.queueVc.channelId}> -> \`${res.queueVc.name}\``
        : '• **Queue Status VC:** Not configured.');
    if (res.errors.length > 0) {
        lines.push(`\n⚠️ **Issues:**\n${res.errors.map(e => `- ${e}`).join('\n')}`);
    }

    await utils.logToDiscord(`⚙️ **Twitch Category Self-Setup:** Run by <@${interaction.user.id}> on <#${targetCatId}>.`);
    await interaction.editReply(lines.join('\n'));
    return true;
}

module.exports = {
    init,
    buildRolePerksPayload,
    setupTwitchCategory,
    handleButton,
    handleSlashCommand
};
