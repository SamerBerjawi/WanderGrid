import { describe, expect, it, vi } from 'vitest';
import type { Trip, VisitedItem } from '../../types';
import { getResidenceStatuses, toggleCountryResidenceStatus } from '../../types';
import {
    activityForCountry,
    buildTrackedCities,
    cityRecordFor,
    countryRecordFor,
    promoteToVisited,
    resolveCityText,
    scanHistory,
    scanImportRecords,
} from '../../utils/atlasModel';
import { buildMergePlan, buildUndoChunks, chunkMergePlan, detectUndoConflicts } from '../../utils/atlasMergePlan';
import { countryId, mergeCountryRecords, planCountryCleanup } from '../../services/countryRegistry';
import { mergeCityRecords } from '../../services/cityRegistry';
import { computeStandardCoverage, COUNTING_STANDARDS, projectCodesForStandard } from '../../utils/atlasStandards';
import { compareCityIdentity, isValidCoords, splitIndependentPlaces } from '../../utils/atlasIdentity';
import {
    applyLegacyAtlasMigration,
    collectAtlasEvidence,
    computeNonOverlappingDuration,
    computeResidenceDuration,
    evidenceFingerprint,
    planLegacyAtlasMigration,
    reconcileItemAfterSourceChange,
    reconcileVisitEpisodes,
    summarizePlaceEpisodes,
} from '../../utils/atlasVisitEngine';
import * as geocoding from '../../services/geocoding';

const mkTrip = (id: string, over: Partial<Trip> = {}): Trip => ({
    id,
    name: `Trip ${id}`,
    location: 'Tokyo, Japan',
    startDate: '2024-05-01',
    endDate: '2024-05-08',
    status: 'Completed',
    participants: ['u1'],
    transports: [],
    accommodations: [],
    activities: [],
    locations: [],
    ...over,
} as unknown as Trip);

describe('Atlas 2.0 Phase 1 — Temporal Eligibility, Transit & Place Resolution (ATL-01..ATL-05, ATL-20)', () => {
    it('AT-01 / AT-02 / ATL-01 / ATL-02: future confirmed trips & flights never populate historical cities or visited counts', () => {
        const futureTrip = mkTrip('future-jp', {
            location: 'Tokyo, Japan',
            startDate: '2099-04-10',
            endDate: '2099-04-20',
            status: 'Upcoming',
            coordinates: { lat: 35.6762, lng: 139.6503, countryCode: 'JP', country: 'Japan' },
        });
        const futureFlight = {
            id: 'f-fut',
            origin: 'BRU',
            destination: 'HND',
            destCity: 'Tokyo',
            destCountryCode: 'JP',
            departureDate: '2099-04-10',
            arrivalDate: '2099-04-11',
            status: 'Upcoming',
            mode: 'Flight',
        };
        const tentativeTrip = mkTrip('plan-it', {
            location: 'Rome, Italy',
            startDate: '2022-06-01',
            endDate: '2022-06-05',
            status: 'Planning',
            coordinates: { lat: 41.9, lng: 12.49, countryCode: 'IT', country: 'Italy' },
        });
        const cities = buildTrackedCities([], [futureTrip, tentativeTrip], [futureFlight], [], '2026-12-08');
        expect(cities).toEqual([]);

        const ev = collectAtlasEvidence({ trips: [futureTrip, tentativeTrip], flights: [futureFlight], todayIso: '2026-12-08' });
        expect(ev.filter(e => e.classification === 'confirmed_visit' || e.classification === 'candidate_visit')).toHaveLength(0);
        expect(ev.filter(e => e.classification === 'upcoming').length).toBeGreaterThanOrEqual(2);
    });

    it('AT-03 / AT-04 / ATL-03: completed airport connection stays transit; arrival without stay stays unconfirmed arrival', () => {
        const connectionFlight = {
            id: 'f-ist',
            origin: 'BRU',
            destination: 'IST',
            destCity: 'Istanbul',
            destCountryCode: 'TR',
            departureDate: '2024-03-01',
            arrivalDate: '2024-03-01',
            isLayover: true,
            status: 'Past',
            mode: 'Flight',
        };
        // No confirmed city record from a connection
        const citiesFromConn = buildTrackedCities([], [], [connectionFlight], [], '2026-12-08');
        expect(citiesFromConn).toHaveLength(0);

        const evConn = collectAtlasEvidence({ flights: [connectionFlight], todayIso: '2026-12-08' });
        expect(evConn[0].classification).toBe('transit');

        const arrivalFlight = {
            id: 'f-lis',
            origin: 'BRU',
            destination: 'LIS',
            destCity: 'Lisbon',
            destCountryCode: 'PT',
            departureDate: '2024-04-01',
            arrivalDate: '2024-04-01',
            isLayover: false,
            status: 'Past',
            mode: 'Flight',
        };
        const evArr = collectAtlasEvidence({ flights: [arrivalFlight], todayIso: '2026-12-08' });
        expect(evArr[0].classification).toBe('unconfirmed_arrival');
        const episodes = reconcileVisitEpisodes('country:PT', 'country', [], evArr);
        expect(episodes[0].kind).toBe('unconfirmed');
        expect(summarizePlaceEpisodes(episodes).confirmedVisitCount).toBe(0);
    });

    it('AT-08 / ATL-04: multi-country trip location resolves each place independently without country bleed', () => {
        const parts = splitIndependentPlaces('Tokyo, Japan & Seoul, South Korea');
        expect(parts).toEqual([
            { raw: 'Tokyo, Japan', city: 'Tokyo', countryHint: 'JP' },
            { raw: 'Seoul, South Korea', city: 'Seoul', countryHint: 'KR' },
        ]);
        const trip = mkTrip('multi-c', {
            location: 'Tokyo & Seoul',
            startDate: '2023-10-01',
            endDate: '2023-10-12',
            coordinates: { lat: 35.68, lng: 139.69, countryCode: 'JP', country: 'Japan' },
        });
        const cities = buildTrackedCities([], [trip], [], [], '2026-12-08');
        const seoul = cities.find(c => c.name === 'Seoul');
        expect(seoul?.countryCode).toBeUndefined(); // 'XX' normalized to undefined rather than wrongly inheriting JP
    });

    it('AT-09 / ATL-05: Cambridge UK vs Cambridge US and Springfield IL vs Springfield MA stay distinct', () => {
        const camUK: VisitedItem = { id: 'cam-gb', type: 'city', code: 'Cambridge', name: 'Cambridge', countryCode: 'GB', lat: 52.205, lng: 0.121 };
        const camUS: VisitedItem = { id: 'cam-us', type: 'city', code: 'Cambridge', name: 'Cambridge', countryCode: 'US', lat: 42.373, lng: -71.109 };
        const sprIL: VisitedItem = { id: 'spr-il', type: 'city', code: 'Springfield', name: 'Springfield', countryCode: 'US', regionCode: 'US-IL', lat: 39.78, lng: -89.65 };
        const sprMA: VisitedItem = { id: 'spr-ma', type: 'city', code: 'Springfield', name: 'Springfield', countryCode: 'US', regionCode: 'US-MA', lat: 42.10, lng: -72.58 };
        const ambigUnknown: VisitedItem = { id: 'cam-unk', type: 'city', code: 'Cambridge', name: 'Cambridge', countryCode: 'XX' };

        expect(compareCityIdentity(camUK, camUS).decision).toBe('different');
        expect(compareCityIdentity(sprIL, sprMA).decision).toBe('different');

        const merged = mergeCityRecords([camUK, camUS, sprIL, sprMA, ambigUnknown]);
        expect(merged).toHaveLength(5); // ambigUnknown is NOT merged into camUK or camUS without coordinates
    });

    it('AT-10 / ATL-20: accepts equator/prime-meridian 0 coords and rejects NaN or out-of-range', async () => {
        expect(isValidCoords(0, 0)).toBe(true);
        expect(isValidCoords(0, 12.5)).toBe(true);
        expect(isValidCoords(51.4, 0)).toBe(true);
        expect(isValidCoords(95, 0)).toBe(false);
        expect(isValidCoords(0, -185)).toBe(false);
        expect(isValidCoords(NaN, 0)).toBe(false);

        const spy = vi.spyOn(geocoding, 'getCoordinates').mockResolvedValue({ lat: 99, lng: 99 });
        const rec = await cityRecordFor({ name: 'Equatorial Spot', countryCode: 'EC', countryName: 'Ecuador', lat: 0, lng: 0 });
        expect(rec.lat).toBe(0);
        expect(rec.lng).toBe(0);
        expect(spy).not.toHaveBeenCalled();
    });
});

describe('Atlas 2.0 Phase 1 — Repeat Visits, Re-Entry, Durations & Partial Dates (AT-05..AT-07, AT-11..AT-15, AT-28..29)', () => {
    it('AT-05 / AT-06 / AT-07 / ATL-06: groups same-period evidence, keeps distinct years, handles A -> B -> A re-entry', () => {
        const trip = mkTrip('reentry', {
            startDate: '2024-07-01',
            endDate: '2024-07-20',
            coordinates: { lat: 48.85, lng: 2.35, countryCode: 'FR' },
            accommodations: [
                { id: 'h1', name: 'Hotel Paris 1', checkInDate: '2024-07-01', checkOutDate: '2024-07-04', address: '', type: 'Hotel', checkInTime: '', checkOutTime: '', confirmationCode: 'PNR1', coordinates: { lat: 48.85, lng: 2.35, countryCode: 'FR' } },
                { id: 'h2', name: 'Hotel Paris Overlap', checkInDate: '2024-07-02', checkOutDate: '2024-07-04', address: '', type: 'Hotel', checkInTime: '', checkOutTime: '', confirmationCode: 'PNR2', coordinates: { lat: 48.86, lng: 2.34, countryCode: 'FR' } },
                { id: 'h3', name: 'Hotel Nice Return', checkInDate: '2024-07-14', checkOutDate: '2024-07-17', address: '', type: 'Hotel', checkInTime: '', checkOutTime: '', confirmationCode: 'PNR3', coordinates: { lat: 43.7, lng: 7.26, countryCode: 'FR' } },
            ],
            activities: [
                { id: 'a1', title: 'Louvre', location: 'Paris', date: '2024-07-02', time: '10:00', coordinates: { lat: 48.86, lng: 2.33, countryCode: 'FR' } } as any,
            ],
        });
        const ev = collectAtlasEvidence({
            trips: [trip],
            placesVisits: [{ id: 'visit-louvre', placeId: 'place-louvre', outcome: 'visited', date: '2024-07-02', precision: 'day', tripId: 'reentry', itemId: 'a1', source: 'trip' }],
            placesById: new Map([['place-louvre', { id: 'place-louvre', name: 'Louvre', countryCode: 'FR', lat: 48.86, lon: 2.33 }]]),
            todayIso: '2026-12-08',
        });
        const episodes = reconcileVisitEpisodes('country:FR', 'country', [], ev);
        const confirmed = episodes.filter(e => e.confirmation === 'confirmed' && e.kind !== 'transit');
        // Episode 1: Jul 1-4 (consolidated h1 + h2 overlap + Louvre visit); Episode 2: Jul 14-17 re-entry
        expect(confirmed).toHaveLength(2);
        const summary = summarizePlaceEpisodes(episodes);
        expect(summary.firstKnownDate).toBe('2024-07-01');
        expect(summary.lastKnownDate).toBe('2024-07-17');
        expect(summary.knownNights).toBe(6); // 3 nights (Jul 1-4) + 3 nights (Jul 14-17), overlap NOT double-counted (`AT-28`)
    });

    it('AT-11 / AT-12 / ATL-07: undated and month/year records retain precision without substituting today()', async () => {
        const res = await resolveCityText('Kyoto, Japan').catch(() => null);
        if (res) expect(res.visitDate).toBeUndefined();

        const undatedCountry: VisitedItem = { id: 'country_MA', type: 'country', code: 'MA', name: 'Morocco', residenceStatus: 'wishlist', isManual: true };
        const promoted = promoteToVisited(undatedCountry, true);
        expect(promoted.visitDate).toBeUndefined(); // never invents today()
        expect(promoted.wishlistMeta?.lifecycle).toBe('fulfilled');

        const d = computeNonOverlappingDuration([{ startDate: '2022-05', endDate: '2022-05' }, { startDate: '2024-01-01', endDate: '2024-01-03' }]);
        expect(d.knownDays).toBe(3);
        expect(d.unknownDurationCount).toBe(1);
    });

    it('AT-29: open-ended residence uses selected asOfDate', () => {
        const spells = [{ id: 'r1', placeKey: 'country:BE', startDate: '2023-01-01', openEnded: true, precision: 'day' as const }];
        const jan10 = computeResidenceDuration(spells, '2023-01-10');
        expect(jan10.days).toBe(10);
        expect(jan10.activeAsOfDate).toBe(true);
        const prior = computeResidenceDuration(spells, '2022-12-31');
        expect(prior.days).toBe(0);
        expect(prior.activeAsOfDate).toBe(false);
    });

    it('AT-13 / AT-14 / ATL-09 / ATL-15 / ATL-19: merges are lossless, keep layover evidence, and separate future activity', () => {
        const layoverFR: VisitedItem = { id: 'dup_fr_1', type: 'country', code: 'FR', name: 'France', residenceStatus: 'layover', isTransit: true, visitDate: '2019-06-01', notes: 'CDG transfer' };
        const visitedFR: VisitedItem = { id: 'country_FR', type: 'country', code: 'France', name: 'France', residenceStatuses: ['visited', 'wishlist'], visitDate: '2024-08-15', notes: 'Summer in Brittany' };
        const [merged] = mergeCountryRecords([layoverFR, visitedFR]);
        expect(merged.notes).toContain('Summer in Brittany');
        expect(merged.notes).toContain('CDG transfer');
        expect(merged.visitEvents?.some(e => e.kind === 'transit')).toBe(true);
        expect(merged.residenceStatuses).toContain('visited');
        expect(merged.residenceStatuses).toContain('wishlist');

        // Wishlist + visited toggle preserves coexistence
        const toggled = toggleCountryResidenceStatus(['visited'], 'wishlist');
        expect(toggled).toEqual(['visited', 'wishlist']);

        // activityForCountry inspects secondary stops and separates future travel (`ATL-14`, `ATL-15`)
        const multiStopTrip = mkTrip('euro-loop', {
            startDate: '2024-05-01',
            endDate: '2024-05-10',
            coordinates: { lat: 48.85, lng: 2.35, countryCode: 'FR' },
            locations: [{ id: 'sec-be', name: 'Brussels', startDate: '2024-05-05', endDate: '2024-05-07', coordinates: { lat: 50.85, lng: 4.35, countryCode: 'BE' } }],
        });
        const futureBETrip = mkTrip('future-be', {
            startDate: '2099-09-01',
            endDate: '2099-09-05',
            status: 'Upcoming',
            coordinates: { lat: 50.85, lng: 4.35, countryCode: 'BE' },
        });
        const actBE = activityForCountry('BE', [multiStopTrip, futureBETrip], [], [], '2026-12-08');
        expect(actBE.trips.map(t => t.id)).toEqual(['euro-loop']);
        expect(actBE.upcomingTrips.map(t => t.id)).toEqual(['future-be']);
        expect(actBE.lastDate).toBe('2024-05-10');
    });
});

describe('Atlas 2.0 Phase 1 — Counting Standards, UK Hierarchy, Scans, Undo Conflicts & Migration (AT-16..AT-27, AT-48)', () => {
    it('AT-19 / AT-20 / ATL-12 / ATL-13: versioned counting standards never double-count UK or exceed 100%', () => {
        expect(COUNTING_STANDARDS.un_members.eligibleCodes).toHaveLength(193);
        expect(COUNTING_STANDARDS.un_plus_observers.eligibleCodes).toHaveLength(195);

        const covUN = computeStandardCoverage(['GB', 'GB-ENG', 'GB-SCT', 'HK', 'JP'], 'un_members');
        expect(covUN.visitedCount).toBe(2); // GB counted ONCE + JP; HK excluded under UN-193
        expect(covUN.excludedVisitedCodes).toEqual(['HK']);
        expect(covUN.eligibleCount).toBe(193);

        const covTerr = computeStandardCoverage(['GB', 'GB-ENG', 'GB-SCT', 'HK', 'JP'], 'countries_territories');
        expect(covTerr.visitedCount).toBe(3); // GB + HK + JP
        expect(projectCodesForStandard(['GB-ENG', 'GB-SCT', 'GB'], 'constituent_nations')).toEqual(['GB-ENG', 'GB-SCT']);

        const capped = computeStandardCoverage([...COUNTING_STANDARDS.un_members.eligibleCodes, 'AQ', 'XK', 'TW'], 'un_members');
        expect(capped.percentage).toBe(100);
        expect(buildMergePlan([{ id: 'country_JP', type: 'country', code: 'JP', name: 'Japan', residenceStatus: 'visited' }], { keepUKParent: true }).count).toBe(0);
    });

    it('AT-17 / ATL-11: per-member countryId prevents cross-member collision', () => {
        const annId = countryId('JP', 'ann-id');
        const bobId = countryId('JP', 'bob-id');
        expect(annId).not.toBe(bobId);
        const existing: VisitedItem[] = [{ id: 'country_JP', ownerId: 'ann-id', type: 'country', code: 'JP', name: 'Japan', residenceStatus: 'visited' }];
        const bobWrite = countryRecordFor({ code: 'JP', name: 'Japan', statuses: ['wishlist'] }, [], undefined, 'bob-id');
        expect(bobWrite.record.id).toBe(bobId);
        expect(existing[0].id).toBe('country_JP');
    });

    it('AT-24 / AT-26 / ATL-08 / ATL-17 / ATL-18: scan finds wishlist upgrades, suppresses rejected fingerprints, and imports idempotently', async () => {
        vi.spyOn(geocoding, 'resolvePlaceName').mockImplementation(async (raw: string) => ({
            city: raw.split(',')[0].trim(),
            countryCode: raw.includes('Japan') ? 'JP' : 'PT',
            country: raw.includes('Japan') ? 'Japan' : 'Portugal',
            lat: 35.68,
            lng: 139.69,
        }) as any);

        const fpRejected = evidenceFingerprint(['trip', 'PT', 'Lisbon', '2024-02-01']);
        const stored: VisitedItem[] = [
            { id: 'country_JP', type: 'country', code: 'JP', name: 'Japan', residenceStatus: 'wishlist', isManual: true },
            { id: 'country_PT', type: 'country', code: 'PT', name: 'Portugal', residenceStatus: 'wishlist', rejectionFingerprints: { cand_country_PT: fpRejected } },
        ];
        const scan = await scanHistory(stored, stored, [
            mkTrip('t-jp', { location: 'Tokyo, Japan', endDate: '2024-06-01', status: 'Past' }),
            mkTrip('t-pt', { location: 'Lisbon, Portugal', endDate: '2024-02-01', status: 'Past' }),
        ], [], [], { todayIso: '2026-12-08', concurrency: 2 });

        expect(scan.countries.find(c => c.code === 'JP')?.updatesExisting).toBe(true); // wishlist -> visited candidate!
        expect(scan.countries.find(c => c.code === 'PT')).toBeUndefined(); // suppressed fingerprint stays suppressed!

        const firstImport = await scanImportRecords(scan, new Set(['JP']), new Set(['tokyo_jp']), stored, 'u1', []);
        expect(firstImport.map(r => r.id)).toContain('city_tokyo_jp__u1');
        // Second import with existing cities present creates 0 duplicates (`AT-26`)
        const secondImport = await scanImportRecords(scan, new Set(['JP']), new Set(['tokyo_jp']), firstImport, 'u1', firstImport);
        expect(secondImport).toHaveLength(0);
    });

    it('AT-16 / ATL-10: version-aware undo detects intervening version bumps before overwriting', () => {
        const stored: VisitedItem[] = [
            { id: 'country_FR', type: 'country', code: 'FR', name: 'France', residenceStatus: 'visited', version: 2 },
            { id: 'dup_FR', type: 'country', code: 'France', name: 'France', residenceStatus: 'visited', notes: 'extra', version: 1 },
        ];
        const plan = buildMergePlan(stored, { keepUKParent: true });
        const chunks = chunkMergePlan(plan, 50);
        // Simulate another user editing country_FR to version 4 right after merge (which created version 3)
        const postEdit: VisitedItem[] = [{ ...plan.upserts[0], notes: 'Newer edit', version: 4 }];
        const conflicts = detectUndoConflicts(plan, chunks, postEdit);
        expect(conflicts).toHaveLength(1);
        expect(conflicts[0].recordId).toBe('country_FR');
        expect(conflicts[0].actualVersion).toBe(4);

        const undoChunks = buildUndoChunks(plan, chunks, postEdit);
        expect(undoChunks[0].upserts[0].version).toBe(4); // carries live version so server catches mismatch if race continues
    });

    it('AT-27 / AT-48: legacy migration is idempotent and source deletion keeps manual independent visits', () => {
        const legacy: VisitedItem[] = [
            { id: 'country_IT', type: 'country', code: 'IT', name: 'Italy', residenceStatus: 'visited', notes: 'Manual note' },
            { id: 'country_EX', type: 'country', code: 'DE', name: 'Germany', excluded: true },
        ];
        const { migrated, report } = planLegacyAtlasMigration(legacy);
        expect(report.migratedCount).toBe(2);
        expect(report.preservedUnknownDates).toBe(2);
        expect(report.excludedMarkersCount).toBe(1);
        expect(migrated[0].visitEvents?.[0].startDate).toBeUndefined(); // undated preserved

        const rerun = applyLegacyAtlasMigration(migrated);
        expect(rerun.report.unchangedCount).toBe(2);
        expect(rerun.report.migratedCount).toBe(0);

        const withManualAndDerived: VisitedItem = {
            ...migrated[0],
            visitEvents: [
                ...(migrated[0].visitEvents || []),
                { id: 've_trip_deleted', placeKey: 'country:IT', placeKind: 'country', kind: 'visit', confirmation: 'confirmed', precision: 'day', startDate: '2024-03-01', provenance: 'derived', evidence: [] },
            ],
        };
        const reconciled = reconcileItemAfterSourceChange(withManualAndDerived, []);
        expect(reconciled.visitEvents?.some(e => e.id === 'mig_country_IT')).toBe(true);
        expect(reconciled.visitEvents?.some(e => e.id === 've_trip_deleted')).toBe(false);
    });
});
