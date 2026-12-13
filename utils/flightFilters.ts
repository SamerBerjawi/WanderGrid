import type { Transport, User } from '../types';
import type { JourneyRecord, JourneyState } from './journeysModel';
import { carrierLabel, journeyDelay, journeyStatus, placeCode, placeName } from './journeysModel';
import { getFlightDepartureUtcMs } from './flightTime';
import { resolveSegmentPassengers } from './flightScope';
import { formatDate } from './formatters';

/**
 * Unified search, faceted filtering, saved views, URL state, data-quality inspection,
 * and safe PNR-redacted summary utilities for Flights 2.0 (UX-01, UX-04, UX-06).
 */

export type FlightsSubview = 'overview' | 'log' | 'live' | 'stats' | 'logbook';
export type FlightDensity = 'compact' | 'detailed' | 'cards';
export type MyFlightsTab = 'active' | 'finished';
export type MyFlightsLayout = 'journeys' | 'compact' | 'table';

export const FLIGHTS_SUBVIEWS: ReadonlyArray<{ id: FlightsSubview; label: string; shortLabel: string }> = [
    { id: 'overview', label: 'Briefing', shortLabel: 'Brief' },
    { id: 'live', label: 'Live Board', shortLabel: 'Live' },
    { id: 'log', label: 'My Flights', shortLabel: 'My Flights' },
    { id: 'stats', label: 'Passport', shortLabel: 'Passport' },
    { id: 'logbook', label: 'Logbook', shortLabel: 'Logbook' },
];

export interface FlightFilterState {
    query: string;
    time: 'all' | 'upcoming' | 'past' | 'active';
    year: string;
    status: JourneyState | 'all';
    travelClass: string;
    airline: string;
    airport: string;
    originAirport: string;
    destinationAirport: string;
    aircraft: string;
    seatFilter: 'all' | 'assigned' | 'unassigned' | 'Window' | 'Aisle' | 'Middle';
    tripScope: 'all' | 'independent' | 'assigned' | string;
    tag: string;
    favoritesOnly: boolean;
    delayedOnly: boolean;
    recordedTrackOnly: boolean;
    missingDataOnly: boolean;
    groupProjection: 'matching_segments' | 'whole_journeys';
}

export const DEFAULT_FLIGHT_FILTER: FlightFilterState = {
    query: '',
    time: 'all',
    year: 'all',
    status: 'all',
    travelClass: 'all',
    airline: 'all',
    airport: 'all',
    originAirport: 'all',
    destinationAirport: 'all',
    aircraft: 'all',
    seatFilter: 'all',
    tripScope: 'all',
    tag: 'all',
    favoritesOnly: false,
    delayedOnly: false,
    recordedTrackOnly: false,
    missingDataOnly: false,
    groupProjection: 'matching_segments',
};

export interface SavedFlightView {
    id: string;
    name: string;
    subview?: FlightsSubview;
    filter: Partial<FlightFilterState>;
    createdAt: string;
}

const SAVED_VIEWS_KEY = 'wandergrid_flights_saved_views_v1';
const SUBVIEW_KEY = 'wandergrid_flights_subview_v1';
const DENSITY_KEY = 'wandergrid_flights_density_v1';

export function readPreferredSubview(): FlightsSubview {
    try {
        const v = localStorage.getItem(SUBVIEW_KEY);
        if (v === 'overview' || v === 'log' || v === 'live' || v === 'stats' || v === 'logbook') return v;
    } catch { /* ignore */ }
    return 'overview';
}

export function writePreferredSubview(v: FlightsSubview): void {
    try { localStorage.setItem(SUBVIEW_KEY, v); } catch { /* ignore */ }
}

const MY_FLIGHTS_LAYOUT_KEY = 'wandergrid_my_flights_layout_v1';

export function readPreferredMyFlightsLayout(): MyFlightsLayout {
    try {
        const v = localStorage.getItem(MY_FLIGHTS_LAYOUT_KEY);
        if (v === 'journeys' || v === 'compact' || v === 'table') return v;
    } catch { /* ignore */ }
    return 'journeys';
}

export function writePreferredMyFlightsLayout(layout: MyFlightsLayout): void {
    try { localStorage.setItem(MY_FLIGHTS_LAYOUT_KEY, layout); } catch { /* ignore */ }
}

export function readPreferredDensity(): FlightDensity {
    try {
        const v = localStorage.getItem(DENSITY_KEY);
        if (v === 'compact' || v === 'detailed' || v === 'cards') return v;
    } catch { /* ignore */ }
    return 'detailed';
}

export function writePreferredDensity(d: FlightDensity): void {
    try { localStorage.setItem(DENSITY_KEY, d); } catch { /* ignore */ }
}

export function loadSavedFlightViews(): SavedFlightView[] {
    try {
        const raw = localStorage.getItem(SAVED_VIEWS_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function saveFlightViews(views: SavedFlightView[]): void {
    try { localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(views)); } catch { /* ignore */ }
}

export function countActiveFilters(f: FlightFilterState): number {
    let n = 0;
    if (f.query.trim()) n++;
    if (f.time !== 'all') n++;
    if (f.year !== 'all') n++;
    if (f.status !== 'all') n++;
    if (f.travelClass !== 'all') n++;
    if (f.airline !== 'all') n++;
    if (f.airport !== 'all') n++;
    if (f.originAirport !== 'all') n++;
    if (f.destinationAirport !== 'all') n++;
    if (f.aircraft !== 'all') n++;
    if (f.seatFilter !== 'all') n++;
    if (f.tripScope !== 'all') n++;
    if (f.tag !== 'all') n++;
    if (f.favoritesOnly) n++;
    if (f.delayedOnly) n++;
    if (f.recordedTrackOnly) n++;
    if (f.missingDataOnly) n++;
    return n;
}

export function hasMissingCoreData(t: Transport): boolean {
    return !t.departureDate || !t.departureTime || !t.arrivalTime || (!t.vehicleModel && !t.tailNumber);
}

/**
 * Applies all tokenized search and faceted filter predicates cleanly to the authorized flight log.
 * Searching matches confirmation codes locally without ever sending them to remote URLs or providers.
 */
export function applyFlightFilters(
    records: JourneyRecord[],
    filter: FlightFilterState,
    users: User[] = [],
    now = Date.now()
): JourneyRecord[] {
    const tokens = filter.query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);

    // Pre-build compact flight token e.g. "SN 123" -> also match "sn123" inside haystack
    const mergedQueryNoSpace = filter.query.trim().toLowerCase().replace(/[\s-]+/g, '');
    const looksLikeFlightQuery = /^[a-z0-9]{2,3}\d{1,4}[a-z]?$/i.test(mergedQueryNoSpace);

    const userMap = new Map(users.map(u => [u.id, u.name]));
    const todayBoundary = new Date(now);
    todayBoundary.setHours(0, 0, 0, 0);
    const t0Ms = todayBoundary.getTime();

    return records.filter(rec => {
        const f = rec.flight;
        const st = journeyStatus(f, now);

        if (tokens.length > 0) {
            const paxNames = resolveSegmentPassengers(f, rec.trip)
                .map(id => userMap.get(id) || rec.trip.companions?.find(c => c.id === id)?.name || id)
                .join(' ');
            const origCode = placeCode(f.origin, f.mode);
            const destCode = placeCode(f.destination, f.mode);
            const normNum = (f.identifier || '').replace(/[\s-]+/g, '');
            const hay = [
                f.provider,
                carrierLabel(f),
                f.providerCode,
                f.identifier,
                normNum,
                origCode,
                destCode,
                placeName(f.origin),
                placeName(f.destination),
                f.vehicleModel,
                f.tailNumber,
                f.departureDate,
                f.confirmationCode,
                rec.trip.name,
                paxNames,
                ...(f.tags || []),
            ]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();

            if (looksLikeFlightQuery && tokens.length >= 2) {
                const restMatch = tokens.every(tk => hay.includes(tk));
                if (!restMatch && !hay.includes(mergedQueryNoSpace)) return false;
            } else if (!tokens.every(tk => hay.includes(tk))) {
                return false;
            }
        }

        if (filter.time !== 'all') {
            const depMs = getFlightDepartureUtcMs(f);
            if (filter.time === 'upcoming' && (depMs == null || depMs < t0Ms)) return false;
            if (filter.time === 'past' && (depMs == null || depMs >= t0Ms)) return false;
            if (filter.time === 'active' && st.state !== 'travelling') return false;
        }

        if (filter.year !== 'all' && (f.departureDate || '').slice(0, 4) !== filter.year) return false;
        if (filter.status !== 'all' && st.state !== filter.status) return false;
        if (filter.travelClass !== 'all' && f.travelClass !== filter.travelClass) return false;
        if (filter.airline !== 'all' && carrierLabel(f).trim().toLowerCase() !== filter.airline.toLowerCase()) return false;

        const origCode = placeCode(f.origin, f.mode);
        const destCode = placeCode(f.destination, f.mode);
        if (filter.airport !== 'all' && origCode !== filter.airport && destCode !== filter.airport) return false;
        if (filter.originAirport !== 'all' && origCode !== filter.originAirport) return false;
        if (filter.destinationAirport !== 'all' && destCode !== filter.destinationAirport) return false;

        if (filter.aircraft !== 'all') {
            const ac = (f.vehicleModel || f.tailNumber || '').trim().toLowerCase();
            if (ac !== filter.aircraft.toLowerCase()) return false;
        }

        if (filter.seatFilter !== 'all') {
            if (filter.seatFilter === 'assigned' && !f.seatNumber) return false;
            if (filter.seatFilter === 'unassigned' && f.seatNumber) return false;
            if (['Window', 'Aisle', 'Middle'].includes(filter.seatFilter) && f.seatType !== filter.seatFilter) return false;
        }

        if (filter.tripScope !== 'all') {
            const indep = rec.trip.id === 'unassigned' || rec.trip.id.startsWith('unassigned');
            if (filter.tripScope === 'independent' && !indep) return false;
            if (filter.tripScope === 'assigned' && indep) return false;
            if (filter.tripScope !== 'independent' && filter.tripScope !== 'assigned' && rec.trip.id !== filter.tripScope) return false;
        }

        if (filter.tag !== 'all' && !(f.tags || []).some(t => t.toLowerCase() === filter.tag.toLowerCase())) return false;
        if (filter.favoritesOnly && !f.favorite) return false;
        if (filter.delayedOnly && Math.abs(journeyDelay(f)) < 15) return false;
        if (filter.recordedTrackOnly && (!f.track || f.track.length < 2)) return false;
        if (filter.missingDataOnly && !hasMissingCoreData(f)) return false;

        return true;
    });
}

export interface DataQualityCounts {
    total: number;
    undated: number;
    missingTimes: number;
    missingAircraft: number;
    unassignedTrip: number;
    needsAttention: number;
}

export function computeDataQualityCounts(records: JourneyRecord[]): DataQualityCounts {
    let undated = 0, missingTimes = 0, missingAircraft = 0, unassignedTrip = 0, needsAttention = 0;
    for (const r of records) {
        const f = r.flight;
        if (!f.departureDate) undated++;
        if (!f.departureTime || !f.arrivalTime) missingTimes++;
        if (!f.vehicleModel && !f.tailNumber) missingAircraft++;
        if (r.trip.id === 'unassigned' || r.trip.id.startsWith('unassigned')) unassignedTrip++;
        if (hasMissingCoreData(f)) needsAttention++;
    }
    return { total: records.length, undated, missingTimes, missingAircraft, unassignedTrip, needsAttention };
}

/**
 * Parses URL search parameters into subview, filters, and deep links.
 * Explicitly ignores any `pnr` or `confirmation` param for privacy.
 */
export function readFlightsUrlState(search: string, defaultSubview: FlightsSubview = 'log'): {
    subview: FlightsSubview;
    hasViewParam: boolean;
    filter: Partial<FlightFilterState>;
    flightId: string | null;
    journeyId: string | null;
    stage: MyFlightsTab;
} {
    const params = new URLSearchParams(search || '');
    const viewParam = params.get('view');
    const subview: FlightsSubview =
        viewParam === 'overview' || viewParam === 'log' || viewParam === 'live' || viewParam === 'stats' || viewParam === 'logbook'
            ? viewParam
            : defaultSubview;

    const filter: Partial<FlightFilterState> = {};
    const time = params.get('time');
    if (time === 'upcoming' || time === 'past' || time === 'active' || time === 'all') filter.time = time;
    const year = params.get('year');
    if (year) filter.year = year;
    const status = params.get('status');
    if (status === 'scheduled' || status === 'travelling' || status === 'done' || status === 'cancelled' || status === 'all') filter.status = status;
    const travelClass = params.get('class');
    if (travelClass) filter.travelClass = travelClass;
    const airline = params.get('airline');
    if (airline) filter.airline = airline;
    const airport = params.get('airport');
    if (airport) filter.airport = airport;
    const origin = params.get('origin');
    if (origin) filter.originAirport = origin;
    const dest = params.get('dest');
    if (dest) filter.destinationAirport = dest;
    const aircraft = params.get('aircraft');
    if (aircraft) filter.aircraft = aircraft;
    const tag = params.get('tag');
    if (tag) filter.tag = tag;
    if (params.get('fav') === '1') filter.favoritesOnly = true;
    if (params.get('delayed') === '1') filter.delayedOnly = true;
    if (params.get('missing') === '1') filter.missingDataOnly = true;
    if (params.get('track') === '1') filter.recordedTrackOnly = true;
    if (params.get('journeys') === 'whole') filter.groupProjection = 'whole_journeys';
    const scope = params.get('trip');
    if (scope) filter.tripScope = scope;

    return {
        subview,
        hasViewParam: Boolean(viewParam),
        filter,
        flightId: params.get('flight'),
        journeyId: params.get('journey'),
        stage: params.get('stage') === 'finished' || time === 'past' || status === 'done' ? 'finished' : 'active',
    };
}

/**
 * Serializes safe subview + filter + deep-link state into URL query string without exposing PNR or search queries containing booking codes.
 */
export function buildFlightsUrlSearch(
    subview: FlightsSubview,
    filter: FlightFilterState,
    flightId: string | null,
    journeyId: string | null,
    stage: MyFlightsTab = 'active',
): string {
    const params = new URLSearchParams();
    params.set('view', subview);
    if (subview === 'log' && stage === 'finished') params.set('stage', stage);
    if (filter.time !== 'all') params.set('time', filter.time);
    if (filter.year !== 'all') params.set('year', filter.year);
    if (filter.status !== 'all') params.set('status', filter.status);
    if (filter.travelClass !== 'all') params.set('class', filter.travelClass);
    if (filter.airline !== 'all') params.set('airline', filter.airline);
    if (filter.airport !== 'all') params.set('airport', filter.airport);
    if (filter.originAirport !== 'all') params.set('origin', filter.originAirport);
    if (filter.destinationAirport !== 'all') params.set('dest', filter.destinationAirport);
    if (filter.aircraft !== 'all') params.set('aircraft', filter.aircraft);
    if (filter.tag !== 'all') params.set('tag', filter.tag);
    if (filter.favoritesOnly) params.set('fav', '1');
    if (filter.delayedOnly) params.set('delayed', '1');
    if (filter.missingDataOnly) params.set('missing', '1');
    if (filter.recordedTrackOnly) params.set('track', '1');
    if (filter.groupProjection === 'whole_journeys') params.set('journeys', 'whole');
    if (filter.tripScope !== 'all') params.set('trip', filter.tripScope);
    if (flightId) params.set('flight', flightId);
    if (journeyId) params.set('journey', journeyId);
    const str = params.toString();
    return str ? `?${str}` : '';
}

/**
 * Builds a share-safe single-line or multi-line plain-text summary of a flight, strictly excluding
 * confirmation codes (PNR) and loyalty card numbers (UX-06).
 */
export function safeFlightSummaryText(f: Transport): string {
    const head = [carrierLabel(f), f.identifier].filter(Boolean).join(' ').trim();
    const route = `${placeCode(f.origin, f.mode)} → ${placeCode(f.destination, f.mode)}`;
    const date = f.departureDate ? formatDate(f.departureDate, 'short-with-year') : 'Undated';
    const times = f.departureTime || f.arrivalTime
        ? `${f.departureTime || '--:--'} → ${f.arrivalTime || '--:--'}${f.arrivalDate && f.departureDate && f.arrivalDate > f.departureDate ? ' (+1)' : ''}`
        : '';
    const extra = [
        f.travelClass,
        f.vehicleModel,
    ].filter(Boolean).join(' · ');
    return [head, route, date, times, extra].filter(Boolean).join(' · ');
}
