// Apple Wallet passes (.pkpass, WG-09): a zip whose pass.json describes a boarding pass or an event ticket. Pure: the
// pass's own fields become a booking; a boarding pass's barcode (IATA BCBP) is read first because it names the flight
// exactly. Passenger names in the pass are not kept. https://developer.apple.com/documentation/walletpasses/pass
import type { ParsedBooking, ParsedTransport } from './bookingParser';
import type { TransportMode } from '../types';

type Field = { key?: string; label?: string; value?: unknown };
type Pass = {
    formatVersion?: number; passTypeIdentifier?: string; organizationName?: string; description?: string; relevantDate?: string; expirationDate?: string;
    voided?: boolean; barcode?: { message?: string }; barcodes?: Array<{ message?: string }>;
    boardingPass?: { transitType?: string } & Sections; eventTicket?: Sections;
};
type Sections = { headerFields?: Field[]; primaryFields?: Field[]; secondaryFields?: Field[]; auxiliaryFields?: Field[]; backFields?: Field[] };

/** True for the text of a pass.json. */
export const looksLikePass = (text: string): boolean => /^\s*\{/.test(text) && /"passTypeIdentifier"/.test(text) && /"formatVersion"/.test(text);

const fieldsOf = (s: Sections | undefined): Field[] => (s ? [...(s.headerFields || []), ...(s.primaryFields || []), ...(s.secondaryFields || []), ...(s.auxiliaryFields || []), ...(s.backFields || [])] : []);
const find = (fields: Field[], re: RegExp): string => {
    const f = fields.find(x => re.test(`${x.key || ''} ${x.label || ''}`));
    return f && f.value !== undefined && f.value !== null ? String(f.value).trim() : '';
};
/** "2026-03-03T06:05:00+01:00" → date and local time as written. */
const splitDate = (iso?: string): { date: string; time: string } => {
    const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/.exec(iso || '');
    return m ? { date: m[1], time: m[2] || '' } : { date: '', time: '' };
};
const MODE: Record<string, TransportMode> = { PKTransitTypeAir: 'Flight', PKTransitTypeTrain: 'Train', PKTransitTypeBus: 'Bus', PKTransitTypeBoat: 'Ferry' };

/**
 * The bookings in a pass.json, or [] when it is not a boarding pass or event ticket (store cards and coupons are not
 * bookings). `readBcbp` comes from the booking parser (passed in to keep this module free of a cycle).
 */
export function readWalletPass(json: string, ref: string, readBcbp: (raw: string, ref: string) => ParsedTransport[]): { bookings: ParsedBooking[]; cancelled: number } {
    let pass: Pass;
    try { pass = JSON.parse(json); } catch { return { bookings: [], cancelled: 0 }; }
    if (!pass || typeof pass !== 'object') return { bookings: [], cancelled: 0 };
    const when = splitDate(pass.relevantDate);
    const message = pass.barcodes?.find(b => b?.message)?.message || pass.barcode?.message || '';
    let bookings: ParsedBooking[] = [];
    if (pass.boardingPass) {
        const mode = MODE[pass.boardingPass.transitType || ''] || 'Bus';
        const fields = fieldsOf(pass.boardingPass);
        const fromBarcode = mode === 'Flight' && message ? readBcbp(message, when.date || ref) : [];
        if (fromBarcode.length) {
            bookings = fromBarcode.map(t => ({ kind: 'transport', source: 'wallet', transport: { ...t, departureTime: t.departureTime || (t.departureDate === when.date ? when.time : ''), provider: pass.organizationName || t.provider } }));
        } else {
            const origin = find(fields, /\b(origin|from|depart(?!ure ?time)|departure station|boarding)\b/i);
            const destination = find(fields, /\b(destination|to|arriv(?!al ?time))\b/i);
            const identifier = find(fields, /\b(flight|train|service|bus|vessel|trip)\b/i);
            if (origin && destination && when.date) {
                bookings = [{
                    kind: 'transport', source: 'wallet',
                    transport: {
                        mode, provider: pass.organizationName || '', identifier, confirmationCode: find(fields, /\b(confirmation|booking|pnr|reference)\b/i).toUpperCase(),
                        origin, destination, departureDate: when.date, departureTime: when.time, arrivalDate: when.date, arrivalTime: '',
                        seatNumber: find(fields, /\bseat\b/i) || undefined,
                    },
                }];
            }
        }
    } else if (pass.eventTicket && when.date) {
        const fields = fieldsOf(pass.eventTicket);
        const title = find(pass.eventTicket.primaryFields || [], /./) || pass.description || pass.organizationName || '';
        if (title) {
            bookings = [{
                kind: 'activity', source: 'wallet',
                activity: { title, date: when.date, time: when.time, type: 'Entertainment', location: find(fields, /\b(venue|location|place)\b/i) || undefined },
            }];
        }
    }
    if (pass.voided) return { bookings: [], cancelled: bookings.length };
    return { bookings, cancelled: 0 };
}
