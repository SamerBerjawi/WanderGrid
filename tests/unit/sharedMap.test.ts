import { describe, expect, it } from 'vitest';
import { buildMapModel } from '../../components/new/map/mapModel';
import {
    buildShareableMapSnapshot,
    sharedMapTokenFrom,
    snapshotToReadOnlyModel,
} from '../../utils/sharedMap';
import type { Trip } from '../../types';

const trips: Trip[] = [
    {
        id: 'priv-trip-1',
        name: 'Confidential Work Trip',
        kind: 'trip',
        status: 'Past',
        location: 'Brussels',
        startDate: '2026-04-01',
        endDate: '2026-04-03',
        participants: ['user-1'],
        notes: 'Door pin 9999',
        transports: [
            {
                id: 'tr-priv-1',
                itineraryId: 'it-priv-1',
                type: 'One-Way',
                mode: 'Flight',
                provider: 'Brussels Airlines',
                identifier: 'SN3815',
                confirmationCode: 'XYZ123',
                origin: 'BRU',
                destination: 'LIS',
                originLat: 50.9012,
                originLng: 4.4844,
                destLat: 38.7742,
                destLng: -9.1342,
                departureDate: '2026-04-01',
                departureTime: '09:00',
                arrivalDate: '2026-04-01',
                arrivalTime: '11:45',
                distance: 1700,
                track: [[4.4844, 50.9012], [-9.1342, 38.7742]],
            },
        ],
    },
];

describe('sharedMap frontend helpers (STORY-04)', () => {
    it('extracts valid public share tokens from /m/:token paths and rejects invalid paths', () => {
        const token = 'A'.repeat(32);
        expect(sharedMapTokenFrom(`/m/${token}`)).toBe(token);
        expect(sharedMapTokenFrom(`/m/${token}/`)).toBe(token);
        expect(sharedMapTokenFrom('/m/too-short')).toBeNull();
        expect(sharedMapTokenFrom(`/s/${token}`)).toBeNull();
        expect(sharedMapTokenFrom('/map')).toBeNull();
    });

    it('builds a redacted read-only snapshot free of trip IDs, confirmation codes, dates, and precise coords', () => {
        const model = buildMapModel(trips, { mode: 'all', groupAirports: false, today: '2026-06-15' });
        const snap = buildShareableMapSnapshot(model, {
            title: '2026 Highlights',
            mode: 'flights',
            countries: ['be', 'PT'],
            redactPrecise: true,
        });

        expect(snap.redactPrecise).toBe(true);
        expect(snap.countries).toEqual(['BE', 'PT']);
        expect(snap.routes).toHaveLength(1);
        expect(snap.routes[0].from).toEqual([4.5, 50.9]);
        expect(snap.routes[0].origin).toBeUndefined();
        expect(JSON.stringify(snap)).not.toContain('XYZ123');
        expect(JSON.stringify(snap)).not.toContain('priv-trip-1');
        expect(JSON.stringify(snap)).not.toContain('Door pin 9999');

        const roModel = snapshotToReadOnlyModel(snap);
        expect(roModel.routes).toHaveLength(1);
        expect(roModel.totals.distanceKm).toBe(1700);
    });
});
