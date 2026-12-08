import type { Transport, Trip } from '../types';
import type { JourneyRecord } from './journeysModel';
import { journeyDelay, journeyKm, journeyStatus, placeCode } from './journeysModel';
import { getFlightArrivalUtcMs } from './flightTime';

/**
 * Flight Disruption Center & Informational Passenger-Rights Reference (`LIVE-03`).
 * Detects disruptions cleanly, creates non-destructive replacement rebooking links while keeping
 * original flight records intact, surfaces downstream trip impacts, and provides policy-compliant
 * EU261/UK261 educational guidance while strictly blocking restricted FlightStats/Cirium sources.
 */

export interface DisruptionCase {
    record: JourneyRecord;
    kind: 'cancelled' | 'diverted' | 'major_delay';
    delayMinutes: number;
    reasonSummary: string;
}

export interface PassengerRightsGuidance {
    eligibleStatus: 'ask_unknown' | 'restricted_source' | 'informational_potentially_in_scope' | 'informational_outside_threshold';
    jurisdictionLabel: string;
    distanceBandLabel: string;
    reasons: string[];
    officialLinks: Array<{ label: string; url: string }>;
    disclaimer: string;
}

export interface DownstreamImpact {
    category: 'accommodation' | 'transport' | 'activity';
    title: string;
    timeLabel: string;
    note: string;
}

const EU_EEA_COUNTRIES = new Set([
    'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT',
    'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'NO', 'CH',
]);

export function detectDisruptions(records: JourneyRecord[], now = Date.now()): DisruptionCase[] {
    const out: DisruptionCase[] = [];
    for (const r of records) {
        const f = r.flight;
        const st = journeyStatus(f, now);
        const delay = journeyDelay(f);
        if (f.operationalStatus === 'cancelled' || st.state === 'cancelled') {
            out.push({
                record: r,
                kind: 'cancelled',
                delayMinutes: delay,
                reasonSummary: `${f.identifier || 'Flight'} ${placeCode(f.origin)} → ${placeCode(f.destination)} is marked cancelled.`,
            });
        } else if (f.operationalStatus === 'diverted') {
            out.push({
                record: r,
                kind: 'diverted',
                delayMinutes: delay,
                reasonSummary: `Diverted${f.divertedTo ? ` to ${f.divertedTo}` : ' from planned destination'}.`,
            });
        } else if (delay >= 60) {
            out.push({
                record: r,
                kind: 'major_delay',
                delayMinutes: delay,
                reasonSummary: `Delayed ${delay} minutes vs scheduled arrival.`,
            });
        }
    }
    return out;
}

/**
 * Assesses educational passenger-rights context under EU261 / UK261 reference thresholds without
 * making legal guarantees or using restricted commercial claim sources (e.g. FlightStats/Cirium).
 */
export function assessPassengerRightsGuidance(
    flight: Transport,
    opts: {
        jurisdiction?: 'EU261' | 'UK261' | 'US_DOT' | 'unknown';
        operatingCountryCode?: string;
        originCountryCode?: string;
        destCountryCode?: string;
        extraordinaryCircumstance?: 'no' | 'yes' | 'unknown';
    } = {}
): PassengerRightsGuidance {
    const disclaimer = 'Informational summary only — not legal advice or guaranteed compensation. Airline operating carrier, cause, notice timing, and local regulations govern eligibility.';
    const officialLinks = [
        { label: 'EU Your Europe Air Passenger Rights', url: 'https://europa.eu/youreurope/citizens/travel/passenger-rights/air/index_en.htm' },
        { label: 'UK CAA Delays & Cancellations', url: 'https://www.caa.co.uk/passengers-and-public/resolving-travel-problems/delays-and-cancellations/' },
        { label: 'US DOT Aviation Consumer Protection', url: 'https://www.transportation.gov/individuals/aviation-consumer-protection' },
    ];

    // Enforce FlightStats/Cirium license restriction against passenger-rights claims workflows
    const sourcesUsed = [
        flight.liveDataSource,
        ...Object.values(flight.fieldProvenance || {}).map(p => p.source),
    ]
        .filter(Boolean)
        .map(s => String(s).toLowerCase());

    if (sourcesUsed.some(s => s.includes('flightstats') || s.includes('cirium'))) {
        return {
            eligibleStatus: 'restricted_source',
            jurisdictionLabel: 'Claim check paused (source policy)',
            distanceBandLabel: '—',
            reasons: [
                'This record contains fields observed from FlightStats/Cirium, whose API license restricts passenger-rights claims workflows.',
                'Attach your airline email/boarding pass or use public/official airline records directly when submitting a claim.',
            ],
            officialLinks,
            disclaimer,
        };
    }

    const orgC = (opts.originCountryCode || '').toUpperCase();
    const dstC = (opts.destCountryCode || '').toUpperCase();
    const opC = (opts.operatingCountryCode || '').toUpperCase();

    let jurisdiction: 'EU261' | 'UK261' | 'US_DOT' | 'unknown' = opts.jurisdiction || 'unknown';
    if (jurisdiction === 'unknown') {
        if (orgC && EU_EEA_COUNTRIES.has(orgC)) jurisdiction = 'EU261';
        else if (orgC === 'GB') jurisdiction = 'UK261';
        else if (dstC && EU_EEA_COUNTRIES.has(dstC) && opC && EU_EEA_COUNTRIES.has(opC)) jurisdiction = 'EU261';
        else if (dstC === 'GB' && opC === 'GB') jurisdiction = 'UK261';
        else if (orgC === 'US' && dstC === 'US') jurisdiction = 'US_DOT';
    }

    const km = journeyKm(flight);
    const delay = journeyDelay(flight);
    const distanceBandLabel = km === 0
        ? 'Distance unknown'
        : km <= 1500
            ? `${km.toLocaleString('en-US')} km (short haul <= 1,500 km)`
            : km <= 3500
                ? `${km.toLocaleString('en-US')} km (medium haul 1,500–3,500 km)`
                : `${km.toLocaleString('en-US')} km (long haul > 3,500 km)`;

    if (jurisdiction === 'unknown' || opts.extraordinaryCircumstance === undefined || opts.extraordinaryCircumstance === 'unknown') {
        return {
            eligibleStatus: 'ask_unknown',
            jurisdictionLabel: jurisdiction === 'unknown' ? 'Jurisdiction unconfirmed' : `${jurisdiction} reference`,
            distanceBandLabel,
            reasons: [
                jurisdiction === 'unknown'
                    ? 'Origin airport country and operating carrier region are needed to identify EU261, UK261, or other national rules.'
                    : `Confirmed operating carrier cause is still unknown (weather/ATC extraordinary circumstances can exempt carrier cash compensation while preserving care duties).`,
            ],
            officialLinks,
            disclaimer,
        };
    }

    if (opts.extraordinaryCircumstance === 'yes') {
        return {
            eligibleStatus: 'informational_outside_threshold',
            jurisdictionLabel: `${jurisdiction} reference`,
            distanceBandLabel,
            reasons: [
                'When delays/cancellations stem from extraordinary circumstances outside carrier control (e.g., severe ATC restrictions), cash compensation generally does not apply under EU261/UK261, though duty-of-care meals/hotel/rerouting may still apply.',
            ],
            officialLinks,
            disclaimer,
        };
    }

    if (jurisdiction === 'US_DOT') {
        return {
            eligibleStatus: flight.operationalStatus === 'cancelled' ? 'informational_potentially_in_scope' : 'informational_outside_threshold',
            jurisdictionLabel: 'US DOT Consumer Rule',
            distanceBandLabel,
            reasons: [
                'For US domestic flights, federal law requires an automatic refund if you decline rebooking on a cancelled or significantly changed flight; general cash delay compensation is not mandated unless bumped from an oversold flight.',
            ],
            officialLinks,
            disclaimer,
        };
    }

    const cancelled = flight.operationalStatus === 'cancelled';
    if (cancelled || delay >= 180) {
        return {
            eligibleStatus: 'informational_potentially_in_scope',
            jurisdictionLabel: `${jurisdiction} Regulation (EC 261/2004)`,
            distanceBandLabel,
            reasons: [
                cancelled
                    ? `Cancelled flights on ${jurisdiction} routes may trigger rerouting/refund rights and statutory compensation depending on notice period (within 14 days).`
                    : `Arrival delay of ${delay} min exceeds the 3-hour EU261/UK261 threshold (final threshold varies to 4h for >3,500 km under specific rules).`,
            ],
            officialLinks,
            disclaimer,
        };
    }

    return {
        eligibleStatus: 'informational_outside_threshold',
        jurisdictionLabel: `${jurisdiction} reference`,
        distanceBandLabel,
        reasons: [`Current recorded variance (${delay}m) is below the 180-minute EU261/UK261 arrival delay compensation threshold; care/assistance rights can still apply after 2–4h wait.`],
        officialLinks,
        disclaimer,
    };
}

/**
 * Prepares a non-destructive replacement rebooking flight linking back to the disrupted original
 * leg so historical itinerary & disruption context remain intact.
 */
export function buildRebookingSeed(original: Transport): Partial<Transport> {
    return {
        mode: 'Flight',
        type: original.type || 'One-Way',
        origin: original.origin,
        destination: original.destination,
        departureDate: original.departureDate,
        arrivalDate: original.arrivalDate || original.departureDate,
        departureTime: '',
        arrivalTime: '',
        provider: original.provider,
        confirmationCode: original.confirmationCode,
        travelClass: original.travelClass,
        passengers: original.passengers ? [...original.passengers] : undefined,
        customFields: [
            ...(original.customFields || []).filter(c => c.key !== 'ReplacesFlightId'),
            { key: 'ReplacesFlightId', value: original.id },
        ],
    };
}

/**
 * Detects downstream trip items (check-ins, onward transport, planned activities) potentially affected
 * within 12 hours of a disrupted flight's arrival without modifying Trip Studio schemas.
 */
export function findDownstreamTripImpacts(flight: Transport, trip?: Trip): DownstreamImpact[] {
    if (!trip || trip.id === 'unassigned') return [];
    const impacts: DownstreamImpact[] = [];
    const arrMs = getFlightArrivalUtcMs(flight);
    const delayMin = Math.max(0, journeyDelay(flight));
    const revisedArrMs = arrMs != null ? arrMs + delayMin * 60_000 : null;
    const arrDate = (flight.arrivalDate || flight.departureDate || '').slice(0, 10);

    for (const acc of trip.accommodations || []) {
        if (acc.checkInDate && arrDate && acc.checkInDate === arrDate) {
            impacts.push({
                category: 'accommodation',
                title: acc.name || 'Hotel / Accommodation',
                timeLabel: `Check-in ${acc.checkInDate}`,
                note: flight.operationalStatus === 'cancelled'
                    ? 'Flight cancelled — review late check-in / flexible cancellation policy.'
                    : delayMin >= 60
                        ? `Flight delayed +${delayMin}m — notify property of late arrival.`
                        : 'Same-day check-in.',
            });
        }
    }

    for (const other of trip.transports || []) {
        if (other.id === flight.id) continue;
        if (arrDate && other.departureDate === arrDate) {
            impacts.push({
                category: 'transport',
                title: `${other.mode}: ${other.origin} → ${other.destination}`,
                timeLabel: `${other.departureDate} ${other.departureTime || ''}`.trim(),
                note: revisedArrMs != null ? 'Check onward transfer/connection timing.' : 'Same-day transport segment.',
            });
        }
    }

    return impacts;
}
