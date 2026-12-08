// WG-09: the booking corpus measured. Each case must be read exactly (the expected bookings, no more, nothing from a
// cancellation). The table of results is printed so the measurement can be recorded.
import { describe, expect, it } from 'vitest';
import { parseBookings, type ParsedBooking } from '../../utils/bookingParser';
import { CORPUS, type Expected } from '../fixtures/bookings/corpus';

const TODAY = '2026-01-15';
const fieldsOf = (b: ParsedBooking): Record<string, string | undefined> => {
    if (b.kind === 'transport') { const t = b.transport; return { kind: 'transport', mode: t.mode, identifier: (t.identifier || '').replace(/\s/g, ''), origin: t.origin, destination: t.destination, departureDate: t.departureDate, departureTime: t.departureTime, confirmationCode: t.confirmationCode }; }
    if (b.kind === 'stay') { const s = b.stay; return { kind: 'stay', name: s.name, checkInDate: s.checkInDate, checkOutDate: s.checkOutDate, confirmationCode: s.confirmationCode }; }
    const a = b.activity; return { kind: 'activity', title: a.title, date: a.date, time: a.time };
};
const matches = (got: Record<string, string | undefined>, want: Expected) => Object.entries(want).every(([k, v]) => got[k] === v);

export const measure = () => CORPUS.map(c => {
    const r = parseBookings(c.input, TODAY);
    const got = r.bookings.map(fieldsOf);
    const found = c.expect.filter(w => got.some(g => matches(g, w))).length;
    const extra = got.filter(g => !c.expect.some(w => matches(g, w))).length;
    const cancelledOk = (r.cancelled || 0) === (c.cancelled || 0);
    return { id: c.id, format: c.format, lang: c.lang, expected: c.expect.length, found, extra, cancelledOk, ok: found === c.expect.length && extra === 0 && cancelledOk, got };
});

describe('booking corpus (WG-09)', () => {
    const rows = measure();
    it('prints the measurement', () => {
        console.log(rows.map(r => `${r.ok ? 'ok  ' : 'MISS'} ${r.id.padEnd(22)} ${r.format.padEnd(8)} ${r.lang.padEnd(2)} found ${r.found}/${r.expected} extra ${r.extra}${r.cancelledOk ? '' : ' cancelled-count wrong'}`).join('\n'));
        console.log(`corpus: ${rows.filter(r => r.ok).length}/${rows.length} cases exact; ${rows.reduce((s, r) => s + r.found, 0)}/${rows.reduce((s, r) => s + r.expected, 0)} bookings found; ${rows.reduce((s, r) => s + r.extra, 0)} extra`);
    });
    for (const r of rows) it(`reads ${r.id}`, () => { expect(r, JSON.stringify(r.got)).toMatchObject({ ok: true }); });
});
