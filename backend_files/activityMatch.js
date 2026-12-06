'use strict';
// Hike, Bike, Run (D-12): the server's copy of utils/activityMatch.ts and utils/activityMerge.ts, for the Strava sync.
// One workout from two sources is stored once: an activity whose time mostly overlaps one already stored, with an
// agreeing sport, is merged into it (the stored one keeps its id and edits, takes only what it lacks, and keeps a
// short copy of the other source's figures in `alsoFrom`). tests/unit/activityMerge.test.ts checks both copies agree.

const SPORT_GROUPS = {
    run: ['Run', 'TrailRun', 'VirtualRun'],
    ride: ['Ride', 'EBike', 'GravelRide', 'MountainBikeRide', 'VirtualRide', 'EMountainBikeRide'],
    hike: ['Hike', 'Walk', 'Mountaineering', 'Snowshoe'],
    swim: ['Swim'],
};
const sportGroup = (sport) => {
    for (const [group, sports] of Object.entries(SPORT_GROUPS)) if (sports.includes(sport)) return group;
    return 'other';
};
const GENERIC = new Set(['Workout', 'Other']);
const START_TOLERANCE_S = 120;
const MIN_OVERLAP = 0.5;

const span = (a) => {
    const start = Date.parse(a.startTime);
    const dur = a.elapsedTimeS || a.movingTimeS || 0;
    return [start, start + dur * 1000];
};

const sportsAgree = (a, b) => a === b || GENERIC.has(a) || GENERIC.has(b) || (sportGroup(a) === sportGroup(b) && sportGroup(a) !== 'other');

/** 0 (not the same workout) to 1 (the same times exactly). */
const matchScore = (a, b) => {
    if (!sportsAgree(a.sport, b.sport)) return 0;
    const [s1, e1] = span(a), [s2, e2] = span(b);
    if (!Number.isFinite(s1) || !Number.isFinite(s2)) return 0;
    const da = a.distanceM || 0, db = b.distanceM || 0;
    if (da > 500 && db > 500 && Math.max(da, db) / Math.min(da, db) > 1.5) return 0;
    if (e1 === s1 || e2 === s2) return Math.abs(s1 - s2) <= START_TOLERANCE_S * 1000 ? 1 - Math.abs(s1 - s2) / (START_TOLERANCE_S * 2000) : 0;
    const overlap = Math.min(e1, e2) - Math.max(s1, s2);
    if (overlap <= 0) return 0;
    const share = overlap / Math.min(e1 - s1, e2 - s2);
    return share >= MIN_OVERLAP ? Math.min(1, share) : 0;
};

/** The best match for `a` in `candidates`, or undefined. */
const findMatch = (a, candidates) => {
    let best, bestScore = 0;
    for (const c of candidates) {
        if (c.id === a.id) continue;
        const score = matchScore(a, c);
        if (score > bestScore) { best = c; bestScore = score; }
    }
    return best;
};

const COMPARED_TOTALS = ['distanceM', 'movingTimeS', 'elapsedTimeS', 'elevationGainM', 'avgHeartRate', 'maxHeartRate', 'calories'];
const MAX_SOURCES = 8;

const sourceCopy = (a, device) => {
    const copy = { id: a.id, source: a.source || 'manual', sport: a.sport, startTime: a.startTime };
    if (a.externalId) copy.externalId = a.externalId;
    if (a.name) copy.name = a.name;
    for (const k of COMPARED_TOTALS) if (typeof a[k] === 'number') copy[k] = a[k];
    copy.hasTrack = 'track' in a ? !!a.track : !!a.hasTrack;
    copy.hasStreams = 'streams' in a ? !!a.streams : !!a.hasStreams;
    if (device) copy.device = String(device).slice(0, 100);
    return copy;
};

const knownIds = (a) => [a.id, ...(Array.isArray(a.alsoFrom) ? a.alsoFrom.map(c => c.id) : [])];

/** `stored` with what `incoming` adds, or null when that source is already merged. No heart-rate line merge here (the API sync has no streams). */
const mergeDuplicate = (stored, incoming, device) => {
    if (knownIds(stored).includes(incoming.id)) return null;
    const next = { ...stored };
    const filled = { ...(stored.filledFrom || {}) };
    const src = incoming.source || 'manual';
    for (const k of COMPARED_TOTALS) {
        if (typeof next[k] !== 'number' && typeof incoming[k] === 'number') { next[k] = incoming[k]; filled[k] = src; }
    }
    if (!next.timezone && incoming.timezone) next.timezone = incoming.timezone;
    if (!next.track && incoming.track) {
        next.track = incoming.track;
        if (incoming.bbox) next.bbox = incoming.bbox;
        if (incoming.cells) next.cells = incoming.cells;
        filled.track = src;
    }
    if (!next.streams && incoming.streams) { next.streams = incoming.streams; filled.streams = src; }
    next.alsoFrom = [...(stored.alsoFrom || []), sourceCopy(incoming, device)].slice(-MAX_SOURCES);
    if (Object.keys(filled).length) next.filledFrom = filled;
    return next;
};

module.exports = { matchScore, findMatch, mergeDuplicate, knownIds, sportsAgree, MAX_SOURCES, COMPARED_TOTALS };
