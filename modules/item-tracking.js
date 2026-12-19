'use strict';
const db = require('../lib/db');

let ctx; // { client, state }
let activeMatch = null; // Stores the planned matchmaking round

function init(_ctx) {
    ctx = _ctx;
}

function getActiveMatch() {
    return activeMatch;
}

function setActiveMatch(val) {
    activeMatch = val;
}

function sendChat(channel, message) {
    if (ctx && ctx.state && ctx.state.twitchChatClient) {
        return ctx.state.twitchChatClient.say(channel, message).catch(() => {});
    }
}

function handleMatchmaking(trigger, action, args, channel, isMod) {
    if (!isMod) return false;

    // --- MATCHMAKING ENGINE (!match / !m / !comatch / !cm) ---
    if (action === 'match' || action === 'm' || action === 'comatch' || action === 'cm') {
        const isCoMatch = (action === 'comatch' || action === 'cm');
        const rawArgs = trigger === '!q' ? args.slice(2) : args.slice(1);
        const targetUsers = rawArgs.map(u => u.replace('@', '').toLowerCase()).filter(u => u !== '');

        let host2 = null;
        let participants = [];

        // 1. Identify Host 2 vs Regular Viewers
        if (isCoMatch) {
            if (targetUsers.length === 0) {
                sendChat(channel, "⚠️ Format: !comatch @host2 [@viewer1 @viewer2]");
                return true;
            }
            host2 = targetUsers[0];
            participants = targetUsers.slice(1);
        } else {
            participants = targetUsers;
        }

        // 2. Auto-fill Party Pool if names are not manually specified
        const maxViewers = isCoMatch ? 2 : 3;
        if (participants.length === 0) {
            const uniqueUsers = new Set();

            // Option 1 (Smart Party Memory): Include anyone currently holding an active [HAS] item first
            if (db.queue.data.smartMatch) {
                const activeEntries = Object.entries(db.borrows.data.items)
                    .filter(([, data]) => data.status === 'active')
                    .sort((a, b) => a[1].date - b[1].date);
                for (const [, data] of activeEntries) {
                    const rec = data.recipient.toLowerCase();
                    if (rec !== host2) {
                        uniqueUsers.add(rec);
                        if (uniqueUsers.size >= maxViewers) break;
                    }
                }
            }

            // Fill remaining party slots chronologically from inactive [WANTS] requests
            if (uniqueUsers.size < maxViewers) {
                const inactiveEntries = Object.entries(db.borrows.data.items)
                    .filter(([, data]) => data.status === 'inactive')
                    .sort((a, b) => a[1].date - b[1].date);
                for (const [, data] of inactiveEntries) {
                    const rec = data.recipient.toLowerCase();
                    if (rec !== host2) {
                        uniqueUsers.add(rec);
                        if (uniqueUsers.size >= maxViewers) break;
                    }
                }
            }
            participants = Array.from(uniqueUsers);
        } else {
            participants = participants.slice(0, maxViewers);
        }

        // 3. Assemble the Match Queue (Host 2 included if they have an active or inactive item)
        let matchQueue = [];
        if (host2) {
            const host2HasEntry = Object.entries(db.borrows.data.items).some(([, data]) =>
                data?.recipient?.toLowerCase() === host2 && (data.status === 'inactive' || data.status === 'active')
            );
            if (host2HasEntry) matchQueue.push(host2);
        }
        matchQueue = matchQueue.concat(participants);

        if (matchQueue.length === 0) {
            sendChat(channel, "⚠️ No active or pending requests found to build a match!");
            return true;
        }

        activeMatch = { hostSupplies: null, host2Supplies: [], transfers: [], returnsToHost: [], unfulfilled: [], users: matchQueue };
        let hostHasSupplied = false;
        let host2SupplyCount = 0;
        const usedTransferIds = new Set();

        for (const user of matchQueue) {
            const userInactiveItems = Object.entries(db.borrows.data.items)
                .filter(([, data]) => data?.recipient?.toLowerCase() === user && data.status === 'inactive')
                .sort((a, b) => a[1].date - b[1].date);
            let fulfilledThisRound = false;

            // PASS 1: Aggressively search for a Transfer for ANY of their requested items first
            for (const [inactiveId, inactiveData] of userInactiveItems) {
                if (fulfilledThisRound) break;

                const reqName = (inactiveData.item || '').trim().toLowerCase();

                const possibleTransfer = Object.entries(db.borrows.data.items).find(([activeId, activeData]) => {
                    if (activeData?.status !== 'active' || usedTransferIds.has(activeId)) return false;
                    // BUG FIX #21: Prevent self-match where user transfers from themselves
                    if (activeData?.recipient?.toLowerCase() === user) return false;
                    return reqName === (activeData.item || '').trim().toLowerCase();
                });

                if (possibleTransfer) {
                    usedTransferIds.add(possibleTransfer[0]);
                    activeMatch.transfers.push({
                        from: possibleTransfer[1].recipient.toLowerCase(),
                        to: user,
                        item: inactiveData.item,
                        oldId: possibleTransfer[0],
                        newId: inactiveId
                    });
                    fulfilledThisRound = true;
                }
            }

            // PASS 2: If no transfer is possible, fall back to Host Supply for their earliest chronological item
            if (!fulfilledThisRound) {
                for (const [inactiveId, inactiveData] of userInactiveItems) {
                    if (fulfilledThisRound) break;

                    if (user === host2) {
                        if (!hostHasSupplied) {
                            activeMatch.hostSupplies = { to: user, item: inactiveData.item, newId: inactiveId };
                            hostHasSupplied = true;
                            fulfilledThisRound = true;
                        }
                    } else {
                        if (!hostHasSupplied) {
                            activeMatch.hostSupplies = { to: user, item: inactiveData.item, newId: inactiveId };
                            hostHasSupplied = true;
                            fulfilledThisRound = true;
                        } else if (host2 && host2SupplyCount < 1) {
                            activeMatch.host2Supplies.push({ from: host2, to: user, item: inactiveData.item, newId: inactiveId });
                            host2SupplyCount++;
                            fulfilledThisRound = true;
                        }
                    }
                }
            }

            // Only mark as unfulfilled if they actually wanted an item this round and did not get one
            if (!fulfilledThisRound && userInactiveItems.length > 0) {
                activeMatch.unfulfilled.push(user);
            }
        }

        // 4. Prompt Returns for un-transferred active [HAS] items
        for (const user of matchQueue) {
            const userActiveItems = Object.entries(db.borrows.data.items)
                .filter(([, data]) => data?.recipient?.toLowerCase() === user && data.status === 'active');
            for (const [activeId, activeData] of userActiveItems) {
                if (!usedTransferIds.has(activeId)) {
                    activeMatch.returnsToHost.push({
                        user: user,
                        item: activeData.item,
                        oldId: activeId,
                        owner: activeData.owner
                    });
                    usedTransferIds.add(activeId);
                }
            }
        }

        let planMsg = `⚔️ Match Planned! `;
        if (activeMatch.hostSupplies) planMsg += `@${channel.replace('#', '')} hands "${activeMatch.hostSupplies.item}" to @${activeMatch.hostSupplies.to}. `;
        activeMatch.host2Supplies.forEach(h2 => planMsg += `@${h2.from} hands "${h2.item}" to @${h2.to}. `);
        activeMatch.transfers.forEach(t => planMsg += `@${t.from} passes "${t.item}" to @${t.to}. `);
        activeMatch.returnsToHost.forEach(r => planMsg += `@${r.user} returns "${r.item}" to @${r.owner}. `);

        if (activeMatch.unfulfilled.length > 0) planMsg += `${activeMatch.unfulfilled.map(u => `@${u}`).join(', ')} join(s) but get no new items this round. `;
        planMsg += `Type !confirm (!c) to execute or !cancel (!x) to abort.`;

        sendChat(channel, planMsg);
        return true;
    }

    if (action === 'confirm' || action === 'c') {
        if (!activeMatch) {
            sendChat(channel, "⚠️ No active match to confirm! Type !match (!m) to plan one.");
            return true;
        }

        let skippedCount = 0;

        // Process Host 1 Supply
        if (activeMatch.hostSupplies) {
            const item = db.borrows.data.items[activeMatch.hostSupplies.newId];
            if (item) item.status = 'active';
            else skippedCount++;
        }

        // Process Host 2 Supply & Override Ownership
        if (activeMatch.host2Supplies) {
            activeMatch.host2Supplies.forEach(h2 => {
                const item = db.borrows.data.items[h2.newId];
                if (item) {
                    item.status = 'active';
                    item.owner = h2.from;
                } else {
                    skippedCount++;
                }
            });
        }

        // Process Transfers (preserve original owner from oldId)
        activeMatch.transfers.forEach(t => {
            const oldItem = db.borrows.data.items[t.oldId];
            const newItem = db.borrows.data.items[t.newId];
            if (oldItem) oldItem.status = 'returned';
            else skippedCount++;
            if (newItem) {
                newItem.status = 'active';
                if (oldItem && oldItem.owner) newItem.owner = oldItem.owner;
            } else {
                skippedCount++;
            }
        });

        // Process Returns to Owners
        activeMatch.returnsToHost.forEach(r => {
            const oldItem = db.borrows.data.items[r.oldId];
            if (oldItem) oldItem.status = 'returned';
            else skippedCount++;
        });

        db.borrows.save();
        activeMatch = null;
        const skippedNote = skippedCount > 0 ? ` (${skippedCount} stale/deleted item(s) skipped)` : '';
        sendChat(channel, `✅ Match confirmed! Inventories have been updated.${skippedNote}`);
        return true;
    }

    if (action === 'cancel' || action === 'x') {
        if (!activeMatch) {
            sendChat(channel, "⚠️ No active match to cancel!");
            return true;
        }
        activeMatch = null;
        sendChat(channel, "❌ Match aborted. Inventories were not changed.");
        return true;
    }

    return false;
}

function handleItemCommands(trigger, args, channel, isMod) {
    if (!isMod) return false;

    // --- ITEM TRACKING SYSTEM ---
    if (trigger === '!lend') {
        if (args.length < 3) {
            sendChat(channel, `⚠️ Format: !lend @recipient [item] OR !lend @recipient @owner [item]`);
            return true;
        }

        const recipient = args[1].replace('@', '').toLowerCase();
        let owner = channel.replace('#', '').toLowerCase();
        let itemStartIndex = 2;

        if (args[2] && args[2].startsWith('@')) {
            owner = args[2].replace('@', '').toLowerCase();
            itemStartIndex = 3;
        }

        const rawItemInput = args.slice(itemStartIndex).join(' ');
        const item = rawItemInput.trim();
        if (!item) {
            sendChat(channel, `⚠️ You must specify an item name!`);
            return true;
        }

        // BUG FIX #15: Use finite numeric IDs to avoid collisions and NaN keys
        const allIds = Object.keys(db.borrows.data.items).map(Number).filter(Number.isFinite);
        const id = allIds.length > 0 ? Math.max(...allIds) + 1 : 1;

        db.borrows.data.items[id] = { recipient, owner, item, status: 'active', counted: false, date: Date.now() };
        db.borrows.save();

        sendChat(channel, `📋 @${recipient} has borrowed "${item}" from @${owner}! (Tracking ID: ${id}) -> Type !return ${id} when given back, or !clearitem ${id} to cancel without counting.`);
        return true;
    }

    if (trigger === '!request' || trigger === '!req') {
        if (args.length < 3) {
            sendChat(channel, `⚠️ Format: !request @recipient [item]`);
            return true;
        }

        const recipient = args[1].replace('@', '').toLowerCase();
        let owner = channel.replace('#', '').toLowerCase();
        let itemStartIndex = 2;

        if (args[2] && args[2].startsWith('@')) {
            owner = args[2].replace('@', '').toLowerCase();
            itemStartIndex = 3;
        }

        const rawItemInput = args.slice(itemStartIndex).join(' ');
        const item = rawItemInput.trim();
        if (!item) {
            sendChat(channel, `⚠️ You must specify an item name!`);
            return true;
        }

        // BUG FIX #15: Use finite numeric IDs to avoid collisions and NaN keys
        const allIds = Object.keys(db.borrows.data.items).map(Number).filter(Number.isFinite);
        const id = allIds.length > 0 ? Math.max(...allIds) + 1 : 1;

        db.borrows.data.items[id] = { recipient, owner, item, status: 'inactive', counted: false, date: Date.now() };
        db.borrows.save();

        sendChat(channel, `📋 [WANTS] @${recipient} has a pending request for "${item}"! (Tracking ID: ${id}) -> Waiting for !match.`);
        return true;
    }

    if (trigger === '!transfer') {
        if (args.length < 3) {
            sendChat(channel, `⚠️ Format: !transfer [ID] @new_recipient`);
            return true;
        }
        const id = args[1];
        const newRecipient = args[2].replace('@', '').toLowerCase();

        if (!db.borrows.data.items[id]) {
            sendChat(channel, `⚠️ Invalid ID. Could not find item #${id}.`);
            return true;
        }
        if (db.borrows.data.items[id].status === 'returned') {
            sendChat(channel, `⚠️ Item #${id} was already returned to the owner!`);
            return true;
        }

        const oldRecipient = db.borrows.data.items[id].recipient;
        db.borrows.data.items[id].recipient = newRecipient;
        db.borrows.data.items[id].counted = false; // New recipient gets counted on return/confirm
        db.borrows.save();

        const transMsg = `🔄 Item #${id} ("${db.borrows.data.items[id].item}") has been passed from @${oldRecipient} to @${newRecipient}! It still belongs to @${db.borrows.data.items[id].owner}.`;
        sendChat(channel, transMsg);
        return true;
    }

    if (trigger === '!setowner' || trigger === '!owner') {
        if (args.length < 3) {
            sendChat(channel, `⚠️ Format: !setowner [ID] @new_owner`);
            return true;
        }
        const id = args[1];
        const newOwner = args[2].replace('@', '').toLowerCase();

        if (!db.borrows.data.items[id]) {
            sendChat(channel, `⚠️ Invalid ID. Could not find item #${id}.`);
            return true;
        }
        if (db.borrows.data.items[id].status === 'returned') {
            sendChat(channel, `⚠️ Item #${id} was already returned!`);
            return true;
        }

        const oldOwner = db.borrows.data.items[id].owner;
        db.borrows.data.items[id].owner = newOwner;
        db.borrows.save();

        const updateMsg = `✅ Item #${id} ("${db.borrows.data.items[id].item}") is now registered as belonging to @${newOwner} (previously @${oldOwner}).`;
        sendChat(channel, updateMsg);
        return true;
    }

    // --- !return (!r): Marks items returned ---
    if (trigger === '!return' || trigger === '!r') {
        const targetStr = args[1]?.trim().toLowerCase();
        if (!targetStr) {
            sendChat(channel, "⚠️ Format: !return [ID], !return all, or !return @user");
            return true;
        }

        const finalizeReturn = (id) => {
            const entry = db.borrows.data.items[id];
            if (entry) entry.status = 'returned';
        };

        // 1. Return all items for a specific @user
        if (targetStr.startsWith('@')) {
            const targetUser = targetStr.replace('@', '').toLowerCase();
            const userIds = Object.keys(db.borrows.data.items).filter(k =>
                (db.borrows.data.items[k].status === 'active' || db.borrows.data.items[k].status === 'inactive') &&
                db.borrows.data.items[k].recipient?.toLowerCase() === targetUser
            );

            if (userIds.length === 0) {
                sendChat(channel, `⚠️ @${targetUser} has no active or pending items to return!`);
                return true;
            }

            const returnedItems = [];
            for (const id of userIds) {
                finalizeReturn(id);
                returnedItems.push(db.borrows.data.items[id].item);
            }
            db.borrows.save();

            sendChat(channel, `✅ Returned for @${targetUser}: ${returnedItems.join(', ')}`);
            return true;
        }

        // 2. Return ALL active & pending items globally
        if (targetStr === 'all') {
            const activeIds = Object.keys(db.borrows.data.items).filter(k =>
                db.borrows.data.items[k].status === 'active' || db.borrows.data.items[k].status === 'inactive'
            );
            if (activeIds.length === 0) {
                sendChat(channel, "🎒 No active or pending items to return!");
                return true;
            }

            for (const id of activeIds) {
                finalizeReturn(id);
            }
            db.borrows.save();
            sendChat(channel, `✅ ALL ${activeIds.length} active/pending item(s) have been returned!`);
            return true;
        }

        // 3. Return by Tracking ID(s)
        const idsToReturn = args.slice(1).join(' ').split(/[,\s]+/).map(id => parseInt(id.trim(), 10)).filter(id => !isNaN(id));
        if (idsToReturn.length === 0) {
            sendChat(channel, "⚠️ Invalid ID format! Use !return [ID], !return @user, or !return all.");
            return true;
        }

        const returned = [];
        for (const id of idsToReturn) {
            if (db.borrows.data.items[id] && (db.borrows.data.items[id].status === 'active' || db.borrows.data.items[id].status === 'inactive')) {
                finalizeReturn(id);
                returned.push(`[ID: ${id}] ${db.borrows.data.items[id].item} (@${db.borrows.data.items[id].recipient})`);
            }
        }

        if (returned.length > 0) {
            db.borrows.save();
            sendChat(channel, `✅ Returned: ${returned.join(' | ')}`);
        } else {
            sendChat(channel, "⚠️ None of those IDs were found or they are already returned.");
        }
        return true;
    }

    // --- !clearitem (!drop / !wipe): Marks items cleared/returned ---
    if (trigger === '!clearitem' || trigger === '!drop' || trigger === '!wipe') {
        const targetStr = args[1]?.trim().toLowerCase();
        if (!targetStr) {
            sendChat(channel, "⚠️ Format: !clearitem [ID], !clearitem all, or !clearitem @user");
            return true;
        }

        const finalizeClearWithoutStat = (id) => {
            const entry = db.borrows.data.items[id];
            if (entry) {
                entry.status = 'cleared';
                entry.counted = false;
            }
        };

        // 1. Clear all items for a specific @user WITHOUT counting stats
        if (targetStr.startsWith('@')) {
            const targetUser = targetStr.replace('@', '').toLowerCase();
            const userIds = Object.keys(db.borrows.data.items).filter(k =>
                (db.borrows.data.items[k].status === 'active' || db.borrows.data.items[k].status === 'inactive') &&
                db.borrows.data.items[k].recipient?.toLowerCase() === targetUser
            );

            if (userIds.length === 0) {
                sendChat(channel, `⚠️ @${targetUser} has no active or pending items to clear!`);
                return true;
            }

            const clearedItems = [];
            for (const id of userIds) {
                finalizeClearWithoutStat(id);
                clearedItems.push(db.borrows.data.items[id].item);
            }
            db.borrows.save();

            sendChat(channel, `🗑️ Cleared (uncounted) for @${targetUser}: ${clearedItems.join(', ')}`);
            return true;
        }

        // 2. Clear ALL active & pending items globally WITHOUT counting stats
        if (targetStr === 'all') {
            const activeIds = Object.keys(db.borrows.data.items).filter(k =>
                db.borrows.data.items[k].status === 'active' || db.borrows.data.items[k].status === 'inactive'
            );
            if (activeIds.length === 0) {
                sendChat(channel, "🎒 No active or pending items to clear!");
                return true;
            }

            for (const id of activeIds) {
                finalizeClearWithoutStat(id);
            }
            db.borrows.save();
            sendChat(channel, `🗑️ Wiped ALL ${activeIds.length} active/pending item(s) without adding to Lifetime stats!`);
            return true;
        }

        // 3. Clear by Tracking ID(s) WITHOUT counting stats
        const idsToClear = args.slice(1).join(' ').split(/[,\s]+/).map(id => parseInt(id.trim(), 10)).filter(id => !isNaN(id));
        if (idsToClear.length === 0) {
            sendChat(channel, "⚠️ Invalid ID format! Use !clearitem [ID], !clearitem @user, or !clearitem all.");
            return true;
        }

        const cleared = [];
        for (const id of idsToClear) {
            if (db.borrows.data.items[id] && (db.borrows.data.items[id].status === 'active' || db.borrows.data.items[id].status === 'inactive')) {
                finalizeClearWithoutStat(id);
                cleared.push(`[ID: ${id}] ${db.borrows.data.items[id].item} (@${db.borrows.data.items[id].recipient})`);
            }
        }

        if (cleared.length > 0) {
            db.borrows.save();
            sendChat(channel, `🗑️ Cleared (uncounted): ${cleared.join(' | ')}`);
        } else {
            sendChat(channel, "⚠️ None of those IDs were found or they are already cleared.");
        }
        return true;
    }

    if (trigger === '!pending') {
        const allItems = Object.entries(db.borrows.data.items).filter(([, data]) => data.status !== 'returned');

        if (allItems.length === 0) {
            sendChat(channel, "🎒 No items are pending or active!");
            return true;
        }

        const lines = allItems.map(([id, data]) => {
            const statusTag = data.status === 'active' ? '[HAS]' : '[WANTS]';
            const ownerTag = data.status === 'active' ? ` (Owner: @${data.owner})` : '';
            return `#${id} ${statusTag} ${data.item} : @${data.recipient}${ownerTag}`;
        });

        let currentChunk = `🎒 Active/Pending Items (${allItems.length}): `;
        for (const line of lines) {
            if ((currentChunk + line).length > 450) {
                sendChat(channel, currentChunk);
                currentChunk = line;
            } else {
                currentChunk += (currentChunk.endsWith(': ') ? '' : ' | ') + line;
            }
        }
        if (currentChunk) sendChat(channel, currentChunk);
        return true;
    }

    return false;
}

module.exports = {
    init,
    getActiveMatch,
    setActiveMatch,
    handleMatchmaking,
    handleItemCommands
};
