'use strict';
const { MessageFlags } = require('discord.js');
const db    = require('../lib/db');
const api   = require('../lib/twitch-api');
const utils = require('../lib/utils');

let ctx; // { client, state }

function init(_ctx) {
    ctx = _ctx;
    ctx.state.isAutoSyncEnabled = db.scheduleConfig.data.autoSyncEnabled !== false;
    ctx.state.updateScheduleBoard = updateScheduleBoard;
}

async function autoSyncSchedule(interaction = null, manualWipeCount = 0) {
    if (!ctx.state.isAutoSyncEnabled && !interaction && manualWipeCount === 0) {
        return { success: true, added: 0, updated: 0, deleted: 0 };
    }

    try {
        const schedRes = await api.helixGet('schedule', {
            broadcaster_id: process.env.TWITCH_BROADCASTER_ID,
            first: 20
        });
        const segments = schedRes.data?.data?.segments || [];
        const vacation = schedRes.data?.data?.vacation || null;
        const vacStart = vacation?.start_time ? new Date(vacation.start_time).getTime() : null;
        const vacEnd   = vacation?.end_time ? new Date(vacation.end_time).getTime() : null;
        const isDuringVacation = (ts) => vacStart !== null && vacEnd !== null && ts >= vacStart && ts <= vacEnd;

        const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID);
        const existingEvents = await guild.scheduledEvents.fetch();
        const broadcasterLogin = ctx.state.cachedBroadcasterProfile?.login || 'streamer';
        const targetLocation = `https://twitch.tv/${broadcasterLogin}`;
        let addedCount = 0; let updatedCount = 0; let deletedCount = manualWipeCount;
        const validTwitchSegments = [];

        for (const segment of segments) {
            const startTime = new Date(segment.start_time);
            if (segment.canceled_until || segment.is_canceled || isDuringVacation(startTime.getTime())) continue;
            const daysAway = (startTime.getTime() - Date.now()) / (1000 * 60 * 60 * 24);
            if (daysAway < -1 || (segment.is_recurring && daysAway > 7) || (!segment.is_recurring && daysAway > 20)) continue;
            if (validTwitchSegments.some(s => Math.abs(s.startTime.getTime() - startTime.getTime()) < 15 * 60 * 1000)) continue;
            validTwitchSegments.push({
                name: (segment.title || 'Twitch Stream').substring(0, 100),
                startTime: startTime,
                endTime: segment.end_time ? new Date(segment.end_time) : new Date(startTime.getTime() + 2 * 60 * 60 * 1000),
                category: segment.category ? segment.category.name : 'Just Chatting',
                matchedDiscordEvent: null
            });
        }

        for (const event of existingEvents.values()) {
            if (event.entityMetadata?.location?.includes(targetLocation) && (event.status === 1 || event.status === 2)) {
                const matchingSegment = validTwitchSegments.find(s => Math.abs(event.scheduledStartTimestamp - s.startTime.getTime()) < 15 * 60 * 1000);
                if (matchingSegment) {
                    if (!matchingSegment.matchedDiscordEvent) {
                        matchingSegment.matchedDiscordEvent = event;
                        if (event.status === 1) {
                            let safeEndTime = matchingSegment.endTime;
                            if (safeEndTime.getTime() <= matchingSegment.startTime.getTime() + 60000) {
                                safeEndTime = new Date(matchingSegment.startTime.getTime() + 2 * 60 * 60 * 1000);
                            }
                            const expectedDescription = `Category: ${matchingSegment.category}\n\n*Synced automatically from Twitch schedule.*`;
                            const updates = {};
                            if (event.name !== matchingSegment.name) updates.name = matchingSegment.name;
                            if ((!event.description || event.description.startsWith('Category:')) && event.description !== expectedDescription) {
                                updates.description = expectedDescription;
                            }
                            if (Math.abs((event.scheduledEndTimestamp || 0) - safeEndTime.getTime()) > 60 * 1000) {
                                updates.scheduledEndTime = safeEndTime;
                            }
                            if (Object.keys(updates).length > 0) {
                                try {
                                    await event.edit(updates);
                                    updatedCount++;
                                } catch (e) {
                                    console.error('Schedule edit event error:', e.message || e);
                                }
                            }
                        }
                    } else if (event.creatorId === ctx.client.user.id && event.status === 1) {
                        try {
                            await event.delete();
                            deletedCount++;
                        } catch (e) {
                            console.error('Schedule delete duplicate event error:', e.message || e);
                        }
                    }
                } else {
                    const canceledMatch = segments.find(s => (s.canceled_until || s.is_canceled) && Math.abs(event.scheduledStartTimestamp - new Date(s.start_time).getTime()) < 15 * 60 * 1000);
                    const eventDaysAway = (event.scheduledStartTimestamp - Date.now()) / (1000 * 60 * 60 * 24);
                    const isStaleSyncedEvent = segments.length > 0
                        && Boolean(event.description?.includes('*Synced automatically from Twitch schedule.*'))
                        && eventDaysAway >= 0
                        && eventDaysAway <= 20;
                    if ((canceledMatch || isDuringVacation(event.scheduledStartTimestamp) || isStaleSyncedEvent) && event.creatorId === ctx.client.user.id && event.status === 1) {
                        try {
                            await event.delete();
                            deletedCount++;
                        } catch (e) {
                            console.error('Schedule delete canceled event error:', e.message || e);
                        }
                    }
                }
            }
        }

        for (const segment of validTwitchSegments) {
            if (!segment.matchedDiscordEvent) {
                if (segment.startTime.getTime() <= Date.now() + 60000) continue;
                let safeEndTime = segment.endTime;
                if (safeEndTime.getTime() <= segment.startTime.getTime() + 60000) {
                    safeEndTime = new Date(segment.startTime.getTime() + 2 * 60 * 60 * 1000);
                }
                try {
                    await guild.scheduledEvents.create({
                        name: segment.name,
                        scheduledStartTime: segment.startTime,
                        scheduledEndTime: safeEndTime,
                        privacyLevel: 2,
                        entityType: 3,
                        entityMetadata: { location: targetLocation },
                        description: `Category: ${segment.category}\n\n*Synced automatically from Twitch schedule.*`
                    });
                    addedCount++;
                } catch (e) {
                    console.error('Schedule create event error:', e.message || e);
                }
            }
        }
        ctx.state.lastScheduleSegments = validTwitchSegments;
        await updateScheduleBoard(validTwitchSegments);
        return { success: true, added: addedCount, updated: updatedCount, deleted: deletedCount };
    } catch (error) {
        return { success: false, reason: utils.explainTwitchError(error) };
    }
}

let scheduleBoardTimer = null;

function scheduleBoardRefresh(debounceMs = 1500) {
    if (!db.scheduleConfig.data.boardChannelId || !db.scheduleConfig.data.boardMessageId || !ctx?.client) return;
    if (scheduleBoardTimer) clearTimeout(scheduleBoardTimer);
    scheduleBoardTimer = setTimeout(() => {
        scheduleBoardTimer = null;
        updateScheduleBoard().catch(() => {});
    }, debounceMs);
    if (typeof scheduleBoardTimer.unref === 'function') scheduleBoardTimer.unref();
}

function mergeScheduleAndDiscordEvents(twitchSegments = [], discordEvents = []) {
    const cutoff = Date.now() - 15 * 60 * 1000;
    const merged = (twitchSegments || [])
        .filter(s => s?.startTime && s.startTime.getTime() > cutoff)
        .map(s => ({
            name: s.name || 'Twitch Stream',
            startTime: s.startTime,
            category: s.category || 'Just Chatting',
            source: 'twitch',
            isActive: false
        }));

    for (const ev of (discordEvents || [])) {
        if (!ev || (ev.status !== 1 && ev.status !== 2)) continue;
        const startTs = ev.scheduledStartTimestamp || (ev.scheduledStartAt ? ev.scheduledStartAt.getTime() : null);
        if (!startTs || (ev.status === 1 && startTs <= cutoff)) continue;

        const desc = String(ev.description || '');
        const loc = String(ev.entityMetadata?.location || '');
        const isBotSyncedTwitch = desc.includes('*Synced automatically from Twitch schedule.*') || desc.includes('*Synced automatically from live Twitch stream.*');
        const matchesTwitchSegment = merged.some(m => Math.abs(m.startTime.getTime() - startTs) < 15 * 60 * 1000 && (loc.includes('twitch.tv') || isBotSyncedTwitch));
        if (matchesTwitchSegment || isBotSyncedTwitch) continue;

        const label = loc && !loc.startsWith('http') ? loc : 'Discord Event';
        merged.push({
            name: ev.name || 'Community Event',
            startTime: new Date(startTs),
            category: label,
            source: 'discord',
            isActive: ev.status === 2
        });
    }

    merged.sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
    return merged;
}

function buildScheduleBoardEmbed(segments = [], discordEvents = []) {
    const { EmbedBuilder } = require('discord.js');
    const isLive = Boolean(ctx?.state?.isStreamLive);
    const profile = ctx?.state?.cachedBroadcasterProfile || {};
    const login = profile.login || 'streamer';
    const displayName = profile.displayName || login;
    const streamUrl = `https://twitch.tv/${login}`;
    const lastLiveAt = db.scheduleConfig.data.lastLiveAt;
    const upcoming = mergeScheduleAndDiscordEvents(segments, discordEvents).slice(0, 7);

    const statusLine = isLive
        ? 'Currently streaming live on Twitch! Click the button below to jump in.'
        : lastLiveAt
            ? `Currently offline • Last live <t:${Math.floor(lastLiveAt / 1000)}:R>`
            : 'Currently offline • Upcoming streams and community events below.';

    const embed = new EmbedBuilder()
        .setColor(isLive ? '#a8d64d' : '#4e8d7c')
        .setAuthor({ name: `${displayName} • Schedule`, iconURL: profile.avatarUrl || undefined, url: streamUrl })
        .setTitle(isLive ? '🔴 LIVE NOW on Twitch' : '📅 Upcoming Streams & Events')
        .setURL(streamUrl)
        .setFooter({ text: 'Twitch Schedule + Discord Events • Times shown in your local timezone' })
        .setTimestamp();

    if (upcoming.length === 0) {
        embed.setDescription(`${statusLine}\n\n*No upcoming Twitch streams or Discord events scheduled yet.*`);
        return embed;
    }

    const formattedBlocks = upcoming.map(s => {
        const unix = Math.floor(s.startTime.getTime() / 1000);
        const icon = s.isActive ? '🔴' : (s.source === 'discord' ? '🎉' : '🐸');
        const catIcon = s.source === 'discord' ? '📍' : '🎮';
        const activeBadge = s.isActive ? ' • **LIVE**' : '';
        const cleanTitle = String(s.name || 'Scheduled Stream').trim();
        return `${icon} **${cleanTitle}**${activeBadge}\n> 🗓️ <t:${unix}:F> (<t:${unix}:R>)\n> ${catIcon} ${s.category}`;
    });

    embed.setDescription(`${statusLine}\n\n${formattedBlocks.join('\n\n')}`);
    return embed;
}

function buildScheduleBoardPayload(segments = [], discordEvents = []) {
    const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
    const isLive = Boolean(ctx?.state?.isStreamLive);
    const login = ctx?.state?.cachedBroadcasterProfile?.login || 'streamer';
    const streamUrl = `https://twitch.tv/${login}`;
    const embed = buildScheduleBoardEmbed(segments, discordEvents);
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setLabel(isLive ? 'Watch Live on Twitch' : 'Visit Twitch Channel')
            .setEmoji('📺')
            .setStyle(ButtonStyle.Link)
            .setURL(streamUrl)
    );
    return { embeds: [embed], components: [row] };
}

async function fetchGuildScheduledEventsSafe() {
    if (!ctx?.client?.guilds?.fetch || !process.env.DISCORD_GUILD_ID) return [];
    try {
        const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID).catch(() => null);
        if (!guild?.scheduledEvents?.fetch) return [];
        const events = await guild.scheduledEvents.fetch();
        return [...events.values()];
    } catch (_) {
        return [];
    }
}

async function updateScheduleBoard(segments = null) {
    const channelId = db.scheduleConfig.data.boardChannelId;
    const messageId = db.scheduleConfig.data.boardMessageId;
    if (!channelId || !messageId || !ctx?.client) return false;
    try {
        const ch = await ctx.client.channels.fetch(channelId).catch(() => null);
        if (!ch) return false;
        const msg = await ch.messages.fetch(messageId).catch(() => null);
        if (!msg) return false;
        const cachedSegments = segments || ctx.state.lastScheduleSegments || [];
        const discordEvents = await fetchGuildScheduledEventsSafe();
        const payload = buildScheduleBoardPayload(cachedSegments, discordEvents);
        await msg.edit(payload).catch(() => {});
        return true;
    } catch (_) {
        return false;
    }
}

async function handleSlashCommand(interaction) {
    if (interaction.commandName === 'sync-auto-toggle') {
        const enabled = interaction.options.getBoolean('enabled');
        db.scheduleConfig.data.autoSyncEnabled = enabled;
        db.scheduleConfig.save();
        ctx.state.isAutoSyncEnabled = enabled;
        await utils.logToDiscord(`⚙️ **Settings Changed:** <@${interaction.user.id}> turned Schedule Auto-Sync **${enabled ? 'ON' : 'OFF'}**.`);
        return interaction.reply({ content: `✅ Background Schedule Auto-Sync is now **${enabled ? 'ON' : 'OFF'}**.`, flags: MessageFlags.Ephemeral });
    }

    if (interaction.commandName === 'spawn-schedule-board') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const targetChannel = interaction.options.getChannel('channel') || interaction.channel;
        const res = await autoSyncSchedule(interaction);
        const discordEvents = await fetchGuildScheduledEventsSafe();
        const payload = buildScheduleBoardPayload(ctx.state.lastScheduleSegments || [], discordEvents);
        const msg = await targetChannel.send(payload);
        await msg.pin().catch(() => {});
        db.scheduleConfig.data.boardChannelId = targetChannel.id;
        db.scheduleConfig.data.boardMessageId = msg.id;
        db.scheduleConfig.save();
        await interaction.editReply(`✅ Pinned auto-updating Schedule Board in <#${targetChannel.id}>${res.success ? ' and synced latest Twitch schedule + Discord events' : ''}!`);
        return true;
    }

    if (interaction.commandName === 'sync-schedule') {
        await interaction.deferReply();
        const res = await autoSyncSchedule(interaction);
        if (res.success) {
            await interaction.editReply(`✅ Successfully synced! Scheduled ${res.added}, updated ${res.updated}, and deleted ${res.deleted} events.`);
        } else {
            await interaction.editReply(`❌ Failed to pull the Twitch schedule.\n**Reason:** ${res.reason}`);
        }
        return true;
    }

    if (interaction.commandName === 'sync-full-schedule') {
        await interaction.deferReply();
        try {
            const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID);
            const existingEvents = await guild.scheduledEvents.fetch();
            let deletedCount = 0;
            for (const event of existingEvents.values()) {
                if (event.creatorId === ctx.client.user.id && event.status === 1) {
                    try {
                        await event.delete();
                        deletedCount++;
                    } catch (e) {
                        console.error('Full sync delete event error:', e.message || e);
                    }
                }
            }
            await utils.logToDiscord(`🗑️ **Full Sync Initiated:** <@${interaction.user.id}> wiped **${deletedCount}** scheduled events. Pulling fresh schedule...`);
            const res = await autoSyncSchedule(interaction, deletedCount);
            if (res.success) {
                await interaction.editReply(`✅ Full sync complete! Wiped ${deletedCount} scheduled events, and scheduled ${res.added} fresh streams.`);
            } else {
                await interaction.editReply(`⚠️ Wiped ${deletedCount} scheduled events, but failed to pull fresh schedule from Twitch.\n**Reason:** ${res.reason}`);
            }
        } catch (error) {
            await interaction.editReply('❌ Failed to clear old events. Check my permissions!');
        }
        return true;
    }

    return false;
}

module.exports = {
    init,
    autoSyncSchedule,
    mergeScheduleAndDiscordEvents,
    buildScheduleBoardEmbed,
    buildScheduleBoardPayload,
    updateScheduleBoard,
    scheduleBoardRefresh,
    handleSlashCommand
};
