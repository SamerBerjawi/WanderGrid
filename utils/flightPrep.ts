import type { Transport } from '../types';
import { getCoordinatesSync } from '../services/geocoding';
import { getFlightArrivalUtcMs, getFlightDepartureUtcMs, resolveZoneForPlace } from './flightTime';

/**
 * Contextual Flight Preparation, Travel-Day Timeline & Official Baggage/Entry Guidance (`PREP-01`, `PREP-02`).
 * Explicitly separates carrier-confirmed policies from planning buffer estimates and provides official
 * verification links instead of inventing airline baggage allowances or automatic visa clearance.
 */

export interface PrepTimelineStep {
    id: string;
    label: string;
    localTime: string;
    zone: string;
    basis: 'estimate' | 'scheduled' | 'actual';
    note: string;
}

export interface PrepChecklistItem {
    id: string;
    category: 'documents' | 'checkin' | 'baggage' | 'family_pets' | 'logistics';
    title: string;
    detail: string;
    doneDefault?: boolean;
    externalUrl?: string;
    externalLabel?: string;
}

export interface PrepOptions {
    international?: boolean;
    checkedBag?: boolean;
    hasInfantOrChild?: boolean;
    travelingWithPet?: boolean;
    needsMobilityAssist?: boolean;
    groundTransitMinutes?: number;
}

function formatHmInZone(utcMs: number, zone?: string): string {
    try {
        const d = new Date(utcMs);
        if (!zone) return d.toISOString().slice(11, 16);
        const parts = new Intl.DateTimeFormat('en-GB', {
            timeZone: zone,
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
        }).formatToParts(d);
        const h = parts.find(p => p.type === 'hour')?.value || '00';
        const m = parts.find(p => p.type === 'minute')?.value || '00';
        return `${h === '24' ? '00' : h}:${m}`;
    } catch {
        return new Date(utcMs).toISOString().slice(11, 16);
    }
}

export function isInternationalFlight(flight: Pick<Transport, 'origin' | 'destination'>): boolean {
    const oc = getCoordinatesSync(flight.origin)?.countryCode;
    const dc = getCoordinatesSync(flight.destination)?.countryCode;
    if (!oc || !dc) return false;
    return oc !== dc;
}

export function buildTravelDayTimeline(flight: Transport, opts: PrepOptions = {}): PrepTimelineStep[] {
    const depMs = getFlightDepartureUtcMs(flight);
    if (depMs == null) return [];
    const arrMs = getFlightArrivalUtcMs(flight);
    const intl = opts.international ?? isInternationalFlight(flight);
    const depZone = flight.departureTimezone || resolveZoneForPlace(flight.origin) || 'UTC';
    const arrZone = flight.arrivalTimezone || resolveZoneForPlace(flight.destination) || 'UTC';

    const transitMin = Math.max(15, opts.groundTransitMinutes ?? 45);
    const airportLeadMin = (intl ? 150 : 95) + (opts.checkedBag ? 20 : 0) + (opts.hasInfantOrChild || opts.needsMobilityAssist ? 25 : 0);
    const bagDropCutoffMin = intl ? 60 : 45;
    const boardingMin = intl ? 45 : 30;

    const steps: PrepTimelineStep[] = [
        {
            id: 'leave-home',
            label: 'Leave for airport',
            localTime: formatHmInZone(depMs - (airportLeadMin + transitMin) * 60_000, depZone),
            zone: depZone,
            basis: 'estimate',
            note: `Assumes ${transitMin}m ground transit + ${airportLeadMin}m pre-departure buffer.`,
        },
        {
            id: 'arrive-airport',
            label: 'Arrive at airport terminal',
            localTime: formatHmInZone(depMs - airportLeadMin * 60_000, depZone),
            zone: depZone,
            basis: 'estimate',
            note: flight.departureTerminal ? `Terminal ${flight.departureTerminal}` : 'Check departing terminal before leaving.',
        },
        {
            id: 'bag-cutoff',
            label: 'Bag drop / counter cutoff (est.)',
            localTime: formatHmInZone(depMs - bagDropCutoffMin * 60_000, depZone),
            zone: depZone,
            basis: 'estimate',
            note: `Estimated ${bagDropCutoffMin}m before departure; verify your carrier's exact deadline.`,
        },
        {
            id: 'boarding',
            label: 'Boarding starts (est.)',
            localTime: formatHmInZone(depMs - boardingMin * 60_000, depZone),
            zone: depZone,
            basis: 'estimate',
            note: flight.departureGate ? `Gate ${flight.departureGate}` : `Gate closes ~15–20m before takeoff.`,
        },
        {
            id: 'departure',
            label: 'Scheduled departure',
            localTime: flight.departureTime || formatHmInZone(depMs, depZone),
            zone: depZone,
            basis: 'scheduled',
            note: `${flight.origin}`,
        },
    ];

    if (arrMs != null) {
        steps.push({
            id: 'arrival',
            label: 'Scheduled arrival',
            localTime: flight.arrivalTime || formatHmInZone(arrMs, arrZone),
            zone: arrZone,
            basis: 'scheduled',
            note: flight.arrivalTerminal ? `${flight.destination} · Terminal ${flight.arrivalTerminal}` : flight.destination,
        });
    }

    return steps;
}

export function buildFlightChecklist(flight: Transport, opts: PrepOptions = {}): PrepChecklistItem[] {
    const intl = opts.international ?? isInternationalFlight(flight);
    const list: PrepChecklistItem[] = [];

    if (intl) {
        list.push({
            id: 'passport-entry',
            category: 'documents',
            title: 'Verify passport validity & visa / ETA requirements',
            detail: 'Requirements depend on passport nationality and transit stops — check official entry rules before travel.',
            externalUrl: 'https://www.iatatravelcentre.com/',
            externalLabel: 'IATA Travel Centre',
        });
    } else {
        list.push({
            id: 'photo-id',
            category: 'documents',
            title: 'Pack valid government photo ID',
            detail: 'Confirm acceptable domestic identification with operating carrier.',
        });
    }

    list.push({
        id: 'online-checkin',
        category: 'checkin',
        title: 'Online check-in & boarding pass readiness',
        detail: 'Most carriers open online check-in 24–48h prior to departure; exact timing depends on airline and fare.',
        doneDefault: Boolean(flight.seatNumber),
    });

    list.push({
        id: 'baggage-rules',
        category: 'baggage',
        title: 'Verify fare baggage allowance',
        detail: opts.checkedBag
            ? 'Confirm weight & dimension caps on your e-ticket receipt for cabin + checked bags.'
            : 'Verify cabin bag size/weight caps on your ticket (not guessed from cabin class alone).',
    });

    if (opts.hasInfantOrChild) {
        list.push({
            id: 'family-seating',
            category: 'family_pets',
            title: 'Confirm family adjacent seating & stroller gate-check',
            detail: 'Verify airline lap-infant documentation and gate-check stroller allowance.',
        });
    }
    if (opts.travelingWithPet) {
        list.push({
            id: 'pet-compliance',
            category: 'family_pets',
            title: 'Confirm pet carrier approval, health certificates & cabin/cargo space',
            detail: 'Airlines limit cabin pets per flight; re-verify booking annotation.',
        });
    }
    if (opts.needsMobilityAssist) {
        list.push({
            id: 'mobility-assist',
            category: 'family_pets',
            title: 'Request SSR/WCHR airport mobility assistance (48h+ ahead)',
            detail: 'Request directly via airline special assistance prior to travel day.',
        });
    }

    list.push({
        id: 'offline-ready',
        category: 'logistics',
        title: 'Save offline itinerary card & hotel transfer info',
        detail: 'Ensure PNR/confirmation details remain accessible without airport roaming.',
        doneDefault: Boolean(flight.confirmationCode),
    });

    return list;
}
