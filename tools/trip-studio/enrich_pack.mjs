#!/usr/bin/env node
// Enriches an existing bundled country pack under tools/trip-studio/<folder>/ using the API-free open sources from
// Phase 1 & Phase 2 (QLever OSM Planet / Overpass, Wikipedia pageimage/summaries, Commons category waterfall,
// Nager.Date public holidays, and Wikimedia Pageviews). Preserves all existing editorial copy, curated items,
// valid photos, and 1991-2020 climate normals.
//
//   node tools/trip-studio/enrich_pack.mjs japan
//   node tools/trip-studio/enrich_pack.mjs lebanon
//
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { IMAGE_LICENSE, isSafePublicUrl } from '../../backend_files/tripStudio/packCore.mjs';
import * as rules from '../../backend_files/tripStudio/packRulesCore.mjs';

const require = createRequire(import.meta.url);
const { createPackSources, boxAround } = require('../../backend_files/tripStudio/packSources');

const here = path.dirname(fileURLToPath(import.meta.url));
const folder = process.argv[2];
if (!folder || !/^[a-z0-9-]+$/.test(folder)) {
    console.error('Usage: node tools/trip-studio/enrich_pack.mjs <japan|lebanon>');
    process.exit(1);
}

const dir = path.join(here, folder);
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const write = (f, data) => fs.writeFileSync(path.join(dir, f), `${JSON.stringify(data, null, 1)}\n`);

const today = new Date().toISOString().slice(0, 10);
const year = new Date().getUTCFullYear();
const src = createPackSources();

const FREE_CREDIT = /^(CC0|Public domain)$/i;
const VALID_OSM_REF = /^(node|way|relation)\/\d+$/;
const isImageUsable = (file, info) => Boolean(
    file
    && info
    && !/[/\\]|\.\./.test(file)
    && IMAGE_LICENSE.test(info.license || '')
    && (info.artist || FREE_CREDIT.test(info.license || '')),
);

const packJson = read('pack.json');
const curated = read('curated.json');
const seasonsFile = read('seasons.json');
const wikidata = read('snapshot/wikidata.json');
const hoursPath = 'snapshot/osm_hours.json';
const hoursFile = fs.existsSync(path.join(dir, hoursPath)) ? read(hoursPath) : { retrieved: today, hours: {} };

const idx = Object.fromEntries(wikidata.fields.map((f, i) => [f, i]));
let rowByQid = new Map(wikidata.rows.map(r => [r[idx.qid], r]));
const localLang = packJson.build?.localLabel || null;
const langs = ['en', ...(localLang ? [localLang] : [])];

// -------------------------------------------------------------------------------------------------
// 0. Backfill snapshot/wikidata.json rows for any newly added curated QIDs
const curatedQids = [...new Set([
    ...(curated.destinations || []),
    ...(curated.activities || []),
    ...(curated.experiences || []),
    ...(curated.events || []),
].map(x => x.qid).filter(Boolean))];
const missingSnapshotQids = curatedQids.filter(q => !rowByQid.has(q));
if (missingSnapshotQids.length) {
    console.log(`[${folder}] Fetching ${missingSnapshotQids.length} missing Wikidata rows...`);
    const { entities } = await src.entities({ ids: missingSnapshotQids, languages: langs });
    const newFacts = missingSnapshotQids.map(q => entities[q] ? rules.entityFacts(entities[q], localLang) : null).filter(Boolean);
    const missingHer = [...new Set(newFacts.flatMap(f => f.heritage || []))].filter(h => !wikidata.heritageLabels?.[h]);
    if (missingHer.length) {
        const { entities: herEnts } = await src.entities({ ids: missingHer, languages: ['en'] }).catch(() => ({ entities: {} }));
        wikidata.heritageLabels = { ...(wikidata.heritageLabels || {}) };
        for (const h of missingHer) if (herEnts[h]?.labels?.en?.value) wikidata.heritageLabels[h] = herEnts[h].labels.en.value;
    }
    const wpTitles = newFacts.map(f => f.wikipedia).filter(Boolean);
    const wpInfo = wpTitles.length ? await src.wikipediaEnrich(wpTitles).catch(() => ({})) : {};
    const imgFiles = [
        ...newFacts.map(f => f.image).filter(Boolean),
        ...newFacts.map(f => wpInfo[f.wikipedia]?.pageimage).filter(Boolean),
    ];
    const imgInfo = imgFiles.length ? await src.images(imgFiles).catch(() => ({})) : {};
    const resolvedNew = [];
    for (const f of newFacts) {
        let imgFile = f.image;
        const wpFile = f.wikipedia ? wpInfo[f.wikipedia]?.pageimage : null;
        if (!isImageUsable(imgFile, imgInfo[imgFile])) {
            if (isImageUsable(wpFile, imgInfo[wpFile])) {
                imgFile = wpFile;
            } else if (f.commonsCat) {
                const catImg = await src.commonsCategoryImage(f.commonsCat).catch(() => null);
                if (catImg && isImageUsable(catImg.file, catImg)) {
                    imgFile = catImg.file;
                    imgInfo[catImg.file] = { artist: catImg.artist, license: catImg.license, ratio: catImg.ratio };
                }
            }
        }
        resolvedNew.push(imgFile !== f.image ? { ...f, image: imgFile } : f);
    }
    const snapped = rules.snapshotRows(resolvedNew, {
        images: imgInfo,
        localLabel: localLang || 'local',
        retrieved: today,
        heritageLabels: wikidata.heritageLabels || {},
    });
    const newFieldIdx = Object.fromEntries(snapped.fields.map((f, i) => [f, i]));
    for (const nr of snapped.rows) {
        const aligned = wikidata.fields.map(f => (newFieldIdx[f] !== undefined ? nr[newFieldIdx[f]] : null));
        wikidata.rows.push(aligned);
    }
    wikidata.rows.sort((a, b) => (a[idx.qid] < b[idx.qid] ? -1 : a[idx.qid] > b[idx.qid] ? 1 : 0));
    rowByQid = new Map(wikidata.rows.map(r => [r[idx.qid], r]));
}

// -------------------------------------------------------------------------------------------------
// 1. OpenStreetMap tags (opening_hours, wheelchair, stroller, booking, free entry, website)
const siteQids = [...new Set((curated.activities || []).filter(a => a.qid && a.kind !== 'experience').map(a => a.qid))];
const coordPts = siteQids
    .map(q => rowByQid.get(q))
    .filter(r => r && typeof r[idx.lat] === 'number' && typeof r[idx.lon] === 'number')
    .map(r => ({ lat: r[idx.lat], lon: r[idx.lon] }));

let osmFetched = {};
if (siteQids.length && coordPts.length) {
    console.log(`[${folder}] Querying OSM tags for ${siteQids.length} places...`);
    try {
        osmFetched = await src.osmTags(siteQids, boxAround(coordPts, 10));
        console.log(`[${folder}] OSM returned tags for ${Object.keys(osmFetched).length} places.`);
    } catch (err) {
        console.warn(`[${folder}] OSM fetch skipped: ${err.message}`);
    }
}

const outdoorQids = new Set(
    (curated.activities || [])
        .filter(a => a.qid && (a.cats || []).some(c => ['hiking-adventure', 'nature', 'beaches', 'wildlife'].includes(c)))
        .map(a => a.qid),
);
const nextHours = {};
const allHourQids = [...new Set([...Object.keys(hoursFile.hours || {}), ...Object.keys(osmFetched)])].sort();
for (const qid of allHourQids) {
    const prev = hoursFile.hours?.[qid] || null;
    const cur = osmFetched[qid] || null;
    const ref = cur?.ref || prev?.ref;
    if (!ref || !VALID_OSM_REF.test(ref)) continue;

    const osm = cur?.opening_hours || prev?.osm || null;
    const suit = rules.osmSuitability(cur);
    const wheelchair = (suit?.wheelchair && suit.wheelchair !== 'unknown') ? suit.wheelchair : (prev?.wheelchair || null);
    const stroller = (suit?.stroller && suit.stroller !== 'unknown') ? suit.stroller : (prev?.stroller || null);
    const curBook = rules.osmBooking(cur);
    const booking = (curBook && curBook !== 'none') ? curBook : (prev?.booking || null);
    const feeNote = cur?.fee === 'no' ? 'Free entry (OpenStreetMap)' : (prev?.feeNote || null);
    const website = (cur?.website && isSafePublicUrl(cur.website)) ? cur.website : (prev?.website || null);
    const isOutdoorQid = Boolean(cur?.sac_scale || outdoorQids.has(qid));
    const parsedTrail = isOutdoorQid && rules.parseOsmTrail ? rules.parseOsmTrail(cur) : null;
    const trail = isOutdoorQid ? (parsedTrail || prev?.trail || null) : null;

    if (!osm && !wheelchair && !stroller && !booking && !feeNote && !website && !trail) continue;
    nextHours[qid] = {
        ...(osm ? { osm } : {}),
        ...(wheelchair ? { wheelchair } : {}),
        ...(stroller ? { stroller } : {}),
        ...(booking ? { booking } : {}),
        ...(feeNote ? { feeNote } : {}),
        ...(website ? { website } : {}),
        ...(trail ? { trail } : {}),
        ref,
    };
}
write(hoursPath, {
    $comment: hoursFile.$comment || 'OpenStreetMap tags (opening_hours, trail, wheelchair, stroller, booking, fee, website) of features carrying the place\'s wikidata tag, fetched from QLever OSM / Overpass. © OpenStreetMap contributors, ODbL-1.0.',
    retrieved: today,
    hours: nextHours,
});

// -------------------------------------------------------------------------------------------------
// 2. Wikidata & Free Photo Waterfall (fill missing or unusable images, plus missing P856 websites)
const rowsNeedingFix = wikidata.rows.filter(r => {
    const imgOk = isImageUsable(r[idx.image], { artist: r[idx.artist], license: r[idx.license] });
    return !imgOk || !r[idx.web];
});

let rescuedPhotos = 0;
let addedWebs = 0;
if (rowsNeedingFix.length) {
    const needQids = rowsNeedingFix.map(r => r[idx.qid]);
    console.log(`[${folder}] Inspecting ${needQids.length} Wikidata rows for missing/unusable photos or websites...`);
    const { entities } = await src.entities({ ids: needQids, languages: ['en'] });
    const factsMap = {};
    for (const qid of needQids) {
        if (entities[qid]) factsMap[qid] = rules.entityFacts(entities[qid], null);
    }

    const wpTitles = Object.values(factsMap).map(f => f.wikipedia).filter(Boolean);
    const wpInfo = wpTitles.length ? await src.wikipediaEnrich(wpTitles).catch(() => ({})) : {};
    const candidateFiles = [];
    for (const r of rowsNeedingFix) {
        const f = factsMap[r[idx.qid]];
        if (!f) continue;
        if (f.image) candidateFiles.push(f.image);
        const wp = f.wikipedia && wpInfo[f.wikipedia];
        if (wp?.pageimage) candidateFiles.push(wp.pageimage);
        if (r[idx.image]) candidateFiles.push(r[idx.image]);
    }
    const imageInfo = candidateFiles.length ? await src.images(candidateFiles).catch(() => ({})) : {};

    for (const r of rowsNeedingFix) {
        const qid = r[idx.qid];
        const f = factsMap[qid];
        if (!f) continue;

        if (!r[idx.web] && f.web && isSafePublicUrl(f.web)) {
            r[idx.web] = f.web;
            addedWebs++;
        }

        const alreadyOk = isImageUsable(r[idx.image], { artist: r[idx.artist], license: r[idx.license] });
        if (!alreadyOk) {
            const wp = f.wikipedia && wpInfo[f.wikipedia];
            let chosenFile = null;
            let chosenInfo = null;
            for (const file of [r[idx.image], f.image, wp?.pageimage].filter(Boolean)) {
                if (isImageUsable(file, imageInfo[file])) {
                    chosenFile = file;
                    chosenInfo = imageInfo[file];
                    break;
                }
            }
            if (!chosenFile && f.commonsCat) {
                const catImg = await src.commonsCategoryImage(f.commonsCat).catch(() => null);
                if (catImg && isImageUsable(catImg.file, catImg)) {
                    chosenFile = catImg.file;
                    chosenInfo = catImg;
                }
            }
            if (chosenFile && chosenInfo) {
                r[idx.image] = chosenFile;
                r[idx.artist] = chosenInfo.artist || null;
                r[idx.license] = chosenInfo.license;
                r[idx.ratio] = chosenInfo.ratio ?? null;
                rescuedPhotos++;
            }
        }
    }
}
wikidata.retrieved = today;
write('snapshot/wikidata.json', wikidata);
console.log(`[${folder}] Rescued/added ${rescuedPhotos} free photos, ${addedWebs} official websites.`);

// -------------------------------------------------------------------------------------------------
// 3. Public Holidays (Nager.Date) & Wikimedia Pageviews seasonal interest windows
const baseSeasons = (seasonsFile.seasons || []).filter(s => s.source !== 'nager' && s.source !== 'wikimedia-pageviews');
const usedSeasonIds = new Set(baseSeasons.map(s => s.id));

const destList = (curated.destinations || []).map(d => ({
    id: d.id,
    name: d.name || rowByQid.get(d.qid)?.[idx.en] || d.id,
    qid: d.qid,
    countryCode: d.countryCode || packJson.build?.countryCode,
}));

const holidaysByCode = {};
for (const cc of packJson.countries || []) {
    const list = await src.holidays(cc, year);
    if (list.length) holidaysByCode[cc] = list;
}
const autoHolidays = rules.holidaySeasons(holidaysByCode, destList).filter(s => !usedSeasonIds.has(s.id));
autoHolidays.forEach(s => usedSeasonIds.add(s.id));

const end = new Date();
end.setUTCDate(1);
end.setUTCDate(0);
const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1));
const fmt = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
const pvRange = { from: fmt(start), to: fmt(end) };
const pageviewsByQid = {};
for (const d of destList) {
    const wpTitle = rowByQid.get(d.qid)?.[idx.wikipedia];
    if (!wpTitle) continue;
    const items = await src.pageviews(wpTitle, pvRange);
    const pv = rules.analyzePageviews(items);
    if (pv) pageviewsByQid[d.qid] = pv;
}
const autoPageviews = rules.pageviewSeasons(destList, pageviewsByQid).filter(s => !usedSeasonIds.has(s.id));
autoPageviews.forEach(s => usedSeasonIds.add(s.id));

seasonsFile.seasons = [...baseSeasons, ...autoHolidays, ...autoPageviews];
write('seasons.json', seasonsFile);
console.log(`[${folder}] Added ${autoHolidays.length} Nager holidays and ${autoPageviews.length} Pageviews peak windows.`);

// -------------------------------------------------------------------------------------------------
// 4. Update pack.json sources and version
const hasNager = seasonsFile.seasons.some(s => s.source === 'nager');
const hasPv = seasonsFile.seasons.some(s => s.source === 'wikimedia-pageviews');
const nextSources = packJson.sources.map(s => (s.id === 'osm'
    ? { ...s, name: 'OpenStreetMap (opening hours, accessibility and booking tags, via QLever / Overpass)', retrieved: today }
    : s.id === 'wikidata' || s.id === 'commons'
        ? { ...s, retrieved: today }
        : s));
const ensureSource = (entry) => { if (!nextSources.some(s => s.id === entry.id)) nextSources.push(entry); };
if (hasNager) ensureSource({ id: 'nager', name: 'Nager.Date (public holidays)', url: 'https://date.nager.at/', license: 'MIT', attribution: null, retrieved: today });
if (hasPv) ensureSource({ id: 'wikimedia-pageviews', name: 'Wikimedia Pageviews (monthly reader interest)', url: 'https://wikimedia.org/api/rest_v1/', license: 'CC0-1.0', attribution: null, retrieved: today });

const dayVersion = today.replace(/-/g, '.');
packJson.version = packJson.version?.startsWith(dayVersion)
    ? `${dayVersion}.${(Number(packJson.version.slice(dayVersion.length + 1)) || 0) + 1}`
    : dayVersion;
packJson.sources = nextSources;
write('pack.json', packJson);
console.log(`[${folder}] Updated pack.json to version ${packJson.version}.`);
