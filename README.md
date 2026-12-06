<div align="center">

# 🐸 FrogBot0

**Custom Twitch and Discord community automation bot built around OAuth role syncing, viewer profiles, giveaways, and support tickets.**

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![discord.js](https://img.shields.io/badge/discord.js-v14-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.js.org/)
[![tmi.js](https://img.shields.io/badge/Twitch-tmi.js-9146FF?style=for-the-badge&logo=twitch&logoColor=white)](https://tmijs.com/)
[![Express](https://img.shields.io/badge/Express-4.x-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)

[What It Does](#-what-it-does) · [Architecture](#-how-it-works) · [Treasure Hunters Archive](#-fortnite-treasure-hunters-season-archive) · [Configuration Pattern](#-core-configuration-pattern-env) · [Project Layout](#-project-layout)

</div>

> **Note:** FrogBot0 is built and tailored specifically for one stream and Discord community, with custom branding and commands wired to that setup. This repository is shared as a project overview and architectural reference to inspire you to design and build your own.

---

## ✨ What It Does

| System | How It Works |
| :--- | :--- |
| **OAuth Role & Nickname Sync** | A lightweight Discord OAuth callback verifies a user's linked Twitch connection and automatically syncs Subscriber, VIP, Follower, Moderator, and server nickname state. |
| **Go-Live & Schedule Sync** | Polls the Twitch Helix API to post live stream announcements with thumbnail previews, updates them once the stream ends, and keeps Discord Scheduled Events aligned with the Twitch schedule. |
| **Viewer Profiles & Leaderboards** | Tracks Twitch chat, Discord messages, emote usage, cheers/bits, gift subs, and collectible badges across `/profile`, `/profile-color`, and `/leaderboard`. |
| **Queue, Giveaways & Tickets** | Runs viewer match queues, weighted giveaways with rerolls (`/giveaway-start`, `/giveaway-reroll`), and private support ticket channels with saved transcripts. |
| **Automessages & Custom Commands** | Supports admin-configured repeating Discord embeds (`/automessage`), custom text triggers, and Twitch chat commands. |

---

## 🔀 How It Works

```mermaid
flowchart LR
    T["Twitch\n(Chat via tmi.js + Helix API)"] <-->|Events, Chat, OAuth| B["FrogBot0\n(Node.js + Express + JSON Store)"]
    B <-->|Slash Commands, Embeds, VC Sync| D["Discord\n(discord.js v14)"]
```

---

## 🏆 Fortnite Treasure Hunters Season Archive

Thanks for the **Fortnite Treasure Hunters** season — unfortunately we did not get the token or any skin; our event drop was **Golden Captain X**.

- **Final Chest Counter:** **13,412** Chests Opened (`9.2936%` Luck at `1/137,500`)
- **Season Stats (`pyranpu`):** Level **331** • **790** Matches • **228** Wins (`28.9%` Win Rate) • **1,244** Kills (`2.21` K/D) • **139h 20m** Play Time (`10m 34s` Avg Match)
- **Playtime Breakdown:** Desktop **4d 1h 15m** (`FortniteClient-Win64-Shipping`, last 30 days) + Mobile **19h 28m** (Nov 6 – Nov 23)

<details>
<summary>📸 Moment in History — End-of-Season Stats (4 Figures)</summary>

| Figure | Snapshot |
| :--- | :--- |
| **Season Card** (`Level 331` / `228 Wins` / `139h 20m`) | ![Chapter 7 Season Treasure Hunters Stats](archive/chest-counter/assets/season-stats.png) |
| **Final OBS Counter** (`13,412` Chests / `9.2936%` Luck) | ![Final OBS Chest Counter](archive/chest-counter/assets/final-counter.png) |
| **Desktop Usage** (`4d 1h 15m` over 30 days) | ![Desktop Usage Time](archive/chest-counter/assets/usage-desktop.png) |
| **Mobile Usage** (`19h 28m`, Nov 6 – Nov 23) | ![Mobile Usage Time](archive/chest-counter/assets/usage-mobile.png) |

</details>

*(Active chest tracking has been retired; the archived OBS overlay, hotkey script, and module remain preserved in [`archive/chest-counter/`](archive/chest-counter/).)*

---

## ⚙️ Core Configuration Pattern (`.env`)

If you are building your own Twitch + Discord integration bot, these are the environment variables needed to connect both platforms and OAuth callbacks:

```env
DISCORD_TOKEN=your_discord_bot_token
DISCORD_CLIENT_ID=your_discord_application_id
DISCORD_CLIENT_SECRET=your_discord_client_secret
DISCORD_GUILD_ID=your_discord_server_id
DISCORD_OAUTH_REDIRECT=https://your-domain.example/auth/discord/callback

TWITCH_CLIENT_ID=your_twitch_client_id
TWITCH_CLIENT_SECRET=your_twitch_client_secret
TWITCH_BROADCASTER_ID=your_twitch_broadcaster_id
TWITCH_BOT_USERNAME=your_twitch_bot_login
TWITCH_BOT_CHAT_TOKEN=oauth:your_twitch_chat_token
TWITCH_REFRESH_TOKEN=your_twitch_refresh_token
TWITCH_BROADCASTER_ACCESS_TOKEN=your_twitch_access_token

# Optional: enables locked broadcaster token upgrade flow at /auth/twitch?key=...
TWITCH_OAUTH_SECRET=choose_a_long_random_secret
CHANNEL_TWITCH_LOGS=optional_discord_channel_id
```

---

## 📁 Project Layout

```text
Twitch_FrogBot0/
├── bot.js                      # Entry point, slash command registration, Discord client events
├── lib/                        # Shared constants, JSON store persistence, Twitch Helix API, helpers
├── modules/                    # Feature handlers (giveaways, profiles, queue, roles, tickets, web server)
├── archive/chest-counter/      # Retired chest counter overlay, hotkey script, module, and season assets
├── test/                       # Self-check unit tests (node --test)
└── package.json                # Node.js >=20 dependencies, syntax check, and test script
```
