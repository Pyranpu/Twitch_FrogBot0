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
    ChannelType
} = require('discord.js');
const db    = require('../lib/db');
const api   = require('../lib/twitch-api');
const utils = require('../lib/utils');

let ctx; // { client, state }
let _syncUserRoles = null; // injected helper from roles module

function init(_ctx, syncUserRolesHelper = null) {
    ctx = _ctx;
    _syncUserRoles = typeof syncUserRolesHelper === 'function' ? syncUserRolesHelper : syncUserRolesHelper?.syncUserRoles;
    if (!ctx.state.automessageBuilders) {
        ctx.state.automessageBuilders = new Map();
    }
}

async function sendAutomessageBuilder(interaction, isUpdate = false) {
    const state = ctx.state.automessageBuilders.get(interaction.user.id);
    if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
    
    const previewEmbed = new EmbedBuilder().setDescription(state.description || '*Empty Description*');
    if (state.title) previewEmbed.setTitle(state.title);
    if (state.titleUrl) previewEmbed.setURL(state.titleUrl);
    if (state.color) previewEmbed.setColor(state.color);
    if (state.authorName) previewEmbed.setAuthor({ name: state.authorName, iconURL: state.authorIcon || undefined });
    if (state.thumbnailUrl) previewEmbed.setThumbnail(state.thumbnailUrl);
    if (state.imageUrl) previewEmbed.setImage(state.imageUrl);
    if (state.footerText) previewEmbed.setFooter({ text: state.footerText, iconURL: state.footerIcon || undefined });

    const controlEmbed = new EmbedBuilder().setColor('#424075').setTitle('⚙️ Automessage Builder').setDescription(`**Name:** ${state.name}\n**Interval:** Every ${state.intervalHours} Hours\n**Target Channel:** ${state.channelId ? '<#'+state.channelId+'>' : '`Not Selected`'}`);

    const row1 = new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId('select_am_channel').setPlaceholder('Select Target Channel').setChannelTypes(ChannelType.GuildText));
    const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_am_basics').setLabel('⚙️ Basics').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('btn_am_text').setLabel('📝 Text & Color').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('btn_am_author').setLabel('👤 Author/Footer').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('btn_am_images').setLabel('🖼️ Images').setStyle(ButtonStyle.Secondary)
    );
    const row3 = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_am_toggle_clean').setLabel(`🧹 Clean Old: ${state.deletePrevious ? 'ON' : 'OFF'}`).setStyle(state.deletePrevious ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('btn_am_launch').setLabel('🚀 Save & Start Loop').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('btn_am_cancel').setLabel('Cancel').setStyle(ButtonStyle.Danger)
    );

    const payload = { content: '**LIVE PREVIEW:**', embeds: [previewEmbed, controlEmbed], components: [row1, row2, row3] };
    if (isUpdate) await interaction.update(payload);
    else await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
}

async function handleSlashCommand(interaction) {
    if (interaction.commandName === 'link') {
        const oauthUrl = `https://discord.com/api/oauth2/authorize?client_id=${process.env.DISCORD_CLIENT_ID}&redirect_uri=${encodeURIComponent(process.env.DISCORD_OAUTH_REDIRECT)}&response_type=code&scope=identify%20connections`;
        await interaction.reply({
            content: `Click here to link your Twitch to the bot: [Authorize Bot](${oauthUrl})\n\n*(Note: You must have already linked your Twitch account in your personal Discord Settings -> Connections first!)*`,
            flags: MessageFlags.Ephemeral
        });
        return true;
    }

    if (interaction.commandName === 'admin-link-user') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const targetUser = interaction.options.getUser('user');
        const twitchName = interaction.options.getString('twitch_name');

        try {
            const userRes = await api.helixGet('users', { login: twitchName });
            if (!userRes.data.data || userRes.data.data.length === 0) {
                return interaction.editReply(`❌ Could not find a Twitch account with the username **${twitchName}**.`);
            }
            
            const twitchId = userRes.data.data[0].id;
            db.userMappings.data[targetUser.id] = twitchId;
            db.userMappings.save();
            await utils.logToDiscord(`🔗 **Admin Action:** <@${interaction.user.id}> manually linked <@${targetUser.id}> to Twitch account **${twitchName}** (\`${twitchId}\`) bypassing the website.`);
            
            if (_syncUserRoles) {
                const result = await _syncUserRoles(targetUser.id, interaction.guild);
                if (!result.success) return interaction.editReply(`✅ Successfully linked them to **${twitchName}**! However, their automatic role sync failed: ${result.reason}`);

                let msg = `✅ Successfully linked <@${targetUser.id}> to Twitch account **${twitchName}**!\n\n**Their Current Sync Status:**\nFollower: ${result.status.isFollower}\nSubscriber: ${result.status.isSub}\nVIP: ${result.status.isVip}\nModerator: ${result.status.isMod}`;
                if (result.nicknameUpdated) msg += `\n\n👤 **Nickname Updated:** Their server nickname was updated to match!`;
                await interaction.editReply(msg);
            } else {
                await interaction.editReply(`✅ Successfully linked <@${targetUser.id}> to Twitch account **${twitchName}**!`);
            }
        } catch (err) { 
            await interaction.editReply(`❌ Twitch API Error: ${utils.explainTwitchError(err)}`); 
        }
        return true;
    }

    if (interaction.commandName === 'admin-chat-reconnect') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        if (!ctx.state.twitchChatClient) return interaction.editReply('❌ Chat client is not initialized. Check TWITCH_BOT_CHAT_TOKEN in .env!');
        
        try {
            if (ctx.state.twitchChatClient.readyState() === 'OPEN') await ctx.state.twitchChatClient.disconnect();
            await ctx.state.twitchChatClient.connect();
            await utils.logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> manually reconnected the Twitch chat client.`);
            return interaction.editReply(`✅ Successfully forced a reconnect to Twitch Chat!`);
        } catch (e) {
            const errStr = typeof e === 'string' ? e : (e.message || 'Unknown error');
            return interaction.editReply(`❌ Failed to reconnect: ${errStr}\n\n*(If it says "Login authentication failed", your Chat Token is dead. Please generate a non-expiring one via twitchapps.com/tmi)*`);
        }
    }

    if (interaction.commandName === 'custom-command') {
        if (interaction.options.getSubcommand() === 'create') {
            const trigger = interaction.options.getString('trigger').toLowerCase();
            const response = interaction.options.getString('response');
            db.customCommands.data[trigger] = response;
            db.customCommands.save();
            await utils.logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> added custom command \`${trigger}\`.`);
            return interaction.reply({ content: `✅ Custom command **${trigger}** has been saved!\n**Response:** ${response}`, flags: MessageFlags.Ephemeral });
        } else if (interaction.options.getSubcommand() === 'delete') {
            const trigger = interaction.options.getString('trigger').toLowerCase();
            if (!db.customCommands.data[trigger]) return interaction.reply({ content: `❌ Command **${trigger}** does not exist.`, flags: MessageFlags.Ephemeral });
            delete db.customCommands.data[trigger];
            db.customCommands.save();
            await utils.logToDiscord(`🛠️ **Admin Action:** <@${interaction.user.id}> deleted custom command \`${trigger}\`.`);
            return interaction.reply({ content: `✅ Custom command **${trigger}** deleted!`, flags: MessageFlags.Ephemeral });
        } else if (interaction.options.getSubcommand() === 'list') {
            const keys = Object.keys(db.customCommands.data);
            if (keys.length === 0) return interaction.reply({ content: 'No custom commands exist.', flags: MessageFlags.Ephemeral });
            const embed = new EmbedBuilder().setColor('#a8d64d').setTitle('Custom Text Commands').setDescription(keys.map(k => `**${k}**`).join('\n'));
            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }
    }

    if (interaction.commandName === 'auto-responder') {
        const sub = interaction.options.getSubcommand();
        if (sub === 'add') {
            const trig = interaction.options.getString('trigger');
            const resp = interaction.options.getString('response');
            const exact = interaction.options.getBoolean('exact_match') || false;
            db.autoResponses.data[trig] = { response: resp, exact: exact, lastUsed: 0 };
            db.autoResponses.save();
            return interaction.reply({ content: `✅ Created Auto-Response! Trigger: **${trig}** (Exact: ${exact})`, flags: MessageFlags.Ephemeral });
        } else if (sub === 'delete') {
            const trig = interaction.options.getString('trigger');
            delete db.autoResponses.data[trig];
            db.autoResponses.save();
            return interaction.reply({ content: `✅ Deleted Auto-Response for **${trig}**!`, flags: MessageFlags.Ephemeral });
        } else if (sub === 'list') {
            const list = Object.entries(db.autoResponses.data).map(([k,v]) => `\`${k}\` -> "${v.response}" (Exact: ${v.exact})`).join('\n');
            const content = `**Auto-Responses:**\n${list || '*None*'}`;
            return interaction.reply({ content: content.length > 2000 ? content.slice(0, 1997) + '...' : content, flags: MessageFlags.Ephemeral });
        }
    }

    if (interaction.commandName === 'automessage') {
        if (interaction.options.getSubcommand() === 'create') {
            ctx.state.automessageBuilders.set(interaction.user.id, {
                name: 'Reputation Reminder', channelId: null, intervalHours: 12, deletePrevious: false,
                title: 'Say thanks to your fellow Indexers!', titleUrl: '',
                description: 'Give reputation by reacting with the :froggy_rep: emote, thank them in a direct reply, or via the `/reputation user:` command in #bot-commands.\n\nCheck someone\'s reputation before you trade by using `/profile user:` in #bot-commands & by viewing their role.',
                color: '#a8d64d', authorName: '', authorIcon: '', thumbnailUrl: '', imageUrl: '', footerText: '', footerIcon: ''
            });
            await sendAutomessageBuilder(interaction);
            return true;
        } else if (interaction.options.getSubcommand() === 'delete') {
            const name = interaction.options.getString('name');
            if (!db.automessages.data[name]) return interaction.reply({ content: `❌ Automessage **${name}** does not exist.`, flags: MessageFlags.Ephemeral });
            delete db.automessages.data[name];
            db.automessages.save();
            await utils.logToDiscord(`🛑 **Automessage Deleted:** <@${interaction.user.id}> deleted timed message \`${name}\`.`);
            return interaction.reply({ content: `✅ Automessage **${name}** deleted!`, flags: MessageFlags.Ephemeral });
        } else if (interaction.options.getSubcommand() === 'list') {
            const keys = Object.keys(db.automessages.data);
            if (keys.length === 0) return interaction.reply({ content: 'No active automessages.', flags: MessageFlags.Ephemeral });
            const embed = new EmbedBuilder().setColor('#87bdd8').setTitle('Active Automessages').setDescription(keys.map(k => `**${k}** (Every ${db.automessages.data[k].intervalHours}H -> <#${db.automessages.data[k].channelId}>)`).join('\n'));
            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }
    }

    if (interaction.commandName === 'twitch-timer') {
        const sub = interaction.options.getSubcommand();
        if (sub === 'add-global') {
            db.twitchTimers.data.global.push(interaction.options.getString('message'));
            db.twitchTimers.save();
            return interaction.reply({ content: `✅ Added to Global Rotation!`, flags: MessageFlags.Ephemeral });
        } else if (sub === 'add-independent') {
            const msg = interaction.options.getString('message');
            const ival = interaction.options.getInteger('interval');
            db.twitchTimers.data.independent.push({ message: msg, intervalMins: ival, nextPost: Date.now() + (ival * 60000) });
            db.twitchTimers.save();
            return interaction.reply({ content: `✅ Added Independent Timer!`, flags: MessageFlags.Ephemeral });
        } else if (sub === 'delete') {
            const type = interaction.options.getString('type');
            const idx = interaction.options.getInteger('index') - 1;
            // BUG FIX #15: Validate timer delete index bounds and adjust globalIndex
            const targetList = type === 'global' ? db.twitchTimers.data.global : db.twitchTimers.data.independent;
            if (idx < 0 || idx >= targetList.length) {
                return interaction.reply({ content: `❌ Invalid timer index. Must be between 1 and ${targetList.length}.`, flags: MessageFlags.Ephemeral });
            }
            targetList.splice(idx, 1);
            if (type === 'global') {
                if (db.twitchTimers.data.global.length === 0) db.twitchTimers.data.globalIndex = 0;
                else db.twitchTimers.data.globalIndex %= db.twitchTimers.data.global.length;
            }
            db.twitchTimers.save();
            return interaction.reply({ content: `✅ Timer deleted!`, flags: MessageFlags.Ephemeral });
        } else if (sub === 'list') {
            let desc = '**Global Rotation (15m):**\n' + db.twitchTimers.data.global.map((t,i) => `${i+1}. ${t}`).join('\n') + '\n\n**Independent:**\n' + db.twitchTimers.data.independent.map((t,i) => `${i+1}. (${t.intervalMins}m) ${t.message}`).join('\n');
            // BUG FIX #14: Clamp to 2000 chars
            return interaction.reply({ content: desc.substring(0, 2000) || 'None', flags: MessageFlags.Ephemeral });
        }
    }

    return false;
}

async function handleButton(interaction) {
    if (interaction.customId === 'btn_am_toggle_clean') {
        const state = ctx.state.automessageBuilders.get(interaction.user.id);
        if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
        state.deletePrevious = !state.deletePrevious;
        await sendAutomessageBuilder(interaction, true);
        return true;
    }
    if (interaction.customId === 'btn_am_basics') {
        const state = ctx.state.automessageBuilders.get(interaction.user.id);
        if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
        const modal = new ModalBuilder().setCustomId('modal_am_basics').setTitle('Automessage Settings');
        modal.addComponents(
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_name').setLabel('Message Name (Admin Reference)').setStyle(TextInputStyle.Short).setValue(state.name).setRequired(true)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_hours').setLabel('Repeating Interval (In Hours)').setStyle(TextInputStyle.Short).setValue(state.intervalHours.toString()).setRequired(true))
        );
        await interaction.showModal(modal);
        return true;
    }
    if (interaction.customId === 'btn_am_text') {
        const state = ctx.state.automessageBuilders.get(interaction.user.id);
        if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
        const modal = new ModalBuilder().setCustomId('modal_am_text').setTitle('Embed Text & Color');
        modal.addComponents(
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_title').setLabel('Title (Optional)').setStyle(TextInputStyle.Short).setValue(state.title || '').setRequired(false)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_url').setLabel('Title URL (Optional)').setStyle(TextInputStyle.Short).setValue(state.titleUrl || '').setRequired(false)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_desc').setLabel('Description (Optional)').setStyle(TextInputStyle.Paragraph).setValue(state.description || '').setRequired(false)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_color').setLabel('Hex Color Code (Optional)').setStyle(TextInputStyle.Short).setValue(state.color || '').setRequired(false))
        );
        await interaction.showModal(modal);
        return true;
    }
    if (interaction.customId === 'btn_am_author') {
        const state = ctx.state.automessageBuilders.get(interaction.user.id);
        if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
        const modal = new ModalBuilder().setCustomId('modal_am_author').setTitle('Author & Footer');
        modal.addComponents(
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_author_name').setLabel('Author Name (Optional)').setStyle(TextInputStyle.Short).setValue(state.authorName || '').setRequired(false)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_author_icon').setLabel('Author Icon URL (Optional)').setStyle(TextInputStyle.Short).setValue(state.authorIcon || '').setRequired(false)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_footer_text').setLabel('Footer Text (Optional)').setStyle(TextInputStyle.Short).setValue(state.footerText || '').setRequired(false)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_footer_icon').setLabel('Footer Icon URL (Optional)').setStyle(TextInputStyle.Short).setValue(state.footerIcon || '').setRequired(false))
        );
        await interaction.showModal(modal);
        return true;
    }
    if (interaction.customId === 'btn_am_images') {
        const state = ctx.state.automessageBuilders.get(interaction.user.id);
        if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
        const modal = new ModalBuilder().setCustomId('modal_am_images').setTitle('Images');
        modal.addComponents(
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_thumb').setLabel('Thumbnail URL (Small Right Image) (Optional)').setStyle(TextInputStyle.Short).setValue(state.thumbnailUrl || '').setRequired(false)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('am_image').setLabel('Large Image URL (Optional)').setStyle(TextInputStyle.Short).setValue(state.imageUrl || '').setRequired(false))
        );
        await interaction.showModal(modal);
        return true;
    }
    if (interaction.customId === 'btn_am_cancel') { 
        ctx.state.automessageBuilders.delete(interaction.user.id); 
        await interaction.update({ content: '❌ Automessage cancelled.', embeds: [], components: [] }); 
        return true;
    }
    if (interaction.customId === 'btn_am_launch') {
        const state = ctx.state.automessageBuilders.get(interaction.user.id);
        if (!state || !state.channelId) return interaction.reply({ content: '❌ You must select a Target Channel before launching!', flags: MessageFlags.Ephemeral });
        if (!state.description && !state.title && !state.imageUrl) return interaction.reply({ content: '❌ The embed must have at least a Title, Description, or an Image to send.', flags: MessageFlags.Ephemeral });
        
        const firstPost = Date.now() + (state.intervalHours * 60 * 60 * 1000);
        db.automessages.data[state.name] = {
            channelId: state.channelId,
            intervalHours: state.intervalHours,
            deletePrevious: state.deletePrevious,
            lastMessageId: null,
            nextPostTime: firstPost,
            title: state.title,
            titleUrl: state.titleUrl,
            description: state.description,
            color: state.color,
            authorName: state.authorName,
            authorIcon: state.authorIcon,
            thumbnailUrl: state.thumbnailUrl,
            imageUrl: state.imageUrl,
            footerText: state.footerText,
            footerIcon: state.footerIcon
        };
        db.automessages.save();
        ctx.state.automessageBuilders.delete(interaction.user.id);
        await interaction.update({ content: `✅ Automessage **${state.name}** is active! It will post to <#${state.channelId}> every ${state.intervalHours} hour(s).`, embeds: [], components: [] });
        await utils.logToDiscord(`🚀 **Automessage Launched:** Scheduled \`${state.name}\` to run every ${state.intervalHours} hours.`);
        return true;
    }
    return false;
}

async function handleModal(interaction) {
    if (interaction.customId.startsWith('modal_am_')) {
        const state = ctx.state.automessageBuilders.get(interaction.user.id);
        if (!state) return interaction.reply({ content: 'Session expired.', flags: MessageFlags.Ephemeral });
        if (interaction.customId === 'modal_am_basics') {
            state.name = interaction.fields.getTextInputValue('am_name');
            state.intervalHours = parseFloat(interaction.fields.getTextInputValue('am_hours')) || 12;
        } else if (interaction.customId === 'modal_am_text') {
            state.title = interaction.fields.getTextInputValue('am_title') || '';
            state.titleUrl = interaction.fields.getTextInputValue('am_url') || '';
            state.description = interaction.fields.getTextInputValue('am_desc') || '';
            let colorIn = interaction.fields.getTextInputValue('am_color') || '';
            if (colorIn && !colorIn.startsWith('#')) colorIn = '#' + colorIn;
            state.color = colorIn;
        } else if (interaction.customId === 'modal_am_author') {
            state.authorName = interaction.fields.getTextInputValue('am_author_name') || '';
            state.authorIcon = interaction.fields.getTextInputValue('am_author_icon') || '';
            state.footerText = interaction.fields.getTextInputValue('am_footer_text') || '';
            state.footerIcon = interaction.fields.getTextInputValue('am_footer_icon') || '';
        } else if (interaction.customId === 'modal_am_images') {
            state.thumbnailUrl = interaction.fields.getTextInputValue('am_thumb') || '';
            state.imageUrl = interaction.fields.getTextInputValue('am_image') || '';
        }
        await sendAutomessageBuilder(interaction, true);
        return true;
    }
    return false;
}

async function handleSelectMenu(interaction) {
    if (interaction.customId === 'select_am_channel') {
        const amState = ctx.state.automessageBuilders.get(interaction.user.id);
        if (amState) {
            amState.channelId = interaction.values[0];
            await sendAutomessageBuilder(interaction, true);
            return true;
        }
    }
    return false;
}

module.exports = {
    init,
    sendAutomessageBuilder,
    handleSlashCommand,
    handleButton,
    handleModal,
    handleSelectMenu
};
