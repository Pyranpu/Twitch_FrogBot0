'use strict';

// ---------------------------------------------------------------------------
// Hardcoded Role IDs & Configuration Constants
// ---------------------------------------------------------------------------

const ROLE_TWITCH_REGULAR = process.env.ROLE_TWITCH_REGULAR || '1526662142936481943';
const ROLE_SKIPPASS        = process.env.ROLE_SKIPPASS || '1534611119086374952';
const IMMUNE_MOD_ROLES     = [
    process.env.ROLE_MODERATOR,
    process.env.ROLE_ADMIN,
    process.env.ROLE_HEADADMIN
].filter(Boolean);

const CHEST_VC_ID = process.env.CHEST_VC_ID || '1567703574518038650';

module.exports = {
    ROLE_TWITCH_REGULAR,
    ROLE_SKIPPASS,
    IMMUNE_MOD_ROLES,
    CHEST_VC_ID
};
