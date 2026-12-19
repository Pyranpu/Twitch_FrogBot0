<div align="center">

# 🐸 FrogBot0 (v3.0)

**The custom Twitch and Discord community bot built for the [Pyranpu](https://twitch.tv/pyranpu) stream and Discord server.**

[What FrogBot0 Does](#-what-frogbot0-does) · [How Viewers Use It](#-how-viewers-use-it) · [Treasure Hunters Archive](#-fortnite-treasure-hunters-season-archive) · [Why This Repo Is Public](#-why-this-repo-is-public)

</div>

> **Feature Preview Only:** FrogBot0 is built specifically for Pyranpu's Twitch channel and Discord community. It is **not** meant to be installed or self-hosted. This repository is public so community members can see what the bot does, check how their linked roles and perks work, and browse the code for transparency.

## ✨ What FrogBot0 Does

FrogBot0 connects Twitch chat and Discord so everything stays synced in one place without anyone having to juggle separate bots or manual updates.

| Feature | What It Means for Viewers |
| :--- | :--- |
| **Local-Time Schedule & Community Game Poll** | Displays every upcoming Twitch stream and Discord event in your own local timezone inside `#twitch-schedule`. Right underneath, viewers can pitch ideas for Variety Chill Game Streams (up to 5 games per poll, 1 submission per person) and vote live. The leading game syncs straight to the Twitch schedule, and the poll resets automatically after each Variety stream for the next one. |
| **Interactive Viewer Queue** | Join, leave, and check your spot in line from either Twitch chat (`!join`, `!pos`) or buttons in `#twitch-queue`. Includes Voice Ready-Check badges, Discord DM alerts when it is your turn, Sprite Skip Pass boosts (`!usepass`), and a live `🟢 Queue: OPEN` / `🔴 Queue: CLOSED` voice channel indicator that works for off-stream queues too. |
| **Linked-Twitch Giveaways & Live Odds** | Verifies linked Twitch accounts automatically and includes a **My Odds** button so you can see your exact entry multiplier (`2x` Follower, `3x` Subscriber/Founder, `4x` VIP/Mod) before the draw. |
| **Automatic Role & Nickname Sync** | Links your Twitch and Discord accounts 1-to-1 so Follower, Subscriber, Founder, VIP, Moderator, and Donator roles stay up to date automatically, with a 1-click **Sync My Roles** button in `#twitch-role-perks`. |
| **Viewer Profiles & Leaderboards** | Tracks your Twitch and Discord chat messages, emotes, giveaway wins, cheers/bits, gifted subs, and collectible badges across `/profile`, `!profile`, and `/leaderboard` (plus custom `/profile-color` accents for Subs and VIPs). |
| **Clips, Pings & Support Tickets** | Auto-shares trending Twitch clips and highlights, manages self-serve ping roles in `#twitch-roles`, and runs private support tickets with saved transcripts if you ever need manual linking or help from mods. |

## 🕹️ How Viewers Use It

- **Link your account once:** Run `/link` in Discord (or open a manual **"🔗 Link Twitch Account"** ticket if you prefer skipping OAuth) so your Twitch roles, giveaway multipliers, and queue DM alerts all connect automatically.
- **Vote on Variety streams:** Browse Joan's Steam library and discuss picks in `Monday Game Suggestions`, then head to `#twitch-schedule` to submit a game or vote on the live 5-game poll.
- **Hop into games or sprite queues:** Watch the live Queue Status voice channel to see when the queue is open, then jump in from `#twitch-queue` or Twitch chat (`!join`).
- **Check your stats anytime:** Use `/profile` in Discord or `!profile` in Twitch chat to view your Frog Pond card and unlocked badges.

## 🏆 Fortnite Treasure Hunters Season Archive

Thanks for the **Fortnite Treasure Hunters** season! Unfortunately we did not get the token or any skin; our event drop was **Golden Captain X**.

- **Final Chest Counter:** **13,412** Chests Opened (`9.2936%` Luck at `1/137,500`)
- **Season Stats (`pyranpu`):** Level **331** • **790** Matches • **228** Wins (`28.9%` Win Rate) • **1,244** Kills (`2.21` K/D) • **139h 20m** Play Time (`10m 34s` Avg Match)
- **Playtime Breakdown:** Desktop **4d 1h 15m** (`FortniteClient-Win64-Shipping`, last 30 days) + Mobile **19h 28m** (Nov 6 - Nov 23)

<details>
<summary>📸 Moment in History - End-of-Season Stats (4 Figures)</summary>

| Figure | Snapshot |
| :--- | :--- |
| **Season Card** (`Level 331` / `228 Wins` / `139h 20m`) | ![Chapter 7 Season Treasure Hunters Stats](archive/chest-counter/assets/season-stats.png) |
| **Final OBS Counter** (`13,412` Chests / `9.2936%` Luck) | ![Final OBS Chest Counter](archive/chest-counter/assets/final-counter.png) |
| **Desktop Usage** (`4d 1h 15m` over 30 days) | ![Desktop Usage Time](archive/chest-counter/assets/usage-desktop.png) |
| **Mobile Usage** (`19h 28m`, Nov 6 - Nov 23) | ![Mobile Usage Time](archive/chest-counter/assets/usage-mobile.png) |

</details>

*(Active chest tracking has been retired, and the old Chests Opened voice channel now serves as the live Queue Status indicator. The archived overlay and season assets remain preserved in [`archive/chest-counter/`](archive/chest-counter/).)*

## 🔍 Why This Repo Is Public

This repository is shared purely for **community transparency** (so anyone linking their Twitch account can verify what FrogBot0 reads and stores) and as an **open feature preview**.

<details>
<summary>🛠️ Behind the Scenes (For Curious Developers)</summary>

- Built with **Node.js**, **discord.js v14**, **tmi.js**, **Express**, and the **Twitch Helix API**.
- Uses local JSON persistence (no external database required) and runs with automated `node --test` checks.
- Organized into `bot.js`, `lib/` (Twitch API and storage helpers), `modules/` (feature handlers), `test/`, and `archive/chest-counter/`.

</details>
