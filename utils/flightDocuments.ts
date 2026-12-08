import type { Transport } from '../types';
import type { JourneyRecord } from './journeysModel';
import { placeCode } from './journeysModel';
import { readFlightTrack } from './flightTrack';

/**
 * Deterministic Aviation Document & Importer Utilities (`DOC-01`, `DOC-02`):
 * - IATA Resolution 792 BCBP boarding-pass barcode parser (single & multi-leg)
 * - RFC 5545 ICS calendar flight extractor (with folded-line support)
 * - Flighty CSV and myFlightradar24 CSV adapters
 * - Verified/imported flight track GeoJSON & GPX exporters
 * Strictly deterministic; never invents missing barcodes or overwrites private user data.
 */

export interface BcbpLeg {
    passengerName: string;
    confirmationCode: string;
    origin: string;
    destination: string;
    carrierCode: string;
    flightNumber: string;
    identifier: string;
    departureDate: string;
    travelClass?: Transport['travelClass'];
    seatNumber: string;
}

const CLASS_BY_COMPARTMENT: Record<string, Transport['travelClass']> = {
    F: 'First', A: 'First', P: 'First', R: 'First',
    J: 'Business', C: 'Business', D: 'Business', I: 'Business', Z: 'Business',
    W: 'Premium Economy', E: 'Premium Economy',
    Y: 'Economy', B: 'Economy', H: 'Economy', K: 'Economy', L: 'Economy', M: 'Economy',
    N: 'Economy', O: 'Economy', Q: 'Economy', S: 'Economy', T: 'Economy', U: 'Economy', V: 'Economy', X: 'Economy',
};

function julianToIsoDate(julianStr: string, referenceYear: number): string {
    const dayOfYear = parseInt(julianStr, 10);
    if (!Number.isFinite(dayOfYear) || dayOfYear < 1 || dayOfYear > 366) return '';
    const d = new Date(Date.UTC(referenceYear, 0, dayOfYear));
    return d.toISOString().slice(0, 10);
}

/**
 * Parses an IATA Resolution 792 BCBP boarding-pass barcode string into 1..N flight leg seeds.
 */
export function parseBcbpString(raw: string, referenceYear = new Date().getUTCFullYear()): BcbpLeg[] {
    const s = String(raw || '').replace(/\r?\n/g, '');
    if (s.length < 60 || s[0] !== 'M') return [];
    const legCount = parseInt(s[1], 10);
    if (!Number.isFinite(legCount) || legCount < 1 || legCount > 9) return [];

    const passengerName = s.slice(2, 22).trim().replace(/\s+/g, ' ');
    const out: BcbpLeg[] = [];
    let pos = 23;

    for (let i = 0; i < legCount; i++) {
        if (pos + 37 > s.length) break;
        const pnr = s.slice(pos, pos + 7).trim();
        const origin = s.slice(pos + 7, pos + 10).trim().toUpperCase();
        const destination = s.slice(pos + 10, pos + 13).trim().toUpperCase();
        const carrierCode = s.slice(pos + 13, pos + 16).trim().toUpperCase();
        const numRaw = s.slice(pos + 16, pos + 21).trim().toUpperCase();
        const flightNumber = numRaw.replace(/^0+(?=\d)/, '');
        const julian = s.slice(pos + 21, pos + 24);
        const comp = s.slice(pos + 24, pos + 25).toUpperCase();
        const seatRaw = s.slice(pos + 25, pos + 29).trim().toUpperCase();
        const seatClean = /^0+$/.test(seatRaw) || seatRaw === 'INF' ? '' : seatRaw.replace(/^0+(?=\d)/, '');
        const varHex = s.slice(pos + 35, pos + 37);
        const varLen = /^[0-9A-Fa-f]{2}$/.test(varHex) ? parseInt(varHex, 16) : 0;

        if (/^[A-Z]{3}$/.test(origin) && /^[A-Z]{3}$/.test(destination) && carrierCode && flightNumber) {
            out.push({
                passengerName,
                confirmationCode: pnr,
                origin,
                destination,
                carrierCode,
                flightNumber,
                identifier: `${carrierCode}${flightNumber}`,
                departureDate: julianToIsoDate(julian, referenceYear),
                travelClass: CLASS_BY_COMPARTMENT[comp],
                seatNumber: seatClean,
            });
        }
        pos += 37 + varLen;
    }
    return out;
}

export function bcbpToTransports(legs: BcbpLeg[]): Partial<Transport>[] {
    return legs.map(leg => ({
        mode: 'Flight' as const,
        type: 'One-Way' as const,
        origin: leg.origin,
        destination: leg.destination,
        provider: leg.carrierCode,
        providerCode: leg.carrierCode,
        identifier: leg.identifier,
        departureDate: leg.departureDate,
        arrivalDate: leg.departureDate,
        departureTime: '',
        arrivalTime: '',
        confirmationCode: leg.confirmationCode,
        travelClass: leg.travelClass,
        seatNumber: leg.seatNumber,
        notes: leg.passengerName ? `Passenger on pass: ${leg.passengerName}` : undefined,
    }));
}

/* ------------------------------------------------------------------ */
/* RFC 5545 ICS Calendar Flight Extractor                             */
/* ------------------------------------------------------------------ */

function parseIcsStamp(rawVal: string): { date: string; time: string } {
    const clean = rawVal.trim().replace(/^.*:/, '');
    const dt = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/);
    if (dt) return { date: `${dt[1]}-${dt[2]}-${dt[3]}`, time: `${dt[4]}:${dt[5]}` };
    const dOnly = clean.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (dOnly) return { date: `${dOnly[1]}-${dOnly[2]}-${dOnly[3]}`, time: '' };
    return { date: '', time: '' };
}

export function parseIcsFlights(icsText: string): Partial<Transport>[] {
    const unfolded = String(icsText || '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
    const blocks = unfolded.split(/BEGIN:VEVENT/i).slice(1);
    const out: Partial<Transport>[] = [];

    for (const blk of blocks) {
        const end = blk.search(/END:VEVENT/i);
        const body = end >= 0 ? blk.slice(0, end) : blk;
        const lines = body.split(/\r?\n/);
        let summary = '', location = '', description = '', dtStart = '', dtEnd = '';
        for (const l of lines) {
            if (/^SUMMARY[:;]/i.test(l)) summary = l.slice(l.indexOf(':') + 1).replace(/\\([,;])/g, '$1').trim();
            else if (/^LOCATION[:;]/i.test(l)) location = l.slice(l.indexOf(':') + 1).replace(/\\([,;])/g, '$1').trim();
            else if (/^DESCRIPTION[:;]/i.test(l)) description = l.slice(l.indexOf(':') + 1).replace(/\\n/g, ' ').replace(/\\([,;])/g, '$1').trim();
            else if (/^DTSTART/i.test(l)) dtStart = l;
            else if (/^DTEND/i.test(l)) dtEnd = l;
        }

        const routeMatch = `${summary} ${location} ${description}`.match(/\b([A-Z]{3})\s*(?:->|→|–|-|to)\s*([A-Z]{3})\b/);
        const flightMatch = `${summary} ${description}`.match(/\b([A-Z]{2}|[0-9][A-Z]|[A-Z][0-9])\s?(\d{1,4})\b/);
        if (!routeMatch && !flightMatch) continue;

        const dep = parseIcsStamp(dtStart);
        const arr = parseIcsStamp(dtEnd);
        if (!dep.date) continue;

        out.push({
            mode: 'Flight',
            type: 'One-Way',
            origin: routeMatch ? routeMatch[1] : location.slice(0, 3).toUpperCase(),
            destination: routeMatch ? routeMatch[2] : '',
            identifier: flightMatch ? `${flightMatch[1]}${flightMatch[2]}` : '',
            provider: flightMatch ? flightMatch[1] : '',
            departureDate: dep.date,
            departureTime: dep.time,
            arrivalDate: arr.date || dep.date,
            arrivalTime: arr.time,
            confirmationCode: '',
            notes: description || summary || undefined,
        });
    }
    return out;
}

/* ------------------------------------------------------------------ */
/* Flighty & myFlightradar24 CSV Parsers                              */
/* ------------------------------------------------------------------ */

function splitCsvRow(line: string): string[] {
    const out: string[] = [];
    let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
        else if (ch === ',' && !q) { out.push(cur.trim()); cur = ''; }
        else cur += ch;
    }
    out.push(cur.trim());
    return out;
}

const CABIN_NORM: Record<string, Transport['travelClass']> = {
    economy: 'Economy',
    'economy class': 'Economy',
    'premium economy': 'Premium Economy',
    'premium': 'Premium Economy',
    business: 'Business',
    'business class': 'Business',
    first: 'First',
    'first class': 'First',
};

function normCabin(raw: string): Transport['travelClass'] | undefined {
    const k = raw.trim().toLowerCase();
    return CABIN_NORM[k];
}

export function isFlightyHeader(headers: string[]): boolean {
    const lower = headers.map(h => h.toLowerCase().trim());
    return lower.includes('airline') && lower.includes('flight') && lower.includes('from') && lower.includes('to') &&
        (lower.some(h => h.includes('gate departure (scheduled)')) || lower.includes('tail number'));
}

export function parseFlightyCsv(csvText: string): Partial<Transport>[] {
    const lines = String(csvText || '').split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return [];
    const hdr = splitCsvRow(lines[0]).map(h => h.replace(/^"|"$/g, '').trim().toLowerCase());
    const idx = Object.fromEntries(hdr.map((h, i) => [h, i]));
    const val = (c: string[], k: string) => (idx[k] !== undefined ? (c[idx[k]] || '').replace(/^"|"$/g, '').trim() : '');
    const splitIso = (s: string) => {
        const m = s.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s](\d{2}:\d{2}))?/);
        return m ? { d: m[1], t: m[2] || '' } : { d: '', t: '' };
    };

    const out: Partial<Transport>[] = [];
    for (let i = 1; i < lines.length; i++) {
        const c = splitCsvRow(lines[i]);
        const from = val(c, 'from').toUpperCase();
        const to = val(c, 'to').toUpperCase();
        const dateCol = val(c, 'date');
        const schedDep = splitIso(val(c, 'gate departure (scheduled)'));
        const actDep = splitIso(val(c, 'gate departure (actual)'));
        const schedArr = splitIso(val(c, 'gate arrival (scheduled)'));
        const actArr = splitIso(val(c, 'gate arrival (actual)'));
        const depDate = schedDep.d || dateCol.slice(0, 10);
        if (!from || !to || !depDate) continue;

        const carrier = val(c, 'airline');
        const flNum = val(c, 'flight');
        const seatTypeRaw = val(c, 'seat type').toLowerCase();
        const seatType: Transport['seatType'] | undefined =
            seatTypeRaw.includes('window') ? 'Window' : seatTypeRaw.includes('aisle') ? 'Aisle' : seatTypeRaw.includes('middle') ? 'Middle' : undefined;

        out.push({
            mode: 'Flight',
            type: 'One-Way',
            provider: carrier,
            identifier: flNum ? (carrier && !flNum.startsWith(carrier) && carrier.length <= 3 ? `${carrier}${flNum}` : flNum) : '',
            origin: from,
            destination: to,
            departureDate: depDate,
            departureTime: schedDep.t,
            actualDepartureDate: actDep.d || undefined,
            actualDepartureTime: actDep.t || undefined,
            arrivalDate: schedArr.d || depDate,
            arrivalTime: schedArr.t,
            actualArrivalDate: actArr.d || undefined,
            actualArrivalTime: actArr.t || undefined,
            departureTerminal: val(c, 'dep terminal') || undefined,
            departureGate: val(c, 'dep gate') || undefined,
            arrivalTerminal: val(c, 'arr terminal') || undefined,
            arrivalGate: val(c, 'arr gate') || undefined,
            vehicleModel: val(c, 'aircraft type name') || val(c, 'aircraft') || undefined,
            tailNumber: val(c, 'tail number').toUpperCase() || undefined,
            confirmationCode: val(c, 'pnr'),
            seatNumber: val(c, 'seat') || undefined,
            seatType,
            travelClass: normCabin(val(c, 'cabin class') || val(c, 'cabin')),
            notes: val(c, 'notes') || undefined,
            operationalStatus: val(c, 'canceled').toLowerCase() === 'true' ? 'cancelled' : undefined,
        });
    }
    return out;
}

export function isMyFlightradar24Header(headers: string[]): boolean {
    const lower = headers.map(h => h.toLowerCase().trim());
    return lower.includes('flight number') && lower.includes('from') && lower.includes('to') &&
        (lower.includes('dep time') || lower.includes('aircraft') || lower.includes('registration'));
}

export function parseMyFlightradar24Csv(csvText: string): Partial<Transport>[] {
    const lines = String(csvText || '').split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return [];
    const hdr = splitCsvRow(lines[0]).map(h => h.replace(/^"|"$/g, '').trim().toLowerCase());
    const idx = Object.fromEntries(hdr.map((h, i) => [h, i]));
    const val = (c: string[], k: string) => (idx[k] !== undefined ? (c[idx[k]] || '').replace(/^"|"$/g, '').trim() : '');
    const airportOnly = (s: string) => {
        const m = s.match(/\b([A-Z]{3})\b/);
        return m ? m[1] : s.slice(0, 3).toUpperCase();
    };

    const out: Partial<Transport>[] = [];
    for (let i = 1; i < lines.length; i++) {
        const c = splitCsvRow(lines[i]);
        const date = val(c, 'date').slice(0, 10);
        const from = airportOnly(val(c, 'from'));
        const to = airportOnly(val(c, 'to'));
        if (!date || !from || !to) continue;
        const depTime = val(c, 'dep time').slice(0, 5);
        const arrTime = val(c, 'arr time').slice(0, 5);
        const seatTypeRaw = val(c, 'seat type').toLowerCase();
        const seatType: Transport['seatType'] | undefined =
            seatTypeRaw.includes('window') ? 'Window' : seatTypeRaw.includes('aisle') ? 'Aisle' : seatTypeRaw.includes('middle') ? 'Middle' : undefined;

        out.push({
            mode: 'Flight',
            type: 'One-Way',
            departureDate: date,
            arrivalDate: date,
            departureTime: depTime,
            arrivalTime: arrTime,
            identifier: val(c, 'flight number'),
            provider: val(c, 'airline').replace(/\s*\([A-Z0-9]{2}\/[A-Z0-9]{3}\)\s*$/, ''),
            origin: from,
            destination: to,
            vehicleModel: val(c, 'aircraft') || undefined,
            tailNumber: val(c, 'registration').toUpperCase() || undefined,
            seatNumber: val(c, 'seat number') || undefined,
            seatType,
            travelClass: normCabin(val(c, 'flight class') || val(c, 'class')),
            reason: val(c, 'flight reason') || undefined,
            confirmationCode: '',
            notes: val(c, 'note') || undefined,
        });
    }
    return out;
}

/* ------------------------------------------------------------------ */
/* GeoJSON & GPX Track Exports (DOC-02)                               */
/* ------------------------------------------------------------------ */

export function exportFlightsTrackGeoJson(records: JourneyRecord[]): string {
    const features = records.flatMap(({ flight: f }) => {
        const segments = readFlightTrack(f);
        const lines = segments.filter(segment => segment.length >= 2)
            .map(segment => segment.map(({ lng, lat, altitudeM }) => altitudeM == null ? [lng, lat] : [lng, lat, altitudeM]));
        if (!lines.length) return [];
        const full = segments.length === 1 && f.trackMetadata && !f.trackMetadata.isPartial;
        return [{
            type: 'Feature',
            properties: {
                flightNumber: f.identifier || '',
                origin: placeCode(f.origin, f.mode),
                destination: placeCode(f.destination, f.mode),
                departureDate: f.departureDate,
                trackBasis: full ? 'verified_full' : 'partial_or_recorded',
                source: f.trackMetadata?.source || f.liveDataSource || 'recorded',
                actualDistanceKm: full ? f.trackMetadata?.actualDistanceKm ?? null : null,
            },
            geometry: lines.length === 1
                ? { type: 'LineString', coordinates: lines[0] }
                : { type: 'MultiLineString', coordinates: lines },
        }];
    });
    return JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
}

export function exportFlightsTrackGpx(records: JourneyRecord[]): string {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const trks = records.flatMap(({ flight: f }) => {
        const segments = readFlightTrack(f);
        if (!segments.some(segment => segment.length >= 2)) return [];
        const title = esc(`${f.identifier || 'Flight'} ${placeCode(f.origin, f.mode)}-${placeCode(f.destination, f.mode)} ${f.departureDate}`);
        const lines = segments.map(segment => {
            const points = segment.map(({ lat, lng, altitudeM, timestampMs }) => {
                const time = timestampMs === undefined ? undefined : new Date(timestampMs);
                const elevation = altitudeM == null ? '' : `<ele>${altitudeM}</ele>`;
                const timestamp = time && Number.isFinite(time.getTime()) ? `<time>${time.toISOString()}</time>` : '';
                return elevation || timestamp
                    ? `      <trkpt lat="${lat}" lon="${lng}">${elevation}${timestamp}</trkpt>`
                    : `      <trkpt lat="${lat}" lon="${lng}" />`;
            }).join('\n');
            return `    <trkseg>\n${points}\n    </trkseg>`;
        }).join('\n');
        return [`  <trk>\n    <name>${title}</name>\n${lines}\n  </trk>`];
    })
    .join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="WanderGrid Aviation" xmlns="http://www.topografix.com/GPX/1/1">\n${trks}\n</gpx>`;
}
