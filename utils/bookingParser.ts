import type { Accommodation, Activity, Transport, TransportMode } from '../types';
import { AIRPORT_CODES } from './flightData';
import { looksLikePass, readWalletPass } from './walletPass';

/**
 * Reads booking confirmations (airline, rail, bus, ferry, car hire, hotel, restaurant and event emails)
 * and turns them into trip items. Pure and rule-based: there is no AI in WanderGrid.
 *
 * 1. A raw email (`.eml`, MIME) is unpacked to its HTML and text parts.
 * 2. Structured data comes first: most booking emails carry schema.org markup for Gmail and Apple Mail
 *    (`<script type="application/ld+json">` or microdata), which names every field exactly.
 * 3. When there is none, a careful text reading looks for flight segments (flight number, two airport
 *    codes, date and times) and a hotel stay (check-in and check-out dates).
 */

export type BookingKind = 'transport' | 'stay' | 'activity';
export type BookingSource = 'schema' | 'text' | 'barcode' | 'wallet';

/** A transport leg before it is given ids and a trip. */
export type ParsedTransport = Omit<Transport, 'id' | 'itineraryId' | 'type'>;
export type ParsedStay = Omit<Accommodation, 'id'>;
export type ParsedActivity = Omit<Activity, 'id'>;

export type ParsedBooking =
    | { kind: 'transport'; source: BookingSource; transport: ParsedTransport; /** A flight number and date were found but not both airports: the sheet fills them in. */ incomplete?: boolean }
    | { kind: 'stay'; source: BookingSource; stay: ParsedStay }
    | { kind: 'activity'; source: BookingSource; activity: ParsedActivity };

export interface ParseResult {
    bookings: ParsedBooking[];
    subject?: string;
    /** Bookings the input cancels (schema.org ReservationCancelled, or a cancellation email): never imported (WG-09). */
    cancelled?: number;
}

/* ------------------------------------------------------------------ email (MIME) */

export interface EmailParts {
    subject?: string;
    /** The email's Date header as yyyy-mm-dd, used to place dates written without a year. */
    sentDate?: string;
    html: string;
    text: string;
}

type Headers = Record<string, string>;

const parseHeaders = (block: string): Headers => {
    const out: Headers = {};
    // Folded header lines start with whitespace and continue the line above.
    const lines = block.replace(/\r\n/g, '\n').replace(/\n[ \t]+/g, ' ').split('\n');
    for (const line of lines) {
        const i = line.indexOf(':');
        if (i > 0) out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    }
    return out;
};

const param = (header: string | undefined, name: string): string | undefined => {
    if (!header) return undefined;
    const m = header.match(new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i'));
    return m ? (m[1] ?? m[2]) : undefined;
};

const decodeBytes = (bytes: Uint8Array, charset = 'utf-8'): string => {
    try { return new TextDecoder(charset.toLowerCase(), { fatal: false }).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
};

const base64Bytes = (b64: string): Uint8Array => {
    const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
};

const qpBytes = (qp: string): Uint8Array => {
    const soft = qp.replace(/=\r?\n/g, '');
    const out: number[] = [];
    for (let i = 0; i < soft.length; i++) {
        const c = soft[i];
        if (c === '=' && /^[0-9A-Fa-f]{2}$/.test(soft.slice(i + 1, i + 3))) { out.push(parseInt(soft.slice(i + 1, i + 3), 16)); i += 2; }
        else {
            const code = c.charCodeAt(0);
            if (code < 128) out.push(code);
            else out.push(...new TextEncoder().encode(c));
        }
    }
    return new Uint8Array(out);
};

/** RFC 2047 encoded words in a header ("=?utf-8?B?...?=" and "=?utf-8?Q?...?="). */
export const decodeHeader = (value: string): string =>
    value.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=(\s+(?==\?))?/g, (_m, charset: string, enc: string, data: string) => {
        try {
            const bytes = enc.toUpperCase() === 'B' ? base64Bytes(data) : qpBytes(data.replace(/_/g, ' '));
            return decodeBytes(bytes, charset);
        } catch { return data; }
    });

const decodeBody = (body: string, headers: Headers): string => {
    const enc = (headers['content-transfer-encoding'] || '').toLowerCase();
    const charset = param(headers['content-type'], 'charset') || 'utf-8';
    try {
        if (enc === 'base64') return decodeBytes(base64Bytes(body), charset);
        if (enc === 'quoted-printable') return decodeBytes(qpBytes(body), charset);
    } catch { /* fall through to the raw text */ }
    return body;
};

const walkPart = (raw: string, out: { html: string[]; text: string[] }, depth = 0) => {
    const split = raw.search(/\r?\n\r?\n/);
    const headers = parseHeaders(split >= 0 ? raw.slice(0, split) : raw);
    const body = split >= 0 ? raw.slice(split).replace(/^\r?\n\r?\n/, '') : '';
    const type = (headers['content-type'] || 'text/plain').toLowerCase();
    if (type.startsWith('multipart/') && depth < 8) {
        const boundary = param(headers['content-type'], 'boundary');
        if (!boundary) return;
        const pieces = body.split(new RegExp(`\\r?\\n?--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?[ \\t]*\\r?\\n?`));
        for (const piece of pieces) if (piece.trim()) walkPart(piece, out, depth + 1);
        return;
    }
    if (/attachment/i.test(headers['content-disposition'] || '') && !type.startsWith('text/')) return;
    if (type.startsWith('text/html')) out.html.push(decodeBody(body, headers));
    else if (type.startsWith('text/plain')) out.text.push(decodeBody(body, headers));
};

/** True when the text starts with email headers (a saved `.eml` or "Show original" copy). */
export const looksLikeEmail = (raw: string): boolean => {
    const head = raw.slice(0, 4000).replace(/\r\n/g, '\n');
    const end = head.indexOf('\n\n');
    if (end < 0) return false;
    const lines = head.slice(0, end).split('\n').filter(l => !/^[ \t]/.test(l));
    const named = lines.filter(l => /^[A-Za-z][A-Za-z0-9-]*:/.test(l));
    return named.length >= 2 && named.length >= lines.length * 0.8 && /^(from|to|subject|date|content-type|mime-version|received|return-path|delivered-to|message-id)\s*:/im.test(head.slice(0, end));
};

const toIsoDay = (d: Date): string => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;

/** Unpacks a raw email to its subject, sent date, HTML and text. Anything else is returned as it is. */
export const readEmail = (raw: string): EmailParts => {
    if (!looksLikeEmail(raw)) {
        const isHtml = /<(html|body|div|table|p|br|span|script)\b/i.test(raw);
        return { html: isHtml ? raw : '', text: isHtml ? '' : raw };
    }
    const split = raw.search(/\r?\n\r?\n/);
    const headers = parseHeaders(raw.slice(0, split));
    const out = { html: [] as string[], text: [] as string[] };
    walkPart(raw, out);
    const sent = headers.date ? new Date(headers.date) : null;
    return {
        subject: headers.subject ? decodeHeader(headers.subject) : undefined,
        sentDate: sent && !isNaN(sent.getTime()) ? toIsoDay(sent) : undefined,
        html: out.html.join('\n'),
        text: out.text.join('\n'),
    };
};

/* ------------------------------------------------------------------ schema.org */

type Thing = Record<string, any>;

const typeOf = (t: Thing): string => {
    const raw = Array.isArray(t?.['@type']) ? t['@type'][0] : t?.['@type'];
    return String(raw || '').replace(/^https?:\/\/schema\.org\//i, '');
};

const decodeEntities = (s: string): string =>
    s.replace(/&quot;/g, '"').replace(/&#34;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

/** Every JSON-LD object in the HTML, with arrays and `@graph` flattened. */
export const jsonLdThings = (html: string): Thing[] => {
    const out: Thing[] = [];
    const push = (v: unknown) => {
        if (Array.isArray(v)) v.forEach(push);
        else if (v && typeof v === 'object') {
            const t = v as Thing;
            if (Array.isArray(t['@graph'])) t['@graph'].forEach(push);
            if (t['@type']) out.push(t);
        }
    };
    const re = /<script[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html))) {
        const body = m[1].trim().replace(/^<!--|-->$/g, '');
        try { push(JSON.parse(body)); } catch {
            try { push(JSON.parse(decodeEntities(body))); } catch { /* not JSON */ }
        }
    }
    return out;
};

/** Microdata (`itemscope` / `itemtype` / `itemprop`) read into the same shape as JSON-LD. Needs a DOM. */
export const microdataThings = (html: string): Thing[] => {
    if (typeof DOMParser === 'undefined' || !/itemscope/i.test(html)) return [];
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const valueOf = (el: Element): unknown => {
        if (el.hasAttribute('itemscope')) return readScope(el);
        return el.getAttribute('content') ?? el.getAttribute('datetime') ?? el.getAttribute('href') ?? el.getAttribute('src') ?? (el.textContent || '').trim();
    };
    const readScope = (scope: Element): Thing => {
        const thing: Thing = { '@type': (scope.getAttribute('itemtype') || '').split('/').pop() || '' };
        const walk = (node: Element) => {
            for (const child of Array.from(node.children)) {
                const prop = child.getAttribute('itemprop');
                if (prop) for (const p of prop.split(/\s+/)) thing[p] = thing[p] === undefined ? valueOf(child) : thing[p];
                if (!child.hasAttribute('itemscope')) walk(child);
            }
        };
        walk(scope);
        return thing;
    };
    // Only the outermost scopes: nested ones are read as properties of their parent.
    return Array.from(doc.querySelectorAll('[itemscope]'))
        .filter(el => !el.hasAttribute('itemprop'))
        .map(readScope);
};

const str = (v: unknown): string => {
    if (v == null) return '';
    if (typeof v === 'string') return v.trim();
    if (typeof v === 'number') return String(v);
    if (Array.isArray(v)) return str(v[0]);
    if (typeof v === 'object') return str((v as Thing).name ?? (v as Thing)['@id'] ?? '');
    return '';
};

/** "2026-03-03T10:15:00+00:00" → date and the time as written (the local time at that place). */
export const splitIso = (v: unknown): { date: string; time: string } => {
    const s = str(v);
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/);
    return m ? { date: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] ? `${m[4]}:${m[5]}` : '' } : { date: '', time: '' };
};

const addressOf = (v: unknown): string => {
    if (!v) return '';
    if (typeof v === 'string') return v.trim();
    const a = v as Thing;
    if (typeof a.address === 'string' || (a.address && typeof a.address === 'object')) return addressOf(a.address);
    return [a.streetAddress, a.postalCode && a.addressLocality ? `${a.postalCode} ${a.addressLocality}` : a.addressLocality, a.addressRegion, str(a.addressCountry)]
        .map(x => str(x)).filter(Boolean).join(', ');
};

const priceOf = (r: Thing): number | undefined => {
    const raw = r.totalPrice ?? r.price ?? r.priceSpecification?.price;
    const n = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '').replace(/[^\d.]/g, ''));
    return Number.isFinite(n) && n > 0 ? n : undefined;
};

export const cabinOf = (v: unknown): Transport['travelClass'] | undefined => {
    const t = str(v).toLowerCase();
    if (!t) return undefined;
    if (t.includes('first')) return 'First';
    if (t.includes('business') || t === 'j' || t === 'c') return 'Business';
    if (t.includes('premium')) return 'Premium Economy';
    if (t.includes('econ') || t.includes('standard') || t === 'y') return 'Economy';
    return undefined;
};

const seatOf = (r: Thing): string | undefined => {
    const ticket = Array.isArray(r.reservedTicket) ? r.reservedTicket[0] : r.reservedTicket;
    const seat = r.airplaneSeat ?? ticket?.ticketedSeat?.seatNumber ?? ticket?.ticketedSeat;
    const row = ticket?.ticketedSeat?.seatRow;
    const s = typeof seat === 'object' ? str(seat?.seatNumber) : str(seat);
    return (row && s && !s.startsWith(String(row)) ? `${row}${s}` : s) || undefined;
};

/** "TP 1234", or the airline code and a bare number from separate fields. */
const flightNumberOf = (flight: Thing): { code: string; number: string } => {
    const airlineCode = str(flight.airline?.iataCode ?? flight.provider?.iataCode).toUpperCase();
    const raw = str(flight.flightNumber).toUpperCase().replace(/\s+/g, '');
    const m = raw.match(/^([A-Z0-9]{2})(\d{1,4}[A-Z]?)$/);
    if (m && (!airlineCode || m[1] === airlineCode || /[A-Z]/.test(m[1]))) return { code: m[1], number: `${m[1]} ${m[2]}` };
    return { code: airlineCode, number: raw ? `${airlineCode ? `${airlineCode} ` : ''}${raw}` : '' };
};

const airportOf = (a: Thing | undefined): string => {
    const code = str(a?.iataCode).toUpperCase();
    return /^[A-Z]{3}$/.test(code) ? code : str(a?.name);
};

const legOf = (mode: TransportMode, r: Thing, f: Thing, from: string, to: string, provider: string, identifier: string): ParsedTransport | null => {
    const dep = splitIso(f.departureTime ?? r.departureTime ?? r.pickupTime);
    const arr = splitIso(f.arrivalTime ?? r.arrivalTime ?? r.dropoffTime);
    if (!from || !to || !dep.date) return null;
    return {
        mode, provider, identifier,
        confirmationCode: str(r.reservationNumber ?? r.confirmationNumber).toUpperCase(),
        origin: from, destination: to,
        departureDate: dep.date, departureTime: dep.time,
        arrivalDate: arr.date || dep.date, arrivalTime: arr.time,
        seatNumber: seatOf(r),
        travelClass: cabinOf(r.airplaneSeatClass ?? r.reservedTicket?.ticketedSeat?.seatingType),
        cost: priceOf(r),
    };
};

/** One schema.org reservation as a trip item, or null for anything that isn't a booking. */
export const fromSchema = (r: Thing): ParsedBooking | null => {
    const type = typeOf(r);
    const f: Thing = (Array.isArray(r.reservationFor) ? r.reservationFor[0] : r.reservationFor) || {};
    if (/^(ReservationCancelled|Cancelled)/.test(str(r.reservationStatus).split('/').pop() || '')) return null;

    if (type === 'FlightReservation') {
        const { code, number } = flightNumberOf(f);
        const leg = legOf('Flight', r, f, airportOf(f.departureAirport), airportOf(f.arrivalAirport), str(f.airline) || code, number);
        if (!leg) return null;
        return {
            kind: 'transport', source: 'schema',
            transport: {
                ...leg, providerCode: code || undefined,
                departureTerminal: str(f.departureTerminal) || undefined, departureGate: str(f.departureGate) || undefined,
                arrivalTerminal: str(f.arrivalTerminal) || undefined, arrivalGate: str(f.arrivalGate) || undefined,
            },
        };
    }
    if (type === 'TrainReservation' || type === 'BusReservation' || type === 'BoatReservation') {
        const mode: TransportMode = type === 'TrainReservation' ? 'Train' : type === 'BusReservation' ? 'Bus' : 'Ferry';
        const from = str(f.departureStation ?? f.departureBusStop ?? f.departureBoatTerminal);
        const to = str(f.arrivalStation ?? f.arrivalBusStop ?? f.arrivalBoatTerminal);
        const provider = str(f.trainCompany ?? f.busCompany ?? f.provider ?? r.provider ?? r.broker);
        const identifier = str(f.trainNumber ?? f.busNumber ?? f.trainName ?? f.busName).toUpperCase();
        const leg = legOf(mode, r, f, from, to, provider, identifier);
        return leg ? { kind: 'transport', source: 'schema', transport: leg } : null;
    }
    if (type === 'RentalCarReservation') {
        const pickup = r.pickupLocation ?? {};
        const dropoff = r.dropoffLocation ?? pickup;
        const from = str(pickup) || addressOf(pickup);
        const to = str(dropoff) || addressOf(dropoff) || from;
        const leg = legOf('Car Rental', r, f, from, to, str(r.provider ?? f.rentalCompany ?? f.brand ?? r.broker), '');
        if (!leg) return null;
        const model = [str(f.brand), str(f.model)].filter(Boolean).join(' ') || str(f.name);
        return {
            kind: 'transport', source: 'schema',
            transport: { ...leg, pickupLocation: addressOf(pickup) || from, dropoffLocation: addressOf(dropoff) || to, vehicleModel: model || undefined },
        };
    }
    if (type === 'LodgingReservation') {
        const inn = splitIso(r.checkinTime ?? r.checkinDate);
        const out = splitIso(r.checkoutTime ?? r.checkoutDate);
        const name = str(f.name);
        if (!name || !inn.date) return null;
        return {
            kind: 'stay', source: 'schema',
            stay: {
                name, address: addressOf(f.address ?? f), type: stayTypeOf(`${name} ${typeOf(f)}`),
                checkInDate: inn.date, checkInTime: inn.time || '15:00',
                checkOutDate: out.date || inn.date, checkOutTime: out.time || '11:00',
                confirmationCode: str(r.reservationNumber ?? r.confirmationNumber).toUpperCase() || undefined,
                website: str(f.url) || undefined, cost: priceOf(r),
            },
        };
    }
    if (type === 'FoodEstablishmentReservation' || type === 'EventReservation' || (type === 'Reservation' && f.name)) {
        const when = splitIso(r.startTime ?? f.startDate ?? r.startDate);
        const title = str(f.name);
        if (!title || !when.date) return null;
        const place = f.location ?? f;
        return {
            kind: 'activity', source: 'schema',
            activity: {
                title, date: when.date, time: when.time,
                type: type === 'FoodEstablishmentReservation' ? 'Dining' : typeOf(f) === 'TouristAttraction' ? 'Tour' : 'Entertainment',
                location: [str(place.name) !== title ? str(place.name) : '', addressOf(place.address ?? place)].filter(Boolean).join(', ') || undefined,
                cost: priceOf(r),
                description: r.partySize ? `Table for ${str(r.partySize)}` : undefined,
            },
        };
    }
    return null;
};

/** The kind of stay a name suggests, for the stay's icon. */
export const stayTypeOf = (text: string): Accommodation['type'] => {
    const t = text.toLowerCase();
    if (/airbnb/.test(t)) return 'Airbnb';
    if (/hostel/.test(t)) return 'Hostel';
    if (/resort/.test(t)) return 'Resort';
    if (/villa/.test(t)) return 'Villa';
    if (/apartment|flat|aparthotel|residence/.test(t)) return 'Apartment';
    if (/camp/.test(t)) return 'Campground';
    return 'Hotel';
};

/* ------------------------------------------------------------------ text fallback */

const MONTHS: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
    january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
    // WG-09: French, German, Spanish, Dutch and Italian month names (as confirmations in those languages write them).
    janvier: 1, février: 2, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, août: 8, aout: 8, septembre: 9, octobre: 10, novembre: 11, décembre: 12, decembre: 12,
    januar: 1, februar: 2, märz: 3, maerz: 3, juni: 6, juli: 7, oktober: 10, dezember: 12,
    enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
    januari: 1, februari: 2, maart: 3, mei: 5, augustus: 8,
    gennaio: 1, febbraio: 2, aprile: 4, maggio: 5, giugno: 6, luglio: 7, settembre: 9, ottobre: 10, dicembre: 12,
};
const MONTH_RE = `(${Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|')})\\.?(?![a-zà-ÿ])`;
const DATE_RES: { re: RegExp; read: (m: RegExpMatchArray) => [number | null, number, number] }[] = [
    { re: /\b(\d{4})-(\d{2})-(\d{2})\b/g, read: m => [+m[1], +m[2], +m[3]] },
    // "3 March 2026", "14. April 2026" (German), "15 de mayo de 2026" (Spanish).
    { re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th|\\.)?\\s+(?:de\\s+)?${MONTH_RE}(?:\\s+de)?(?:\\s+|,\\s*)?(\\d{4})?`, 'gi'), read: m => [m[3] ? +m[3] : null, MONTHS[m[2].toLowerCase().replace('.', '')], +m[1]] },
    { re: new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,?\\s+(\\d{4}))?`, 'gi'), read: m => [m[3] ? +m[3] : null, MONTHS[m[1].toLowerCase().replace('.', '')], +m[2]] },
    { re: /\b(\d{1,2})(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(\d{2})?\b/gi, read: m => [m[3] ? 2000 + +m[3] : null, MONTHS[m[2].toLowerCase()], +m[1]] },
    { re: /\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/g, read: m => (+m[2] > 12 ? [+m[3], +m[1], +m[2]] : [+m[3], +m[2], +m[1]]) },
];

const pad = (n: number) => String(n).padStart(2, '0');

/** The dates in a piece of text, in order, as yyyy-mm-dd. A date without a year takes the next one on or after `ref`. */
export const findDates = (text: string, ref: string): { date: string; index: number }[] => {
    const found: { date: string; index: number; end: number }[] = [];
    const refYear = +ref.slice(0, 4);
    for (const { re, read } of DATE_RES) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(text))) {
            const [y0, mo, d] = read(m);
            if (!mo || mo > 12 || d < 1 || d > 31) continue;
            let y = y0 ?? refYear;
            let iso = `${y}-${pad(mo)}-${pad(d)}`;
            if (y0 == null && iso < ref.slice(0, 10)) { y += 1; iso = `${y}-${pad(mo)}-${pad(d)}`; }
            const index = m.index, end = m.index + m[0].length;
            if (found.some(f => index < f.end && end > f.index)) continue;
            found.push({ date: iso, index, end });
        }
    }
    return found.sort((a, b) => a.index - b.index).map(({ date, index }) => ({ date, index }));
};

/** The clock times in a piece of text, in order, as HH:mm (12-hour times are converted). */
export const findTimes = (text: string): { time: string; index: number }[] => {
    const out: { time: string; index: number }[] = [];
    const re = /\b([01]?\d|2[0-3])[:h.]([0-5]\d)\s*(am|pm|a\.m\.|p\.m\.)?(?![\d])/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
        if (m[0].includes('.') && !m[3] && !/[:h]/.test(m[0])) continue; // "3.50" is more likely a price than a time
        let h = +m[1];
        const ampm = (m[3] || '').toLowerCase().replace(/\./g, '');
        if (ampm === 'pm' && h < 12) h += 12;
        if (ampm === 'am' && h === 12) h = 0;
        out.push({ time: `${pad(h)}:${m[2]}`, index: m.index });
    }
    return out;
};

/** The booking reference near a label like "Booking reference", "Confirmation number" or "PNR". */
export const findReference = (text: string): string | undefined => {
    const re = /\b(?:booking|confirmation|reservation|record locator|pnr|itinerary)\s*(?:reference|code|number|no\.?|ref\.?|#)?\s*(?:is|:|#)?\s*:?\s*([A-Za-z0-9-]{5,12})\b/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
        const code = m[1];
        // The code is written in capitals or digits ("reservation is confirmed" is a sentence, not a code)...
        if (code !== code.toUpperCase() || /^(CONFIRMED|CONFIRMATION|RESERVED|BOOKED|NUMBER|DETAILS|REFERENCE)$/.test(code)) continue;
        // ...and has letters or is long: "12345" next to "booking" is more often a count or a price.
        if (/[A-Z]/.test(code) || code.replace(/-/g, '').length >= 7) return code;
    }
    return undefined;
};

/**
 * Words that look like airport codes in capitals but are ordinary English or itinerary abbreviations (and very
 * common in emails). The airport table knows every IATA code, including small fields such as DEP and ARR.
 */
const NOT_AIRPORTS = new Set(['DEP', 'ARR', 'STD', 'STA', 'TBA', 'TBC', 'PAX', 'HRS', 'MIN', 'ADT', 'CHD', 'INF', 'NON', 'TKT', 'BKG', 'CLS', 'OPR', 'TTL', 'ECO', 'THE', 'AND', 'FOR', 'YOU', 'ARE', 'NOT', 'ALL', 'ANY', 'CAN', 'HAS', 'HER', 'HIS', 'ONE', 'OUR', 'OUT', 'NEW', 'NOW', 'WAY', 'WHO', 'GET', 'SEE', 'USD', 'EUR', 'GBP', 'CHF', 'PNR', 'REF', 'VAT', 'TAX', 'FEE', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC', 'FLT', 'ETA', 'ETD', 'UTC', 'GMT', 'PDF', 'APP', 'FAQ', 'SMS', 'ATM', 'VIA', 'BAG', 'ROW', 'SEAT']);

const isAirportCode = (code: string, bracketed: boolean): boolean =>
    /^[A-Z]{3}$/.test(code) && !NOT_AIRPORTS.has(code) && (bracketed || code in AIRPORT_CODES);

const AIRPORT_PAIR = /\(?\b([A-Z]{3})\b\)?\s*(?:-|–|—|→|->|>|to|✈)\s*(?:[A-Za-zÀ-ÿ .'-]{0,40})?\(?\b([A-Z]{3})\b\)?/g;
const BRACKETED = /\(([A-Z]{3})\)/g;
const FLIGHT_NO = /\b(?:flight\s*(?:no\.?|number|#)?\s*:?\s*)?([A-Z][A-Z0-9]|[0-9][A-Z]|[A-Z]{3})\s?(\d{1,4})\b/g;
/** Three-letter airline designators that appear in confirmations, with the two-letter code the rest of the app uses. */
const ICAO_TO_IATA: Record<string, string> = {
    EZY: 'U2', BAW: 'BA', RYR: 'FR', DLH: 'LH', KLM: 'KL', AFR: 'AF', UAE: 'EK', SWR: 'LX', BEL: 'SN', TAP: 'TP', VLG: 'VY', WZZ: 'W6',
    EWG: 'EW', SAS: 'SK', AUA: 'OS', IBE: 'IB', THY: 'TK', FIN: 'AY', NAX: 'DY', QTR: 'QR', ETD: 'EY', AAL: 'AA', DAL: 'DL', UAL: 'UA',
    ACA: 'AC', JBU: 'B6', SWA: 'WN', VIR: 'VS', TVF: 'TO', EIN: 'EI', LOT: 'LO', ITY: 'AZ', AEE: 'A3', ELY: 'LY', MSR: 'MS', RAM: 'AT',
};

/** Airport codes in a piece of text in the order they appear: bracketed ones, or capitals that are a known airport. */
const airportCodesIn = (text: string): string[] => {
    const out: string[] = [];
    for (const m of text.matchAll(/\(?\b([A-Z]{3})\b\)?/g)) {
        const bracketed = m[0].startsWith('(') && m[0].endsWith(')');
        if (isAirportCode(m[1], bracketed)) out.push(m[1]);
    }
    return out;
};

const MONTH_ABBR = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)';
/** Times written as four digits ("0830", as in ticket receipts), found once the flight number and dates are taken out of the line. */
const bareTimes = (line: string, flight: string): string[] => {
    const cleaned = line
        .replace(flight, ' ')
        .replace(new RegExp(`\\b\\d{1,2}\\s?${MONTH_ABBR}\\w*\\s?\\d{0,4}\\b`, 'gi'), ' ')
        .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
        .replace(/\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/g, ' ');
    return Array.from(cleaned.matchAll(/(?<![\d:./-])([01]\d|2[0-3])([0-5]\d)(?![\d:])/g)).map(m => `${m[1]}:${m[2]}`);
};

/** True for a line that begins a flight segment: a flight number with two airport codes beside it. */
const startsSegment = (line: string): boolean => {
    FLIGHT_NO.lastIndex = 0;
    const flight = FLIGHT_NO.exec(line);
    FLIGHT_NO.lastIndex = 0;
    if (!flight) return false;
    AIRPORT_PAIR.lastIndex = 0;
    const pair = AIRPORT_PAIR.test(line);
    AIRPORT_PAIR.lastIndex = 0;
    return pair || (line.match(BRACKETED) || []).length >= 2;
};

const TRAIN_WORDS = /\b(train|rail|eurostar|thalys|tgv|ice|sncf|sncb|nmbs|trenitalia|italo|renfe|ouigo|trainline|deutsche bahn|db bahn|oebb|öbb|sbb|amtrak|lner|avanti|national rail|intercity|frecciarossa)\b/i;
const OPERATORS: [RegExp, string][] = [
    [/eurostar/i, 'Eurostar'], [/thalys/i, 'Thalys'], [/\bsncf\b|\btgv\b|ouigo/i, 'SNCF'], [/\bsncb\b|nmbs/i, 'SNCB'], [/trenitalia|frecciarossa/i, 'Trenitalia'], [/italo/i, 'Italo'],
    [/renfe/i, 'Renfe'], [/deutsche bahn|db bahn|\bICE\b/i, 'Deutsche Bahn'], [/oebb|öbb/i, 'ÖBB'], [/\bsbb\b/i, 'SBB'], [/amtrak/i, 'Amtrak'], [/lner/i, 'LNER'], [/avanti/i, 'Avanti West Coast'],
];
const PLACE = "[A-ZÀ-Ý][A-Za-zÀ-ÿ.'’ -]{1,34}?";
const TRAIN_ROUTE = new RegExp(`(${PLACE})\\s*(?:→|->|➔|➝|–|—|\\sto\\s)\\s*(${PLACE})(?=\\s*(?:$|\\d|,|\\(|\\|))`, 'u');

/** Train legs in plain text: two station names joined by an arrow or "to", with a date and times nearby. Needs a rail word somewhere in the text. */
export const textTrains = (text: string, ref: string): ParsedTransport[] => {
    if (!TRAIN_WORDS.test(text)) return [];
    const lines = text.replace(/\r/g, '').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const reference = findReference(text);
    const operator = OPERATORS.find(([re]) => re.test(text))?.[1] || '';
    const out: ParsedTransport[] = [];
    const seen = new Set<string>();
    lines.forEach((line, i) => {
        const m = TRAIN_ROUTE.exec(line);
        if (!m) return;
        const from = m[1].trim().replace(/[-–\s]+$/, ''), to = m[2].trim();
        if (/^[A-Z]{3}$/.test(from) && /^[A-Z]{3}$/.test(to)) return;
        if (/\b(?:check|depart|arriv|return|outbound|inbound|from|to)\b$/i.test(from) || /^(?:the|a|an|your)\b/i.test(from)) return;
        const block = lines.slice(Math.max(0, i - 2), Math.min(lines.length, i + 4)).join('\n');
        let dates = findDates(block, ref);
        if (!dates.length) { const above = findDates(lines.slice(0, i + 1).join('\n'), ref); dates = above.slice(-1); }
        if (!dates.length) return;
        const times = findTimes(block).map(t => t.time);
        const depDate = dates[0].date;
        const number = block.match(/\b(?:train|service|no\.?|#)\s*:?\s*([A-Z]{0,3}\s?\d{2,5})\b/i)?.[1]?.trim() || '';
        const key = `${from}|${to}|${depDate}|${times[0] || ''}`;
        if (seen.has(key)) return;
        seen.add(key);
        let arrDate = depDate;
        if (times[0] && times[1] && times[1] < times[0]) { const d = new Date(`${depDate}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); arrDate = toIsoDay(d); }
        out.push({
            mode: 'Train', provider: operator || 'Train', identifier: number, confirmationCode: reference || '',
            origin: from, destination: to, departureDate: depDate, departureTime: times[0] || '', arrivalDate: arrDate, arrivalTime: times[1] || '',
        });
    });
    if (out.length) return out;
    // A ticket PDF often writes each station on its own line with its time ("Made-up Central 08:52"), with the
    // train number and the date above (WG-09).
    const STOP = new RegExp(`^(${PLACE})\\s+([01]?\\d|2[0-3])[:h.]([0-5]\\d)$`, 'u');
    for (let i = 0; i + 1 < lines.length; i++) {
        const a = STOP.exec(lines[i]), b = STOP.exec(lines[i + 1]);
        if (!a || !b) continue;
        const from = a[1].trim(), to = b[1].trim();
        if (/\b(?:depart|arriv|check|coach|seat|platform)\b/i.test(from + ' ' + to)) continue;
        const above = lines.slice(Math.max(0, i - 6), i + 2).join('\n');
        const dates = findDates(above, ref);
        if (!dates.length) continue;
        const depDate = dates[dates.length - 1].date;
        const depTime = `${a[2].padStart(2, '0')}:${a[3]}`, arrTime = `${b[2].padStart(2, '0')}:${b[3]}`;
        let arrDate = depDate;
        if (arrTime < depTime) { const d = new Date(`${depDate}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); arrDate = toIsoDay(d); }
        out.push({
            mode: 'Train', provider: operator || lines.slice(0, 4).find(l => TRAIN_WORDS.test(l) && l.split(' ').length <= 4 && !/\d/.test(l)) || 'Train',
            identifier: above.match(/\btrain\s*(?:no\.?|number|#)?\s*:?\s*([A-Z]{0,3}\s?\d{2,5})\b/i)?.[1]?.trim() || '', confirmationCode: reference || '',
            origin: from, destination: to, departureDate: depDate, departureTime: depTime, arrivalDate: arrDate, arrivalTime: arrTime,
        });
        i++;
    }
    return out;
};

/* ------------------------------------------------------------------ boarding-pass barcodes (IATA BCBP) */

/**
 * A boarding pass barcode's text (IATA Resolution 792, "BCBP"), as a QR/Aztec/PDF417 reader or a Wallet pass gives
 * it: one leg per flight with the booking code, airports, carrier, flight number and day of the year. The passenger
 * name is in the barcode too; it is not kept (WG-09). A day of the year takes the next one on or after `ref`.
 */
export const readBcbp = (raw: string, ref: string): ParsedTransport[] => {
    const m = /M([1-4])(.{20})([E ])/.exec(raw);
    if (!m) return [];
    const legs = +m[1];
    let at = m.index + m[0].length;
    const out: ParsedTransport[] = [];
    for (let n = 0; n < legs; n++) {
        const leg = raw.slice(at, at + 37);
        const f = /^(.{7})([A-Z]{3})([A-Z]{3})(.{3})(\d{4}[A-Z ])(\d{3})(.)(.{4})(.{5})(.)([0-9A-F]{2})$/.exec(leg);
        if (!f) break;
        const pnr = f[1].trim().toUpperCase(), carrier = f[4].trim().toUpperCase(), flight = String(+f[5].slice(0, 4)) + f[5].slice(4).trim();
        const julian = +f[6];
        if (julian < 1 || julian > 366) break;
        let year = +ref.slice(0, 4);
        const dateOf = (y: number) => { const d = new Date(Date.UTC(y, 0, 1)); d.setUTCDate(julian); return toIsoDay(d); };
        let date = dateOf(year);
        if (date < ref.slice(0, 10)) { year += 1; date = dateOf(year); }
        const seat = f[8].replace(/^0+/, '').trim();
        out.push({
            mode: 'Flight', provider: carrier, providerCode: carrier, identifier: `${carrier} ${flight}`, confirmationCode: pnr,
            origin: f[2], destination: f[3], departureDate: date, departureTime: '', arrivalDate: date, arrivalTime: '',
            seatNumber: /^\d{1,2}[A-K]$/.test(seat) ? seat : undefined, travelClass: undefined,
        });
        at += 37 + parseInt(f[11], 16);
        if (n === 0) { /* the first leg's variable part also holds the unique conditional fields; its size is already in f[11] */ }
    }
    return out;
};

/* ------------------------------------------------------------------ cancellations */

/** A cancellation email ("your flight has been cancelled", "a été annulée", "wurde storniert", ...), not a policy line. */
const CANCELLED = /\b(?:has been|have been|was|were|is now)\s+cancell?ed\b|\bcancell?ation confirm(?:ed|ation)\b|\b(?:a été|ont été)\s+annulée?s?\b|\bwurde\s+storniert\b|\bha sido cancelad[oa]\b|\bis geannuleerd\b|\bè stat[oa] cancellat[oa]\b/i;
export const isCancellation = (text: string, subject?: string): boolean => {
    if (subject && /^\s*(?:re:\s*|fwd?:\s*)*(?:cancel|annul|storn|cancelaci)/i.test(subject)) return true;
    const head = text.slice(0, 600);
    const m = CANCELLED.exec(head);
    return Boolean(m && !/\bif\b[^.\n]{0,40}$/i.test(head.slice(Math.max(0, m.index - 45), m.index)));
};

const FLIGHT_WORDS = /\b(flight|airlines?|airways|e-?ticket|boarding|itinerary|departure|arrival)\b/i;
const NOT_CARRIER = /^(NO|TO|AT|ON|IN|OF|OR|BY|UP|IS|IT|AM|PM|KG|CM|MM|ID|OK|VS|PO|ST|RD|ND|TH)$/;

/** The airports of a block of text: a pair joined by an arrow or "to", bracketed codes, or known codes in capitals. */
const routeIn = (block: string): { from: string; to: string } | null => {
    AIRPORT_PAIR.lastIndex = 0;
    let pm: RegExpExecArray | null;
    while ((pm = AIRPORT_PAIR.exec(block))) {
        const br = /\(/.test(pm[0]);
        if (isAirportCode(pm[1], br) && isAirportCode(pm[2], br) && pm[1] !== pm[2]) return { from: pm[1], to: pm[2] };
    }
    const codes = airportCodesIn(block).filter((c, i, all) => all.indexOf(c) === i);
    if (codes.length >= 2) return { from: codes[0], to: codes[1] };
    return null;
};

/**
 * Flight segments found in plain text. Each flight number is read together with the lines around it: the
 * ones that follow (the usual layout), then the ones before it (airports and times listed above a number, as
 * in a ticket PDF), then both. A segment needs two airports and a date; with a flight number and a date but no
 * airports it is still returned, with the airports empty, so the sheet can look them up or ask.
 */
export const textFlights = (text: string, ref: string): ParsedTransport[] => {
    const lines = text.replace(/\r/g, '').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const reference = findReference(text);
    const flightWords = FLIGHT_WORDS.test(text);
    type Hit = { line: number; code: string; digits: number | string; labelled: boolean; raw: string };
    const hits: Hit[] = [];
    lines.forEach((l, i) => {
        FLIGHT_NO.lastIndex = 0;
        let fm: RegExpExecArray | null;
        while ((fm = FLIGHT_NO.exec(l))) {
            const labelled = /flight/i.test(fm[0]);
            let code = fm[1];
            if (!labelled && !/[A-Z]/.test(code)) continue;
            if (!labelled && NOT_CARRIER.test(code)) continue;
            if (code.length === 3) {
                if (ICAO_TO_IATA[code]) code = ICAO_TO_IATA[code];
                else if (!labelled) continue;
            }
            hits.push({ line: i, code, digits: fm[2], labelled, raw: fm[0] });
        }
    });

    const out: ParsedTransport[] = [];
    const seen = new Set<string>();
    hits.forEach((h, k) => {
        const prev = k > 0 ? hits[k - 1].line : -1;
        const next = k + 1 < hits.length ? hits[k + 1].line : lines.length;
        const here = lines[h.line];
        // Forward: this line, one before it, and up to four after, stopping where the next segment starts.
        let fEnd = Math.min(lines.length, h.line + 5);
        for (let j = h.line + 1; j < fEnd; j++) if (startsSegment(lines[j])) { fEnd = j; break; }
        const windows = [
            { from: prev === h.line - 1 || (h.line > 0 && findTimes(lines[h.line - 1]).length > 0) ? h.line : Math.max(0, h.line - 1), to: fEnd },
            { from: Math.max(prev + 1, h.line - 6), to: Math.min(lines.length, h.line + 2) },
            { from: Math.max(prev + 1, h.line - 6), to: Math.min(next, h.line + 7) },
        ];
        const number = `${h.code} ${h.digits}`;
        let found: { route: { from: string; to: string } | null; blockLines: string[] } | null = null;
        let dateBlock: string[] | null = null;
        for (const w of windows) {
            const blockLines = lines.slice(w.from, w.to);
            const block = blockLines.join('\n');
            const hasDate = findDates(block, ref).length > 0;
            if (hasDate && !dateBlock) dateBlock = blockLines;
            const route = routeIn(block);
            if (route && hasDate) { found = { route, blockLines }; break; }
            if (route && !found) found = { route, blockLines };
        }
        // No date beside the segment: the nearest one above it, else the first in the text.
        const whole = found?.blockLines ?? dateBlock ?? lines.slice(Math.max(0, h.line - 1), fEnd);
        let dates = findDates(whole.join('\n'), ref);
        let datedFarAway = false;
        if (!dates.length) {
            const above = findDates(lines.slice(0, h.line + 1).join('\n'), ref);
            dates = above.length ? [above[above.length - 1]] : findDates(lines.join('\n'), ref).slice(0, 1);
            datedFarAway = true;
        }
        if (!dates.length) return;
        if (!found?.route && (datedFarAway || !(h.labelled || flightWords))) return;
        const blockLines = whole;
        const block = blockLines.join('\n');
        const times = findTimes(block).map(t => t.time);
        if (!times.length) times.push(...bareTimes(here, h.raw));
        const depDate = dates[0].date;
        const depTime = times[0] || '';
        const arrTime = times[1] || '';
        const arrLine = arrTime ? blockLines.find(l => findTimes(l).some(t => t.time === arrTime)) : undefined;
        const arrDates = arrLine ? findDates(arrLine, depDate).map(d => d.date).filter(d => d >= depDate) : [];
        let arrDate = arrDates.length ? arrDates[arrDates.length - 1] : depDate;
        if (arrDate === depDate && depTime && arrTime && arrTime < depTime) {
            const d = new Date(`${depDate}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); arrDate = toIsoDay(d);
        }
        const key = `${number}|${depDate}`;
        if (seen.has(key)) return;
        seen.add(key);
        out.push({
            mode: 'Flight', provider: h.code, providerCode: h.code, identifier: number, confirmationCode: reference || '',
            origin: found?.route?.from || '', destination: found?.route?.to || '', departureDate: depDate, departureTime: depTime, arrivalDate: arrDate, arrivalTime: arrTime,
            seatNumber: block.match(/\bseat\s*:?\s*(\d{1,2}[A-K])\b/i)?.[1]?.toUpperCase(),
            travelClass: cabinOf(block.match(/\b(first|business|premium economy|economy)\b/i)?.[1]),
        });
    });
    return out;
};

/** The part of a label's value: the text after "Check-in" up to the next label, on this line and the next one or two. */
const afterLabel = (text: string, label: RegExp, stop: RegExp): string | null => {
    const m = label.exec(text);
    if (!m) return null;
    const rest = text.slice(m.index + m[0].length);
    const lines = rest.split('\n');
    const taken: string[] = [];
    for (const [i, line] of lines.entries()) {
        if (i > 0 && stop.test(line)) break;
        taken.push(line);
        if (taken.length >= 3) break;
    }
    return taken.join('\n').slice(0, 140);
};

const IN_LABEL = /\b(?:check[\s-]?in|arriv(?:al|e|ing)(?:\s*date)?|from)\b\s*(?:date|time)?\s*:?/i;
const OUT_LABEL = /\b(?:check[\s-]?out|depart(?:ure|ing)?(?:\s*date)?|until|to)\b\s*(?:date|time)?\s*:?/i;
const STAY_LABELS = /\b(?:check[\s-]?(?:in|out)|arriv(?:al|e|ing)|depart(?:ure|ing)?)\b/i;

/** A name for the stay from the labels, the subject or a heading such as "Reservation confirmed - Cosy flat in Alfama". */
const stayName = (text: string, lines: string[], subject?: string): string => {
    const labelled = text.match(/\b(?:hotel|property|accommodation|stay at|apartment|listing)\s*(?:name)?\s*:\s*([^\n]{2,80})/i)?.[1]?.trim();
    if (labelled) return labelled;
    const hotelish = lines.find(l => l.length <= 80 && l.split(/\s+/).length >= 2 && /\b(hotel|resort|hostel|inn|suites|apartments?|aparthotel|lodge|guest ?house|b&b|motel|villa|residence|flat|house|cabin|studio|room)\b/i.test(l) && !STAY_LABELS.test(l) && !/\b(confirm|booking|reservation|thank|your|receipt|reference|number|confirmación|reserva|número|bestätigung|buchung)/i.test(l));
    if (hotelish) return hotelish;
    const heads = [subject, ...lines.slice(0, 8)].filter(Boolean).map(String);
    const dash = heads.map(l => { const m = l.match(/^(.*?\b(?:confirmed|booking|reservation)\b[^-–:|]*)[-–:|]\s*(.{3,70})$/i); return m && !/\b(?:at|in|for)\s/i.test(m[1]) ? m[2] : undefined; }).find(Boolean);
    if (dash) return dash.trim();
    const at = heads.map(l => l.match(/\b(?:reservation|booking|stay)\b[^\n]*?\b(?:at|in|for)\s+(.{3,60}?)(?:\s*[-–|]|$)/i)?.[1]).find(Boolean);
    if (at) return at.trim();
    const fromSubject = subject?.match(/(?:at|for|:)\s+(.{3,60}?)(?:\s+[-–|]|$)/)?.[1];
    return fromSubject?.trim() || 'Stay';
};

/** A stay found in plain text: check-in and check-out (or arrival and departure) dates, and a name. */
/** Check-in / check-out label pairs in other languages (WG-09), tried after English. */
const STAY_PAIRS: Array<[RegExp, RegExp]> = [
    [/\b(?:entrada|llegada)\s*:/i, /\bsalida\s*:/i],
    [/\barrivée\s*:/i, /\bdépart\s*:/i],
    [/\banreise\s*:/i, /\babreise\s*:/i],
    [/\baankomst\s*:/i, /\bvertrek\s*:/i],
    [/\barrivo\s*:/i, /\bpartenza\s*:/i],
];

export const textStay = (text: string, ref: string, subject?: string): ParsedStay | null => {
    const hasCheck = /check[\s-]?in/i.test(text) && /check[\s-]?out/i.test(text);
    const pair = hasCheck ? null : STAY_PAIRS.find(([a, b]) => a.test(text) && b.test(text)) || null;
    const lodging = /\b(hotel|resort|hostel|apartment|accommodation|room|nights?|guests?|reservation|stay|host)\b/i.test(text);
    if (!hasCheck && !pair && !lodging) return null;
    const inLabel = hasCheck ? /check[\s-]?in(?:\s*date)?\s*:?/i : pair ? pair[0] : /\barriv(?:al|e|ing)(?:\s*date)?\s*:?/i;
    const outLabel = hasCheck ? /check[\s-]?out(?:\s*date)?\s*:?/i : pair ? pair[1] : /\bdepart(?:ure|ing)?(?:\s*date)?\s*:?/i;
    const stop = hasCheck ? /check[\s-]?(?:in|out)/i : pair ? new RegExp(`${pair[0].source}|${pair[1].source}`, 'i') : /\b(?:arriv|depart)/i;
    const inV = afterLabel(text, inLabel, stop);
    const outV = afterLabel(text, outLabel, stop);
    if (!inV || !outV) return null;
    const inD = findDates(inV, ref)[0]?.date;
    const outD = findDates(outV, inD || ref)[0]?.date;
    if (!inD || !outD || outD <= inD) return null;
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    const address = text.match(/\baddress\s*:?\s*([^\n]{4,140})/i)?.[1]?.trim() || '';
    const name = stayName(text, lines, subject);
    return {
        name, address, type: stayTypeOf(name),
        checkInDate: inD, checkInTime: findTimes(inV)[0]?.time || '15:00',
        checkOutDate: outD, checkOutTime: findTimes(outV)[0]?.time || '11:00',
        confirmationCode: findReference(text) || text.match(/\bconfirmation\s*code\s*\n\s*([A-Z0-9]{6,14})\b/)?.[1],
    };
};

/* ------------------------------------------------------------------ entry point */

/** HTML to readable text: block elements become line breaks so a segment's fields stay together. */
export const htmlToText = (html: string): string => {
    const noScripts = html.replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    const broken = noScripts.replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d|\/table|\/td|\/th)[^>]*>/gi, m => (/td|th/i.test(m) ? ' \n' : '\n'));
    return decodeEntities(broken.replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(+n)))
        .split('\n').map(l => l.replace(/[ \t ]+/g, ' ').trim()).filter(Boolean).join('\n');
};

export const bookingKey = (b: ParsedBooking): string => {
    if (b.kind === 'transport') return `t|${b.transport.mode}|${b.transport.origin}|${b.transport.destination}|${b.transport.departureDate}|${b.transport.identifier.replace(/\s/g, '')}`;
    if (b.kind === 'stay') return `s|${b.stay.name.toLowerCase()}|${b.stay.checkInDate}`;
    return `a|${b.activity.title.toLowerCase()}|${b.activity.date}|${b.activity.time}`;
};

const sortDate = (b: ParsedBooking): string =>
    b.kind === 'transport' ? `${b.transport.departureDate}T${b.transport.departureTime || '00:00'}` : b.kind === 'stay' ? `${b.stay.checkInDate}T${b.stay.checkInTime}` : `${b.activity.date}T${b.activity.time || '00:00'}`;

/**
 * Everything bookable in a confirmation: pasted text, an HTML page or a raw `.eml`.
 * `today` (yyyy-mm-dd) places dates written without a year when the email has no Date header.
 */
export const parseBookings = (input: string, today = toIsoDay(new Date())): ParseResult => {
    // An Apple Wallet pass (pass.json from a .pkpass, WG-09).
    if (looksLikePass(input)) {
        const { bookings, cancelled } = readWalletPass(input, today, readBcbp);
        return { bookings, ...(cancelled ? { cancelled } : {}) };
    }
    const email = readEmail(input);
    const html = email.html;
    const ref = email.sentDate || today;
    const things = html ? [...jsonLdThings(html), ...microdataThings(html)] : [];
    const reservations = things.filter(t => /Reservation$/.test(typeOf(t)));
    let cancelled = reservations.filter(t => /Cancel/i.test(str(t.reservationStatus).split('/').pop() || '')).length;
    let bookings = reservations.map(fromSchema).filter((b): b is ParsedBooking => Boolean(b));

    if (bookings.length === 0 && cancelled === 0) {
        const text = [email.text, html ? htmlToText(html) : ''].filter(Boolean).join('\n');
        bookings = readBcbp(text, ref).map(transport => ({ kind: 'transport' as const, source: 'barcode' as const, transport }));
        if (bookings.length === 0) bookings = textFlights(text, ref).map(transport => ({ kind: 'transport' as const, source: 'text' as const, transport, incomplete: !transport.origin || !transport.destination || undefined }));
        if (bookings.length === 0) bookings = textTrains(text, ref).map(transport => ({ kind: 'transport' as const, source: 'text' as const, transport }));
        const stay = textStay(text, ref, email.subject);
        // Arrival and departure dates alone would also match a flight: they count as a stay only when no flight was found.
        if (stay && (bookings.length === 0 || /check[\s-]?in/i.test(text))) bookings.push({ kind: 'stay', source: 'text', stay });
        if (bookings.length && isCancellation(text, email.subject)) { cancelled = bookings.length; bookings = []; }
    }

    const seen = new Set<string>();
    const unique = bookings.filter(b => { const k = bookingKey(b); if (seen.has(k)) return false; seen.add(k); return true; });
    unique.sort((a, b) => sortDate(a).localeCompare(sortDate(b)));
    return { bookings: unique, subject: email.subject, ...(cancelled ? { cancelled } : {}) };
};
