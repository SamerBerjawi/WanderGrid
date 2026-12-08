import type { Transport, Trip } from '../types';
import { isMyRecord, isMyTrip, type ScopeUser } from './scope';

/**
 * Passenger scope and ownership rules for segments (FLT-12).
 * - Explicit `flight.passengers` array is authoritative (including `[]`, which means no assigned travelers).
 * - Absent `flight.passengers` (`undefined`) inherits eligible non-payer-only travelers on its trip,
 *   or `[flight.ownerId]` for an independent flight if known.
 * - Moving a flight between trips or independent logs must preserve any explicit `passengers` list.
 */

export function resolveSegmentPassengers(
    flight: Pick<Transport, 'passengers'> & { ownerId?: string },
    trip?: Pick<Trip, 'id' | 'participants' | 'companions'> | null
): string[] {
    if (Array.isArray(flight.passengers)) {
        return flight.passengers.map(p => String(p || '').trim()).filter(Boolean);
    }
    if (trip && trip.id !== 'unassigned' && !trip.id.startsWith('unassigned')) {
        const companionIds = (trip.companions || []).filter(c => !c.isPayerOnly).map(c => c.id);
        return Array.from(new Set([...(trip.participants || []), ...companionIds].map(x => String(x || '').trim()).filter(Boolean)));
    }
    if (flight.ownerId) return [flight.ownerId];
    return [];
}

/**
 * Determines whether a flight record belongs to `user` in "Mine" scope.
 * Checks explicit `flight.passengers` first (if defined as a non-empty array), otherwise falls back
 * to `isMyRecord` (independent flights) or `isMyTrip` (assigned trip flights).
 */
export function isMyFlight(
    record: { flight: Transport & { ownerId?: string }; trip: Trip },
    user: ScopeUser | null | undefined
): boolean {
    if (!user) return false;
    const keys = new Set([user.id, user.email].filter(Boolean).map(v => String(v).trim().toLowerCase()));
    const { flight, trip } = record;
    const independent = !trip || trip.id === 'unassigned' || trip.id.startsWith('unassigned');

    if (Array.isArray(flight.passengers)) {
        if (flight.passengers.length > 0) {
            return flight.passengers.some(p => keys.has(String(p || '').trim().toLowerCase()));
        }
        // Explicit empty `passengers: []` falls back to owner on independent flights, or false on trip legs
        return independent ? isMyRecord(flight, user) : false;
    }

    return independent ? isMyRecord(flight, user) : isMyTrip(trip, user);
}

/**
 * True when two segments share at least one passenger (or both have unspecified passengers).
 */
export function hasPassengerOverlap(
    a: { flight: Transport; trip?: Trip | null },
    b: { flight: Transport; trip?: Trip | null }
): boolean {
    const pa = resolveSegmentPassengers(a.flight, a.trip).map(x => x.toLowerCase());
    const pb = resolveSegmentPassengers(b.flight, b.trip).map(x => x.toLowerCase());
    if (pa.length === 0 || pb.length === 0) return pa.length === 0 && pb.length === 0;
    const setA = new Set(pa);
    return pb.some(id => setA.has(id));
}
