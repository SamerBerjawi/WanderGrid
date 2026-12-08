import type { Transport } from '../types';
import { compareDepartureMs, getFlightDepartureUtcMs } from './flightTime';
import { formatMinutes, journeyMinutes, placeCode, type JourneyRecord } from './journeysModel';
import { DEFAULT_FEED_OPTIONS, feedContext } from './icsContext';
import { transportEvent as emitTransport, wrapCalendar } from '../backend_files/icsFeed.mjs';

/**
 * Taking flights out of the app (`SHARE-01`):
 * - iCalendar export (.ics)
 * - Plain-text itinerary summaries redacted by default (omitting confirmation PNR & private seat)
 *   with explicit `includePrivate: true` opt-in when sharing privately with co-travelers.
 */

export const transportEvent = ({ flight: t, trip }: JourneyRecord, now = new Date()): string | null =>
    emitTransport(t, trip, { ...DEFAULT_FEED_OPTIONS, reminders: true, remindFlight: 180, cost: false }, feedContext({ now: now.getTime() }));

export const flightsToIcs = (records: JourneyRecord[], now = new Date()): string =>
    wrapCalendar(records.map(r => transportEvent(r, now)).filter((e): e is string => !!e), 'Flights', { refresh: false });

const details = (t: Transport, includePrivate: boolean): string[] => [
    includePrivate && t.confirmationCode ? `Confirmation: ${t.confirmationCode}` : '',
    includePrivate && t.seatNumber ? `Seat: ${t.seatNumber}${t.seatType ? ` (${t.seatType.toLowerCase()})` : ''}` : '',
    t.travelClass ? `Class: ${t.travelClass}` : '',
    t.departureTerminal || t.departureGate ? `Departure: ${[t.departureTerminal && `Terminal ${t.departureTerminal}`, t.departureGate && `Gate ${t.departureGate}`].filter(Boolean).join(', ')}` : '',
    t.arrivalTerminal || t.arrivalGate ? `Arrival: ${[t.arrivalTerminal && `Terminal ${t.arrivalTerminal}`, t.arrivalGate && `Gate ${t.arrivalGate}`].filter(Boolean).join(', ')}` : '',
    t.vehicleModel ? `Aircraft: ${t.vehicleModel}${includePrivate && t.tailNumber ? ` (${t.tailNumber})` : ''}` : '',
].filter(Boolean);

const when = (t: Transport) => `${t.departureDate} ${t.departureTime || ''}`.trim();

/**
 * Plain-text itinerary sorted by departure. Redacts PNR, seat, and private identifiers by default
 * (`includePrivate: false`) for safe sharing; pass `{ includePrivate: true }` for explicit private copy.
 */
export const flightsToText = (records: JourneyRecord[], opts: { includePrivate?: boolean } = {}): string => {
    const includePrivate = Boolean(opts.includePrivate);
    const sorted = [...records].sort((a, b) => compareDepartureMs(getFlightDepartureUtcMs(a.flight), getFlightDepartureUtcMs(b.flight), true));
    return sorted.map(({ flight: t }) => {
        const head = `${t.identifier ? `${t.identifier}  ` : ''}${placeCode(t.origin, t.mode)} → ${placeCode(t.destination, t.mode)}  ${when(t)}${t.arrivalTime ? ` → ${t.arrivalTime}` : ''}${journeyMinutes(t) ? `  (${formatMinutes(journeyMinutes(t))})` : ''}`;
        return [head, ...details(t, includePrivate).map(d => `  ${d}`)].join('\n');
    }).join('\n\n');
};
