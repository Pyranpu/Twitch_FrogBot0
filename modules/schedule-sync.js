'use strict';
const { MessageFlags } = require('discord.js');
const db    = require('../lib/db');
const api   = require('../lib/twitch-api');
const utils = require('../lib/utils');

let ctx; // { client, state }

function init(_ctx) {
    ctx = _ctx;
    ctx.state.isAutoSyncEnabled = db.scheduleConfig.data.autoSyncEnabled !== false;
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
        return { success: true, added: addedCount, updated: updatedCount, deleted: deletedCount };
    } catch (error) {
        return { success: false, reason: utils.explainTwitchError(error) };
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
    handleSlashCommand
};
