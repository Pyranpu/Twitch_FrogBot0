'use strict';

// ---------------------------------------------------------------------------
// Role IDs & Configuration Constants
// ---------------------------------------------------------------------------

const ROLE_TWITCH_REGULAR = process.env.ROLE_TWITCH_REGULAR || '1526662142936481943';
const ROLE_SKIPPASS        = process.env.ROLE_SKIPPASS || '1534611119086374952';
const TWITCH_CATEGORY_ID       = process.env.TWITCH_CATEGORY_ID || '1526317119996821720';
const QUEUE_STATUS_VC_ID       = process.env.QUEUE_STATUS_VC_ID || '1567703574518038650';
const SUGGESTIONS_FORUM_ID     = process.env.SUGGESTIONS_FORUM_ID || '1560121598919450655';
const GAME_SUGGESTIONS_THREAD_ID = process.env.GAME_SUGGESTIONS_THREAD_ID || '1560124822800039997';
const IMMUNE_MOD_ROLES     = [
    process.env.ROLE_MODERATOR,
    process.env.ROLE_ADMIN,
    process.env.ROLE_HEADADMIN
].filter(Boolean);

module.exports = {
    ROLE_TWITCH_REGULAR,
    ROLE_SKIPPASS,
    TWITCH_CATEGORY_ID,
    QUEUE_STATUS_VC_ID,
    SUGGESTIONS_FORUM_ID,
    GAME_SUGGESTIONS_THREAD_ID,
    IMMUNE_MOD_ROLES
};
