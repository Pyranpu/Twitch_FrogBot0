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

// BUG FIX #6: Fallback for stream.title when blank/null
// BUG FIX #7: Optional chaining on footer?.text and author?.name
async function monitorStreamStatus() {
    if (!process.env.CHANNEL_ANNOUNCEMENTS) return;

    try {
        const streamRes = await api.helixGet('streams', { user_id: process.env.TWITCH_BROADCASTER_ID });
        const streamData = streamRes.data.data;
        const channel = await ctx.client.channels.fetch(process.env.CHANNEL_ANNOUNCEMENTS).catch(() => null);
        if (!channel) return;

        const messages = await channel.messages.fetch({ limit: 15 });
        const existingMessage = messages.find(m => m.author.id === ctx.client.user.id && m.embeds.length > 0 && m.embeds[0].footer?.text?.includes('Live Updates Active'));

        if (streamData.length > 0) {
            ctx.state.isStreamLive = true;
            const stream = streamData[0];
            const avatarUrl = ctx.state.cachedBroadcasterProfile?.avatarUrl || 'https://static-cdn.jtvnw.net/user-default-pictures-uv/13e5f928-86d4-469b-ad2d-20d046cda62f-profile_image-300x300.png';
            const streamUrl = `https://twitch.tv/${ctx.state.cachedBroadcasterProfile?.login || stream.user_login}`;
            const thumbnailUrl = stream.thumbnail_url.replace('{width}', '1280').replace('{height}', '720') + `?t=${Date.now()}`;
            const uptime = Math.floor((Date.now() - new Date(stream.started_at).getTime()) / 60000);
            const uptimeString = Math.floor(uptime / 60) > 0 ? `${Math.floor(uptime / 60)}h ${uptime % 60}m` : `${uptime % 60}m`;

            const safeTitle = stream.title || 'Untitled Stream';
            const liveEmbed = new EmbedBuilder()
                .setColor('#a8d64d')
                .setAuthor({ name: `${stream.user_name} is LIVE on Twitch!`, iconURL: avatarUrl, url: streamUrl })
                .setTitle(safeTitle)
                .setURL(streamUrl)
                .setImage(thumbnailUrl)
                .addFields(
                    { name: '🎮 Game', value: stream.game_name || 'Just Chatting', inline: true },
                    { name: '👥 Viewers', value: `${stream.viewer_count}`, inline: true },
                    { name: '⏰ Uptime', value: uptimeString, inline: true }
                )
                .setFooter({ text: '🔴 Live Updates Active • Auto-refreshes every 5 mins' })
                .setTimestamp();
            const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('📺 Watch Live on Twitch').setStyle(ButtonStyle.Link).setURL(streamUrl));
            const pingText = process.env.ROLE_ANNOUNCEMENT_PING ? `<@&${process.env.ROLE_ANNOUNCEMENT_PING}>` : '@everyone';
            
            if (existingMessage) await existingMessage.edit({ content: `Hey ${pingText}, **${stream.user_name}** is live! 🐸`, embeds: [liveEmbed], components: [row] });
            else await channel.send({ content: `Hey ${pingText}, **${stream.user_name}** is live! 🐸`, embeds: [liveEmbed], components: [row] });

            try {
                const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID);
                const events = await guild.scheduledEvents.fetch();
                const targetEvent = events.find(e => e.entityMetadata?.location?.includes('twitch.tv') && (e.status === 2 || (e.status === 1 && Math.abs(e.scheduledStartTimestamp - Date.now()) < 2 * 60 * 60 * 1000)));
                if (targetEvent) {
                    let updates = {};
                    const truncatedTitle = safeTitle.substring(0, 100);
                    if (targetEvent.status === 1 && targetEvent.name !== truncatedTitle) updates.name = truncatedTitle;
                    if (targetEvent.status === 1) updates.status = 2; 
                    if (targetEvent.status === 2 || updates.status === 2) {
                        if (targetEvent.scheduledEndTimestamp && targetEvent.scheduledEndTimestamp - Date.now() < 60 * 60 * 1000) {
                            updates.scheduledEndTime = new Date(Date.now() + 2 * 60 * 60 * 1000);
                        }
                    }
                    if (Object.keys(updates).length > 0) await targetEvent.edit(updates);
                }
            } catch (e) {}
        } else {
            ctx.state.isStreamLive = false;
            if (existingMessage) {
                const authorName = existingMessage.embeds[0].author?.name?.replace('is LIVE', 'was live') || 'Stream was live';
                const offlineEmbed = EmbedBuilder.from(existingMessage.embeds[0])
                    .setColor('#36393e')
                    .setAuthor({ name: authorName })
                    .setTitle(`[OFFLINE] ${existingMessage.embeds[0].title || 'Untitled'}`)
                    .setFooter({ text: '⚪ Stream Ended' })
                    .setTimestamp(new Date()); 
                await existingMessage.edit({ content: `*This stream has ended. Catch the next one!*`, embeds: [offlineEmbed], components: [] });
                
                try {
                    const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID);
                    const events = await guild.scheduledEvents.fetch();
                    const activeEvent = events.find(e => e.entityMetadata?.location?.includes(`twitch.tv/${ctx.state.cachedBroadcasterProfile?.login}`) && e.status === 2);
                    if (activeEvent) await activeEvent.edit({ status: 3 }); 
                } catch (err) {}
            }
        }
    } catch (error) {}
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
        const clips = (clipRes.data.data || []).sort((a, b) => b.view_count - a.view_count);
        const newClip = clips.find(c => !db.postedClips.data.includes(c.id));
        if (newClip) {
            db.postedClips.data.push(newClip.id);
            if (db.postedClips.data.length > 100) db.postedClips.data.shift();
            db.postedClips.save();

            const channel = await ctx.client.channels.fetch(process.env.CHANNEL_CLIPS).catch(() => null);
            if (channel) {
                let creatorTag = newClip.creator_name;
                try {
                    const uRes = await api.helixGet('users', { login: newClip.creator_name });
                    if (uRes.data.data && uRes.data.data.length > 0) {
                        const creatorId = uRes.data.data[0].id;
                        const discordId = Object.keys(db.userMappings.data).find(key => db.userMappings.data[key] === creatorId);
                        if (discordId) creatorTag = `<@${discordId}>`;
                    }
                } catch(e) {}
                await channel.send(`🎬 **Trending Clip!**\nCaught a great moment: **${newClip.title}** (Clipped by ${creatorTag} • 👁️ ${newClip.view_count} views)\n\n${newClip.url}`);
            }
        }

        const hlRes = await api.helixGet('videos', {
            user_id: process.env.TWITCH_BROADCASTER_ID,
            type: 'highlight',
            first: 5
        });
        const newHighlight = (hlRes.data.data || []).find(v => !db.postedHighlights.data.includes(v.id));
        if (newHighlight) {
            db.postedHighlights.data.push(newHighlight.id);
            if (db.postedHighlights.data.length > 50) db.postedHighlights.data.shift();
            db.postedHighlights.save();

            const channel = await ctx.client.channels.fetch(process.env.CHANNEL_CLIPS).catch(() => null);
            if (channel) await channel.send(`🎥 **New Stream Highlight!**\nCatch up on the latest edited VOD here: **${newHighlight.title}**\n\n${newHighlight.url}`);
        }
    } catch(error) {}
}

async function updateChannelStats() {
    try {
        if (process.env.CHANNEL_FOLLOWER_COUNT) {
            const fRes = await api.helixGet('channels/followers', { broadcaster_id: process.env.TWITCH_BROADCASTER_ID });
            const followerChannel = await ctx.client.channels.fetch(process.env.CHANNEL_FOLLOWER_COUNT).catch(() => null);
            if (followerChannel && followerChannel.name !== `Followers: ${fRes.data.total}`) {
                await followerChannel.setName(`Followers: ${fRes.data.total}`);
            }
        }
        if (process.env.CHANNEL_SUBSCRIBER_COUNT) {
            const sRes = await api.helixGet('subscriptions', { broadcaster_id: process.env.TWITCH_BROADCASTER_ID });
            const subChannel = await ctx.client.channels.fetch(process.env.CHANNEL_SUBSCRIBER_COUNT).catch(() => null);
            if (subChannel && subChannel.name !== `Subscribers: ${sRes.data.total}`) {
                await subChannel.setName(`Subscribers: ${sRes.data.total}`);
            }
        }
    } catch (error) {}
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
            else { newName = `🎮 Screen Sharing`; }
        }

        if (channel.name !== newName) { await channel.setName(newName); }
    } catch (e) {}
}

async function handleSlashCommand(interaction) {
    if (interaction.commandName === 'streaminfo') {
        await interaction.deferReply();
        try {
            const streamRes = await api.helixGet('streams', { user_id: process.env.TWITCH_BROADCASTER_ID });
            const userRes = await api.helixGet('users', { id: process.env.TWITCH_BROADCASTER_ID });
            const user = userRes.data.data[0];
            const streamData = streamRes.data.data;
            if (streamData.length > 0) {
                const stream = streamData[0];
                const streamUrl = `https://twitch.tv/${user.login}`;
                const uptime = Math.floor((Date.now() - new Date(stream.started_at).getTime()) / 60000);
                const hours = Math.floor(uptime / 60); const minutes = uptime % 60;
                // BUG FIX #1: Guard setTitle with fallback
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
        const streamUrl = 'https://twitch.tv/pyranpu';
        const liveEmbed = new EmbedBuilder().setColor('#a8d64d').setAuthor({ name: `[Preview] Streamer is LIVE!`, iconURL: ctx.client.user.displayAvatarURL() }).setTitle('Playing an Awesome Game (Placeholder)').setURL(streamUrl).setImage('https://static-cdn.jtvnw.net/previews-ttv/live_user_pyranpu-1280x720.jpg').addFields({ name: '🎮 Playing', value: 'Just Chatting', inline: true }, { name: '👥 Viewers', value: `420`, inline: true }, { name: '⏰ Uptime', value: `2h 15m`, inline: true });
        const offlineEmbed = new EmbedBuilder().setColor('#36393e').setAuthor({ name: `[Preview] Streamer is currently offline.`, iconURL: ctx.client.user.displayAvatarURL() }).setDescription(`Keep an eye on the [schedule](https://www.twitch.tv/pyranpu/schedule) for the next stream!\n\n📺 [Visit the Channel](${streamUrl})`);
        const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('📺 Watch Live on Twitch').setStyle(ButtonStyle.Link).setURL(streamUrl));
        await interaction.reply({ content: '**🔍 Stream Info Previews:**', embeds: [liveEmbed, offlineEmbed], components: [row], flags: MessageFlags.Ephemeral });
        return true;
    }

    if (interaction.commandName === 'preview-announcement') {
        const avatarUrl = ctx.client.user.displayAvatarURL(); const streamUrl = 'https://twitch.tv/pyranpu';
        const liveEmbed = new EmbedBuilder().setColor('#a8d64d').setAuthor({ name: `pyranpu is LIVE on Twitch!`, iconURL: avatarUrl, url: streamUrl }).setTitle('Playing an Awesome Game (Placeholder)').setURL(streamUrl).setImage('https://static-cdn.jtvnw.net/previews-ttv/live_user_pyranpu-1280x720.jpg').addFields({ name: '🎮 Game', value: 'Just Chatting', inline: true }, { name: '👥 Viewers', value: `420`, inline: true }, { name: '⏰ Uptime', value: '2h 15m', inline: true }).setFooter({ text: '🔴 Live Updates Active • Auto-refreshes every 5 mins' }).setTimestamp();
        const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('📺 Watch Live on Twitch').setStyle(ButtonStyle.Link).setURL(streamUrl));
        const offlineEmbed = new EmbedBuilder().setColor('#36393e').setAuthor({ name: `pyranpu was live on Twitch!`, iconURL: avatarUrl }).setTitle(`[OFFLINE] Playing an Awesome Game (Placeholder)`).setFooter({ text: '⚪ Stream Ended' }).setTimestamp();
        await interaction.reply({ content: `**🔍 Announcement Previews:**`, flags: MessageFlags.Ephemeral });
        await interaction.followUp({ content: `Hey @everyone, **pyranpu** is live! 🐸`, embeds: [liveEmbed], components: [row], flags: MessageFlags.Ephemeral });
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
