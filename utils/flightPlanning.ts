import type { Transport } from '../types';
import { calculateDistance, getCoordinatesSync } from '../services/geocoding';

/**
 * INTEG-03: Read-only Aviation Planning Contracts & Deterministic Engine
 * Shared by Trip Studio & Flights without modifying Trip Studio internals.
 * Produces deterministic geometry/transfer estimates and explicitly marks
 * live schedules & fares unavailable unless provided by an authorized provider.
 */

export type ItineraryPatternKind = 'return' | 'open_jaw' | 'reverse_open_jaw';

export interface PlanningAirportRef {
    iata: string;
    icao?: string;
    name?: string;
    city?: string;
    countryCode?: string;
    lat: number;
    lng: number;
    type?: string;
}

export interface GatewayAirport {
    iata: string;
    icao?: string;
    name: string;
    city: string;
    countryCode: string;
    lat: number;
    lng: number;
    distanceKm: number;
    estimatedGroundTransferMin: number;
    transferBasis: 'heuristic_distance_estimate';
    tier: 'major' | 'regional' | 'other';
}

export interface DestinationPoint {
    id?: string;
    label: string;
    lat?: number;
    lng?: number;
    iata?: string;
    stayNights?: number;
}

export interface TravelerPlanningPrefs {
    childAges?: number[];
    stroller?: boolean;
    wheelchair?: boolean;
    pet?: boolean;
    preferredAirlines?: string[];
    preferredCabin?: string;
    maxStops?: number;
}

export interface PlannedFlightLegCandidate {
    fromIata: string;
    toIata: string;
    fromLabel: string;
    toLabel: string;
    estimatedKm: number;
    estimatedAirMinutes: number;
    isOvernightLikely: boolean;
    scheduleCoverage: 'estimated_geometry' | 'authorized_schedule';
    faresAvailable: false;
}

export interface ItineraryOption {
    pattern: ItineraryPatternKind;
    label: string;
    flightLegs: PlannedFlightLegCandidate[];
    orderedStops: string[];
    totalFlightKm: number;
    totalAirMinutes: number;
    backtrackingKm: number;
    estimatedOvernightFlights: number;
    complexityScore: number;
    advisories: string[];
    scheduleCoverage: 'estimated_geometry' | 'authorized_schedule';
    faresAvailable: false;
    recommended: boolean;
    recommendationReason?: string;
}

export interface ItineraryComparisonResult {
    homeIata: string;
    options: ItineraryOption[];
    recommendedPattern: ItineraryPatternKind;
    scheduleCoverage: 'estimated_geometry' | 'authorized_schedule';
    faresAvailable: false;
    disclaimer: string;
}

const cruiseKmh = 830;
const overheadMinutesPerSector = 35;

export function estimateFlightSectorMinutes(km: number): number {
    if (!Number.isFinite(km) || km <= 0) return 0;
    return Math.round((km / cruiseKmh) * 60 + overheadMinutesPerSector);
}

export function findDestinationGateways(params: {
    lat: number;
    lng: number;
    airports: Iterable<PlanningAirportRef>;
    maxRadiusKm?: number;
    limit?: number;
}): GatewayAirport[] {
    const { lat, lng, airports, maxRadiusKm = 180, limit = 5 } = params;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        return [];
    }
    const radius = Math.max(10, Math.min(500, maxRadiusKm));
    const maxItems = Math.max(1, Math.min(20, Math.round(limit)));
    const found: Array<GatewayAirport & { score: number }> = [];

    for (const ap of airports) {
        if (!ap || !ap.iata || !Number.isFinite(ap.lat) || !Number.isFinite(ap.lng)) continue;
        if (ap.lat === 0 && ap.lng === 0) continue;
        const distanceKm = Math.round(calculateDistance(lat, lng, ap.lat, ap.lng));
        if (distanceKm > radius) continue;
        const tier: GatewayAirport['tier'] =
            ap.type === 'large_airport' ? 'major' : ap.type === 'medium_airport' ? 'regional' : 'other';
        const penalty = tier === 'major' ? 0 : tier === 'regional' ? 35 : 90;
        const estimatedGroundTransferMin = Math.max(15, Math.round(distanceKm * 1.15 + 15));
        found.push({
            iata: ap.iata.toUpperCase(),
            icao: ap.icao,
            name: ap.name || ap.iata.toUpperCase(),
            city: ap.city || '',
            countryCode: ap.countryCode || '',
            lat: ap.lat,
            lng: ap.lng,
            distanceKm,
            estimatedGroundTransferMin,
            transferBasis: 'heuristic_distance_estimate',
            tier,
            score: distanceKm + penalty,
        });
    }

    return found
        .sort((a, b) => a.score - b.score || a.distanceKm - b.distanceKm || a.iata.localeCompare(b.iata))
        .slice(0, maxItems)
        .map(({ score: _s, ...gw }) => gw);
}

function resolvePointCoords(p: { iata?: string; lat?: number; lng?: number; label?: string }): { iata: string; lat: number; lng: number; label: string } | null {
    if (Number.isFinite(p.lat) && Number.isFinite(p.lng)) {
        return {
            iata: (p.iata || p.label || 'PTS').trim().slice(0, 4).toUpperCase(),
            lat: p.lat!,
            lng: p.lng!,
            label: p.label || p.iata || '',
        };
    }
    if (p.iata) {
        const hit = getCoordinatesSync(p.iata.trim().toUpperCase());
        if (hit && Number.isFinite(hit.lat) && Number.isFinite(hit.lng)) {
            return {
                iata: p.iata.trim().toUpperCase(),
                lat: hit.lat,
                lng: hit.lng,
                label: p.label || p.iata.trim().toUpperCase(),
            };
        }
    }
    return null;
}

function buildAdvisories(
    pattern: ItineraryPatternKind,
    backtrackingKm: number,
    overnightCount: number,
    prefs?: TravelerPlanningPrefs
): string[] {
    const out: string[] = [];
    if (backtrackingKm > 0) {
        out.push(`Adds ~${Math.round(backtrackingKm).toLocaleString('en-US')} km backtracking transfer back to your entry gateway.`);
    }
    if (overnightCount > 0) {
        out.push(`Includes ${overnightCount} long-haul/overnight sector${overnightCount === 1 ? '' : 's'} (>6.5h); verify arrival hotel check-in window.`);
    }
    if (prefs?.childAges?.some(age => age < 6) || prefs?.stroller) {
        out.push('Traveling with young children/stroller: allow extra connection & baggage claim buffer and avoid tight self-transfers.');
    }
    if (prefs?.wheelchair) {
        out.push('Wheelchair assistance needed: prefer direct flights or single-terminal connections with >= 90 min transfer.');
    }
    if (prefs?.pet) {
        out.push('Traveling with pet: confirm airline cabin/cargo climate embargoes before booking.');
    }
    if (pattern === 'open_jaw') {
        out.push('Open-jaw routing departs from your final stop instead of doubling back.');
    }
    return out;
}

export function compareItineraryPatterns(params: {
    home: { iata: string; lat?: number; lng?: number; label?: string };
    destinations: DestinationPoint[];
    preferences?: TravelerPlanningPrefs;
    scheduleCoverage?: 'estimated_geometry' | 'authorized_schedule';
}): ItineraryComparisonResult {
    const { home, destinations, preferences, scheduleCoverage = 'estimated_geometry' } = params;
    const homePt = resolvePointCoords(home) ?? { iata: (home.iata || 'HOME').toUpperCase(), lat: 0, lng: 0, label: home.label || home.iata };
    const resolvedStops = destinations
        .map(d => resolvePointCoords({ iata: d.iata, lat: d.lat, lng: d.lng, label: d.label }))
        .filter((x): x is NonNullable<typeof x> => x !== null);

    const makeLeg = (from: typeof homePt, to: typeof homePt): PlannedFlightLegCandidate => {
        const estimatedKm = Math.round(calculateDistance(from.lat, from.lng, to.lat, to.lng));
        const estimatedAirMinutes = estimateFlightSectorMinutes(estimatedKm);
        return {
            fromIata: from.iata,
            toIata: to.iata,
            fromLabel: from.label,
            toLabel: to.label,
            estimatedKm,
            estimatedAirMinutes,
            isOvernightLikely: estimatedAirMinutes >= 390,
            scheduleCoverage,
            faresAvailable: false,
        };
    };

    const options: ItineraryOption[] = [];
    if (resolvedStops.length >= 1) {
        const first = resolvedStops[0];
        const last = resolvedStops[resolvedStops.length - 1];

        // 1. Standard Return (fly into first stop, must backtrack from last stop back to first stop before flying home)
        const retOut = makeLeg(homePt, first);
        const retBack = makeLeg(first, homePt);
        const backtrackingKm = resolvedStops.length >= 2 ? Math.round(calculateDistance(last.lat, last.lng, first.lat, first.lng)) : 0;
        const retOvernight = (retOut.isOvernightLikely ? 1 : 0) + (retBack.isOvernightLikely ? 1 : 0);
        const childPenalty = (preferences?.childAges?.some(a => a < 6) || preferences?.stroller) && backtrackingKm > 0 ? 15 : 0;
        const wheelchairPenalty = preferences?.wheelchair && backtrackingKm > 0 ? 15 : 0;
        options.push({
            pattern: 'return',
            label: `Return via ${first.iata}`,
            flightLegs: [retOut, retBack],
            orderedStops: resolvedStops.map(s => s.iata),
            totalFlightKm: retOut.estimatedKm + retBack.estimatedKm,
            totalAirMinutes: retOut.estimatedAirMinutes + retBack.estimatedAirMinutes,
            backtrackingKm,
            estimatedOvernightFlights: retOvernight,
            complexityScore: Math.round((backtrackingKm / 150) + childPenalty + wheelchairPenalty + 10),
            advisories: buildAdvisories('return', backtrackingKm, retOvernight, preferences),
            scheduleCoverage,
            faresAvailable: false,
            recommended: false,
        });

        // 2. Open-jaw & Reverse Open-jaw when >= 2 destinations
        if (resolvedStops.length >= 2) {
            const ojOut = makeLeg(homePt, first);
            const ojBack = makeLeg(last, homePt);
            const ojOvernight = (ojOut.isOvernightLikely ? 1 : 0) + (ojBack.isOvernightLikely ? 1 : 0);
            options.push({
                pattern: 'open_jaw',
                label: `Open-jaw (${first.iata} in · ${last.iata} out)`,
                flightLegs: [ojOut, ojBack],
                orderedStops: resolvedStops.map(s => s.iata),
                totalFlightKm: ojOut.estimatedKm + ojBack.estimatedKm,
                totalAirMinutes: ojOut.estimatedAirMinutes + ojBack.estimatedAirMinutes,
                backtrackingKm: 0,
                estimatedOvernightFlights: ojOvernight,
                complexityScore: 5,
                advisories: buildAdvisories('open_jaw', 0, ojOvernight, preferences),
                scheduleCoverage,
                faresAvailable: false,
                recommended: false,
            });

            const revOut = makeLeg(homePt, last);
            const revBack = makeLeg(first, homePt);
            const revOvernight = (revOut.isOvernightLikely ? 1 : 0) + (revBack.isOvernightLikely ? 1 : 0);
            options.push({
                pattern: 'reverse_open_jaw',
                label: `Reverse open-jaw (${last.iata} in · ${first.iata} out)`,
                flightLegs: [revOut, revBack],
                orderedStops: [...resolvedStops].reverse().map(s => s.iata),
                totalFlightKm: revOut.estimatedKm + revBack.estimatedKm,
                totalAirMinutes: revOut.estimatedAirMinutes + revBack.estimatedAirMinutes,
                backtrackingKm: 0,
                estimatedOvernightFlights: revOvernight,
                complexityScore: 6,
                advisories: buildAdvisories('reverse_open_jaw', 0, revOvernight, preferences),
                scheduleCoverage,
                faresAvailable: false,
                recommended: false,
            });
        }
    }

    let bestIdx = 0;
    for (let i = 1; i < options.length; i++) {
        const a = options[bestIdx];
        const b = options[i];
        if (b.backtrackingKm < a.backtrackingKm) bestIdx = i;
        else if (b.backtrackingKm === a.backtrackingKm && b.totalFlightKm < a.totalFlightKm) bestIdx = i;
        else if (b.backtrackingKm === a.backtrackingKm && b.totalFlightKm === a.totalFlightKm && b.complexityScore < a.complexityScore) bestIdx = i;
    }
    if (options[bestIdx]) {
        options[bestIdx].recommended = true;
        options[bestIdx].recommendationReason =
            options[bestIdx].pattern === 'open_jaw' || options[bestIdx].pattern === 'reverse_open_jaw'
                ? 'Eliminates return-to-origin backtracking and minimizes total travel overhead.'
                : 'Lowest total geometry distance for single-gateway itinerary.';
    }

    return {
        homeIata: homePt.iata,
        options,
        recommendedPattern: options[bestIdx]?.pattern ?? 'return',
        scheduleCoverage,
        faresAvailable: false,
        disclaimer:
            scheduleCoverage === 'estimated_geometry'
                ? 'Geometry & air-time estimates only. Live schedules and fares require an enabled authorized flight provider.'
                : 'Uses authorized schedule metadata; verify carrier booking terms before purchase.',
    };
}

export function buildProposedFlightSeed(
    leg: Pick<PlannedFlightLegCandidate, 'fromIata' | 'toIata' | 'estimatedKm' | 'estimatedAirMinutes'>,
    context: { departureDate?: string; provider?: string; identifier?: string; travelClass?: Transport['travelClass']; notes?: string } = {}
): Partial<Transport> & { source: 'trip_studio_proposal'; monitorEligible: false } {
    return {
        mode: 'Flight',
        origin: leg.fromIata,
        destination: leg.toIata,
        departureDate: context.departureDate || '',
        arrivalDate: context.departureDate || '',
        departureTime: '',
        arrivalTime: '',
        distance: leg.estimatedKm,
        duration: leg.estimatedAirMinutes,
        provider: context.provider || '',
        identifier: context.identifier || '',
        travelClass: context.travelClass || 'Economy',
        bookingStatus: 'planned',
        notes: context.notes || 'Proposed flight candidate from Trip Studio (not yet booked or monitored).',
        source: 'trip_studio_proposal',
        monitorEligible: false,
    };
}
