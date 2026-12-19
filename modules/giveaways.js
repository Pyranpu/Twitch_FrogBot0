'use strict';
const {
    MessageFlags,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ChannelSelectMenuBuilder,
    RoleSelectMenuBuilder,
    ChannelType,
    PermissionFlagsBits
} = require('discord.js');
const db        = require('../lib/db');
const constants = require('../lib/constants');
const utils     = require('../lib/utils');

let ctx; // { client, state }

function init(_ctx) {
    ctx = _ctx;
    if (!ctx.state.giveawayBuilders) {
        ctx.state.giveawayBuilders = new Map();
    }
}

function normalizeEntries(entries) {
    if (Array.isArray(entries)) return Object.fromEntries(entries.map(id => [id, 1]));
    return entries || {};
}

function getClaimText(awardRoles, ended = false) {
    if (awardRoles && awardRoles.length > 0) {
        return ended
            ? '\n\n✨ *Your prize role has been automatically awarded!*'
            : '\n\n✨ *Prize roles will be automatically awarded to winners!*';
    }
    return ended
        ? '\n\n🎫 *Winners must open a claim ticket!*'
        : '\n\n🎫 *Winners will need to open a **Giveaway Claim** ticket to receive their prize!*';
}

function isValidHttpUrl(str) {
    if (!str) return true;
    try {
        const u = new URL(str);
        return u.protocol === 'http:' || u.protocol === 'https:';
    } catch (_) {
        return false;
    }
}

function canRerollGiveaway(interaction) {
    if (interaction.member?.permissions?.has(PermissionFlagsBits.Administrator)) return true;
    if (interaction.member && constants.IMMUNE_MOD_ROLES.some(r => interaction.member.roles?.cache?.has(r))) return true;
    const twitchId = db.userMappings.data[interaction.user.id];
    if (twitchId && (ctx.state.cachedTwitchRoles?.mods || []).includes(twitchId)) return true;
    return false;
}

async function sendGiveawayBuilder(interaction, isUpdate = false) {
    const state = ctx.state.giveawayBuilders.get(interaction.user.id);
    if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });

    const lockLabel = state.requireLinkedTwitch ? '🔒 Linked Twitch Required' : '`Off`';
    const embed = new EmbedBuilder().setColor('#87bdd8').setTitle('🛠️ Giveaway Builder').setDescription('Use the menus below to configure your giveaway.').addFields(
        { name: 'Prize', value: `${state.quantity}x ${state.prize}`, inline: true },
        { name: 'Winners', value: `${state.winners}`, inline: true },
        { name: 'Duration', value: `${state.durationHours} Hours`, inline: true },
        { name: 'Target Channel', value: state.channelId ? `<#${state.channelId}>` : '`Not Selected`', inline: true },
        { name: 'Starts In', value: state.startInHours > 0 ? `${state.startInHours} Hours` : '`Immediately`', inline: true },
        { name: 'Host', value: `<@${state.hostId}>`, inline: true },
        { name: 'Anti-Alt Lock', value: lockLabel, inline: true },
        { name: 'Auto-Award Roles', value: state.awardRoles.length > 0 ? state.awardRoles.map(id => `<@&${id}>`).join(' ') : '`None`', inline: true },
        { name: 'Role Duration', value: state.awardDurationHours > 0 ? `${state.awardDurationHours} Hours` : '`Permanent`', inline: true },
        { name: 'Eligible Roles', value: state.eligibleRoles.length > 0 ? state.eligibleRoles.map(id => `<@&${id}>`).join(' ') : '`Everyone`' },
        { name: 'Blocked Roles', value: state.blacklistedRoles.length > 0 ? state.blacklistedRoles.map(id => `<@&${id}>`).join(' ') : '`None`' }
    );
    const row1 = new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId('select_gw_channel').setPlaceholder('Select Target Channel').setChannelTypes(ChannelType.GuildText));
    const row2 = new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId('select_gw_eligible').setPlaceholder('Select Eligible Roles (Optional)').setMinValues(0).setMaxValues(10));
    const row3 = new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId('select_gw_blacklist').setPlaceholder('Select Blacklisted Roles (Optional)').setMinValues(0).setMaxValues(10));
    const row4 = new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId('select_gw_award_roles').setPlaceholder('Select Roles to Auto-Award Winners (Optional)').setMinValues(0).setMaxValues(5));
    const row5 = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_gw_edit').setLabel('📝 Edit').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('btn_gw_settings').setLabel('⚙️ Advanced').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('btn_gw_toggle_twitch_lock')
            .setLabel(state.requireLinkedTwitch ? '🔒 Twitch Lock: ON' : '🔓 Twitch Lock: OFF')
            .setStyle(state.requireLinkedTwitch ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('btn_gw_launch').setLabel('🚀 Launch').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('btn_gw_cancel').setLabel('Cancel').setStyle(ButtonStyle.Danger)
    );

    if (isUpdate) await interaction.update({ embeds: [embed], components: [row1, row2, row3, row4, row5] });
    else await interaction.reply({ embeds: [embed], components: [row1, row2, row3, row4, row5], flags: MessageFlags.Ephemeral });
}

const BUILDER_TTL_MS = 30 * 60 * 1000;
const LIVE_EMBED_DEBOUNCE_MS = 2500;
const liveEmbedTimers = new Map();
const inFlightEntries = new Set();

function buildLiveGiveawayComponents(isPending = false, isPaused = false) {
    const disabled = isPending || isPaused;
    const enterLabel = isPending
        ? '🎉 Enter Giveaway (Starts Soon)'
        : isPaused
            ? '⏸️ Giveaway Paused'
            : '🎉 Enter Giveaway';
    return [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_gw_enter').setLabel(enterLabel).setStyle(ButtonStyle.Success).setDisabled(disabled),
        new ButtonBuilder().setCustomId('btn_gw_leave').setLabel('Leave').setStyle(ButtonStyle.Danger).setDisabled(disabled),
        new ButtonBuilder().setCustomId('btn_gw_odds').setLabel('📊 My Odds').setStyle(ButtonStyle.Secondary).setDisabled(isPending)
    )];
}

function buildLiveGiveawayDescription(gw, totalTickets, participantCount) {
    const claimText = getClaimText(gw.awardRoles, false);
    const lockLine = gw.requireLinkedTwitch ? '\n🔒 **Anti-Alt Lock:** Linked Twitch Account Required' : '';
    const statusLine = gw.paused ? '**Status:** ⏸️ Paused\n' : `**Ends:** <t:${Math.floor(gw.endTime / 1000)}:R>\n`;
    return `${gw.description || 'Enter below for a chance to win!'}\n\n**Winners:** ${gw.winnersCount}\n**Entries:** ${totalTickets} (${participantCount} participants)\n${statusLine}**Hosted by:** <@${gw.hostId}>${lockLine}${claimText}`;
}

function pruneGiveawayBuilders(now = Date.now()) {
    const builders = ctx?.state?.giveawayBuilders;
    if (!builders) return;
    for (const [userId, state] of builders.entries()) {
        if (state && typeof state.createdAt === 'number' && (now - state.createdAt) > BUILDER_TTL_MS) {
            builders.delete(userId);
        }
    }
}

function updateGiveawayLiveEmbed(interaction, gw, debounceMs = LIVE_EMBED_DEBOUNCE_MS) {
    if (gw.status === 'pending' || !interaction.message?.embeds?.[0]) return;
    const msgId = interaction.message.id || 'default';
    const existingTimer = liveEmbedTimers.get(msgId);
    if (existingTimer) clearTimeout(existingTimer);

    const performEdit = () => {
        liveEmbedTimers.delete(msgId);
        if (gw.ended || gw.status === 'pending') return;
        const entriesObj = normalizeEntries(gw.entries);
        const totalTickets = Object.values(entriesObj).reduce((a, b) => a + b, 0);
        const participantCount = Object.keys(entriesObj).length;
        const newDesc = buildLiveGiveawayDescription(gw, totalTickets, participantCount);
        const updatedEmbed = EmbedBuilder.from(interaction.message.embeds[0]).setDescription(newDesc);
        interaction.message.edit({ embeds: [updatedEmbed] }).catch(() => {});
    };

    const timer = setTimeout(performEdit, debounceMs);
    if (typeof timer.unref === 'function') timer.unref();
    liveEmbedTimers.set(msgId, timer);
}

async function drawWinners(messageId, guild, isReroll = false, adminInteraction = null, rerollAmount = 1) {
    const gw = db.giveaways.data[messageId];
    if (!gw) return;
    if (!isReroll && gw.ended) return;
    if (!isReroll) {
        gw.ended = true;
        db.giveaways.save();
    }

    const channel = await guild.channels.fetch(gw.channelId).catch(() => null);
    if (!channel) {
        gw.ended = true;
        db.giveaways.save();
        if (adminInteraction) await adminInteraction.editReply('❌ Could not find the giveaway channel.').catch(() => {});
        return;
    }
    const message = await channel.messages.fetch(messageId).catch(() => null);

    const fullPool = [];
    if (!gw.pastWinners) gw.pastWinners = [];
    const entriesObj = normalizeEntries(gw.entries);
    let totalTickets = 0;
    const participantCount = Object.keys(entriesObj).length;
    for (const [userId, tickets] of Object.entries(entriesObj)) {
        totalTickets += tickets;
        for (let i = 0; i < tickets; i++) fullPool.push(userId);
    }

    let pool = fullPool.filter(id => !gw.pastWinners.includes(id));
    if (isReroll && pool.length === 0 && fullPool.length > 0) {
        pool = [...fullPool];
    }

    const winners = [];
    let profilesUpdated = false;
    const drawCount = isReroll ? rerollAmount : gw.winnersCount;
    for (let i = 0; i < drawCount; i++) {
        if (pool.length === 0 && isReroll && fullPool.length > 0) {
            pool = fullPool.filter(id => !winners.includes(id));
        }
        if (pool.length === 0) break;
        const winnerId = pool[Math.floor(Math.random() * pool.length)];
        winners.push(winnerId);
        if (!gw.pastWinners.includes(winnerId)) {
            gw.pastWinners.push(winnerId);
            if (!db.userProfiles.data[winnerId]) db.userProfiles.data[winnerId] = { giveawaysEntered: 0, giveawaysWon: 0 };
            db.userProfiles.data[winnerId].giveawaysWon = (db.userProfiles.data[winnerId].giveawaysWon || 0) + 1;
            profilesUpdated = true;
        }
        pool = pool.filter(id => id !== winnerId);
    }
    if (profilesUpdated) db.userProfiles.save();

    const rerollButton = new ButtonBuilder()
        .setCustomId(`btn_gw_reroll_admin:${messageId}`)
        .setLabel('🎲 1-Click Reroll (Mod/Admin)')
        .setStyle(ButtonStyle.Primary);

    if (!isReroll) {
        gw.ended = true;
        db.giveaways.save();
        if (message) {
            const winnerMentions = winners.length > 0 ? winners.map(id => `<@${id}>`).join(', ') : 'None';
            const claimText = getClaimText(gw.awardRoles, true);
            const endedEmbed = new EmbedBuilder().setColor('#2b2d31').setTitle('Giveaway Ended').setDescription(`**${gw.quantity}x ${gw.prize}**\n\n**Winners:** ${winnerMentions}\n**Entries:** ${totalTickets} (${participantCount} participants)\n**Hosted by:** <@${gw.hostId}>${claimText}`).setFooter({ text: `Giveaway ID: ${messageId}` });
            if (gw.imageUrl) endedEmbed.setImage(gw.imageUrl);

            await message.edit({
                embeds: [endedEmbed],
                components: [new ActionRowBuilder().addComponents(
                    new ButtonBuilder().setCustomId('btn_gw_ended_dummy').setLabel('Giveaway Ended').setStyle(ButtonStyle.Secondary).setDisabled(true),
                    rerollButton
                )]
            }).catch(() => {});
        }
    } else {
        db.giveaways.save();
    }

    if (winners.length > 0) {
        if (gw.awardRoles && gw.awardRoles.length > 0) {
            const expiresAt = gw.awardDurationHours > 0 ? Date.now() + (gw.awardDurationHours * 60 * 60 * 1000) : null;
            let tempRolesAdded = false;
            for (const wId of winners) {
                const mem = await guild.members.fetch(wId).catch(() => null);
                if (mem) {
                    await mem.roles.add(gw.awardRoles).catch(() => {});
                    if (expiresAt) {
                        gw.awardRoles.forEach(rId => {
                            db.tempRoles.data.push({ userId: wId, roleId: rId, expiresAt: expiresAt });
                        });
                        tempRolesAdded = true;
                    }
                }
            }
            if (tempRolesAdded) db.tempRoles.save();
        }

        const winnerMentions = winners.map(id => `<@${id}>`).join(', ');
        const actionText = (gw.awardRoles && gw.awardRoles.length > 0) ? `✨ Your prize role has been automatically awarded!` : `   Please open a **Giveaway Claim** ticket to collect your prize from <@${gw.hostId}>!`;
        const text = isReroll ? `🎲 **Giveaway Reroll!**\nThe new winner(s) for the **${gw.prize}** are ${winnerMentions}!\n${actionText}` : `🎉 **Giveaway Ended!**\nCongratulations ${winnerMentions}! You won **${gw.prize}**!\n${actionText}`;
        await channel.send({
            content: text,
            components: [new ActionRowBuilder().addComponents(rerollButton)],
            reply: { messageReference: messageId, failIfNotExists: false }
        }).catch(() => {});
        if (adminInteraction) await adminInteraction.editReply(`✅ Successfully rerolled ${winners.length} winner(s)!`);
        await utils.logToDiscord(`🎉 **Giveaway Drawn:** Selected winner(s) for \`${gw.prize}\`.`);
    } else {
        await channel.send({ content: isReroll ? `❌ Could not reroll. No valid entries left.` : `❌ **Giveaway Ended!**\nUnfortunately, no valid entries were found.`, reply: { messageReference: messageId, failIfNotExists: false } }).catch(() => {});
        if (adminInteraction) await adminInteraction.editReply('❌ No valid entries left to reroll from.');
    }
}

async function handleReroll(interaction, messageId, rerollAmount, logMsg) {
    if (!canRerollGiveaway(interaction)) {
        return interaction.reply({ content: '❌ You must be an Administrator or Moderator to reroll giveaways.', flags: MessageFlags.Ephemeral });
    }
    const gw = db.giveaways.data[messageId];
    if (!gw) return interaction.reply({ content: '❌ Giveaway data not found.', flags: MessageFlags.Ephemeral });
    if (!gw.ended) return interaction.reply({ content: '❌ You can only reroll a giveaway that has already ended!', flags: MessageFlags.Ephemeral });
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await drawWinners(messageId, interaction.guild, true, interaction, rerollAmount);
    await utils.logToDiscord(logMsg(gw));
    return true;
}

async function processGiveaways() {
    const now = Date.now();
    for (const [messageId, gw] of Object.entries(db.giveaways.data)) {
        if (!gw.ended && !gw.paused) {
            try {
                if (gw.status === 'pending' && now >= gw.startTime) {
                    gw.status = 'active';
                    db.giveaways.save();
                    const channel = await ctx.client.channels.fetch(gw.channelId).catch(() => null);
                    if (channel) {
                        const message = await channel.messages.fetch(messageId).catch(() => null);
                        if (message && message.embeds?.[0]) {
                            const newDesc = buildLiveGiveawayDescription(gw, 0, 0);
                            const updatedEmbed = EmbedBuilder.from(message.embeds[0]).setColor('#a8d64d').setTitle(`🎁 Giveaway: ${gw.quantity}x ${gw.prize}`).setDescription(newDesc);
                            await message.edit({ embeds: [updatedEmbed], components: buildLiveGiveawayComponents(false, false) });

                            let finalPingText = null;
                            if (gw.customPing) finalPingText = gw.customPing;
                            else if (process.env.ROLE_GIVEAWAY_PING) finalPingText = `<@&${process.env.ROLE_GIVEAWAY_PING}>`;

                            const text = finalPingText ? `${finalPingText} 🎉 The delayed giveaway for **${gw.quantity}x ${gw.prize}** has officially started! Click the green button to enter!` : `🎉 The delayed giveaway for **${gw.quantity}x ${gw.prize}** has officially started! Click the green button to enter!`;
                            await message.reply(text);
                        }
                    }
                } else if ((gw.status === 'active' || gw.status === undefined) && now >= gw.endTime) {
                    const guild = await ctx.client.guilds.fetch(process.env.DISCORD_GUILD_ID);
                    await drawWinners(messageId, guild);
                }
            } catch (err) {
                console.error(`Process giveaway ${messageId} error:`, err.message || err);
            }
        }
    }
}

async function handleSlashCommand(interaction) {
    if (interaction.commandName === 'giveaway-start') {
        pruneGiveawayBuilders();
        ctx.state.giveawayBuilders.set(interaction.user.id, {
            prize: 'Mystery Prize',
            quantity: 1,
            winners: 1,
            durationHours: 24,
            startInHours: 0,
            description: 'Enter below for a chance to win!',
            channelId: null,
            eligibleRoles: [],
            blacklistedRoles: [],
            requireLinkedTwitch: false,
            hostId: interaction.user.id,
            awardRoles: [],
            awardDurationHours: 0,
            imageUrl: '',
            customPing: '',
            createdAt: Date.now()
        });
        await sendGiveawayBuilder(interaction);
        return true;
    }

    if (interaction.commandName === 'giveaway-reroll') {
        const messageId = interaction.options.getString('message_id');
        const rerollAmount = Math.max(1, interaction.options.getInteger('amount') || 1);
        await handleReroll(interaction, messageId, rerollAmount, (gw) => `🎲 **Giveaway Reroll:** <@${interaction.user.id}> manually rerolled \`${rerollAmount}\` winner(s) for \`${gw.prize}\`.`);
        return true;
    }

    if (interaction.commandName === 'giveaway-pause' || interaction.commandName === 'giveaway-resume') {
        if (!canRerollGiveaway(interaction)) {
            await interaction.reply({ content: '❌ Only Administrators or Moderators can pause or resume giveaways.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const messageId = interaction.options.getString('message_id');
        const gw = db.giveaways.data[messageId];
        if (!gw || gw.ended) {
            await interaction.reply({ content: '❌ Active giveaway not found.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const isPause = interaction.commandName === 'giveaway-pause';
        if (isPause && gw.paused) {
            await interaction.reply({ content: '⚠️ This giveaway is already paused.', flags: MessageFlags.Ephemeral });
            return true;
        }
        if (!isPause && !gw.paused) {
            await interaction.reply({ content: '⚠️ This giveaway is not paused.', flags: MessageFlags.Ephemeral });
            return true;
        }
        if (isPause) {
            gw.paused = true;
            gw.pausedAt = Date.now();
        } else {
            const elapsed = gw.pausedAt ? Math.max(0, Date.now() - gw.pausedAt) : 0;
            gw.endTime = (gw.endTime || Date.now()) + elapsed;
            gw.paused = false;
            delete gw.pausedAt;
        }
        db.giveaways.save();
        const channel = await interaction.guild.channels.fetch(gw.channelId).catch(() => null);
        const msg = channel ? await channel.messages.fetch(messageId).catch(() => null) : null;
        if (msg && msg.embeds?.[0]) {
            const entriesObj = normalizeEntries(gw.entries);
            const totalTickets = Object.values(entriesObj).reduce((a, b) => a + b, 0);
            const participantCount = Object.keys(entriesObj).length;
            const updatedEmbed = EmbedBuilder.from(msg.embeds[0])
                .setColor(gw.paused ? '#f1c40f' : '#a8d64d')
                .setDescription(buildLiveGiveawayDescription(gw, totalTickets, participantCount));
            await msg.edit({ embeds: [updatedEmbed], components: buildLiveGiveawayComponents(gw.status === 'pending', gw.paused) }).catch(() => {});
        }
        await interaction.reply({ content: isPause ? `⏸️ Giveaway **${gw.prize}** paused.` : `▶️ Giveaway **${gw.prize}** resumed! New end time: <t:${Math.floor(gw.endTime / 1000)}:R>.`, flags: MessageFlags.Ephemeral });
        await utils.logToDiscord(`${isPause ? '⏸️ **Giveaway Paused:**' : '▶️ **Giveaway Resumed:**'} <@${interaction.user.id}> ${isPause ? 'paused' : 'resumed'} \`${gw.prize}\`.`);
        return true;
    }

    return false;
}

async function handleButton(interaction) {
    if (interaction.customId === 'btn_gw_reroll_admin' || interaction.customId.startsWith('btn_gw_reroll_admin:')) {
        const targetMessageId = interaction.customId.includes(':')
            ? interaction.customId.split(':')[1]
            : interaction.message.id;
        await handleReroll(interaction, targetMessageId, 1, (gw) => `🎲 **Giveaway Reroll:** <@${interaction.user.id}> used 1-Click Reroll for \`${gw.prize}\`.`);
        return true;
    }

    if (interaction.customId === 'btn_gw_edit') {
        const state = ctx.state.giveawayBuilders.get(interaction.user.id);
        if (!state) return interaction.reply({ content: 'Builder session expired.', flags: MessageFlags.Ephemeral });
        const modal = new ModalBuilder().setCustomId('modal_gw_edit').setTitle('Giveaway Details');
        modal.addComponents(
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_prize').setLabel('Prize Name').setStyle(TextInputStyle.Short).setValue(state.prize).setRequired(true)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_desc').setLabel('Description').setStyle(TextInputStyle.Paragraph).setValue(state.description).setRequired(false)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_quantity').setLabel('Quantity of Prizes').setStyle(TextInputStyle.Short).setValue(state.quantity.toString()).setRequired(true)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_winners').setLabel('Number of Winners').setStyle(TextInputStyle.Short).setValue(state.winners.toString()).setRequired(true)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_hours').setLabel('Duration (in Hours)').setStyle(TextInputStyle.Short).setValue(state.durationHours.toString()).setRequired(true))
        );
        await interaction.showModal(modal);
        return true;
    }

    if (interaction.customId === 'btn_gw_settings') {
        const state = ctx.state.giveawayBuilders.get(interaction.user.id);
        if (!state) return interaction.reply({ content: 'Builder session expired.', flags: MessageFlags.Ephemeral });
        const modal = new ModalBuilder().setCustomId('modal_gw_advanced').setTitle('Advanced Settings');
        modal.addComponents(
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_delay_val').setLabel('Delay in Hours (0 to start now)').setStyle(TextInputStyle.Short).setValue(state.startInHours.toString()).setRequired(true)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_host_id').setLabel('Custom Host User ID').setStyle(TextInputStyle.Short).setValue(state.hostId.toString()).setRequired(true)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_role_dur').setLabel('Award Role Duration (Hours) (0=Permanent)').setStyle(TextInputStyle.Short).setValue(state.awardDurationHours ? state.awardDurationHours.toString() : '0').setRequired(true)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_image').setLabel('Image URL (Optional)').setStyle(TextInputStyle.Short).setValue(state.imageUrl || '').setRequired(false)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gw_ping').setLabel('Custom Ping Text (Optional)').setStyle(TextInputStyle.Short).setValue(state.customPing || '').setRequired(false))
        );
        await interaction.showModal(modal);
        return true;
    }

    if (interaction.customId === 'btn_gw_toggle_twitch_lock') {
        const state = ctx.state.giveawayBuilders.get(interaction.user.id);
        if (!state) return interaction.reply({ content: 'Builder session expired.', flags: MessageFlags.Ephemeral });
        state.requireLinkedTwitch = !state.requireLinkedTwitch;
        await sendGiveawayBuilder(interaction, true);
        return true;
    }

    if (interaction.customId === 'btn_gw_cancel') {
        ctx.state.giveawayBuilders.delete(interaction.user.id);
        await interaction.update({ content: '❌ Giveaway cancelled.', embeds: [], components: [] });
        return true;
    }

    if (interaction.customId === 'btn_gw_launch') {
        const state = ctx.state.giveawayBuilders.get(interaction.user.id);
        if (!state || !state.channelId) return interaction.reply({ content: '❌ You must select a Target Channel before launching!', flags: MessageFlags.Ephemeral });
        const targetChannel = await interaction.guild.channels.fetch(state.channelId).catch(() => null);
        if (!targetChannel) return interaction.reply({ content: '❌ Invalid channel selected.', flags: MessageFlags.Ephemeral });

        const startTimeMs = Date.now() + (state.startInHours * 60 * 60 * 1000);
        const endTimeMs   = startTimeMs + (state.durationHours * 60 * 60 * 1000);
        const isPending   = state.startInHours > 0;

        const embed = new EmbedBuilder().setColor(isPending ? '#f1c40f' : '#a8d64d').setTitle(`${isPending ? '⏳ Scheduled' : '🎁'} Giveaway: ${state.quantity}x ${state.prize}`).setFooter({ text: 'FrogBot Giveaways' });
        const claimText = getClaimText(state.awardRoles, false);
        const lockLine = state.requireLinkedTwitch ? '\n🔒 **Anti-Alt Lock:** Linked Twitch Account Required' : '';
        let newDesc = `${state.description}\n\n**Winners:** ${state.winners}\n`;
        if (isPending) newDesc += `**Starts:** <t:${Math.floor(startTimeMs / 1000)}:R>\n**Ends:** <t:${Math.floor(endTimeMs / 1000)}:R>\n`;
        else newDesc += `**Entries:** 0 (0 participants)\n**Ends:** <t:${Math.floor(endTimeMs / 1000)}:R>\n`;
        newDesc += `**Hosted by:** <@${state.hostId}>${lockLine}${claimText}`;

        embed.setDescription(newDesc);
        if (state.imageUrl) embed.setImage(state.imageUrl);
        if (state.requireLinkedTwitch) embed.addFields({ name: '🔒 Anti-Alt Lock', value: 'Must have a linked Twitch account (`/link` or Sync Roles)' });
        if (state.eligibleRoles.length > 0) embed.addFields({ name: '✅ Required Roles', value: state.eligibleRoles.map(id => `<@&${id}>`).join(' ') });
        if (state.blacklistedRoles.length > 0) embed.addFields({ name: '⛔ Blocked Roles', value: state.blacklistedRoles.map(id => `<@&${id}>`).join(' ') });

        let finalPingText = null;
        if (state.customPing) finalPingText = state.customPing;
        else if (process.env.ROLE_GIVEAWAY_PING) finalPingText = `<@&${process.env.ROLE_GIVEAWAY_PING}>`;

        const msg = await targetChannel.send({ content: finalPingText && !isPending ? `${finalPingText} 🎁 A new giveaway has started!` : undefined, embeds: [embed], components: buildLiveGiveawayComponents(isPending, false) });

        db.giveaways.data[msg.id] = {
            channelId: state.channelId,
            prize: state.prize,
            description: state.description,
            quantity: state.quantity,
            winnersCount: state.winners,
            startTime: startTimeMs,
            endTime: endTimeMs,
            status: isPending ? 'pending' : 'active',
            paused: false,
            requireLinkedTwitch: Boolean(state.requireLinkedTwitch),
            eligibleRoles: state.eligibleRoles,
            blacklistedRoles: state.blacklistedRoles,
            entries: {},
            pastWinners: [],
            ended: false,
            hostId: state.hostId,
            awardRoles: state.awardRoles,
            awardDurationHours: state.awardDurationHours,
            imageUrl: state.imageUrl,
            customPing: state.customPing
        };
        db.giveaways.save();
        ctx.state.giveawayBuilders.delete(interaction.user.id);
        await interaction.update({ content: `✅ Giveaway successfully ${isPending ? 'scheduled' : 'launched'} in <#${state.channelId}>!`, embeds: [], components: [] });
        await utils.logToDiscord(`🚀 **Giveaway ${isPending ? 'Scheduled' : 'Launched'}:** Setup a giveaway for \`${state.prize}\` in <#${state.channelId}>${state.requireLinkedTwitch ? ' (Linked Twitch Locked)' : ''}.`);
        return true;
    }

    if (interaction.customId === 'btn_gw_odds') {
        const gw = db.giveaways.data[interaction.message.id];
        if (!gw) return interaction.reply({ content: '❌ Giveaway data not found.', flags: MessageFlags.Ephemeral });
        const entriesObj = normalizeEntries(gw.entries);
        const userTickets = entriesObj[interaction.user.id] || 0;
        const totalTickets = Object.values(entriesObj).reduce((a, b) => a + b, 0);
        const participants = Object.keys(entriesObj).length;
        if (userTickets === 0) {
            return interaction.reply({ content: `📊 **Not Entered Yet:** There are currently **${totalTickets} tickets** across **${participants} participant(s)**. Click **Enter Giveaway** to join!`, flags: MessageFlags.Ephemeral });
        }
        const singleDrawPct = totalTickets > 0 ? (userTickets / totalTickets) * 100 : 0;
        return interaction.reply({ content: `📊 **Your Giveaway Odds:** You hold **${userTickets} / ${totalTickets} tickets** across **${participants} participant(s)** (~**${singleDrawPct.toFixed(1)}%** per draw, **${gw.winnersCount}** winner slot(s)).`, flags: MessageFlags.Ephemeral });
    }

    if (interaction.customId === 'btn_gw_enter') {
        const gw = db.giveaways.data[interaction.message.id];
        if (!gw || gw.ended) return interaction.reply({ content: '❌ This giveaway has ended or no longer exists.', flags: MessageFlags.Ephemeral });
        if (gw.status === 'pending') return interaction.reply({ content: '⏳ This giveaway has not started yet!', flags: MessageFlags.Ephemeral });
        if (gw.paused) return interaction.reply({ content: '⏸️ This giveaway is currently paused.', flags: MessageFlags.Ephemeral });

        const entryKey = `${interaction.message.id}:${interaction.user.id}`;
        if (inFlightEntries.has(entryKey)) {
            return interaction.reply({ content: '⏳ Processing your previous entry click. Please wait a second!', flags: MessageFlags.Ephemeral });
        }
        inFlightEntries.add(entryKey);
        try {
            if (gw.requireLinkedTwitch && !db.userMappings.data[interaction.user.id]) {
                return interaction.reply({ content: '🔒 **Linked Twitch Required:** This giveaway has Anti-Alt Lock enabled. Link your Twitch account first using `/link` (or the **Sync Roles** button), then click Enter again!', flags: MessageFlags.Ephemeral });
            }

            const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
            if (!member) {
                return interaction.reply({ content: '❌ Could not verify your server membership. Please try again.', flags: MessageFlags.Ephemeral });
            }
            if (gw.ended || gw.paused) {
                return interaction.reply({ content: gw.ended ? '❌ This giveaway just ended!' : '⏸️ This giveaway was just paused.', flags: MessageFlags.Ephemeral });
            }
            if (gw.blacklistedRoles.length > 0 && gw.blacklistedRoles.some(r => member.roles.cache.has(r))) {
                return interaction.reply({ content: '⛔ **Entry Denied:** You have a blacklisted role.', flags: MessageFlags.Ephemeral });
            }
            if (gw.eligibleRoles.length > 0 && !gw.eligibleRoles.some(r => member.roles.cache.has(r))) {
                return interaction.reply({ content: '❌ **Entry Denied:** You do not have the required roles.', flags: MessageFlags.Ephemeral });
            }

            gw.entries = normalizeEntries(gw.entries);
            let highestRoleName = 'None';
            let currentTickets = 1;

            if (process.env.ROLE_VIP && member.roles.cache.has(process.env.ROLE_VIP)) { currentTickets = 5; highestRoleName = 'VIP'; }
            else if (process.env.ROLE_SUBSCRIBER && member.roles.cache.has(process.env.ROLE_SUBSCRIBER)) { currentTickets = 4; highestRoleName = 'Subscriber'; }
            else if (constants.ROLE_TWITCH_REGULAR && member.roles.cache.has(constants.ROLE_TWITCH_REGULAR)) { currentTickets = 3; highestRoleName = 'Twitch Regular'; }
            else if (process.env.ROLE_FOLLOWER && member.roles.cache.has(process.env.ROLE_FOLLOWER)) { currentTickets = 2; highestRoleName = 'Follower'; }

            if (!db.userProfiles.data[interaction.user.id]) {
                db.userProfiles.data[interaction.user.id] = { giveawaysEntered: 0, giveawaysWon: 0 };
            }

            const previousTickets = gw.entries[interaction.user.id] || 0;
            if (previousTickets === 0) {
                db.userProfiles.data[interaction.user.id].giveawaysEntered = (db.userProfiles.data[interaction.user.id].giveawaysEntered || 0) + 1;
                db.userProfiles.save();
            }

            if (previousTickets > 0) {
                if (currentTickets > previousTickets) {
                    gw.entries[interaction.user.id] = currentTickets;
                    db.giveaways.save();
                    updateGiveawayLiveEmbed(interaction, gw);
                    return interaction.reply({ content: `✅ **Entries Upgraded!** Upgraded from ${previousTickets} to **${currentTickets} entries**!`, flags: MessageFlags.Ephemeral });
                }
                return interaction.reply({ content: `⚠️ **Already Entered:** You have **${previousTickets} entries**.\n*-# Tip: If you subbed on Twitch, run /sync-roles then click Enter again!*`, flags: MessageFlags.Ephemeral });
            }

            gw.entries[interaction.user.id] = currentTickets;
            db.giveaways.save();
            updateGiveawayLiveEmbed(interaction, gw);
            await interaction.reply({ content: `🎉 **Successfully entered!** Your highest role is **${highestRoleName}**, granting you **${currentTickets} entry ticket(s)**!`, flags: MessageFlags.Ephemeral });
            return true;
        } finally {
            inFlightEntries.delete(entryKey);
        }
    }

    if (interaction.customId === 'btn_gw_leave') {
        const gw = db.giveaways.data[interaction.message.id];
        if (!gw || gw.ended) return interaction.reply({ content: '❌ This giveaway has ended.', flags: MessageFlags.Ephemeral });
        if (gw.status === 'pending') return interaction.reply({ content: '⏳ This giveaway has not started yet!', flags: MessageFlags.Ephemeral });
        gw.entries = normalizeEntries(gw.entries);
        if (!gw.entries[interaction.user.id]) return interaction.reply({ content: '⚠️ You haven\'t entered!', flags: MessageFlags.Ephemeral });
        delete gw.entries[interaction.user.id];
        db.giveaways.save();
        if (db.userProfiles.data[interaction.user.id]) {
            db.userProfiles.data[interaction.user.id].giveawaysEntered = Math.max(0, (db.userProfiles.data[interaction.user.id].giveawaysEntered || 0) - 1);
            db.userProfiles.save();
        }
        updateGiveawayLiveEmbed(interaction, gw);
        await interaction.reply({ content: '✅ **You left the giveaway.**', flags: MessageFlags.Ephemeral });
        return true;
    }

    return false;
}

async function handleModal(interaction) {
    if (interaction.customId === 'modal_gw_edit') {
        const state = ctx.state.giveawayBuilders.get(interaction.user.id);
        if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
        const prize = interaction.fields.getTextInputValue('gw_prize').trim();
        const description = interaction.fields.getTextInputValue('gw_desc') || 'Enter below for a chance to win!';
        const quantity = parseInt(interaction.fields.getTextInputValue('gw_quantity'), 10);
        const winners = parseInt(interaction.fields.getTextInputValue('gw_winners'), 10);
        const durationHours = parseFloat(interaction.fields.getTextInputValue('gw_hours'));

        if (!prize || !Number.isInteger(quantity) || quantity < 1 || !Number.isInteger(winners) || winners < 1 || !Number.isFinite(durationHours) || durationHours <= 0) {
            return interaction.reply({ content: '❌ Quantity & winners must be >= 1, and duration must be > 0 hours.', flags: MessageFlags.Ephemeral });
        }
        state.prize = prize;
        state.description = description;
        state.quantity = quantity;
        state.winners = winners;
        state.durationHours = durationHours;
        await sendGiveawayBuilder(interaction, true);
        return true;
    }

    if (interaction.customId === 'modal_gw_advanced') {
        const state = ctx.state.giveawayBuilders.get(interaction.user.id);
        if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
        const startInHours = parseFloat(interaction.fields.getTextInputValue('gw_delay_val'));
        const awardDurationHours = parseFloat(interaction.fields.getTextInputValue('gw_role_dur'));
        const imageUrl = (interaction.fields.getTextInputValue('gw_image') || '').trim();
        const hostInput = interaction.fields.getTextInputValue('gw_host_id').trim();
        const customPing = interaction.fields.getTextInputValue('gw_ping') || '';

        if (!Number.isFinite(startInHours) || startInHours < 0 || !Number.isFinite(awardDurationHours) || awardDurationHours < 0 || !isValidHttpUrl(imageUrl)) {
            return interaction.reply({ content: '❌ Delays/durations must be >= 0 and Image URL must start with http:// or https://.', flags: MessageFlags.Ephemeral });
        }
        state.startInHours = startInHours;
        state.hostId = /^\d{17,20}$/.test(hostInput) ? hostInput : interaction.user.id;
        state.awardDurationHours = awardDurationHours;
        state.imageUrl = imageUrl;
        state.customPing = customPing;
        await sendGiveawayBuilder(interaction, true);
        return true;
    }

    return false;
}

async function handleSelectMenu(interaction) {
    if (interaction.customId.startsWith('select_gw_')) {
        const gwState = ctx.state.giveawayBuilders.get(interaction.user.id);
        if (!gwState) {
            await interaction.reply({ content: 'Builder session expired.', flags: MessageFlags.Ephemeral });
            return true;
        }
        if (interaction.customId === 'select_gw_channel') { gwState.channelId = interaction.values[0]; await sendGiveawayBuilder(interaction, true); }
        else if (interaction.customId === 'select_gw_eligible') { gwState.eligibleRoles = interaction.values; await sendGiveawayBuilder(interaction, true); }
        else if (interaction.customId === 'select_gw_blacklist') { gwState.blacklistedRoles = interaction.values; await sendGiveawayBuilder(interaction, true); }
        else if (interaction.customId === 'select_gw_award_roles') { gwState.awardRoles = interaction.values; await sendGiveawayBuilder(interaction, true); }
        return true;
    }
    return false;
}

module.exports = {
    init,
    processGiveaways,
    pruneGiveawayBuilders,
    updateGiveawayLiveEmbed,
    handleSlashCommand,
    handleButton,
    handleModal,
    handleSelectMenu
};
