/**
 * The destination-pack builder (docs/TRIP_STUDIO.md section 3, decision D-13; WG-29 shares it with the server).
 *
 * Pure and deterministic: the same inputs give byte-identical output. It never reads files or the network; the command
 * line (tools/trip-studio/build_pack.mjs) and the in-app builder pass it the same inputs:
 *   packJson   the pack manifest with its `build` block (countryCode, timezone, localLabel, dropNameSuffix)
 *   curated    destinations and places (Wikidata ids, categories, summaries, estimates). An entry with
 *              `basis: "rule"` was picked and estimated by the builder's rules: its summary is Wikidata's description,
 *              its estimates carry `basis: "rule"` and the rule's id, and it credits `wandergrid-rules`.
 *   seasons    season and event windows, each with its source (optional)
 *   picks      editor's picks by curated id (optional)
 *   wikidata   the Wikidata/Commons snapshot ({ retrieved, fields, rows, heritageLabels })
 *   climate    monthly normals by destination key (optional)
 *   hours      OpenStreetMap opening hours by Wikidata id (optional)
 * A destination may carry its own `countryCode` and `timezone`: a region pack spans several countries and zones.
 */
import { validatePack, PACK_FORMAT, IMAGE_LICENSE, TRAIL_DIFFICULTIES, TRAIL_ROUTE_TYPES, isSafePublicUrl } from './packCore.mjs';

const CONTROL_OR_MARKUP = /[<>]|[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;
const sanitizePlain = (raw, max) => {
    if (raw === undefined || raw === null) return null;
    const s = String(raw)
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
        .replace(/[<>]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!s) return null;
    if (s.length <= max) return s;
    const cut = s.slice(0, max - 1);
    const space = cut.lastIndexOf(' ');
    const head = (space >= Math.floor(max * 0.5) ? cut.slice(0, space) : cut).trimEnd();
    return `${head || cut}…`;
};
const sanitizeIfNeeded = (raw, max) => {
    if (raw === undefined || raw === null) return null;
    const s = String(raw);
    if (s.length > 0 && s.length <= max && !CONTROL_OR_MARKUP.test(s)) return s;
    return sanitizePlain(s, max);
};
const validOsmHours = (osm) => typeof osm === 'string' && osm.length > 0 && osm.length <= 500 && !CONTROL_OR_MARKUP.test(osm);
const cleanTrail = (t) => {
    if (!t || typeof t !== 'object' || Array.isArray(t)) return null;
    const out = {};
    if (TRAIL_DIFFICULTIES.includes(t.difficulty)) out.difficulty = t.difficulty;
    if (typeof t.distanceKm === 'number' && Number.isFinite(t.distanceKm) && t.distanceKm > 0 && t.distanceKm <= 5000) out.distanceKm = Math.round(t.distanceKm * 10) / 10;
    if (typeof t.ascentM === 'number' && Number.isFinite(t.ascentM) && t.ascentM >= 0 && t.ascentM <= 15000) out.ascentM = Math.round(t.ascentM);
    if (typeof t.elevationM === 'number' && Number.isFinite(t.elevationM) && t.elevationM >= -500 && t.elevationM <= 9000) out.elevationM = Math.round(t.elevationM);
    if (TRAIL_ROUTE_TYPES.includes(t.routeType)) out.routeType = t.routeType;
    const sac = sanitizePlain(t.sacScale, 40);
    if (sac) out.sacScale = sac;
    return Object.keys(out).length ? out : null;
};

/**
 * Builds and validates a pack. Throws on inputs that do not fit together (an unknown id, a missing snapshot row).
 * @returns {{ doc: object, json: string, result: ReturnType<typeof validatePack>, droppedImages: string[] }}
 */
export function buildPack({ packJson, curated: curatedIn, seasons: seasonsFile, picks, wikidata, climate: climateFile, hours }) {
    const { build = {}, ...meta } = packJson;
    const curated = { variants: [], experiences: [], events: [], activities: [], ...curatedIn };
    // A destination may name its own country and time zone (region packs span several); the build block gives the default.
    const COUNTRY = /^[A-Z]{2}$/;
    for (const d of curated.destinations) {
        if (!COUNTRY.test(d.countryCode || build.countryCode || '') || !(d.timezone || build.timezone)) {
            throw new Error(`destination ${d.id}: needs a countryCode and timezone (its own, or pack.json build.countryCode and build.timezone)`);
        }
        if (!meta.countries?.includes(d.countryCode || build.countryCode)) throw new Error(`destination ${d.id}: country ${d.countryCode || build.countryCode} is not in pack.json countries`);
    }
    // The snapshot column with the local-language label ("ja", "ar"…); none means no local name.
    const localOf = (r) => (build.localLabel ? sanitizeIfNeeded(r[build.localLabel], 200) : null);
    // Words dropped from the end of an English label when the curated entry gives no name (Japan: " Temple").
    const dropSuffix = build.dropNameSuffix ? new RegExp(`${build.dropNameSuffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : null;
    const wd = wikidata;
    const climateIn = climateFile || { destinations: {} };
    // Opening hours from OpenStreetMap (ODbL), by Wikidata id. Optional: without the file every place's hours stay unknown.
    // Editor's picks: hand-picked article links by curated id (optional file).
    const picksIn = picks || { destinations: {}, places: {} };
    const picksOf = (table, id) => (picksIn[table] && picksIn[table][id] ? { picks: picksIn[table][id] } : {});
    const hoursIn = hours || { retrieved: null, hours: {} };
    const seasonsIn = seasonsFile || { seasons: [] };

    const P = meta.id;
    const pid = (...parts) => [P, ...parts].join(':');

    // Snapshot rows by QID.
    const rows = new Map(wd.rows.map(r => [r[0], Object.fromEntries(wd.fields.map((f, i) => [f, r[i]]))]));
    const need = (qid, what) => {
        const r = rows.get(qid);
        if (!r) throw new Error(`${what}: ${qid} is not in the Wikidata snapshot`);
        return r;
    };

    const wikidataSource = (r, fields) => ({ id: 'wikidata', fields, ref: r.qid, revision: r.rev, retrieved: wd.retrieved, url: `https://www.wikidata.org/wiki/${r.qid}` });
    // An image whose licence asks for a credit but whose author Commons does not state is left out (a placeholder shows).
    const FREE_OF_CREDIT = /^(CC0|Public domain)$/i;
    const droppedImages = [];
    const imageOf = (r) => {
        if (!r.image) return null;
        // Only licences the pack format accepts (free licences met by a credit); others (GFDL, Free Art…) are left out.
        // The pack format refuses file names with path characters ("/", "\\", ".."), markup, control chars, or >300 chars.
        if (typeof r.image !== 'string' || !r.image.length || r.image.length > 300 || /[/\\]|\.\./.test(r.image) || CONTROL_OR_MARKUP.test(r.image)) {
            droppedImages.push(`${r.image} (file name the pack format refuses)`);
            return null;
        }
        if (typeof r.license !== 'string' || !r.license.length || r.license.length > 40 || !IMAGE_LICENSE.test(r.license)) {
            droppedImages.push(`${r.image} (licence ${r.license || 'unknown'})`);
            return null;
        }
        const author = sanitizePlain(r.artist, 300);
        if (!author && !FREE_OF_CREDIT.test(r.license)) {
            droppedImages.push(`${r.image} (no author stated for its licence)`);
            return null;
        }
        const ratio = typeof r.ratio === 'number' && Number.isFinite(r.ratio) && r.ratio > 0.1 && r.ratio < 10 ? r.ratio : null;
        return { file: r.image, author, license: r.license, ratio };
    };
    const heritageOf = (r) => (r.heritage ? r.heritage.split(' ').map(q => sanitizePlain(wd.heritageLabels[q], 120)).filter(Boolean).slice(0, 12) : []);
    const linksOf = (r) => [
        ...(r.wikivoyage ? [{ label: 'Wikivoyage', url: `https://en.wikivoyage.org/wiki/${encodeURIComponent(r.wikivoyage.replace(/ /g, '_'))}` }] : []),
        ...(r.wikipedia ? [{ label: 'Wikipedia', url: `https://en.wikipedia.org/wiki/${encodeURIComponent(r.wikipedia.replace(/ /g, '_'))}` }] : []),
    ];
    // A place picked and estimated by the pack builder's rules (WG-29) says so: its summary is Wikidata's description and its
    // estimates come from named rules, never from an editor.
    const byRule = (a) => a.basis === 'rule';
    // `rule` is the rule-made entry itself (or false): its summary is Wikidata's unless a rule or the admin wrote it,
    // and fields the admin changed in review (`manual`) are credited to the editorial overlay instead of the rules.
    const sourcesFor = (r, { coords = true, image = true, rule = false } = {}) => {
        const fields = ['name', 'localName', 'website', 'heritage', ...(coords && r.lat !== null ? ['lat', 'lon'] : [])];
        const list = [wikidataSource(r, fields)];
        if (image && r.image) list.push({ id: 'commons', fields: ['image'], ref: sanitizePlain(`File:${r.image}`, 300), url: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(r.image.replace(/ /g, '_'))}`, retrieved: wd.retrieved });
        if (rule) {
            const manual = rule.manual || {};
            if (!rule.summaryBy && !rule.summarySource) list[0].fields.push('summary');
            if (rule.summarySource === 'wikipedia' && r.wikipedia && !manual.summary) {
                list.push({ id: 'wikipedia', fields: ['summary'], ref: r.wikipedia, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(r.wikipedia.replace(/ /g, '_'))}`, retrieved: wd.retrieved });
            } else if (rule.summarySource === 'wikivoyage' && !manual.summary) {
                const pageTitle = rule.voyagePage || r.wikivoyage || r.en;
                list.push({ id: 'wikivoyage', fields: ['summary'], ref: pageTitle, url: pageTitle ? `https://en.wikivoyage.org/wiki/${encodeURIComponent(pageTitle.replace(/ /g, '_'))}` : 'https://en.wikivoyage.org/', retrieved: wd.retrieved });
            }
            const ruled = ['categories', 'duration', 'priority', 'hiddenGem', 'stay', 'setting']
                .filter(f => !((f === 'duration' && manual.duration) || (f === 'stay' && manual.nights) || ((f === 'priority' || f === 'hiddenGem') && manual.priority)));
            list.push({ id: 'wandergrid-rules', fields: [...(rule.summaryBy === 'rule' ? ['summary'] : []), ...ruled] });
            const edited = [...(rule.summaryBy === 'admin' ? ['summary'] : []), ...(manual.name ? ['name'] : []), ...(manual.duration ? ['duration'] : []), ...(manual.nights ? ['stay'] : []), ...(manual.priority ? ['priority', 'hiddenGem'] : [])];
            if (edited.length) list.push({ id: 'wandergrid-editorial', fields: edited });
        } else list.push({ id: 'wandergrid-editorial', fields: ['summary', 'categories', 'duration', 'priority', 'hiddenGem', 'setting', 'booking', 'suitability.notes'] });
        return list;
    };
    const range = (a, unit, rule) => ({ min: a[0], typical: a[1], max: a[2], basis: rule ? 'rule' : 'editorial', ...(rule ? { rule } : {}), ...(unit ? { unit } : {}) });
    const suitability = (notes, extra) => ({ stroller: extra?.stroller || 'unknown', wheelchair: extra?.wheelchair || 'unknown', minAge: null, notes: notes || [] });

    // --- Destinations ---
    const destinations = curated.destinations.map(d => {
        const r = need(d.qid, `destination ${d.id}`);
        return {
            id: pid(d.id),
            name: sanitizeIfNeeded(d.name || r.en, 200),
            localName: localOf(r),
            countryCode: d.countryCode || build.countryCode,
            region: d.region,
            timezone: d.timezone || build.timezone,
            lat: r.lat,
            lon: r.lon,
            kind: d.kind,
            stay: range(d.nights, 'nights', byRule(d) && !d.manual?.nights ? d.rules?.nights || 'nights' : null),
            dayTripFrom: (d.dayTripFrom || []).map(x => pid(x)),
            tags: d.tags,
            summary: sanitizeIfNeeded(d.summary, 600),
            image: imageOf(r),
            wikidata: r.qid,
            website: r.web && isSafePublicUrl(r.web) ? r.web : null,
            links: linksOf(r),
            sources: sourcesFor(r, { rule: byRule(d) && d }),
            ...picksOf('destinations', d.id),
        };
    });
    const destIds = new Set(destinations.map(d => d.id));
    for (const id of Object.keys(picksIn.destinations || {})) if (!curated.destinations.some(d => d.id === id)) throw new Error(`picks.json: unknown destination ${id}`);
    for (const id of Object.keys(picksIn.places || {})) if (![...curated.activities, ...curated.experiences, ...curated.events].some(a => a.id === id)) throw new Error(`picks.json: unknown place ${id}`);

    // --- Seasons ---
    const SOURCE_URL = Object.fromEntries(meta.sources.map(s => [s.id, s.url]));
    const seasons = seasonsIn.seasons.map(s => ({
        id: pid(s.id),
        kind: s.kind,
        label: s.label,
        destinationIds: s.dest.map(x => pid(x)),
        window: s.window,
        confidence: s.confidence,
        note: s.note,
        sources: [{ id: s.source, ref: s.ref, url: SOURCE_URL[s.source] || null }],
    }));
    const seasonIds = new Set(seasons.map(s => s.id));
    const sid = (x) => { const id = pid(x); if (!seasonIds.has(id)) throw new Error(`unknown season ${x}`); return id; };

    const osmSource = (h, a, { hasOsmSuit = false, hasOsmBook = false, hasOsmWeb = false, hasOsmTrail = false } = {}) => {
        const ruleMade = byRule(a);
        const hasSuit = hasOsmSuit || (ruleMade && Boolean(a.suitability || a.suitabilityNotes?.some(n => n.includes('OpenStreetMap'))));
        const hasBook = hasOsmBook || (ruleMade && Boolean(a.booking));
        const fields = [
            ...(validOsmHours(h.osm) ? ['openingHours'] : []),
            ...(hasSuit ? ['suitability'] : []),
            ...(hasBook ? ['booking'] : []),
            ...(hasOsmWeb ? ['website'] : []),
            ...(hasOsmTrail ? ['trail'] : []),
        ];
        if (!fields.length) return null;
        return {
            id: 'osm',
            fields,
            ref: h.ref,
            url: `https://www.openstreetmap.org/${h.ref}`,
            retrieved: hoursIn.retrieved,
        };
    };

    // --- Places ---
    const places = [];
    const placeFrom = (a, kind, extra = {}) => {
        const destId = pid(a.dest);
        if (!destIds.has(destId)) throw new Error(`place ${a.id}: unknown destination ${a.dest}`);
        if (!a.qid) {
            const ownPoint = kind === 'site' && Number.isFinite(a.lat) && Number.isFinite(a.lon);
            const isGeoapify = a.placeSource === 'geoapify';
            const isOsm = a.placeSource === 'osm';
            const osmRef = typeof a.osmRef === 'string' && /^(node|way|relation)\/\d+$/.test(a.osmRef) ? a.osmRef : null;
            const osmUrl = osmRef ? `https://www.openstreetmap.org/${osmRef}` : 'https://www.openstreetmap.org/';
            const trail = cleanTrail(a.trail);
            const safeUrl = a.website && isSafePublicUrl(a.website) ? a.website : null;
            const voyageTitle = a.voyagePage || null;
            const voyageUrl = voyageTitle
                ? `https://en.wikivoyage.org/wiki/${encodeURIComponent(voyageTitle.replace(/ /g, '_'))}`
                : 'https://en.wikivoyage.org/';
            const manual = a.manual || {};
            const ruled = ['categories', 'duration', 'priority', 'setting']
                .filter(f => !((f === 'duration' && manual.duration) || (f === 'priority' && manual.priority)));
            const edited = [...(a.summaryBy === 'admin' ? ['summary'] : []), ...(manual.name ? ['name'] : []), ...(manual.duration ? ['duration'] : []), ...(manual.priority ? ['priority', 'hiddenGem'] : [])];
            const primarySource = isGeoapify
                ? { id: 'geoapify', fields: ['name', ...(!manual.summary ? ['summary'] : []), ...(ownPoint ? ['lat', 'lon'] : []), ...(safeUrl ? ['website'] : []), ...(a.suitability ? ['suitability'] : [])], ref: a.name, url: 'https://www.geoapify.com/', retrieved: wd.retrieved }
                : isOsm
                    ? { id: 'osm', fields: ['name', ...(!manual.summary ? ['summary'] : []), ...(ownPoint ? ['lat', 'lon'] : []), ...(trail ? ['trail'] : []), ...(safeUrl ? ['website'] : [])], ref: osmRef || a.name, url: osmUrl, retrieved: wd.retrieved }
                    : { id: 'wikivoyage', fields: ['name', ...(!manual.summary ? ['summary'] : []), ...(ownPoint ? ['lat', 'lon'] : []), ...(safeUrl ? ['website'] : [])], ref: voyageTitle || a.name, url: voyageUrl, retrieved: wd.retrieved };
            const sources = [
                primarySource,
                { id: 'wandergrid-rules', fields: ruled },
                ...(edited.length ? [{ id: 'wandergrid-editorial', fields: edited }] : []),
            ];
            return {
                id: pid(a.dest, a.id),
                destinationId: destId,
                kind,
                parentId: null,
                concept: !!a.concept,
                name: sanitizeIfNeeded(a.name, 200),
                localName: null,
                categories: a.cats,
                summary: sanitizeIfNeeded(a.summary, 800),
                lat: ownPoint ? a.lat : null,
                lon: ownPoint ? a.lon : null,
                duration: range(a.dur, undefined, byRule(a) && !a.manual?.duration ? a.rules?.duration || 'duration' : null),
                setting: a.setting || null,
                priority: a.priority || 'standard',
                hiddenGem: a.priority === 'hidden-gem' ? { reason: a.gemReason, basis: byRule(a) && !a.manual?.priority ? 'rule' : 'editorial', ...(byRule(a) && !a.manual?.priority ? { rule: a.rules?.priority || 'priority' } : {}) } : null,
                booking: a.booking || null,
                openingHours: null,
                price: a.price || null,
                seasons: [],
                events: (a.events || []).map(sid),
                suitability: suitability(a.suitabilityNotes, a.suitability),
                heritage: [],
                ...(trail ? { trail } : {}),
                website: safeUrl,
                image: null,
                wikidata: null,
                links: isOsm ? (osmRef ? [{ label: 'OpenStreetMap', url: osmUrl }] : []) : (!isGeoapify && voyageTitle ? [{ label: 'Wikivoyage', url: voyageUrl }] : []),
                sources,
                ...picksOf('places', a.id),
                ...extra,
            };
        }
        const r = need(a.qid, `place ${a.id}`);
        // Concepts and events without a point of their own are not put on the map at their article's coordinates.
        const ownPoint = kind === 'site' && r.lat !== null;
        const h = kind === 'site' ? hoursIn.hours[r.qid] || null : null;
        const osmSuit = !a.suitability && h && (h.wheelchair || h.stroller)
            ? { ...(h.wheelchair ? { wheelchair: h.wheelchair } : {}), ...(h.stroller ? { stroller: h.stroller } : {}) }
            : null;
        const feeNotes = h?.feeNote && !(a.suitabilityNotes || []).includes(h.feeNote) ? [h.feeNote] : [];
        const osmBook = !a.booking && h?.booking ? h.booking : null;
        const osmWeb = !r.web && h?.website && isSafePublicUrl(h.website) ? h.website : null;
        const safeWeb = r.web && isSafePublicUrl(r.web) ? r.web : osmWeb;
        const curatedTrail = cleanTrail(a.trail);
        const osmTrail = cleanTrail(h?.trail);
        const trail = curatedTrail || osmTrail;
        const osmCredit = h ? osmSource(h, a, { hasOsmSuit: Boolean(osmSuit || feeNotes.length), hasOsmBook: Boolean(osmBook), hasOsmWeb: Boolean(osmWeb && !r.web), hasOsmTrail: Boolean(!curatedTrail && osmTrail) }) : null;
        return {
            id: pid(a.dest, a.id),
            destinationId: destId,
            kind,
            parentId: null,
            concept: !!a.concept,
            name: sanitizeIfNeeded(a.name || (dropSuffix ? r.en.replace(dropSuffix, '') : r.en).replace(/^(\w)/, c => c.toUpperCase()), 200),
            localName: localOf(r),
            categories: a.cats,
            summary: sanitizeIfNeeded(a.summary, 800),
            lat: ownPoint ? r.lat : null,
            lon: ownPoint ? r.lon : null,
            duration: range(a.dur, undefined, byRule(a) && !a.manual?.duration ? a.rules?.duration || 'duration' : null),
            setting: a.setting || null,
            priority: a.priority || 'standard',
            hiddenGem: a.priority === 'hidden-gem' ? { reason: a.gemReason, basis: byRule(a) && !a.manual?.priority ? 'rule' : 'editorial', ...(byRule(a) && !a.manual?.priority ? { rule: a.rules?.priority || 'priority' } : {}) } : null,
            booking: a.booking || osmBook || null,
            // Only a site's own OSM object gives hours: an experience or an event at the same Wikidata item does not.
            openingHours: validOsmHours(h?.osm) ? { osm: h.osm, source: 'osm' } : null,
            price: a.price || null,
            seasons: [],
            events: (a.events || []).map(sid),
            suitability: suitability([...(a.suitabilityNotes || []), ...feeNotes], a.suitability || osmSuit),
            heritage: heritageOf(r),
            ...(trail ? { trail } : {}),
            website: safeWeb || null,
            image: imageOf(r),
            wikidata: r.qid,
            links: linksOf(r),
            sources: [...sourcesFor(r, { coords: ownPoint, rule: byRule(a) && a }), ...(osmCredit ? [osmCredit] : [])],
            ...picksOf('places', a.id),
            ...extra,
        };
    };
    for (const a of curated.activities) places.push(placeFrom(a, a.kind === 'experience' ? 'experience' : 'site'));
    for (const e of curated.experiences) places.push(placeFrom({ ...e, priority: e.priority || 'standard' }, 'experience'));
    for (const e of curated.events) {
        const p = placeFrom(e, 'event');
        p.seasons = [sid(e.season)];
        places.push(p);
    }
    const byLocal = new Map(curated.activities.map(a => [a.id, a]));
    for (const v of curated.variants) {
        const parent = byLocal.get(v.of);
        if (!parent) throw new Error(`variant ${v.id}: unknown site ${v.of}`);
        const parentPlace = places.find(p => p.id === pid(parent.dest, parent.id));
        const season = seasons.find(s => s.id === sid(v.season));
        places.push({
            ...parentPlace,
            id: pid(parent.dest, v.id),
            kind: 'variant',
            parentId: parentPlace.id,
            name: `${season.label.replace(/ in .*$/, '')} at ${parentPlace.name}`,
            categories: [...new Set([...v.cats, ...parentPlace.categories.filter(c => c !== 'iconic')])],
            summary: v.summary,
            duration: range(v.dur),
            priority: 'highlight',
            hiddenGem: null,
            seasons: [season.id],
            events: [],
            sources: [...parentPlace.sources.filter(s => s.id !== 'wandergrid-editorial'), { id: 'wandergrid-editorial', fields: ['summary', 'categories', 'duration'] }],
        });
    }

    // --- Climate normals ---
    const climate = Object.entries(climateIn.destinations).map(([key, c]) => ({
        destinationId: pid(key),
        period: climateIn.period,
        kind: 'reanalysis-normal',
        grid: { lat: c.lat, lon: c.lon, elevation: c.elev },
        months: c.months.map(m => ({ tmax: m[0], tmin: m[1], precip: m[2], wetDays: m[3], daylightH: m[4] })),
        sources: [{ id: 'open-meteo', ref: `ERA5 via Open-Meteo historical API, ${climateIn.period}, grid ${c.lat}, ${c.lon}`, retrieved: c.retrieved || climateIn.retrieved }],
    }));

    places.sort((a, b) => (a.id < b.id ? -1 : 1));
    destinations.sort((a, b) => (a.id < b.id ? -1 : 1));
    seasons.sort((a, b) => (a.id < b.id ? -1 : 1));
    climate.sort((a, b) => (a.destinationId < b.destinationId ? -1 : 1));

    const doc = {
        format: PACK_FORMAT,
        schema_version: '1.0.0',
        pack: { ...meta, builtAt: meta.version.replace(/\./g, '-').slice(0, 10) },
        destinations,
        places,
        seasons,
        climate,
    };

    const json = `${JSON.stringify(doc, null, 1)}\n`;
    const result = validatePack(doc, { byteLength: new TextEncoder().encode(json).length });
    return { doc, json, result, droppedImages: [...new Set(droppedImages)] };
}
