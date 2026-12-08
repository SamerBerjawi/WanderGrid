import type { Transport } from '../types';
import { getCoordinatesSync } from '../services/geocoding';
import { computeFlightDelayMinutes } from './flightTime';
import { mapLink } from './mapLinks';
import {
    carrierLabel,
    groupJourneys,
    journeyKm,
    journeyMinutes,
    journeyStatus,
    placeCode,
    placeName,
    type JourneyRecord,
} from './journeysModel';
import { includedItemCost } from './tripPeople';

/**
 * Aviation Logbook Builders (`LOG-01`, `LOG-02`, `LOG-03`):
 * - `buildAircraftCatalog`: manufacturer & body-class classification, unique airframes by tail
 *   (never guessing historic tail registrations), verified vs scheduled/unknown evidence, and coverage counts.
 * - `buildAirlinePassport`: operating vs marketing attribution, historical effective-date alliances,
 *   actual-arrival punctuality with sample size, spend, ratings, and fleet coverage.
 * - `buildAirportPassport`: distinguishes destination stays from transit-only connections/layovers,
 *   exposes departures/arrivals/connections, airlines, routes, and deep links to Map 2.0.
 */

export type AircraftBodyClass = 'wide-body' | 'narrow-body' | 'regional' | 'unknown';

export interface AircraftModelEntry {
    key: string;
    model: string;
    manufacturer: string;
    bodyClass: AircraftBodyClass;
    completedCount: number;
    upcomingCount: number;
    km: number;
    minutes: number;
    tails: string[];
    operators: string[];
    cabins: string[];
    routes: string[];
    firstFlightDate: string;
    lastFlightDate: string;
    avgRating: number | null;
    ratingCount: number;
    evidenceBasis: 'verified_actual' | 'scheduled_or_entered' | 'unknown';
}

export interface AirframeEntry {
    registration: string;
    model: string;
    manufacturer: string;
    bodyClass: AircraftBodyClass;
    icao24?: string;
    completedCount: number;
    upcomingCount: number;
    km: number;
    minutes: number;
    operators: string[];
    routes: string[];
    firstFlightDate: string;
    lastFlightDate: string;
    avgRating: number | null;
}

export interface AircraftCatalogResult {
    models: AircraftModelEntry[];
    airframes: AirframeEntry[];
    coverage: {
        completedTotal: number;
        withAircraftType: number;
        withTailNumber: number;
    };
}

export function classifyAircraft(modelRaw: string): { manufacturer: string; bodyClass: AircraftBodyClass } {
    const u = modelRaw.trim().toUpperCase();
    if (!u) return { manufacturer: 'Unknown', bodyClass: 'unknown' };

    let manufacturer = 'Other';
    if (/\b(AIRBUS|A220|A300|A310|A318|A319|A320|A321|A330|A340|A350|A380|221|223|319|320|321|32N|32Q|332|333|338|339|343|346|359|35K|388)\b/.test(u) || /^A3\d\d/.test(u)) {
        manufacturer = 'Airbus';
    } else if (/\b(BOEING|B717|B727|B737|B747|B757|B767|B777|B787|717|727|737|738|73H|73J|7M8|7M9|747|744|748|757|752|753|767|763|764|777|772|773|77W|77L|787|788|789|78X)\b/.test(u) || /^B7\d\d/.test(u)) {
        manufacturer = 'Boeing';
    } else if (/\b(EMBRAER|E170|E175|E190|E195|ERJ|E75|E90|E29)\b/.test(u)) {
        manufacturer = 'Embraer';
    } else if (/\b(BOMBARDIER|CRJ|DASH\s*8|Q400|DHC-?8|DH8)\b/.test(u)) {
        manufacturer = 'Bombardier / De Havilland';
    } else if (/\b(ATR|ATR-?42|ATR-?72|AT7|AT4)\b/.test(u)) {
        manufacturer = 'ATR';
    } else if (/\b(COMAC|C919|ARJ21)\b/.test(u)) {
        manufacturer = 'COMAC';
    }

    let bodyClass: AircraftBodyClass = 'unknown';
    if (/(A300|A310|A330|A340|A350|A380|B747|747|744|748|B767|767|763|764|B777|777|772|773|77W|77L|B787|787|788|789|78X|332|333|338|339|359|35K|388|MD-11|IL-96)/.test(u)) {
        bodyClass = 'wide-body';
    } else if (/(A220|A318|A319|A320|A321|B717|717|B727|727|B737|737|738|73H|73J|7M8|7M9|B757|757|752|753|C919|MD-8|MD-9|221|223|319|320|321|32N|32Q)/.test(u)) {
        bodyClass = 'narrow-body';
    } else if (/(EMBRAER|E170|E175|E190|E195|ERJ|CRJ|ATR|DASH|Q400|DHC-?8|DH8|SF34|E75|E90)/.test(u)) {
        bodyClass = 'regional';
    }

    return { manufacturer, bodyClass };
}

export function buildAircraftCatalog(records: JourneyRecord[], now = Date.now()): AircraftCatalogResult {
    const modelMap = new Map<string, AircraftModelEntry & { ratingSum: number; routesSet: Set<string>; tailsSet: Set<string>; opsSet: Set<string>; cabinsSet: Set<string> }>();
    const airframeMap = new Map<string, AirframeEntry & { ratingSum: number; ratingCount: number; routesSet: Set<string>; opsSet: Set<string> }>();

    let completedTotal = 0;
    let withAircraftType = 0;
    let withTailNumber = 0;

    for (const rec of records) {
        const f = rec.flight;
        const st = journeyStatus(f, now);
        if (st.state === 'cancelled') continue;
        const done = st.state === 'done';
        const km = done ? journeyKm(f) : 0;
        const minutes = done ? journeyMinutes(f) : 0;

        if (done) {
            completedTotal++;
            if (f.vehicleModel?.trim()) withAircraftType++;
            if (f.tailNumber?.trim()) withTailNumber++;
        }

        const model = (f.vehicleModel || '').trim();
        const tail = (f.tailNumber || '').trim().toUpperCase();
        const opLabel = f.operatingCarrier || carrierLabel(f);
        const routeLabel = `${placeCode(f.origin, f.mode)} → ${placeCode(f.destination, f.mode)}`;
        const depDate = (f.departureDate || '').slice(0, 10);

        const isVerifiedActual = Boolean(
            (f.actualDepartureTime || f.actualDepartureUtc || f.actualArrivalTime || f.actualArrivalUtc) &&
            (f.fieldProvenance?.vehicleModel?.confidence === 'verified_observed' || f.fieldProvenance?.tailNumber?.confidence === 'verified_observed' || tail)
        );

        if (model) {
            const key = model.toLowerCase();
            const cls = classifyAircraft(model);
            const cur = modelMap.get(key) ?? {
                key,
                model,
                manufacturer: cls.manufacturer,
                bodyClass: cls.bodyClass,
                completedCount: 0,
                upcomingCount: 0,
                km: 0,
                minutes: 0,
                tails: [],
                operators: [],
                cabins: [],
                routes: [],
                firstFlightDate: depDate,
                lastFlightDate: depDate,
                avgRating: null,
                ratingCount: 0,
                evidenceBasis: isVerifiedActual ? 'verified_actual' : 'scheduled_or_entered',
                ratingSum: 0,
                routesSet: new Set<string>(),
                tailsSet: new Set<string>(),
                opsSet: new Set<string>(),
                cabinsSet: new Set<string>(),
            };

            if (done) cur.completedCount++;
            else cur.upcomingCount++;
            cur.km += km;
            cur.minutes += minutes;
            if (isVerifiedActual) cur.evidenceBasis = 'verified_actual';
            if (tail) cur.tailsSet.add(tail);
            if (opLabel) cur.opsSet.add(opLabel);
            if (f.travelClass) cur.cabinsSet.add(f.travelClass);
            cur.routesSet.add(routeLabel);
            if (depDate && (!cur.firstFlightDate || depDate < cur.firstFlightDate)) cur.firstFlightDate = depDate;
            if (depDate && (!cur.lastFlightDate || depDate > cur.lastFlightDate)) cur.lastFlightDate = depDate;
            const rVal = f.aircraftRating || f.rating;
            if (rVal && rVal > 0) { cur.ratingSum += rVal; cur.ratingCount++; }
            modelMap.set(key, cur);
        }

        if (tail) {
            const cls = classifyAircraft(model || tail);
            const af = airframeMap.get(tail) ?? {
                registration: tail,
                model: model || 'Type not recorded',
                manufacturer: cls.manufacturer,
                bodyClass: cls.bodyClass,
                icao24: f.fieldProvenance?.tailNumber?.providerRecordId,
                completedCount: 0,
                upcomingCount: 0,
                km: 0,
                minutes: 0,
                operators: [],
                routes: [],
                firstFlightDate: depDate,
                lastFlightDate: depDate,
                avgRating: null,
                ratingSum: 0,
                ratingCount: 0,
                routesSet: new Set<string>(),
                opsSet: new Set<string>(),
            };
            if (done) af.completedCount++;
            else af.upcomingCount++;
            af.km += km;
            af.minutes += minutes;
            if (!af.model || af.model === 'Type not recorded') {
                if (model) {
                    af.model = model;
                    const recls = classifyAircraft(model);
                    af.manufacturer = recls.manufacturer;
                    af.bodyClass = recls.bodyClass;
                }
            }
            if (opLabel) af.opsSet.add(opLabel);
            af.routesSet.add(routeLabel);
            if (depDate && (!af.firstFlightDate || depDate < af.firstFlightDate)) af.firstFlightDate = depDate;
            if (depDate && (!af.lastFlightDate || depDate > af.lastFlightDate)) af.lastFlightDate = depDate;
            const rVal = f.aircraftRating || f.rating;
            if (rVal && rVal > 0) { af.ratingSum += rVal; af.ratingCount++; }
            airframeMap.set(tail, af);
        }
    }

    const models: AircraftModelEntry[] = Array.from(modelMap.values())
        .map(({ ratingSum, routesSet, tailsSet, opsSet, cabinsSet, ...rest }) => ({
            ...rest,
            km: Math.round(rest.km),
            tails: Array.from(tailsSet).sort(),
            operators: Array.from(opsSet).sort(),
            cabins: Array.from(cabinsSet),
            routes: Array.from(routesSet),
            avgRating: rest.ratingCount > 0 ? Math.round((ratingSum / rest.ratingCount) * 10) / 10 : null,
        }))
        .sort((a, b) => (b.completedCount + b.upcomingCount) - (a.completedCount + a.upcomingCount) || b.km - a.km || a.model.localeCompare(b.model));

    const airframes: AirframeEntry[] = Array.from(airframeMap.values())
        .map(({ ratingSum, ratingCount, routesSet, opsSet, ...rest }) => ({
            ...rest,
            km: Math.round(rest.km),
            operators: Array.from(opsSet).sort(),
            routes: Array.from(routesSet),
            avgRating: ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 10) / 10 : null,
        }))
        .sort((a, b) => (b.completedCount + b.upcomingCount) - (a.completedCount + a.upcomingCount) || a.registration.localeCompare(b.registration));

    return {
        models,
        airframes,
        coverage: { completedTotal, withAircraftType, withTailNumber },
    };
}

/* ------------------------------------------------------------------ */
/* Airline Passport with Historical Effective-Date Alliances (LOG-02) */
/* ------------------------------------------------------------------ */

type AllianceWindow = { alliance: 'Star Alliance' | 'Oneworld' | 'SkyTeam'; from?: string; to?: string };

const CARRIER_ALLIANCE_HISTORY: Record<string, AllianceWindow[]> = {
    LH: [{ alliance: 'Star Alliance', from: '1997-05-14' }],
    UA: [{ alliance: 'Star Alliance', from: '1997-05-14' }],
    AC: [{ alliance: 'Star Alliance', from: '1997-05-14' }],
    SK: [{ alliance: 'Star Alliance', from: '1997-05-14', to: '2024-08-31' }, { alliance: 'SkyTeam', from: '2024-09-01' }],
    NH: [{ alliance: 'Star Alliance', from: '1999-10-15' }],
    SQ: [{ alliance: 'Star Alliance', from: '2000-04-01' }],
    OS: [{ alliance: 'Star Alliance', from: '2000-03-26' }],
    LO: [{ alliance: 'Star Alliance', from: '2003-10-26' }],
    LX: [{ alliance: 'Star Alliance', from: '2006-04-01' }],
    TK: [{ alliance: 'Star Alliance', from: '2008-04-01' }],
    SN: [{ alliance: 'Star Alliance', from: '2009-12-09' }],
    TP: [{ alliance: 'Star Alliance', from: '2005-03-14' }],
    A3: [{ alliance: 'Star Alliance', from: '2010-06-30' }],
    ET: [{ alliance: 'Star Alliance', from: '2011-12-13' }],
    AI: [{ alliance: 'Star Alliance', from: '2014-07-11' }],
    BA: [{ alliance: 'Oneworld', from: '1999-02-01' }],
    AA: [{ alliance: 'Oneworld', from: '1999-02-01' }],
    CX: [{ alliance: 'Oneworld', from: '1999-02-01' }],
    QF: [{ alliance: 'Oneworld', from: '1999-02-01' }],
    IB: [{ alliance: 'Oneworld', from: '1999-09-01' }],
    AY: [{ alliance: 'Oneworld', from: '1999-09-01' }],
    JL: [{ alliance: 'Oneworld', from: '2007-04-01' }],
    QR: [{ alliance: 'Oneworld', from: '2013-10-30' }],
    AT: [{ alliance: 'Oneworld', from: '2020-04-01' }],
    AF: [{ alliance: 'SkyTeam', from: '2000-06-22' }],
    DL: [{ alliance: 'SkyTeam', from: '2000-06-22' }],
    KE: [{ alliance: 'SkyTeam', from: '2000-06-22' }],
    KL: [{ alliance: 'SkyTeam', from: '2004-09-13' }],
    UX: [{ alliance: 'SkyTeam', from: '2007-09-01' }],
    CI: [{ alliance: 'SkyTeam', from: '2011-09-28' }],
    ME: [{ alliance: 'SkyTeam', from: '2012-06-28' }],
    SV: [{ alliance: 'SkyTeam', from: '2012-05-29' }],
    VS: [{ alliance: 'SkyTeam', from: '2023-03-02' }],
};

/** Returns alliance for a carrier code at the flight's specific departure date (never applies future alliances backwards in time). */
export function resolveHistoricalAlliance(carrierCode?: string, departureDate?: string): string | null {
    const code = (carrierCode || '').trim().toUpperCase();
    if (!code || !CARRIER_ALLIANCE_HISTORY[code]) return null;
    const date = (departureDate || '').slice(0, 10);
    if (!date) return null;
    const hit = CARRIER_ALLIANCE_HISTORY[code].find(w =>
        (!w.from || date >= w.from) && (!w.to || date <= w.to)
    );
    return hit ? hit.alliance : null;
}

function inferCarrierCode(f: Transport): string {
    if (f.operatingCarrierCode) return f.operatingCarrierCode.toUpperCase();
    if (f.providerCode) return f.providerCode.toUpperCase();
    const m = (f.identifier || '').trim().toUpperCase().match(/^([A-Z]{2}|[0-9][A-Z]|[A-Z][0-9])/);
    return m ? m[1] : '';
}

export interface AirlinePassportEntry {
    key: string;
    label: string;
    code: string;
    completedCount: number;
    upcomingCount: number;
    operatedCount: number;
    marketedCount: number;
    km: number;
    minutes: number;
    totalCost: number;
    costBearingCount: number;
    alliances: string[];
    fleetTypes: string[];
    cabins: string[];
    routes: string[];
    firstFlightDate: string;
    lastFlightDate: string;
    avgRating: number | null;
    onTimePct: number | null;
    punctualitySampleSize: number;
    favoriteCount: number;
}

export function buildAirlinePassport(records: JourneyRecord[], now = Date.now()): AirlinePassportEntry[] {
    const map = new Map<string, AirlinePassportEntry & {
        alliancesSet: Set<string>;
        fleetSet: Set<string>;
        cabinsSet: Set<string>;
        routesSet: Set<string>;
        ratingSum: number;
        ratingCount: number;
        onTimeHits: number;
    }>();

    for (const rec of records) {
        const f = rec.flight;
        const st = journeyStatus(f, now);
        if (st.state === 'cancelled') continue;
        const label = carrierLabel(f).trim();
        if (!label) continue;

        const key = label.toLowerCase();
        const code = inferCarrierCode(f);
        const done = st.state === 'done';
        const depDate = (f.departureDate || '').slice(0, 10);
        const alliance = resolveHistoricalAlliance(code, depDate);

        const cur = map.get(key) ?? {
            key,
            label,
            code,
            completedCount: 0,
            upcomingCount: 0,
            operatedCount: 0,
            marketedCount: 0,
            km: 0,
            minutes: 0,
            totalCost: 0,
            costBearingCount: 0,
            alliances: [],
            fleetTypes: [],
            cabins: [],
            routes: [],
            firstFlightDate: depDate,
            lastFlightDate: depDate,
            avgRating: null,
            onTimePct: null,
            punctualitySampleSize: 0,
            favoriteCount: 0,
            alliancesSet: new Set<string>(),
            fleetSet: new Set<string>(),
            cabinsSet: new Set<string>(),
            routesSet: new Set<string>(),
            ratingSum: 0,
            ratingCount: 0,
            onTimeHits: 0,
        };

        if (done) {
            cur.completedCount++;
            cur.km += journeyKm(f);
            cur.minutes += journeyMinutes(f);
        } else {
            cur.upcomingCount++;
        }

        if (f.operatingCarrier && f.operatingCarrier !== f.provider) {
            cur.marketedCount++;
        } else {
            cur.operatedCount++;
        }

        const cost = includedItemCost(f, rec.trip);
        if (cost > 0) {
            cur.totalCost += cost;
            cur.costBearingCount++;
        }

        if (alliance) cur.alliancesSet.add(alliance);
        if (f.vehicleModel?.trim()) cur.fleetSet.add(f.vehicleModel.trim());
        if (f.travelClass) cur.cabinsSet.add(f.travelClass);
        cur.routesSet.add(`${placeCode(f.origin, f.mode)} → ${placeCode(f.destination, f.mode)}`);
        if (depDate && (!cur.firstFlightDate || depDate < cur.firstFlightDate)) cur.firstFlightDate = depDate;
        if (depDate && (!cur.lastFlightDate || depDate > cur.lastFlightDate)) cur.lastFlightDate = depDate;
        const rVal = f.airlineRating || f.rating;
        if (rVal && rVal > 0) { cur.ratingSum += rVal; cur.ratingCount++; }
        if (f.favorite) cur.favoriteCount++;

        // Only evaluate actual arrival punctuality when actual arrival timestamp exists
        if (done && (f.actualArrivalTime || f.actualArrivalUtc)) {
            const delayMin = computeFlightDelayMinutes(f);
            cur.punctualitySampleSize++;
            if (delayMin < 15) cur.onTimeHits++;
        }

        map.set(key, cur);
    }

    return Array.from(map.values())
        .map(({ alliancesSet, fleetSet, cabinsSet, routesSet, ratingSum, ratingCount, onTimeHits, ...rest }) => ({
            ...rest,
            km: Math.round(rest.km),
            totalCost: Math.round(rest.totalCost),
            alliances: Array.from(alliancesSet),
            fleetTypes: Array.from(fleetSet).sort(),
            cabins: Array.from(cabinsSet),
            routes: Array.from(routesSet),
            avgRating: ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 10) / 10 : null,
            onTimePct: rest.punctualitySampleSize > 0 ? Math.round((onTimeHits / rest.punctualitySampleSize) * 100) : null,
        }))
        .sort((a, b) => (b.completedCount + b.upcomingCount) - (a.completedCount + a.upcomingCount) || b.km - a.km || a.label.localeCompare(b.label));
}

/* ------------------------------------------------------------------ */
/* Airport Passport & Stay vs Transit Distinction (LOG-03)            */
/* ------------------------------------------------------------------ */

export interface AirportPassportEntry {
    code: string;
    name: string;
    countryCode: string;
    departures: number;
    arrivals: number;
    transitCount: number;
    stayCount: number;
    transitOnly: boolean;
    completedVisits: number;
    upcomingVisits: number;
    airlines: string[];
    connectedCodes: string[];
    firstVisitDate: string;
    lastVisitDate: string;
    mapUrl: string;
}

export function buildAirportPassport(records: JourneyRecord[], now = Date.now()): AirportPassportEntry[] {
    const active = records.filter(r => journeyStatus(r.flight, now).state !== 'cancelled');
    const units = groupJourneys(active);

    // Track airports appearing purely as intermediate connections vs endpoints/stays
    const transitLegPairs = new Set<string>();
    for (const u of units) {
        if (u.kind !== 'journey') continue;
        const legs = u.group.legs;
        for (let i = 0; i < legs.length - 1; i++) {
            const a = legs[i].flight;
            const b = legs[i + 1].flight;
            const dstA = placeCode(a.destination, a.mode);
            const orgB = placeCode(b.origin, b.mode);
            if (dstA && dstA === orgB && dstA !== '—') {
                // Intermediate layover (< 24h) is marked transit rather than a destination stay
                const arrD = (a.arrivalDate || a.departureDate || '').slice(0, 10);
                const depD = (b.departureDate || '').slice(0, 10);
                if (!arrD || !depD || arrD === depD) {
                    transitLegPairs.add(`${a.id}:dst:${dstA}`);
                    transitLegPairs.add(`${b.id}:org:${orgB}`);
                }
            }
        }
    }

    const map = new Map<string, AirportPassportEntry & { airlinesSet: Set<string>; connSet: Set<string> }>();

    const touch = (code: string, rawEnd: string, rec: JourneyRecord, role: 'org' | 'dst', otherCode: string) => {
        if (!code || code === '—') return;
        const f = rec.flight;
        const st = journeyStatus(f, now);
        const done = st.state === 'done';
        const depDate = (f.departureDate || '').slice(0, 10);
        const geo = getCoordinatesSync(rawEnd) || getCoordinatesSync(code);

        const cur = map.get(code) ?? {
            code,
            name: placeName(rawEnd) || geo?.city || code,
            countryCode: geo?.countryCode || '',
            departures: 0,
            arrivals: 0,
            transitCount: 0,
            stayCount: 0,
            transitOnly: false,
            completedVisits: 0,
            upcomingVisits: 0,
            airlines: [],
            connectedCodes: [],
            firstVisitDate: depDate,
            lastVisitDate: depDate,
            mapUrl: geo ? mapLink({ focus: { lat: geo.lat, lng: geo.lng, zoom: 11 } }) : mapLink(),
            airlinesSet: new Set<string>(),
            connSet: new Set<string>(),
        };

        if (role === 'org') cur.departures++;
        else cur.arrivals++;

        if (transitLegPairs.has(`${f.id}:${role}:${code}`)) {
            if (role === 'dst') cur.transitCount++;
        } else {
            cur.stayCount++;
        }

        if (done) cur.completedVisits++;
        else cur.upcomingVisits++;

        const al = carrierLabel(f).trim();
        if (al) cur.airlinesSet.add(al);
        if (otherCode && otherCode !== '—') cur.connSet.add(otherCode);
        if (depDate && (!cur.firstVisitDate || depDate < cur.firstVisitDate)) cur.firstVisitDate = depDate;
        if (depDate && (!cur.lastVisitDate || depDate > cur.lastVisitDate)) cur.lastVisitDate = depDate;

        map.set(code, cur);
    };

    for (const rec of active) {
        const f = rec.flight;
        const org = placeCode(f.origin, f.mode);
        const dst = placeCode(f.destination, f.mode);
        touch(org, f.origin, rec, 'org', dst);
        touch(dst, f.destination, rec, 'dst', org);
    }

    return Array.from(map.values())
        .map(({ airlinesSet, connSet, ...rest }) => ({
            ...rest,
            transitOnly: rest.stayCount === 0 && rest.transitCount > 0,
            airlines: Array.from(airlinesSet).sort(),
            connectedCodes: Array.from(connSet).sort(),
        }))
        .sort((a, b) => (b.departures + b.arrivals) - (a.departures + a.arrivals) || a.code.localeCompare(b.code));
}
