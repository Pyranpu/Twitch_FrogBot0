'use strict';
const {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    PermissionFlagsBits,
    MessageFlags
} = require('discord.js');
const db        = require('../lib/db');
const constants = require('../lib/constants');
const utils     = require('../lib/utils');

const MAX_POLL_GAMES = 5;
const NUMBER_EMOJIS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'];

let ctx; // { client, state }

function init(_ctx) {
    ctx = _ctx;
}

function isPollMod(interaction) {
    const hasModRole = interaction.member && constants.IMMUNE_MOD_ROLES.some(r => interaction.member.roles?.cache?.has(r));
    const isAdmin = interaction.member?.permissions?.has(PermissionFlagsBits.Administrator);
    return Boolean(isAdmin || hasModRole);
}

function makeProgressBar(votes, totalVotes, width = 10) {
    if (totalVotes <= 0 || votes <= 0) return '⬛'.repeat(width);
    const filled = Math.max(1, Math.round((votes / totalVotes) * width));
    return '🟩'.repeat(Math.min(width, filled)) + '⬛'.repeat(Math.max(0, width - filled));
}

function buildGamePollPayload() {
    const games = Array.isArray(db.gamePoll.data.games) ? db.gamePoll.data.games.slice(0, MAX_POLL_GAMES) : [];
    const totalVotes = games.reduce((sum, g) => sum + (Array.isArray(g.votes) ? g.votes.length : 0), 0);
    const profile = ctx?.state?.cachedBroadcasterProfile || {};
    const displayName = profile.displayName || profile.login || 'Pyranpu';
    const streamUrl = profile.login ? `https://twitch.tv/${profile.login}` : undefined;

    const header = `Submit a game idea for upcoming Variety Chill Game Streams, then vote on what we should play next! Up to **${MAX_POLL_GAMES} games** per poll (**1 submission per person**).`;

    const body = games.length > 0
        ? games.map((g, idx) => {
            const voteCount = Array.isArray(g.votes) ? g.votes.length : 0;
            const pct = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 100) : 0;
            const bar = makeProgressBar(voteCount, totalVotes, 10);
            const submitter = g.submittedBy ? `<@${g.submittedBy}>` : (g.submittedName || 'Community');
            const noteLine = g.note ? `\n> 💬 *${g.note}*` : '';
            return `${NUMBER_EMOJIS[idx]} **${g.title}** - Suggested by ${submitter}\n> ${bar} **${pct}%** (${voteCount} vote${voteCount === 1 ? '' : 's'})${noteLine}`;
        }).join('\n\n')
        : '*No games submitted yet! Click **Submit a Game** below to add the first idea.*';

    const embed = new EmbedBuilder()
        .setColor('#a8d64d')
        .setAuthor({ name: `${displayName} • Community Game Poll`, iconURL: profile.avatarUrl || undefined, url: streamUrl })
        .setTitle('🎮 Vote on the Next Stream Game!')
        .setDescription(`${header}\n\n${body}`)
        .setFooter({ text: `${games.length}/${MAX_POLL_GAMES} games submitted • ${totalVotes} total vote(s) • Click a button to vote or switch` })
        .setTimestamp();

    const components = [];
    if (games.length > 0) {
        const voteRow = new ActionRowBuilder();
        games.forEach((g, idx) => {
            const count = Array.isArray(g.votes) ? g.votes.length : 0;
            const shortLabel = g.title.length > 28 ? `${g.title.slice(0, 27)}…` : g.title;
            voteRow.addComponents(
                new ButtonBuilder()
                    .setCustomId(`btn_gamepoll_vote_${idx}`)
                    .setLabel(`${shortLabel} (${count})`)
                    .setEmoji(NUMBER_EMOJIS[idx])
                    .setStyle(ButtonStyle.Primary)
            );
        });
        components.push(voteRow);
    }

    const actionRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('btn_gamepoll_submit')
            .setLabel(games.length >= MAX_POLL_GAMES ? `Poll Full (${MAX_POLL_GAMES}/${MAX_POLL_GAMES})` : 'Submit a Game')
            .setEmoji('💡')
            .setStyle(ButtonStyle.Success)
            .setDisabled(games.length >= MAX_POLL_GAMES),
        new ButtonBuilder()
            .setCustomId('btn_gamepoll_reset')
            .setLabel('Reset Poll (Mod)')
            .setEmoji('🔄')
            .setStyle(ButtonStyle.Secondary)
    );
    components.push(actionRow);

    return { embeds: [embed], components };
}

async function refreshGamePollMessage() {
    const channelId = db.gamePoll.data.channelId;
    const messageId = db.gamePoll.data.messageId;
    if (!channelId || !messageId || !ctx?.client?.channels?.fetch) return false;
    try {
        const ch = await ctx.client.channels.fetch(channelId).catch(() => null);
        if (!ch) return false;
        const msg = await ch.messages.fetch(messageId).catch(() => null);
        if (!msg) return false;
        await msg.edit(buildGamePollPayload()).catch(() => {});
        return true;
    } catch (_) {
        return false;
    }
}

async function handleButton(interaction) {
    if (!interaction.isButton()) return false;
    const id = interaction.customId;
    if (!id.startsWith('btn_gamepoll_')) return false;

    if (id === 'btn_gamepoll_submit') {
        const games = db.gamePoll.data.games || [];
        if (games.length >= MAX_POLL_GAMES) {
            await interaction.reply({ content: `⚠️ This poll is already full (${MAX_POLL_GAMES}/${MAX_POLL_GAMES} games). Click a vote button above to pick your favorite!`, flags: MessageFlags.Ephemeral });
            return true;
        }
        const existing = games.find(g => g.submittedBy === interaction.user.id);
        if (existing) {
            await interaction.reply({ content: `⚠️ You already submitted **${existing.title}** for this poll (1 submission per person).`, flags: MessageFlags.Ephemeral });
            return true;
        }

        const modal = new ModalBuilder()
            .setCustomId('modal_gamepoll_submit')
            .setTitle('Submit a Game Idea');
        modal.addComponents(
            new ActionRowBuilder().addComponents(
                new TextInputBuilder()
                    .setCustomId('game_title')
                    .setLabel('Game Name')
                    .setPlaceholder('e.g., Stardew Valley, Lethal Company, Minecraft')
                    .setStyle(TextInputStyle.Short)
                    .setMaxLength(60)
                    .setRequired(true)
            ),
            new ActionRowBuilder().addComponents(
                new TextInputBuilder()
                    .setCustomId('game_note')
                    .setLabel('Short Pitch / Note (Optional)')
                    .setPlaceholder('e.g., Cozy multiplayer lobby with chat!')
                    .setStyle(TextInputStyle.Short)
                    .setMaxLength(100)
                    .setRequired(false)
            )
        );
        await interaction.showModal(modal);
        return true;
    }

    if (id === 'btn_gamepoll_reset') {
        if (!isPollMod(interaction)) {
            await interaction.reply({ content: '❌ Only Moderators and Administrators can reset the game poll.', flags: MessageFlags.Ephemeral });
            return true;
        }
        db.gamePoll.data.games = [];
        db.gamePoll.save();
        await interaction.update(buildGamePollPayload());
        await utils.logToDiscord(`🔄 **Game Poll Reset:** <@${interaction.user.id}> cleared the community game poll.`);
        return true;
    }

    if (id.startsWith('btn_gamepoll_vote_')) {
        const idx = parseInt(id.replace('btn_gamepoll_vote_', ''), 10);
        const games = db.gamePoll.data.games || [];
        if (isNaN(idx) || idx < 0 || idx >= games.length) {
            await interaction.reply({ content: '⚠️ That game option is no longer on the poll.', flags: MessageFlags.Ephemeral });
            return true;
        }

        const userId = interaction.user.id;
        const target = games[idx];
        if (!Array.isArray(target.votes)) target.votes = [];
        const alreadyVotedThis = target.votes.includes(userId);

        for (const g of games) {
            if (Array.isArray(g.votes)) {
                g.votes = g.votes.filter(v => v !== userId);
            } else {
                g.votes = [];
            }
        }
        if (!alreadyVotedThis) {
            target.votes.push(userId);
        }

        db.gamePoll.save();
        await interaction.update(buildGamePollPayload());
        return true;
    }

    return false;
}

async function handleModal(interaction) {
    if (!interaction.isModalSubmit() || interaction.customId !== 'modal_gamepoll_submit') return false;

    const games = db.gamePoll.data.games || [];
    if (games.length >= MAX_POLL_GAMES) {
        await interaction.reply({ content: `⚠️ This poll just hit the ${MAX_POLL_GAMES}-game limit! Vote on one of the choices above.`, flags: MessageFlags.Ephemeral });
        return true;
    }

    const existingUser = games.find(g => g.submittedBy === interaction.user.id);
    if (existingUser) {
        await interaction.reply({ content: `⚠️ You already submitted **${existingUser.title}** for this poll (1 submission per person).`, flags: MessageFlags.Ephemeral });
        return true;
    }

    const rawTitle = (interaction.fields.getTextInputValue('game_title') || '').replace(/\s+/g, ' ').trim();
    const rawNote = (interaction.fields.getTextInputValue('game_note') || '').replace(/\s+/g, ' ').trim();
    if (!rawTitle) {
        await interaction.reply({ content: '❌ Please enter a valid game name.', flags: MessageFlags.Ephemeral });
        return true;
    }

    const dup = games.find(g => g.title.toLowerCase() === rawTitle.toLowerCase());
    if (dup) {
        await interaction.reply({ content: `⚠️ **${dup.title}** is already on the poll! Click its vote button instead.`, flags: MessageFlags.Ephemeral });
        return true;
    }

    games.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: rawTitle.slice(0, 60),
        note: rawNote.slice(0, 100),
        submittedBy: interaction.user.id,
        submittedName: interaction.user.username || 'Community',
        votes: []
    });
    db.gamePoll.data.games = games;
    db.gamePoll.save();

    await refreshGamePollMessage();
    await interaction.reply({ content: `✅ Added **${rawTitle}** to the poll (${games.length}/${MAX_POLL_GAMES})!`, flags: MessageFlags.Ephemeral });
    return true;
}

async function handleSlashCommand(interaction) {
    if (interaction.commandName === 'spawn-game-poll') {
        if (!isPollMod(interaction)) {
            await interaction.reply({ content: '❌ You must be an Administrator or Moderator.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const targetChannel = interaction.options?.getChannel?.('channel') || interaction.channel;
        const msg = await targetChannel.send(buildGamePollPayload());
        db.gamePoll.data.channelId = targetChannel.id;
        db.gamePoll.data.messageId = msg.id;
        db.gamePoll.save();
        await interaction.reply({ content: `✅ Live Community Game Poll posted in <#${targetChannel.id}>!`, flags: MessageFlags.Ephemeral });
        return true;
    }

    if (interaction.commandName === 'game-poll-remove') {
        if (!isPollMod(interaction)) {
            await interaction.reply({ content: '❌ You must be an Administrator or Moderator.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const slot = interaction.options.getInteger('slot');
        const games = db.gamePoll.data.games || [];
        if (!slot || slot < 1 || slot > games.length) {
            await interaction.reply({ content: `❌ Invalid slot. Currently there are ${games.length} game(s) on the poll.`, flags: MessageFlags.Ephemeral });
            return true;
        }
        const [removed] = games.splice(slot - 1, 1);
        db.gamePoll.data.games = games;
        db.gamePoll.save();
        await refreshGamePollMessage();
        await interaction.reply({ content: `🗑️ Removed **${removed.title}** (slot #${slot}) from the game poll.`, flags: MessageFlags.Ephemeral });
        return true;
    }

    if (interaction.commandName === 'game-poll-reset') {
        if (!isPollMod(interaction)) {
            await interaction.reply({ content: '❌ You must be an Administrator or Moderator.', flags: MessageFlags.Ephemeral });
            return true;
        }
        db.gamePoll.data.games = [];
        db.gamePoll.save();
        await refreshGamePollMessage();
        await interaction.reply({ content: '🔄 Community Game Poll cleared and ready for 5 new game submissions!', flags: MessageFlags.Ephemeral });
        return true;
    }

    return false;
}

module.exports = {
    MAX_POLL_GAMES,
    init,
    buildGamePollPayload,
    refreshGamePollMessage,
    handleButton,
    handleModal,
    handleSlashCommand
};
