'use strict';
const {
    MessageFlags,
    AttachmentBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    StringSelectMenuBuilder,
    PermissionFlagsBits,
    ChannelType
} = require('discord.js');
const db        = require('../lib/db');
const constants = require('../lib/constants');
const utils     = require('../lib/utils');

const TICKET_CHANNEL_RE = /^ticket-[a-z0-9_-]+-\d{4}$/;
const closingTickets = new Set();

let ctx; // { client, state }

function init(_ctx) {
    ctx = _ctx;
}

function isTicketStaff(member) {
    return Boolean(
        member?.permissions?.has(PermissionFlagsBits.Administrator) ||
        constants.IMMUNE_MOD_ROLES.some(r => member?.roles?.cache?.has(r))
    );
}

function getTicketOpenerId(channel) {
    const topicMatch = channel?.topic?.match(/Ticket Opener:\s*(\d{17,20})/);
    if (topicMatch) return topicMatch[1];
    return channel?.permissionOverwrites?.cache?.find(pw => pw.type === 1 && pw.id !== ctx.client.user.id)?.id || null;
}

function getTicketClaimerId(channel) {
    const match = channel?.topic?.match(/Claimed By:\s*(\d{17,20})/);
    return match ? match[1] : null;
}

function formatTicketDescription(field1Name, subject, field2Name, details) {
    const full = `**${field1Name}:**\n${subject}\n\n**${field2Name}:**\n${details}`;
    return full.length > 4096 ? `${full.slice(0, 4093)}...` : full;
}

async function closeTicket(channel, triggerUser) {
    if (!channel || closingTickets.has(channel.id)) return;
    closingTickets.add(channel.id);

    await channel.send({ content: 'Generating transcript and permanently preserving evidence images...\n*(This channel will close in a few seconds)*' }).catch(() => {});
    try {
        let allMessages = [];
        let lastId;
        for (let i = 0; i < 5; i++) {
            const options = { limit: 100 };
            if (lastId) options.before = lastId;
            const msgs = await channel.messages.fetch(options).catch(() => null);
            if (!msgs || msgs.size === 0) break;
            allMessages.push(...msgs.values());
            lastId = msgs.last().id;
            if (msgs.size < 100) break;
        }

        const transcriptArr = [];
        const allAttachments = [];
        allMessages.reverse().forEach(m => {
            const embeds = m.embeds.length > 0 ? ' [Embed]' : '';
            let attachmentText = '';
            if (m.attachments.size > 0) {
                attachmentText = ` [${m.attachments.size} Attachment(s) Saved]`;
                m.attachments.forEach(a => allAttachments.push({ url: a.url, name: a.name }));
            }
            transcriptArr.push(`[${new Date(m.createdTimestamp).toLocaleString()}] ${m.author.tag}: ${m.content}${embeds}${attachmentText}`);
        });

        const attachment = new AttachmentBuilder(Buffer.from(transcriptArr.join('\n'), 'utf-8'), { name: `${channel.name}-transcript.txt` });

        const openerId = getTicketOpenerId(channel);
        if (openerId) {
            const opener = await ctx.client.users.fetch(openerId).catch(() => null);
            if (opener) {
                await opener.send({
                    content: `🎫 **Ticket Closed:** Your support ticket \`${channel.name}\` has been closed. Here is a copy of your transcript and evidence for your records!`,
                    files: [attachment]
                }).catch(() => {});
            }
        }

        const targetLogChannelId = process.env.CHANNEL_TICKET_LOGS || process.env.CHANNEL_LOGS;
        if (targetLogChannelId) {
            const logChannel = await ctx.client.channels.fetch(targetLogChannelId).catch(() => null);
            if (logChannel) {
                await logChannel.send({
                    content: `🔒 **Ticket Closed:** \`${channel.name}\` was closed by <@${triggerUser.id}>.\nAttached is the full text transcript.`,
                    files: [attachment]
                }).catch(() => {});

                if (allAttachments.length > 0) {
                    await logChannel.send({ content: `📁 **Preserved Evidence for \`${channel.name}\`:**` }).catch(() => {});
                    for (let i = 0; i < allAttachments.length; i += 10) {
                        const chunk = allAttachments.slice(i, i + 10);
                        const filesToUpload = chunk.map(a => new AttachmentBuilder(a.url, { name: a.name }));
                        try {
                            await logChannel.send({ files: filesToUpload });
                        } catch (err) {
                            await logChannel.send({ content: `⚠️ *Could not preserve some files in this chunk.*` }).catch(() => {});
                        }
                    }
                }
            }
        }
    } catch (e) {
        console.error('Error closing ticket:', e);
    }
    setTimeout(() => {
        channel.delete().catch(() => {}).finally(() => closingTickets.delete(channel.id));
    }, 5000);
}

async function handleSlashCommand(interaction) {
    if (interaction.commandName === 'ticket-add-user') {
        if (!isTicketStaff(interaction.member)) {
            await interaction.reply({ content: '❌ Only staff can add users to a ticket.', flags: MessageFlags.Ephemeral });
            return true;
        }
        if (!TICKET_CHANNEL_RE.test(interaction.channel?.name || '')) {
            await interaction.reply({ content: '❌ This command can only be used in an active ticket channel.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const targetUser = interaction.options.getUser('user');
        await interaction.channel.permissionOverwrites.edit(targetUser.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
        await interaction.reply({ content: `✅ Added <@${targetUser.id}> to the ticket.` });
        await utils.logToDiscord(`🛠️ **Ticket Update:** <@${interaction.user.id}> added <@${targetUser.id}> to \`${interaction.channel.name}\`.`, [], process.env.CHANNEL_TICKET_LOGS);
        return true;
    }

    if (interaction.commandName === 'ticket-close') {
        if (!isTicketStaff(interaction.member)) {
            await interaction.reply({ content: '❌ Only staff can run `/ticket-close`.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const targetChannel = interaction.options.getChannel('channel') || interaction.channel;
        if (!TICKET_CHANNEL_RE.test(targetChannel?.name || '')) {
            await interaction.reply({ content: '❌ The targeted channel is not a valid ticket channel.', flags: MessageFlags.Ephemeral });
            return true;
        }
        if (closingTickets.has(targetChannel.id)) {
            await interaction.reply({ content: '⚠️ This ticket is already closing.', flags: MessageFlags.Ephemeral });
            return true;
        }

        await interaction.reply({ content: `✅ Initiating closure sequence for <#${targetChannel.id}>...`, flags: MessageFlags.Ephemeral });
        await closeTicket(targetChannel, interaction.user);
        return true;
    }

    if (interaction.commandName === 'spawn-ticket-menu') {
        const targetChannel = interaction.options.getChannel('channel') || interaction.channel;
        const descriptionText = `Need help? Select an option from the dropdown menu below to open a private ticket with our staff team.\n\n**🎫 General Support**\nQuestions or help with the server\n\n**🎁 Giveaway Claim**\nClaim a giveaway prize\n\n**🔗 Link Twitch Account**\nNeed manual help linking your Twitch?\n\n**🚨 Report a User**\nReport a scammer, spam, or rule-breaker\n\n**🐛 Report a Bug With FrogBot0**\nFound a bug? Let us know`;
        const embed = new EmbedBuilder().setColor('#a8d64d').setTitle('🎫 Support Tickets').setDescription(descriptionText);
        const row = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('select_ticket_reason').setPlaceholder('Select a reason to open a ticket').addOptions(
            { label: 'General Support', description: 'Questions or help with the server', value: 'ticket_support', emoji: '🎫' },
            { label: 'Giveaway Claim', description: 'Claim a giveaway prize', value: 'ticket_claim', emoji: '🎁' },
            { label: 'Link Twitch Account', description: 'Need manual help linking your Twitch?', value: 'ticket_link_twitch', emoji: '🔗' },
            { label: 'Report a User', description: 'Report a scammer, spam, or rule-breaker', value: 'ticket_report_user', emoji: '🚨' },
            { label: 'Report a Bug With FrogBot0', description: 'Found a bug? Let us know', value: 'ticket_report_bug', emoji: '🐛' }
        ));
        await targetChannel.send({ embeds: [embed], components: [row] });
        await interaction.reply({ content: `✅ Ticket menu spawned in <#${targetChannel.id}>`, flags: MessageFlags.Ephemeral });
        await utils.logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> spawned a new Ticket Support menu in <#${targetChannel.id}>.`);
        return true;
    }

    if (interaction.commandName === 'tickets-active') {
        if (!isTicketStaff(interaction.member)) {
            await interaction.reply({ content: '❌ Only staff can view active tickets.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const channels = await interaction.guild.channels.fetch().catch(() => null);
        const activeTickets = channels
            ? [...channels.values()].filter(ch => ch && ch.type === ChannelType.GuildText && TICKET_CHANNEL_RE.test(ch.name || ''))
            : [];
        if (activeTickets.length === 0) {
            await interaction.reply({ content: '✅ There are currently no open support tickets.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const lines = activeTickets.slice(0, 25).map(ch => {
            const openerId = getTicketOpenerId(ch);
            const claimerId = getTicketClaimerId(ch);
            const claimBadge = claimerId ? `Claimed by <@${claimerId}>` : 'Unclaimed';
            return `• <#${ch.id}> - Opener: ${openerId ? `<@${openerId}>` : 'Unknown'} (${claimBadge})`;
        });
        const embed = new EmbedBuilder()
            .setColor('#a8d64d')
            .setTitle(`🎫 Active Support Tickets (${activeTickets.length})`)
            .setDescription(lines.join('\n').slice(0, 4096))
            .setTimestamp();
        await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        return true;
    }

    return false;
}

async function handleButton(interaction) {
    if (interaction.customId === 'btn_ticket_claim') {
        if (!TICKET_CHANNEL_RE.test(interaction.channel?.name || '')) {
            await interaction.reply({ content: '❌ Not a valid ticket channel.', flags: MessageFlags.Ephemeral });
            return true;
        }
        if (!isTicketStaff(interaction.member)) {
            await interaction.reply({ content: '❌ Only staff members can claim or unclaim tickets.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const openerId = getTicketOpenerId(interaction.channel);
        const currentClaimer = getTicketClaimerId(interaction.channel);
        const isUnclaiming = currentClaimer === interaction.user.id;
        const newClaimer = isUnclaiming ? null : interaction.user.id;
        const baseTopic = openerId ? `Ticket Opener: ${openerId}` : 'Ticket';
        const newTopic = newClaimer ? `${baseTopic} | Claimed By: ${newClaimer}` : baseTopic;
        await interaction.channel.setTopic(newTopic).catch(() => {});

        const existingEmbed = interaction.message?.embeds?.[0];
        if (existingEmbed) {
            const updatedEmbed = EmbedBuilder.from(existingEmbed);
            const fields = (existingEmbed.fields || []).filter(f => f.name !== 'Assigned Staff');
            fields.push({ name: 'Assigned Staff', value: newClaimer ? `<@${newClaimer}>` : 'Unclaimed', inline: true });
            updatedEmbed.setFields(fields);
            const actionRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId('btn_ticket_claim')
                    .setLabel(newClaimer ? '🔄 Unclaim Ticket' : '🙋 Claim Ticket')
                    .setStyle(newClaimer ? ButtonStyle.Secondary : ButtonStyle.Primary),
                new ButtonBuilder().setCustomId('btn_ticket_close').setLabel('🔒 Close Ticket').setStyle(ButtonStyle.Danger)
            );
            await interaction.update({ embeds: [updatedEmbed], components: [actionRow] });
        } else {
            await interaction.reply({ content: newClaimer ? `🙋 Ticket claimed by <@${newClaimer}>.` : '🔄 Ticket unclaimed.', flags: MessageFlags.Ephemeral });
        }
        await utils.logToDiscord(`🎫 **Ticket ${newClaimer ? 'Claimed' : 'Unclaimed'}:** <@${interaction.user.id}> ${newClaimer ? 'claimed' : 'unclaimed'} \`${interaction.channel.name}\`.`, [], process.env.CHANNEL_TICKET_LOGS);
        return true;
    }

    if (interaction.customId === 'btn_ticket_close') {
        if (!TICKET_CHANNEL_RE.test(interaction.channel?.name || '')) {
            await interaction.reply({ content: '❌ Not a valid ticket channel.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const openerId = getTicketOpenerId(interaction.channel);
        if (!isTicketStaff(interaction.member) && openerId !== interaction.user.id) {
            await interaction.reply({ content: '❌ Only staff or the ticket opener can close this ticket.', flags: MessageFlags.Ephemeral });
            return true;
        }
        if (closingTickets.has(interaction.channel.id)) {
            await interaction.reply({ content: '⚠️ This ticket is already closing.', flags: MessageFlags.Ephemeral });
            return true;
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await interaction.editReply({ content: '🔒 Closing ticket...' });
        await closeTicket(interaction.channel, interaction.user);
        return true;
    }
    return false;
}

async function handleSelectMenu(interaction) {
    if (interaction.customId === 'select_ticket_reason') {
        const reason = interaction.values[0].replace('ticket_', '');
        let reasonLabel = 'Open a Ticket';
        let input1Label = 'Subject';
        let input1Placeholder = 'A short summary of what you need';
        let input2Label = 'Details';
        let input2Placeholder = 'Describe your question or issue in detail';

        if (reason === 'support') reasonLabel = 'General Support';
        if (reason === 'claim') reasonLabel = 'Giveaway Claim';
        if (reason === 'link_twitch') {
            reasonLabel = 'Twitch Link Request';
            input1Label = 'Exact Twitch Username';
            input1Placeholder = 'e.g., your_twitch_username';
            input2Label = 'What error are you getting?';
            input2Placeholder = 'e.g., The website says ERR_CONNECTION_RESET';
        }
        if (reason === 'report_user') reasonLabel = 'Report a User';
        if (reason === 'report_bug') reasonLabel = 'Report a Bug With FrogBot0';

        const modal = new ModalBuilder().setCustomId(`modal_ticket_${reason}`).setTitle(reasonLabel);
        modal.addComponents(
            new ActionRowBuilder().addComponents(
                new TextInputBuilder().setCustomId('ticket_subject').setLabel(input1Label).setPlaceholder(input1Placeholder).setStyle(TextInputStyle.Short).setMaxLength(150).setRequired(true)
            ),
            new ActionRowBuilder().addComponents(
                new TextInputBuilder().setCustomId('ticket_details').setLabel(input2Label).setPlaceholder(input2Placeholder).setStyle(TextInputStyle.Paragraph).setMaxLength(3500).setRequired(true)
            )
        );
        await interaction.showModal(modal);
        return true;
    }
    return false;
}

async function handleModal(interaction) {
    if (interaction.customId.startsWith('modal_ticket_')) {
        const subject = interaction.fields.getTextInputValue('ticket_subject');
        const details = interaction.fields.getTextInputValue('ticket_details');
        const reason = interaction.customId.replace('modal_ticket_', '');
        let reasonLabel = 'Support';
        let field1Name = 'Subject';
        let field2Name = 'Details';

        if (reason === 'support') reasonLabel = 'General Support';
        if (reason === 'claim') reasonLabel = 'Giveaway Claim';
        if (reason === 'link_twitch') { reasonLabel = 'Twitch Link Request'; field1Name = 'Twitch Username'; field2Name = 'Error Description'; }
        if (reason === 'report_user') reasonLabel = 'Report a User';
        if (reason === 'report_bug') reasonLabel = 'Bug Report';

        if (!db.ticketCounts.data[reason]) db.ticketCounts.data[reason] = 0;
        db.ticketCounts.data[reason]++;
        db.ticketCounts.save();

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const ticketNumStr = String(db.ticketCounts.data[reason]).padStart(4, '0');
        const normalizedReason = reason.toLowerCase().replace(/_/g, '-');
        const safeChannelName = `ticket-${normalizedReason}-${ticketNumStr}`.substring(0, 100);

        const permissionOverwrites = [
            { id: interaction.guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
            { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
            { id: ctx.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] }
        ];
        const staffRoleIds = new Set([process.env.ROLE_MODERATOR, ...constants.IMMUNE_MOD_ROLES].filter(Boolean));
        for (const roleId of staffRoleIds) {
            if (interaction.guild.roles.cache.has(roleId)) {
                permissionOverwrites.push({
                    id: roleId,
                    allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory]
                });
            }
        }

        let createdChannel = null;
        try {
            const ticketChannel = await interaction.guild.channels.create({
                name: safeChannelName,
                type: ChannelType.GuildText,
                topic: `Ticket Opener: ${interaction.user.id}`,
                parent: interaction.channel?.parentId,
                permissionOverwrites: permissionOverwrites
            });
            createdChannel = ticketChannel;
            const embed = new EmbedBuilder()
                .setColor('#a8d64d')
                .setAuthor({ name: `${interaction.user.tag}`, iconURL: interaction.user.displayAvatarURL() })
                .setTitle(`🎫 Ticket #${ticketNumStr}: ${reasonLabel}`)
                .setDescription(formatTicketDescription(field1Name, subject, field2Name, details))
                .addFields({ name: 'Assigned Staff', value: 'Unclaimed', inline: true })
                .setFooter({ text: 'FrogBot Support System' })
                .setTimestamp();
            const actionRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('btn_ticket_claim').setLabel('🙋 Claim Ticket').setStyle(ButtonStyle.Primary),
                new ButtonBuilder().setCustomId('btn_ticket_close').setLabel('🔒 Close Ticket').setStyle(ButtonStyle.Danger)
            );
            const modPing = process.env.ROLE_MODERATOR ? `<@&${process.env.ROLE_MODERATOR}>` : '';

            const safeSubject = subject.replace(/[`\r\n]/g, '').trim();
            let welcomeMsg = `Welcome <@${interaction.user.id}>! ${modPing} A staff member will be with you shortly to help.`;
            if (reason === 'link_twitch') welcomeMsg += `\n\n*Staff: You can use \`/admin-link-user user:@${interaction.user.username} twitch_name:${safeSubject}\` to instantly connect this user!*`;

            await ticketChannel.send({ content: welcomeMsg, embeds: [embed], components: [actionRow] });
            await interaction.editReply({ content: `✅ Ticket successfully created! Head over to <#${ticketChannel.id}>` });
            await utils.logToDiscord(`🎫 **New Ticket:** <@${interaction.user.id}> opened **${safeChannelName}** -> <#${ticketChannel.id}>`, [], process.env.CHANNEL_TICKET_LOGS);
        } catch (err) {
            console.error('Failed to create ticket channel:', err);
            if (createdChannel) {
                await createdChannel.delete('Cleanup orphaned ticket channel after welcome send failure').catch(() => {});
            }
            await interaction.editReply({ content: '❌ Failed to create ticket channel.' });
        }
        return true;
    }
    return false;
}

module.exports = {
    init,
    formatTicketDescription,
    handleSlashCommand,
    handleButton,
    handleSelectMenu,
    handleModal
};
