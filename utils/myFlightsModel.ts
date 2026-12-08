import type { Accommodation, Transport } from '../types';
import { evaluateConnection, type ConnectionAssessment } from './flightConnections';
import {
    formatFlightClock,
    getFlightActualArrivalUtcMs,
    getFlightActualDepartureUtcMs,
    getFlightArrivalUtcMs,
    getFlightDepartureUtcMs,
    getFlightEstimatedArrivalUtcMs,
    getFlightEstimatedDepartureUtcMs,
} from './flightTime';
import { formatDate } from './formatters';
import {
    groupJourneys,
    isIndependent,
    journeyKm,
    journeyMinutes,
    journeyStatus,
    placeCode,
    placeName,
    type JourneyGroup,
    type JourneyRecord,
    type JourneyUnit,
} from './journeysModel';
import type { OperationalTimeTone } from '../components/new/journeys/AviationPrimitives';

/**
 * Pure presentation model for ByAir-inspired My Flights cards (`FUI-005`..`FUI-011`).
 * Operates strictly on canonical `groupJourneys()` units without creating a competing grouping engine.
 */

export type LegSeparatorKind = 'connection' | 'airport_change' | 'destination_stay' | 'ground_gap' | 'unknown';

export interface LegSeparator {
    kind: LegSeparatorKind;
    label: string;
    detail?: string;
    nights?: number;
    overnight?: boolean;
    bookedStay?: Accommodation;
    groundTransport?: Transport;
    connection?: ConnectionAssessment;
}

export interface MyFlightsCardItem {
    id: string;
    unit: JourneyUnit;
    visibleLegs: JourneyRecord[];
    hiddenLegCount: number;
    hiddenLegLabel: string | null;
    title: string;
    subtitle: string;
    departureDate: string;
    departureYear: string;
    isActive: boolean;
    isProposedGroup: boolean;
    isCancelledGroup: boolean;
    group?: JourneyGroup;
    separators: LegSeparator[];
}

export interface MyFlightsPartition {
    active: MyFlightsCardItem[];
    finished: MyFlightsCardItem[];
    activeSegments: number;
    finishedSegments: number;
    activeGroupsCount: number;
    finishedGroupsCount: number;
    yearsAvailable: string[];
}

const SAME = (a: string, b: string, mode?: string) => placeCode(a, mode).toUpperCase() === placeCode(b, mode).toUpperCase();

const clockShort = (hhmm?: string): string => {
    if (!hhmm) return '';
    const m = hhmm.match(/(\d{1,2}):(\d{2})/);
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
};

const actualClock = (isoOrTime?: string): string => {
    if (!isoOrTime) return '';
    const tPart = isoOrTime.includes('T') ? isoOrTime.split('T')[1] : isoOrTime;
    return clockShort(tPart);
};

export interface LegVisualTiming {
    stateBadge: string;
    stateTone: 'early' | 'ontime' | 'late' | 'live' | 'scheduled' | 'cancelled' | 'diverted' | 'proposed';
    depPrimary: string;
    depScheduled: string;
    depSuperseded: boolean;
    depTone: OperationalTimeTone;
    depSublabel?: string;
    arrPrimary: string;
    arrScheduled: string;
    arrSuperseded: boolean;
    arrTone: OperationalTimeTone;
    arrSublabel?: string;
    arrRollover: number;
    centerLabel: string;
    centerTone: OperationalTimeTone;
    durationMinutes: number;
    km: number;
}

export function formatCountdownDuration(ms: number): string {
    if (!Number.isFinite(ms) || ms <= 0) return 'Now';
    const totalMin = Math.round(ms / 60_000);
    if (totalMin < 60) return `in ${totalMin}m`;
    const totalHours = Math.floor(totalMin / 60);
    const remMin = totalMin % 60;
    if (totalHours < 24) return remMin > 0 ? `in ${totalHours}h ${remMin}m` : `in ${totalHours}h`;
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    if (days >= 14) return `in ${days}d`;
    return hours > 0 ? `in ${days}d ${hours}h` : `in ${days}d`;
}

const formatDelta = (min: number): string => {
    const abs = Math.abs(Math.round(min));
    if (abs === 0) return 'On time';
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    const span = h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
    return min < 0 ? `${span} early` : `${span} late`;
};

/** Derives honest operational timing, countdown, delta, and tones without promoting unverified schedules to "on time" (`FUI-009`, `A07`, `A08`). */
export function buildLegVisualTiming(rec: JourneyRecord, now = Date.now()): LegVisualTiming {
    const f = rec.flight;
    const st = journeyStatus(f, now);
    const isInd = isIndependent(rec.trip.id);
    const proposed = f.bookingStatus === 'planned' || (!f.bookingStatus && !isInd && rec.trip.status === 'Planning');

    const depSchedMs = f.departureTime || f.scheduledDepartureUtc ? getFlightDepartureUtcMs(f) : null;
    const arrSchedMs = f.arrivalTime || f.scheduledArrivalUtc ? getFlightArrivalUtcMs(f) : null;
    const depActMs = getFlightActualDepartureUtcMs(f);
    const arrActMs = getFlightActualArrivalUtcMs(f);
    const depEstMs = getFlightEstimatedDepartureUtcMs(f);
    const arrEstMs = getFlightEstimatedArrivalUtcMs(f);
    const depClock = (ms: number | null) => formatFlightClock(ms, f.origin, f.departureTimezone);
    const arrClock = (ms: number | null) => formatFlightClock(ms, f.destination, f.arrivalTimezone);
    const depSched = clockShort(f.departureTime) || depClock(depSchedMs);
    const arrSched = clockShort(f.arrivalTime) || arrClock(arrSchedMs);
    const depAct = actualClock(f.actualDepartureTime) || depClock(depActMs);
    const arrAct = actualClock(f.actualArrivalTime) || arrClock(arrActMs);
    const depEst = actualClock(f.estimatedDepartureTime) || depClock(depEstMs);
    const arrEst = actualClock(f.estimatedArrivalTime) || arrClock(arrEstMs);

    const hasDepActual = depActMs !== null;
    const hasArrActual = arrActMs !== null;
    const hasDepEst = !hasDepActual && depEstMs !== null;
    const hasArrEst = !hasArrActual && arrEstMs !== null;

    const depCompMs = depActMs ?? depEstMs;
    const arrCompMs = arrActMs ?? arrEstMs;
    const depDelay = depSchedMs !== null && depCompMs !== null ? Math.round((depCompMs - depSchedMs) / 60_000) : null;
    const arrDelay = arrSchedMs !== null && arrCompMs !== null ? Math.round((arrCompMs - arrSchedMs) / 60_000) : null;

    const depTone: OperationalTimeTone = st.state === 'cancelled'
        ? 'cancelled'
        : depDelay !== null
            ? (depDelay > 0 ? 'late' : depDelay < 0 ? 'early' : 'ontime')
            : 'neutral';

    const arrTone: OperationalTimeTone = st.state === 'cancelled'
        ? 'cancelled'
        : arrDelay !== null
            ? (arrDelay > 0 ? 'late' : arrDelay < 0 ? 'early' : 'ontime')
            : 'neutral';

    const depPrimary = depAct || depEst || depSched || '—';
    const arrPrimary = arrAct || arrEst || arrSched || '—';
    const depSuperseded = Boolean((depAct || depEst) && depSched && (depAct || depEst) !== depSched);
    const arrSuperseded = Boolean((arrAct || arrEst) && arrSched && (arrAct || arrEst) !== arrSched);

    const depUtc = depEstMs ?? depSchedMs;
    const depDay = (f.departureDate || '').slice(0, 10);
    const arrDay = (f.arrivalDate || '').slice(0, 10);
    const rollover = depDay && arrDay && arrDay > depDay
        ? Math.max(0, Math.round((Date.parse(`${arrDay}T00:00:00Z`) - Date.parse(`${depDay}T00:00:00Z`)) / 86_400_000))
        : 0;
    const durationMinutes = journeyMinutes(f);
    const km = Math.round(journeyKm(f));

    let stateBadge = 'Scheduled';
    let stateTone: LegVisualTiming['stateTone'] = 'scheduled';
    let centerLabel = durationMinutes > 0 ? `${Math.floor(durationMinutes / 60)}h ${durationMinutes % 60}m`.replace(/^0h /, '') : 'Scheduled';
    let centerTone: OperationalTimeTone = 'neutral';

    if (st.state === 'cancelled') {
        stateBadge = 'Cancelled';
        stateTone = 'cancelled';
        centerLabel = 'Cancelled';
        centerTone = 'cancelled';
    } else if (f.operationalStatus === 'diverted') {
        stateBadge = 'Diverted';
        stateTone = 'diverted';
        centerLabel = 'Diverted';
        centerTone = 'late';
    } else if (proposed) {
        stateBadge = 'Proposed';
        stateTone = 'proposed';
    } else if (st.state === 'travelling') {
        stateBadge = 'In Air';
        stateTone = 'live';
        if (arrDelay !== null) {
            centerLabel = formatDelta(arrDelay);
            centerTone = arrDelay > 0 ? 'late' : 'early';
        } else {
            centerLabel = 'En route';
            centerTone = 'early';
        }
    } else if (st.state === 'done') {
        if (hasArrActual && arrDelay !== null) {
            stateTone = arrDelay > 15 ? 'late' : 'early';
            stateBadge = arrDelay > 15 ? 'Delayed' : 'Arrived';
            centerLabel = formatDelta(arrDelay);
            centerTone = arrDelay > 0 ? 'late' : 'early';
        } else {
            // Elapsed date without verified actual timestamp: honest unconfirmed completion, not verified green
            stateBadge = hasArrActual || f.completionBasis === 'user_confirmed' ? 'Arrived' : 'Elapsed';
            stateTone = 'scheduled';
            centerLabel = durationMinutes > 0 ? `${Math.floor(durationMinutes / 60)}h ${durationMinutes % 60}m`.replace(/^0h /, '') : 'Elapsed';
            centerTone = 'neutral';
        }
    } else {
        // Upcoming
        stateBadge = f.operationalStatus === 'delayed' ? 'Delayed' : 'Upcoming';
        stateTone = f.operationalStatus === 'delayed' ? 'late' : 'scheduled';
        if (depUtc !== null && depUtc > now) {
            centerLabel = formatCountdownDuration(depUtc - now);
            centerTone = 'neutral';
        }
    }

    return {
        stateBadge,
        stateTone,
        depPrimary,
        depScheduled: depSched || '',
        depSuperseded,
        depTone,
        depSublabel: hasDepEst ? (depDelay === null ? 'Estimated' : `Estimated · ${formatDelta(depDelay)}`) : depDelay !== null ? formatDelta(depDelay) : undefined,
        arrPrimary,
        arrScheduled: arrSched || '',
        arrSuperseded,
        arrTone,
        arrSublabel: hasArrEst ? (arrDelay === null ? 'Estimated' : `Estimated · ${formatDelta(arrDelay)}`) : arrDelay !== null ? formatDelta(arrDelay) : undefined,
        arrRollover: rollover,
        centerLabel,
        centerTone,
        durationMinutes,
        km,
    };
}

const formatStayDaysHours = (ms: number): string => {
    const hours = Math.max(1, Math.round(ms / 3_600_000));
    if (hours < 24) return `${hours}h`;
    const days = Math.round(hours / 24);
    return `${days} ${days === 1 ? 'day' : 'days'}`;
};

const calendarNightsBetween = (startYmd?: string, endYmd?: string): number | undefined => {
    if (!startYmd || !endYmd || !/^\d{4}-\d{2}-\d{2}/.test(startYmd) || !/^\d{4}-\d{2}-\d{2}/.test(endYmd)) return undefined;
    const a = Date.parse(`${startYmd.slice(0, 10)}T00:00:00Z`);
    const b = Date.parse(`${endYmd.slice(0, 10)}T00:00:00Z`);
    const diff = Math.round((b - a) / 86_400_000);
    return diff >= 0 ? diff : undefined;
};

/** Classifies the real gap between consecutive legs inside one journey card (`FUI-008`, `A01`–`A03`). */
export function classifyLegSeparator(prev: JourneyRecord, next: JourneyRecord): LegSeparator {
    const arrMs = getFlightArrivalUtcMs(prev.flight);
    const depMs = getFlightDepartureUtcMs(next.flight);

    if (arrMs === null || depMs === null) {
        return { kind: 'unknown', label: 'Gap duration unknown', detail: 'Add departure/arrival times to measure connection or stay.' };
    }

    const gapMs = depMs - arrMs;
    const gapMin = Math.round(gapMs / 60_000);
    const sameAirport = SAME(prev.flight.destination, next.flight.origin, prev.flight.mode);
    const arrDate = (prev.flight.arrivalDate || prev.flight.departureDate || '').slice(0, 10);
    const depDate = (next.flight.departureDate || '').slice(0, 10);
    const overnight = Boolean(arrDate && depDate && depDate > arrDate);

    // 1. Short gap (< 24h)
    if (gapMs <= 24 * 3_600_000 && gapMs >= 0) {
        const assessment = evaluateConnection(prev.flight, next.flight, { trip: next.trip });
        const h = Math.floor(gapMin / 60);
        const m = gapMin % 60;
        const durLabel = h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${Math.max(0, m)}m`;

        if (!sameAirport) {
            return {
                kind: 'airport_change',
                label: `${durLabel} airport change`,
                detail: `${placeCode(prev.flight.destination)} → ${placeCode(next.flight.origin)}${overnight ? ' · Overnight' : ''}`,
                overnight,
                connection: assessment,
            };
        }
        const riskSuffix =
            assessment.status === 'critical_risk' || assessment.status === 'at_risk'
                ? ' · Tight connection'
                : assessment.status === 'tight'
                    ? ' · Short layover'
                    : '';
        return {
            kind: 'connection',
            label: `${durLabel} layover${riskSuffix}`,
            detail: `${placeCode(prev.flight.destination)}${overnight ? ' · Overnight transfer' : ''}`,
            overnight,
            connection: assessment,
        };
    }

    // 2. Destination stay (>= 24h, same arrival and next departure city/airport)
    if (sameAirport) {
        const nights = calendarNightsBetween(arrDate, depDate);
        const stayTrip = !isIndependent(next.trip.id) ? next.trip : !isIndependent(prev.trip.id) ? prev.trip : undefined;
        const bookedStay = stayTrip?.accommodations?.find(s =>
            (!arrDate || s.checkInDate <= arrDate)
            && (!depDate || s.checkOutDate >= depDate)
        );
        const dur = formatStayDaysHours(gapMs);
        const city = placeName(prev.flight.destination) || placeCode(prev.flight.destination);
        return {
            kind: 'destination_stay',
            label: `${dur} stay${city ? ` in ${city}` : ''}`,
            detail: bookedStay
                ? `Stay: ${bookedStay.name}${nights !== undefined ? ` · ${nights}n` : ''}`
                : nights !== undefined
                    ? `${nights} ${nights === 1 ? 'night' : 'nights'} between flights`
                    : undefined,
            nights,
            bookedStay,
        };
    }

    // 3. Open-jaw / ground gap between distinct airports
    const trip = !isIndependent(next.trip.id) ? next.trip : !isIndependent(prev.trip.id) ? prev.trip : undefined;
    const groundTransport = trip?.transports?.find(t =>
        t.mode !== 'Flight'
        && (!arrDate || !t.departureDate || t.departureDate >= arrDate)
        && (!depDate || !t.departureDate || t.departureDate <= depDate)
    );
    const fromLabel = placeName(prev.flight.destination) || placeCode(prev.flight.destination);
    const toLabel = placeName(next.flight.origin) || placeCode(next.flight.origin);
    return {
        kind: 'ground_gap',
        label: groundTransport ? `${groundTransport.mode}: ${fromLabel} → ${toLabel}` : `Open-jaw gap · ${fromLabel} → ${toLabel}`,
        detail: `${formatStayDaysHours(gapMs)} between ${placeCode(prev.flight.destination)} and ${placeCode(next.flight.origin)}`,
        groundTransport,
    };
}

function journeyTitle(legs: JourneyRecord[]): string {
    if (legs.length === 0) return 'Journey';
    const firstOrigin = placeName(legs[0].flight.origin) || placeCode(legs[0].flight.origin);
    const lastDest = placeName(legs[legs.length - 1].flight.destination) || placeCode(legs[legs.length - 1].flight.destination);
    if (legs.length === 1) return `${firstOrigin} → ${lastDest}`;

    const firstCode = placeCode(legs[0].flight.origin);
    const lastCode = placeCode(legs[legs.length - 1].flight.destination);
    if (firstCode === lastCode) {
        // Round trip: show origin -> furthest destination
        const turnTarget = legs.find((_, i) => i < legs.length - 1 && !SAME(legs[i].flight.destination, legs[i + 1].flight.origin) ? false : true) ?? legs[0];
        const destName = placeName(turnTarget.flight.destination) || placeCode(turnTarget.flight.destination);
        return `${firstOrigin} → ${destName}`;
    }
    return `${firstOrigin} → ${lastDest}`;
}

/**
 * Partitions canonical `groupJourneys()` units into Active and Finished My Flights sections,
 * preserving full canonical group context even when filtered (`FUI-005`..`FUI-010`, `A05`, `A06`).
 */
export function partitionMyFlights(
    allRecords: JourneyRecord[],
    filteredRecords: JourneyRecord[],
    now = Date.now(),
    showWholeJourneys = false,
): MyFlightsPartition {
    const canonicalUnits = groupJourneys(allRecords);
    const visibleIds = new Set(filteredRecords.map(r => r.flight.id));
    const active: MyFlightsCardItem[] = [];
    const finished: MyFlightsCardItem[] = [];
    const yearsSet = new Set<string>();
    let activeSegments = 0;
    let finishedSegments = 0;

    for (const unit of canonicalUnits) {
        const allLegs = unit.kind === 'journey' ? unit.group.legs : [unit.rec];
        const matchedLegs = allLegs.filter(r => visibleIds.has(r.flight.id));
        if (matchedLegs.length === 0) continue;
        const visibleLegs = showWholeJourneys ? allLegs : matchedLegs;

        const hiddenLegCount = allLegs.length - visibleLegs.length;
        const firstVisible = visibleLegs[0];
        const firstCanonical = allLegs[0];
        const depDate = (firstVisible.flight.departureDate || '').slice(0, 10);
        const depYear = /^\d{4}/.test(depDate) ? depDate.slice(0, 4) : '';
        if (depYear) yearsSet.add(depYear);

        const statuses = visibleLegs.map(l => journeyStatus(l.flight, now));
        const hasUpcomingOrLive = statuses.some(s => s.state === 'scheduled' || s.state === 'travelling');
        const allCancelled = statuses.every(s => s.state === 'cancelled');
        const allProposed = allLegs.every(l => l.flight.bookingStatus === 'planned' || (!l.flight.bookingStatus && !isIndependent(l.trip.id) && l.trip.status === 'Planning'));

        const separators: LegSeparator[] = [];
        const legPositions = new Map(allLegs.map((leg, index) => [leg, index]));
        for (let i = 1; i < visibleLegs.length; i++) {
            const prev = visibleLegs[i - 1];
            const next = visibleLegs[i];
            separators.push(legPositions.get(prev)! + 1 === legPositions.get(next)
                ? classifyLegSeparator(prev, next)
                : { kind: 'unknown', label: 'Flights hidden by filters' });
        }

        const cardTitle = !isIndependent(firstCanonical.trip.id) && firstCanonical.trip.name
            ? firstCanonical.trip.name
            : journeyTitle(allLegs);

        const item: MyFlightsCardItem = {
            id: unit.kind === 'journey' ? unit.group.id : `single:${unit.rec.flight.id}`,
            unit,
            visibleLegs,
            hiddenLegCount,
            hiddenLegLabel: hiddenLegCount > 0 ? `+${hiddenLegCount} other ${hiddenLegCount === 1 ? 'leg' : 'legs'} in journey` : null,
            title: cardTitle,
            subtitle: allLegs.length === 1
                ? `${placeCode(allLegs[0].flight.origin)} → ${placeCode(allLegs[0].flight.destination)}`
                : `${allLegs.length} flights`,
            departureDate: depDate,
            departureYear: depYear,
            isActive: hasUpcomingOrLive,
            isProposedGroup: allProposed,
            isCancelledGroup: allCancelled,
            group: unit.kind === 'journey' ? unit.group : undefined,
            separators,
        };

        if (hasUpcomingOrLive) {
            active.push(item);
            activeSegments += visibleLegs.length;
        } else {
            finished.push(item);
            finishedSegments += visibleLegs.length;
        }
    }

    // Active cards: chronological earliest upcoming first; Finished cards: most recent finished first
    active.sort((a, b) => (a.departureDate || '9999').localeCompare(b.departureDate || '9999'));
    finished.sort((a, b) => (b.departureDate || '').localeCompare(a.departureDate || ''));

    return {
        active,
        finished,
        activeSegments,
        finishedSegments,
        activeGroupsCount: active.length,
        finishedGroupsCount: finished.length,
        yearsAvailable: Array.from(yearsSet).sort((a, b) => b.localeCompare(a)),
    };
}

export function groupCardsByDateHeader(cards: MyFlightsCardItem[]): Array<{ dateKey: string; heading: string; totalFlights: number; cards: MyFlightsCardItem[] }> {
    const groups = new Map<string, MyFlightsCardItem[]>();
    for (const c of cards) {
        const key = c.departureDate || 'undated';
        const list = groups.get(key) || [];
        list.push(c);
        groups.set(key, list);
    }
    return Array.from(groups.entries()).map(([dateKey, list]) => {
        const totalFlights = list.reduce((n, item) => n + item.visibleLegs.length, 0);
        const heading = dateKey === 'undated'
            ? `Dates unset · ${totalFlights} ${totalFlights === 1 ? 'flight' : 'flights'}`
            : `${formatDate(dateKey, 'weekday-short')} · ${totalFlights} ${totalFlights === 1 ? 'flight' : 'flights'}`;
        return { dateKey, heading, totalFlights, cards: list };
    });
}
