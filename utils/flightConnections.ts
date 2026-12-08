import type { Transport, Trip } from '../types';
import { hasPassengerOverlap } from './flightScope';
import { getCoordinatesSync } from '../services/geocoding';
import { placeCode } from './journeysModel';
import {
    getFlightActualArrivalUtcMs,
    getFlightActualDepartureUtcMs,
    getFlightArrivalUtcMs,
    getFlightDepartureUtcMs,
    getFlightEstimatedArrivalUtcMs,
    getFlightEstimatedDepartureUtcMs,
} from './flightTime';

/**
 * Intelligent Connection Assessment Engine (`LIVE-02`, completes `FLT-15`).
 * Evaluates genuine passenger connections with hub MCT heuristics, terminal/airport switches,
 * self-transfer & bag-recheck buffers, onward delay awareness, and interactive what-if simulation.
 */

export type TransferType = 'same_terminal' | 'terminal_change' | 'airport_change' | 'unknown_airport';
export type ConnectionStatus = 'comfortable' | 'tight' | 'at_risk' | 'critical_risk' | 'not_connecting' | 'expired' | 'cancelled' | 'unrelated_passengers';

export interface HubMctHeuristic {
    domesticDomestic: number;
    domesticIntl: number;
    intlIntl: number;
    terminalChangeExtra: number;
    notes: string;
}

/** Hub MCT heuristics (informational guidance, never official licensed IATA OAG tables). */
export const HUB_MCT_HEURISTICS: Record<string, HubMctHeuristic> = {
    AMS: { domesticDomestic: 40, domesticIntl: 50, intlIntl: 50, terminalChangeExtra: 0, notes: 'Single-terminal Schenghen/non-Schengen hub; passport control adds buffer.' },
    BRU: { domesticDomestic: 35, domesticIntl: 45, intlIntl: 50, terminalChangeExtra: 10, notes: 'Connector pier B/T walk + border control.' },
    CDG: { domesticDomestic: 45, domesticIntl: 75, intlIntl: 90, terminalChangeExtra: 25, notes: 'Multi-terminal shuttle/tram required between Terminals 1/2.' },
    FRA: { domesticDomestic: 45, domesticIntl: 60, intlIntl: 60, terminalChangeExtra: 20, notes: 'Large concourse & SkyLine transfer between Terminal 1 and 2.' },
    MUC: { domesticDomestic: 35, domesticIntl: 45, intlIntl: 45, terminalChangeExtra: 20, notes: 'Compact hub; Terminal 1 <-> Terminal 2 transfer adds bus shuttle.' },
    ZRH: { domesticDomestic: 40, domesticIntl: 45, intlIntl: 45, terminalChangeExtra: 15, notes: 'Heidi Train transfer required for E gates.' },
    LHR: { domesticDomestic: 60, domesticIntl: 75, intlIntl: 90, terminalChangeExtra: 30, notes: 'Terminals 2/3/4/5 require transit bus/rail and security rescreening.' },
    MAD: { domesticDomestic: 45, domesticIntl: 65, intlIntl: 75, terminalChangeExtra: 25, notes: 'T4 <-> T4S underground train or T1-3 <-> T4 bus.' },
    FCO: { domesticDomestic: 45, domesticIntl: 60, intlIntl: 65, terminalChangeExtra: 15, notes: 'People mover between T1/T3 non-Schengen gates.' },
    IST: { domesticDomestic: 60, domesticIntl: 75, intlIntl: 90, terminalChangeExtra: 0, notes: 'Long concourse walking distances across single main terminal.' },
    DXB: { domesticDomestic: 60, domesticIntl: 75, intlIntl: 75, terminalChangeExtra: 20, notes: 'Automated people mover between Concourses A/B/C/D.' },
    DOH: { domesticDomestic: 45, domesticIntl: 60, intlIntl: 60, terminalChangeExtra: 0, notes: 'Single-terminal transfer security.' },
    SIN: { domesticDomestic: 50, domesticIntl: 60, intlIntl: 60, terminalChangeExtra: 15, notes: 'Skytrain between T1/T2/T3/T4 bus transfer.' },
    HND: { domesticDomestic: 45, domesticIntl: 70, intlIntl: 70, terminalChangeExtra: 25, notes: 'Terminal 3 international shuttle loop to T1/T2 domestic.' },
    NRT: { domesticDomestic: 45, domesticIntl: 65, intlIntl: 65, terminalChangeExtra: 25, notes: 'Airside/landside bus transfers across T1/T2/T3.' },
    JFK: { domesticDomestic: 55, domesticIntl: 90, intlIntl: 105, terminalChangeExtra: 30, notes: 'Independent terminals connected by AirTrain; US customs entry recheck required.' },
    LAX: { domesticDomestic: 50, domesticIntl: 90, intlIntl: 105, terminalChangeExtra: 25, notes: 'Multi-terminal walk/shuttle + US CBP arrival clearance.' },
    ORD: { domesticDomestic: 45, domesticIntl: 85, intlIntl: 95, terminalChangeExtra: 30, notes: 'ATS people mover needed for Terminal 5 international transfers.' },
    ATL: { domesticDomestic: 40, domesticIntl: 75, intlIntl: 85, terminalChangeExtra: 10, notes: 'Plane Train links Concourses T and A-F.' },
    DFW: { domesticDomestic: 40, domesticIntl: 75, intlIntl: 85, terminalChangeExtra: 15, notes: 'Skylink airside train between Terminals A-E.' },
    SFO: { domesticDomestic: 45, domesticIntl: 85, intlIntl: 95, terminalChangeExtra: 20, notes: 'AirTrain & US CBP clearance on international arrivals.' },
};

export interface ConnectionEvalOptions {
    trip?: Trip;
    now?: number;
    whatIfInboundDelayMin?: number;
    selfTransfer?: boolean;
    baggageRecheck?: boolean;
    mobilityOrFamilyExtra?: boolean;
    confirmedProtectedBooking?: boolean;
}

export interface ConnectionAssessment {
    status: ConnectionStatus;
    availableMinutes: number | null;
    requiredMctMinutes: number;
    bufferMinutes: number | null;
    inboundArrivalBasis: 'actual' | 'estimated' | 'scheduled' | 'unknown';
    onwardDepartureBasis: 'actual' | 'estimated' | 'scheduled' | 'unknown';
    transferType: TransferType;
    mctSource: 'heuristic_hub_table' | 'conservative_default';
    isSelfTransfer: boolean;
    isInternational: boolean;
    isProtectedBooking: boolean;
    assumptions: string[];
    riskReasons: string[];
    disclaimer: string;
}

const SAME_CITY_MULTI_AIRPORT_GROUPS: string[][] = [
    ['LHR', 'LGW', 'STN', 'LTN', 'LCY', 'SEN'],
    ['JFK', 'EWR', 'LGA'],
    ['CDG', 'ORY', 'BVA'],
    ['HND', 'NRT'],
    ['ORD', 'MDW'],
    ['MIA', 'FLL'],
    ['SFO', 'OAK', 'SJC'],
    ['LAX', 'BUR', 'LGB', 'ONT', 'SNA'],
    ['MXP', 'LIN', 'BGY'],
    ['FCO', 'CIA'],
    ['BER', 'SXF', 'TXL'],
    ['PVG', 'SHA'],
    ['ICN', 'GMP'],
    ['PEK', 'PKX'],
    ['BKK', 'DMK'],
    ['GIG', 'SDU'],
    ['GRU', 'CGH', 'VCP'],
];

export function sameMetroAirports(aCode: string, bCode: string): boolean {
    const a = aCode.toUpperCase();
    const b = bCode.toUpperCase();
    if (!a || !b) return false;
    if (a === b) return true;
    return SAME_CITY_MULTI_AIRPORT_GROUPS.some(g => g.includes(a) && g.includes(b));
}

export function evaluateConnection(
    inbound: Transport,
    onward: Transport,
    opts: ConnectionEvalOptions = {}
): ConnectionAssessment {
    const now = opts.now ?? Date.now();
    const arrCode = placeCode(inbound.destination, inbound.mode);
    const depCode = placeCode(onward.origin, onward.mode);
    const disclaimer = 'Connection buffers use local heuristics when official airline/airport MCT feeds are absent; verify gate cutoffs with your operating carrier.';

    if (!arrCode || !depCode || arrCode === '—' || depCode === '—' || !sameMetroAirports(arrCode, depCode)) {
        return {
            status: 'not_connecting',
            availableMinutes: null,
            requiredMctMinutes: 60,
            bufferMinutes: null,
            inboundArrivalBasis: 'unknown',
            onwardDepartureBasis: 'unknown',
            transferType: 'unknown_airport',
            mctSource: 'conservative_default',
            isSelfTransfer: false,
            isInternational: false,
            isProtectedBooking: Boolean(opts.confirmedProtectedBooking),
            assumptions: ['Arrival and onward departure airports do not share the same airport or metro transfer zone.'],
            riskReasons: [],
            disclaimer,
        };
    }

    if (inbound.operationalStatus === 'cancelled' || onward.operationalStatus === 'cancelled') {
        return {
            status: 'cancelled',
            availableMinutes: null,
            requiredMctMinutes: 60,
            bufferMinutes: null,
            inboundArrivalBasis: 'unknown',
            onwardDepartureBasis: 'unknown',
            transferType: arrCode === depCode ? 'same_terminal' : 'airport_change',
            mctSource: 'conservative_default',
            isSelfTransfer: Boolean(opts.selfTransfer),
            isInternational: false,
            isProtectedBooking: Boolean(opts.confirmedProtectedBooking),
            assumptions: ['One or both flights are marked cancelled.'],
            riskReasons: ['Cancelled leg requires rebooking review.'],
            disclaimer,
        };
    }

    if (!hasPassengerOverlap({ flight: inbound, trip: opts.trip }, { flight: onward, trip: opts.trip })) {
        return {
            status: 'unrelated_passengers',
            availableMinutes: null,
            requiredMctMinutes: 60,
            bufferMinutes: null,
            inboundArrivalBasis: 'unknown',
            onwardDepartureBasis: 'unknown',
            transferType: 'same_terminal',
            mctSource: 'conservative_default',
            isSelfTransfer: false,
            isInternational: false,
            isProtectedBooking: false,
            assumptions: ['Passengers on inbound and onward legs do not overlap.'],
            riskReasons: [],
            disclaimer,
        };
    }

    // Resolve actual -> estimated -> scheduled timestamps (airport/UTC exact)
    const actIn = getFlightActualArrivalUtcMs(inbound);
    const estIn = getFlightEstimatedArrivalUtcMs(inbound);
    const schIn = getFlightArrivalUtcMs(inbound);
    const inboundArrivalBasis: ConnectionAssessment['inboundArrivalBasis'] = actIn != null ? 'actual' : estIn != null ? 'estimated' : schIn != null ? 'scheduled' : 'unknown';
    const rawInMs = actIn ?? estIn ?? schIn;

    const actOut = getFlightActualDepartureUtcMs(onward);
    const estOut = getFlightEstimatedDepartureUtcMs(onward);
    const schOut = getFlightDepartureUtcMs(onward);
    const onwardDepartureBasis: ConnectionAssessment['onwardDepartureBasis'] = actOut != null ? 'actual' : estOut != null ? 'estimated' : schOut != null ? 'scheduled' : 'unknown';
    const onwardDepMs = actOut ?? estOut ?? schOut;

    if (rawInMs == null || onwardDepMs == null) {
        return {
            status: 'not_connecting',
            availableMinutes: null,
            requiredMctMinutes: 60,
            bufferMinutes: null,
            inboundArrivalBasis,
            onwardDepartureBasis,
            transferType: arrCode === depCode ? 'same_terminal' : 'airport_change',
            mctSource: 'conservative_default',
            isSelfTransfer: Boolean(opts.selfTransfer),
            isInternational: false,
            isProtectedBooking: Boolean(opts.confirmedProtectedBooking),
            assumptions: ['Missing flight date or schedule times prevent connection window calculation.'],
            riskReasons: [],
            disclaimer,
        };
    }

    const whatIfMin = Math.max(0, Math.round(opts.whatIfInboundDelayMin || 0));
    const inboundArrMs = rawInMs + whatIfMin * 60_000;
    const availableMinutes = Math.round((onwardDepMs - inboundArrMs) / 60_000);

    // Expired check (after onward leg departed + 15m unless analyzing historical or future what-if)
    if (onwardDepMs + 15 * 60_000 < now && whatIfMin === 0) {
        return {
            status: 'expired',
            availableMinutes,
            requiredMctMinutes: 60,
            bufferMinutes: null,
            inboundArrivalBasis,
            onwardDepartureBasis,
            transferType: arrCode === depCode ? 'same_terminal' : 'airport_change',
            mctSource: 'conservative_default',
            isSelfTransfer: Boolean(opts.selfTransfer),
            isInternational: false,
            isProtectedBooking: Boolean(opts.confirmedProtectedBooking),
            assumptions: ['Onward flight scheduled/actual departure has passed.'],
            riskReasons: [],
            disclaimer,
        };
    }

    const originCountry = getCoordinatesSync(inbound.origin)?.countryCode;
    const hubCountry = getCoordinatesSync(inbound.destination)?.countryCode;
    const finalCountry = getCoordinatesSync(onward.destination)?.countryCode;
    const isInternational = Boolean(
        (originCountry && hubCountry && originCountry !== hubCountry) ||
        (hubCountry && finalCountry && hubCountry !== finalCountry)
    );

    const sameCode = arrCode === depCode;
    const termIn = (inbound.arrivalTerminal || '').trim().toUpperCase();
    const termOut = (onward.departureTerminal || '').trim().toUpperCase();
    const transferType: TransferType = !sameCode
        ? 'airport_change'
        : termIn && termOut && termIn !== termOut
            ? 'terminal_change'
            : 'same_terminal';

    // Separate ticket / self-transfer inference: distinct confirmation codes (neither empty) implies separate tickets
    const pnrA = (inbound.confirmationCode || '').trim().toUpperCase();
    const pnrB = (onward.confirmationCode || '').trim().toUpperCase();
    const samePnr = Boolean(pnrA && pnrB && pnrA === pnrB);
    const isSelfTransfer = opts.selfTransfer !== undefined
        ? opts.selfTransfer
        : Boolean((pnrA && pnrB && !samePnr) || (inbound.providerCode && onward.providerCode && !samePnr));
    // Note: same PNR alone does NOT prove airline protection if separate-ticket agency bundle
    const isProtectedBooking = Boolean(opts.confirmedProtectedBooking);

    const hub = HUB_MCT_HEURISTICS[arrCode];
    const mctSource: ConnectionAssessment['mctSource'] = hub ? 'heuristic_hub_table' : 'conservative_default';
    const assumptions: string[] = [];
    const riskReasons: string[] = [];

    let requiredMctMinutes: number;
    if (hub) {
        requiredMctMinutes = isInternational
            ? (originCountry !== hubCountry && hubCountry === finalCountry ? hub.domesticIntl : hub.intlIntl)
            : hub.domesticDomestic;
        assumptions.push(`${arrCode} hub baseline (${requiredMctMinutes}m): ${hub.notes}`);
    } else {
        requiredMctMinutes = isInternational ? 75 : 50;
        assumptions.push(`Conservative baseline (${requiredMctMinutes}m) applied without licensed airport MCT data.`);
    }

    if (transferType === 'terminal_change') {
        const extra = hub ? hub.terminalChangeExtra : 20;
        requiredMctMinutes += extra;
        assumptions.push(`Terminal change T${termIn} → T${termOut} (+${extra}m).`);
        riskReasons.push(`Terminal change T${termIn} → T${termOut}`);
    } else if (transferType === 'airport_change') {
        const xfer = isInternational ? 180 : 150;
        requiredMctMinutes = Math.max(requiredMctMinutes, xfer);
        assumptions.push(`Cross-airport ground transfer ${arrCode} → ${depCode} (minimum ${xfer}m).`);
        riskReasons.push(`Ground airport change ${arrCode} → ${depCode}`);
    }

    if (isSelfTransfer) {
        const bagExtra = opts.baggageRecheck !== false ? 45 : 25;
        requiredMctMinutes += bagExtra;
        assumptions.push(`Self-transfer / separate booking buffer (+${bagExtra}m for re-check & security).`);
        riskReasons.push('Unprotected self-transfer');
    } else if (opts.baggageRecheck) {
        requiredMctMinutes += 30;
        assumptions.push('Checked baggage recheck (+30m).');
        riskReasons.push('Baggage reclaim & recheck');
    }

    if (opts.mobilityOrFamilyExtra) {
        requiredMctMinutes += 20;
        assumptions.push('Family / mobility assistance buffer (+20m).');
    }

    if (samePnr && !isProtectedBooking) {
        assumptions.push('Matching confirmation code noted; verify single-ticket through-check protection with carrier.');
    }

    const bufferMinutes = availableMinutes - requiredMctMinutes;
    let status: ConnectionStatus;
    if (availableMinutes <= 0) {
        status = 'critical_risk';
        riskReasons.unshift(`Inbound arrival overlaps or follows onward departure (${availableMinutes}m)`);
    } else if (bufferMinutes < 0) {
        status = 'at_risk';
        riskReasons.unshift(`${Math.abs(bufferMinutes)}m short of ${requiredMctMinutes}m transfer target`);
    } else if (bufferMinutes < 20) {
        status = 'tight';
        riskReasons.unshift(`Tight ${bufferMinutes}m margin above ${requiredMctMinutes}m transfer target`);
    } else {
        status = 'comfortable';
    }

    return {
        status,
        availableMinutes,
        requiredMctMinutes,
        bufferMinutes,
        inboundArrivalBasis,
        onwardDepartureBasis,
        transferType,
        mctSource,
        isSelfTransfer,
        isInternational,
        isProtectedBooking,
        assumptions,
        riskReasons,
        disclaimer,
    };
}
