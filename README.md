<div align="center">

# 🐸 FrogBot0

**Custom Twitch and Discord community automation bot built around OAuth role syncing, viewer profiles, giveaways, support tickets, and a live stream-counter API.**

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![discord.js](https://img.shields.io/badge/discord.js-v14-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.js.org/)
[![tmi.js](https://img.shields.io/badge/Twitch-tmi.js-9146FF?style=for-the-badge&logo=twitch&logoColor=white)](https://tmijs.com/)
[![Express](https://img.shields.io/badge/Express-4.x-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![Live OBS Overlay](https://img.shields.io/badge/OBS_Sync-chest__obs.html-a8d64d?style=for-the-badge&logo=obsstudio&logoColor=black)](https://pyranpu.github.io/Twitch_FrogBot0/chest_obs.html)

[What It Does](#-what-it-does) · [Architecture](#-how-it-works) · [OBS Sync](#-obs-sync--keyboard-chest-counter) · [Configuration Pattern](#-core-configuration-pattern-env) · [Project Layout](#-project-layout)

</div>

> **Note:** FrogBot0 is built and tailored specifically for one stream and Discord community, with custom branding, commands, and overlays wired to that setup. This repository is shared as a project overview and architectural reference to inspire you to design and build your own.

---

## ✨ What It Does

| System | How It Works |
| :--- | :--- |
| **OAuth Role & Nickname Sync** | A lightweight Discord OAuth callback verifies a user's linked Twitch connection and automatically syncs Subscriber, VIP, Follower, Moderator, and server nickname state. |
| **Go-Live & Schedule Sync** | Polls the Twitch Helix API to post live stream announcements with thumbnail previews, updates them once the stream ends, and keeps Discord Scheduled Events aligned with the Twitch schedule. |
| **Viewer Profiles & Leaderboards** | Tracks Twitch chat, Discord messages, emote usage, cheers/bits, gift subs, and custom collectible badges across `/profile`, `/profile-color`, and `/leaderboard`. |
| **Live Event Counter & Overlay API** | Exposes a local JSON state and action API over Express so Windows keyboard hotkeys (`chest_hotkeys.py`), Twitch chat commands, Discord voice channel names, and an OBS browser source stay in sync. |
| **Queue, Giveaways & Tickets** | Runs viewer match queues, weighted giveaways with rerolls (`/giveaway-start`, `/giveaway-reroll`), and private support ticket channels with saved transcripts. |
| **Automessages & Custom Commands** | Supports admin-configured repeating Discord embeds (`/automessage`), custom text triggers, and Twitch chat relays directly from Discord. |

---

## 🔀 How It Works

```mermaid
flowchart LR
    T["Twitch\n(Chat via tmi.js + Helix API)"] <-->|Events, Chat, OAuth| B["FrogBot0\n(Node.js + Express + JSON Store)"]
    B <-->|Slash Commands, Embeds, VC Sync| D["Discord\n(discord.js v14)"]
    H["Windows Hotkeys\n(chest_hotkeys.py)"] -->|POST /api/chests/action| B
    B -->|GET /api/chests| O["OBS Browser Source\n(Local / Custom Overlay)"]
```

---

## 🎯 OBS Sync & Keyboard Chest Counter

Live OBS browser source preview: [`chest_obs.html`](https://pyranpu.github.io/Twitch_FrogBot0/chest_obs.html)

1. **Keyboard Capture:** [`chest_hotkeys.py`](chest_hotkeys.py) runs locally on Windows and listens for `+` and `-` scan codes to log chest openings in real time without leaving the game.
2. **Bot & Chat Sync:** Each press sends a `POST /api/chests/action` request with `x-api-key` auth to the Express server, updating the live counter, Twitch chat confirmations, and the Discord voice channel display.
3. **OBS Browser Source:** [`chest_obs.html`](chest_obs.html) polls `GET /api/chests` and renders the live count, daily progress, and styling directly inside OBS.

> **Upcoming Season Transition (After Dec 5):** The chest counter will retire as an active channel feature and transition into a **Fortnite season archive** preserving the final chest total and treasure log. The Express-to-OBS sync pipeline stays active for future stream overlays.

---

## ⚙️ Core Configuration Pattern (`.env`)

If you are building your own Twitch + Discord integration bot, these are the environment variables needed to connect both platforms, OAuth callbacks, and local webhook endpoints:

```env
DISCORD_TOKEN=your_discord_bot_token
DISCORD_CLIENT_ID=your_discord_application_id
DISCORD_CLIENT_SECRET=your_discord_client_secret
DISCORD_GUILD_ID=your_discord_server_id
DISCORD_OAUTH_REDIRECT=https://your-domain.example/auth/discord/callback

TWITCH_CLIENT_ID=your_twitch_client_id
TWITCH_CLIENT_SECRET=your_twitch_client_secret
TWITCH_REFRESH_TOKEN=your_twitch_refresh_token
TWITCH_BROADCASTER_ACCESS_TOKEN=your_twitch_access_token

CHEST_API_KEY=choose_a_strong_shared_secret
CHANNEL_TWITCH_LOGS=optional_discord_channel_id
```

---

## 📁 Project Layout

```text
Twitch_FrogBot0/
├── bot.js                # Entry point, slash command registration, Discord client events
├── lib/                  # Shared constants, JSON store persistence, Twitch Helix API, helpers
├── modules/              # Feature handlers (chests, giveaways, profiles, queue, roles, tickets, web server)
├── chest_obs.html        # Custom OBS browser overlay reading live counter state
├── chest_hotkeys.py      # Windows global hotkey listener posting counter updates to the bot API
└── package.json          # Node.js >=20 dependencies and syntax check script
```
