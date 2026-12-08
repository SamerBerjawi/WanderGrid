'use strict';
// Overpass mirrors with a cooldown (WG-29 PR 5): a mirror that fails or times out is skipped for two minutes, so a
// mirror that is down is not asked again on every request (as AdventureLog does). Shared by Discover (WG-06) and the
// Trip Studio open sources; the pack builder keeps the same rule in packSources.js.
const MIRROR_COOLDOWN_MS = 2 * 60 * 1000;

/** @param {string[]} urls @param {{ now?: () => number, cooldownMs?: number }} [opts] */
function createMirrors(urls, { now = () => Date.now(), cooldownMs = MIRROR_COOLDOWN_MS } = {}) {
    const downUntil = new Map();
    return {
        /** Mirrors not resting, in their given order. */
        available: () => urls.filter(u => (downUntil.get(u) || 0) <= now()),
        fail: (u) => { downUntil.set(u, now() + cooldownMs); },
        ok: (u) => { downUntil.delete(u); },
    };
}

/** An error for "every mirror is resting": callers report the source as unavailable without a request. */
class MirrorsResting extends Error {
    constructor() { super('Every OpenStreetMap mirror failed recently; trying again in a few minutes'); this.name = 'MirrorsResting'; }
}

module.exports = { createMirrors, MirrorsResting, MIRROR_COOLDOWN_MS };
