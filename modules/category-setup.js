'use strict';
const { ChannelType, PermissionFlagsBits, MessageFlags } = require('discord.js');
const db        = require('../lib/db');
const constants = require('../lib/constants');
const utils     = require('../lib/utils');

let ctx; // { client, state }
let deps = {}; // { queue, scheduleSync }

function init(_ctx, _deps = {}) {
    ctx = _ctx;
    deps = _deps;
}

async function ensurePinnedBoard({ channel, savedChannelId, savedMessageId, matchTitleFragment, buildPayload }) {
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
    await sent.pin().catch(() => {});
    return { action: 'created', channelId: channel.id, messageId: sent.id };
}

async function setupTwitchCategory(categoryId = constants.TWITCH_CATEGORY_ID) {
    const summary = {
        categoryId,
        queueBoard: null,
        scheduleBoard: null,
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

    // 2. Auto-link / refresh #twitch-schedule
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
    }

    // 3. Immediately sync repurposed Queue Status VC counter (1567703574518038650)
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

async function handleSlashCommand(interaction) {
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
    setupTwitchCategory,
    handleSlashCommand
};
