'use strict';
const {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    MessageFlags
} = require('discord.js');
const db    = require('../lib/db');
const api   = require('../lib/twitch-api');
const utils = require('../lib/utils');

let ctx; // { client, state }

function init(_ctx) {
    ctx = _ctx;
    if (ctx.state.isStreamLive === undefined) ctx.state.isStreamLive = false;
}

async function monitorStreamStatus() {
    if (!process.env.CHANNEL_ANNOUNCEMENTS) return;

    try {
        const streamRes = await api.helixGet('streams', { user_id: process.env.TWITCH_BROADCASTER_ID });
        const streamData = streamRes.data?.data || [];
        const channel = await ctx.client.channels.fetch(process.env.CHANNEL_ANNOUNCEMENTS).catch(() => null);
        if (!channel) return;

        let existingMessage = ctx.state.liveAnnouncementId
            ? await channel.messages.fetch(ctx.state.liveAnnouncementId).catch(() => null)
            : null;
        if (!existingMessage) {
            const messages = await channel.messages.fetch({ limit: 50 });
            existingMessage = messages.find(m => m.author.id === ctx.client.user.id && m.embeds.length > 0 && m.embeds[0].footer?.text?.includes('Live Updates Active'));
            if (existingMessage) ctx.state.liveAnnouncementId = existingMessage.id;
        }

        if (streamData.length > 0) {
            const wasLive = Boolean(ctx.state.isStreamLive);
            ctx.state.isStreamLive = true;
            const stream = streamData[0];
            const avatarUrl = ctx.state.cachedBroadcasterProfile?.avatarUrl || 'https://static-cdn.jtvnw.net/user-default-pictures-uv/13e5f928-86d4-469b-ad2d-20d046cda62f-profile_image-300x300.png';
            const streamUrl = `https://twitch.tv/${ctx.state.cachedBroadcasterProfile?.login || stream.user_login}`;
            const thumbnailUrl = stream.thumbnail_url.replace('{width}', '1280').replace('{height}', '720') + `?t=${Date.now()}`;
            const uptime = Math.floor((Date.now() - new Date(stream.started_at).getTime()) / 60000);
            const uptimeString = Math.floor(uptime / 60) > 0 ? `${Math.floor(uptime / 60)}h ${uptime % 60}m` : `${uptime % 60}m`;

            let liveTitle = stream.title;
            let liveGame = stream.game_name;
            try {
                const chRes = await api.helixGet('channels', { broadcaster_id: process.env.TWITCH_BROADCASTER_ID });
                const ch = chRes.data?.data?.[0];
                if (ch?.title) liveTitle = ch.title;
                if (ch?.game_name) liveGame = ch.game_name;
            } catch (_) {}

            const safeTitle = (liveTitle || 'Untitled Stream').trim() || 'Untitled Stream';
            const safeGame = (liveGame || 'Just Chatting').trim() || 'Just Chatting';
            ctx.state.lastLiveTitle = safeTitle;
            ctx.state.lastLiveGame = safeGame;
            const liveEmbed = new EmbedBuilder()
                .setColor('#a8d64d')
                .setAuthor({ name: `${stream.user_name} is LIVE on Twitch!`, iconURL: avatarUrl, url: streamUrl })
                .setTitle(safeTitle)
                .setURL(streamUrl)
                .setImage(thumbnailUrl)
                .addFields(
                    { name: '🎮 Game', value: safeGame, inline: true },
                    { name: '👥 Viewers', value: `${stream.viewer_count}`, inline: true },
                    { name: '⏰ Uptime', value: uptimeString, inline: true }
                )
                .setFooter({ text: '🔴 Live Updates Active • Auto-refreshes every 5 mins' })
                .setTimestamp();
            const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('📺 Watch Live on Twitch').setStyle(ButtonStyle.Link).setURL(streamUrl));
            const pingText = process.env.ROLE_ANNOUNCEMENT_PING ? `<@&${process.env.ROLE_ANNOUNCEMENT_PING}>` : '@everyone';

            if (existingMessage) {
                await existingMessage.edit({ content: `Hey ${pingText}, **${stream.user_name}** is live! 🐸`, embeds: [liveEmbed], components: [row] });
            } else {
                const sent = await channel.send({ content: `Hey ${pingText}, **${stream.user_name}** is live! 🐸`, embeds: [liveEmbed], components: [row] });
                ctx.state.liveAnnouncementId = sent.id;
            }

            try {
                const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID);
                const events = await guild.scheduledEvents.fetch();
                const twitchEvents = [...events.values()].filter(e => e.entityMetadata?.location?.includes('twitch.tv'));
                const targetEvent = twitchEvents.find(e => e.status === 2)
                    || twitchEvents.find(e => e.status === 1 && Math.abs(e.scheduledStartTimestamp - Date.now()) < 2 * 60 * 60 * 1000);
                const truncatedTitle = safeTitle.substring(0, 100);
                if (targetEvent) {
                    const updates = {};
                    if (targetEvent.name !== truncatedTitle) updates.name = truncatedTitle;
                    if (!targetEvent.description || targetEvent.description.startsWith('Category:')) {
                        const footer = targetEvent.description?.includes('*Synced automatically from live Twitch stream.*')
                            ? '*Synced automatically from live Twitch stream.*'
                            : '*Synced automatically from Twitch schedule.*';
                        const expectedDescription = `Category: ${safeGame}\n\n${footer}`;
                        if (targetEvent.description !== expectedDescription) updates.description = expectedDescription;
                    }
                    if (targetEvent.status === 1) updates.status = 2;
                    if (targetEvent.status === 2 || updates.status === 2) {
                        if (targetEvent.scheduledEndTimestamp && targetEvent.scheduledEndTimestamp - Date.now() < 60 * 60 * 1000) {
                            updates.scheduledEndTime = new Date(Date.now() + 2 * 60 * 60 * 1000);
                        }
                    }
                    if (Object.keys(updates).length > 0) await targetEvent.edit(updates);
                } else if (guild.scheduledEvents.create) {
                    const created = await guild.scheduledEvents.create({
                        name: truncatedTitle,
                        scheduledStartTime: new Date(Date.now() + 10000),
                        scheduledEndTime: new Date(Date.now() + 2 * 60 * 60 * 1000),
                        privacyLevel: 2,
                        entityType: 3,
                        entityMetadata: { location: streamUrl },
                        description: `Category: ${safeGame}\n\n*Synced automatically from live Twitch stream.*`
                    });
                    if (created?.edit) await created.edit({ status: 2 });
                }
            } catch (e) {
                console.error('Stream Monitor ScheduledEvent Sync Error:', e.message || e);
            }
            if (typeof ctx.state.updateScheduleBoard === 'function') {
                await ctx.state.updateScheduleBoard().catch(() => {});
            }
            if (typeof ctx.state.onStreamLiveStatusChange === 'function') {
                await ctx.state.onStreamLiveStatusChange(true, wasLive).catch(() => {});
            }
        } else {
            const wasLive = Boolean(ctx.state.isStreamLive);
            ctx.state.isStreamLive = false;
            ctx.state.liveAnnouncementId = null;
            if (wasLive) {
                db.scheduleConfig.data.lastLiveAt = Date.now();
                db.scheduleConfig.save();
            }
            if (existingMessage) {
                const authorName = existingMessage.embeds[0].author?.name?.replace('is LIVE', 'was live') || 'Stream was live';
                const offlineEmbed = EmbedBuilder.from(existingMessage.embeds[0])
                    .setColor('#36393e')
                    .setAuthor({ name: authorName })
                    .setTitle(`[OFFLINE] ${existingMessage.embeds[0].title || 'Untitled'}`)
                    .setFooter({ text: '⚪ Stream Ended' })
                    .setTimestamp(new Date());
                await existingMessage.edit({ content: `*This stream has ended. Catch the next one!*`, embeds: [offlineEmbed], components: [] });
            }

            try {
                const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID);
                const events = await guild.scheduledEvents.fetch();
                const targetLogin = ctx.state.cachedBroadcasterProfile?.login;
                const matchPattern = targetLogin ? `twitch.tv/${targetLogin}` : 'twitch.tv';
                const activeEvents = [...events.values()].filter(e => e.entityMetadata?.location?.includes(matchPattern) && e.status === 2);
                for (const activeEvent of activeEvents) {
                    await activeEvent.edit({ status: 3 }).catch(() => {});
                }
            } catch (err) {
                console.error('Stream Monitor End Event Error:', err.message || err);
            }
            if (typeof ctx.state.updateScheduleBoard === 'function') {
                await ctx.state.updateScheduleBoard().catch(() => {});
            }
            if (typeof ctx.state.onStreamLiveStatusChange === 'function') {
                await ctx.state.onStreamLiveStatusChange(false, wasLive).catch(() => {});
            }
            if (wasLive && typeof ctx.state.onStreamEnded === 'function') {
                await ctx.state.onStreamEnded(ctx.state.lastLiveTitle || '', ctx.state.lastLiveGame || '').catch(() => {});
            }
        }
    } catch (error) {
        console.error('Monitor Stream Status Error:', utils.explainTwitchError(error));
    }
}

async function autoShareClips() {
    if (!process.env.CHANNEL_CLIPS) return;
    try {
        const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const clipRes = await api.helixGet('clips', {
            broadcaster_id: process.env.TWITCH_BROADCASTER_ID,
            started_at: yesterday,
            first: 10
        });
        const clips = (clipRes.data?.data || []).sort((a, b) => b.view_count - a.view_count);
        const newClip = clips.find(c => !db.postedClips.data.includes(c.id));
        if (newClip) {
            const channel = await ctx.client.channels.fetch(process.env.CHANNEL_CLIPS).catch(() => null);
            if (channel) {
                const discordId = newClip.creator_id
                    ? Object.keys(db.userMappings.data).find(key => db.userMappings.data[key] === newClip.creator_id)
                    : null;
                const creatorTag = discordId ? `<@${discordId}>` : newClip.creator_name;
                await channel.send(`🎬 **Trending Clip!**\nCaught a great moment: **${newClip.title}** (Clipped by ${creatorTag} • 👁️ ${newClip.view_count} views)\n\n${newClip.url}`);

                db.postedClips.data.push(newClip.id);
                if (db.postedClips.data.length > 100) db.postedClips.data.shift();
                db.postedClips.save();
            }
        }

        const hlRes = await api.helixGet('videos', {
            user_id: process.env.TWITCH_BROADCASTER_ID,
            type: 'highlight',
            first: 5
        });
        const newHighlight = (hlRes.data?.data || []).find(v => !db.postedHighlights.data.includes(v.id));
        if (newHighlight) {
            const channel = await ctx.client.channels.fetch(process.env.CHANNEL_CLIPS).catch(() => null);
            if (channel) {
                await channel.send(`🎥 **New Stream Highlight!**\nCatch up on the latest edited VOD here: **${newHighlight.title}**\n\n${newHighlight.url}`);

                db.postedHighlights.data.push(newHighlight.id);
                if (db.postedHighlights.data.length > 50) db.postedHighlights.data.shift();
                db.postedHighlights.save();
            }
        }
    } catch (error) {
        console.error('Auto-Share Clips Error:', utils.explainTwitchError(error));
    }
}

async function updateChannelStats() {
    try {
        if (process.env.CHANNEL_FOLLOWER_COUNT) {
            const fRes = await api.helixGet('channels/followers', { broadcaster_id: process.env.TWITCH_BROADCASTER_ID });
            if (typeof fRes.data?.total === 'number') {
                const followerChannel = await ctx.client.channels.fetch(process.env.CHANNEL_FOLLOWER_COUNT).catch(() => null);
                if (followerChannel && followerChannel.name !== `Followers: ${fRes.data.total}`) {
                    await followerChannel.setName(`Followers: ${fRes.data.total}`);
                }
            }
        }
        if (process.env.CHANNEL_SUBSCRIBER_COUNT) {
            const sRes = await api.helixGet('subscriptions', { broadcaster_id: process.env.TWITCH_BROADCASTER_ID });
            if (typeof sRes.data?.total === 'number') {
                const subChannel = await ctx.client.channels.fetch(process.env.CHANNEL_SUBSCRIBER_COUNT).catch(() => null);
                if (subChannel && subChannel.name !== `Subscribers: ${sRes.data.total}`) {
                    await subChannel.setName(`Subscribers: ${sRes.data.total}`);
                }
            }
        }
    } catch (error) {
        console.error('Update Channel Stats Error:', utils.explainTwitchError(error));
    }
}

async function updateGamingVC() {
    if (!process.env.CHANNEL_CURRENT_GAME) return;
    try {
        const channel = await ctx.client.channels.fetch(process.env.CHANNEL_CURRENT_GAME).catch(() => null);
        if (!channel || channel.type !== ChannelType.GuildVoice) return;

        let newName = '〔🎮〕Gaming VC';
        const streamingMember = channel.members.find(m => m.voice.streaming);

        if (streamingMember) {
            const playingActivity = streamingMember.presence?.activities.find(a => a.type === 0);
            if (playingActivity && playingActivity.name) { newName = `🎮 Playing: ${playingActivity.name}`.substring(0, 100); }
            else { newName = '🎮 Screen Sharing'; }
        }

        if (channel.name !== newName) { await channel.setName(newName); }
    } catch (e) {
        console.error('Update Gaming VC Error:', e.message || e);
    }
}

async function handleSlashCommand(interaction) {
    if (interaction.commandName === 'streaminfo') {
        await interaction.deferReply();
        try {
            const streamRes = await api.helixGet('streams', { user_id: process.env.TWITCH_BROADCASTER_ID });
            const userRes = await api.helixGet('users', { id: process.env.TWITCH_BROADCASTER_ID });
            const user = userRes.data?.data?.[0];
            if (!user) return interaction.editReply('❌ Could not fetch broadcaster profile from Twitch.');
            const streamData = streamRes.data?.data || [];
            if (streamData.length > 0) {
                const stream = streamData[0];
                const streamUrl = `https://twitch.tv/${user.login}`;
                const uptime = Math.floor((Date.now() - new Date(stream.started_at).getTime()) / 60000);
                const hours = Math.floor(uptime / 60); const minutes = uptime % 60;
                const liveEmbed = new EmbedBuilder()
                    .setColor('#a8d64d')
                    .setAuthor({ name: `${user.display_name} is LIVE!`, iconURL: user.profile_image_url })
                    .setTitle(stream.title || 'Untitled Stream')
                    .setURL(streamUrl)
                    .setImage(stream.thumbnail_url.replace('{width}', '1280').replace('{height}', '720') + `?t=${Date.now()}`)
                    .addFields(
                        { name: '🎮 Playing', value: stream.game_name || 'Just Chatting', inline: true },
                        { name: '👥 Viewers', value: `${stream.viewer_count}`, inline: true },
                        { name: '⏰ Uptime', value: `${hours}h ${minutes}m`, inline: true }
                    );
                const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('📺 Watch Live on Twitch').setStyle(ButtonStyle.Link).setURL(streamUrl));
                await interaction.editReply({ embeds: [liveEmbed], components: [row] });
            } else {
                const offlineEmbed = new EmbedBuilder()
                    .setColor('#36393e')
                    .setAuthor({ name: `${user.display_name} is currently offline.`, iconURL: user.profile_image_url })
                    .setDescription(`Keep an eye on the [schedule](https://www.twitch.tv/${user.login}/schedule) for the next stream!\n\n📺 [Visit the Channel](https://twitch.tv/${user.login})`);
                await interaction.editReply({ embeds: [offlineEmbed] });
            }
        } catch (error) {
            await interaction.editReply(`❌ Failed to fetch stream info from Twitch:\n${utils.explainTwitchError(error)}`);
        }
        return true;
    }

    if (interaction.commandName === 'spawn-sync-menu') {
        const targetChannel = interaction.options.getChannel('channel') || interaction.channel;
        const embed = new EmbedBuilder().setColor('#43b581').setTitle('🐸 Sync Your Twitch Roles!').setDescription('Click the **Sync Roles** button below to link your Twitch account and automatically receive your roles!\n\n*-# If your subscription or follow status changes in the future, just click the button again to update your profile!*');
        const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('btn_sync_roles').setLabel('Sync Roles').setStyle(ButtonStyle.Success).setEmoji('🔄'));
        await targetChannel.send({ embeds: [embed], components: [row] });
        await interaction.reply({ content: `✅ Role Sync menu spawned in <#${targetChannel.id}>`, flags: MessageFlags.Ephemeral });
        await utils.logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> spawned a new Role Sync menu in <#${targetChannel.id}>.`);
        return true;
    }

    if (interaction.commandName === 'preview-landing') {
        let baseUrl = 'http://localhost:3000';
        try {
            if (process.env.DISCORD_OAUTH_REDIRECT) baseUrl = new URL(process.env.DISCORD_OAUTH_REDIRECT).origin;
        } catch (_) {}
        await interaction.reply({ content: `🔍 **Website Previews:**\n\n🏠 **Base Website:** ${baseUrl}/\n🔗 **OAuth Redirect:** ${process.env.DISCORD_OAUTH_REDIRECT || 'Not configured'}\n✅ **Success Page:** ${baseUrl}/test/success\n❌ **Failure Page:** ${baseUrl}/test/failure`, flags: MessageFlags.Ephemeral });
        return true;
    }

    if (interaction.commandName === 'preview-streaminfo') {
        const login = ctx.state.cachedBroadcasterProfile?.login || 'streamer';
        const streamUrl = `https://twitch.tv/${login}`;
        const liveEmbed = new EmbedBuilder().setColor('#a8d64d').setAuthor({ name: `[Preview] Streamer is LIVE!`, iconURL: ctx.client.user.displayAvatarURL() }).setTitle('Playing an Awesome Game (Placeholder)').setURL(streamUrl).setImage(`https://static-cdn.jtvnw.net/previews-ttv/live_user_${login}-1280x720.jpg`).addFields({ name: '🎮 Playing', value: 'Just Chatting', inline: true }, { name: '👥 Viewers', value: '420', inline: true }, { name: '⏰ Uptime', value: '2h 15m', inline: true });
        const offlineEmbed = new EmbedBuilder().setColor('#36393e').setAuthor({ name: `[Preview] Streamer is currently offline.`, iconURL: ctx.client.user.displayAvatarURL() }).setDescription(`Keep an eye on the [schedule](https://www.twitch.tv/${login}/schedule) for the next stream!\n\n📺 [Visit the Channel](${streamUrl})`);
        const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('📺 Watch Live on Twitch').setStyle(ButtonStyle.Link).setURL(streamUrl));
        await interaction.reply({ content: '**🔍 Stream Info Previews:**', embeds: [liveEmbed, offlineEmbed], components: [row], flags: MessageFlags.Ephemeral });
        return true;
    }

    if (interaction.commandName === 'preview-announcement') {
        const login = ctx.state.cachedBroadcasterProfile?.login || 'streamer';
        const avatarUrl = ctx.client.user.displayAvatarURL(); const streamUrl = `https://twitch.tv/${login}`;
        const liveEmbed = new EmbedBuilder().setColor('#a8d64d').setAuthor({ name: `${login} is LIVE on Twitch!`, iconURL: avatarUrl, url: streamUrl }).setTitle('Playing an Awesome Game (Placeholder)').setURL(streamUrl).setImage(`https://static-cdn.jtvnw.net/previews-ttv/live_user_${login}-1280x720.jpg`).addFields({ name: '🎮 Game', value: 'Just Chatting', inline: true }, { name: '👥 Viewers', value: '420', inline: true }, { name: '⏰ Uptime', value: '2h 15m', inline: true }).setFooter({ text: '🔴 Live Updates Active • Auto-refreshes every 5 mins' }).setTimestamp();
        const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('📺 Watch Live on Twitch').setStyle(ButtonStyle.Link).setURL(streamUrl));
        const offlineEmbed = new EmbedBuilder().setColor('#36393e').setAuthor({ name: `${login} was live on Twitch!`, iconURL: avatarUrl }).setTitle(`[OFFLINE] Playing an Awesome Game (Placeholder)`).setFooter({ text: '⚪ Stream Ended' }).setTimestamp();
        await interaction.reply({ content: `**🔍 Announcement Previews:**`, flags: MessageFlags.Ephemeral });
        await interaction.followUp({ content: `Hey @everyone, **${login}** is live! 🐸`, embeds: [liveEmbed], components: [row], flags: MessageFlags.Ephemeral });
        await interaction.followUp({ content: `*This stream has ended. Catch the next one!*`, embeds: [offlineEmbed], components: [], flags: MessageFlags.Ephemeral });
        return true;
    }

    return false;
}

module.exports = {
    init,
    monitorStreamStatus,
    autoShareClips,
    updateChannelStats,
    updateGamingVC,
    handleSlashCommand
};
