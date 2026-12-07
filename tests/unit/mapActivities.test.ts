import { describe, expect, it } from 'vitest';
import { encodePolyline } from '../../utils/activityTrack';
import { activityOverlayBucket, buildActivitiesGeoJSON, filterActivitiesForMap } from '../../utils/mapActivities';
import type { SportActivityMapItem } from '../../types';

describe('mapActivities (INT-05)', () => {
    const sample: SportActivityMapItem[] = [
        {
            id: 'a-hike',
            sport: 'Hike',
            name: 'Dolomites Ridge',
            startTime: '2025-08-14T08:00:00Z',
            distanceM: 12400,
            movingTimeS: 14500,
            elevationGainM: 820,
            hasTrack: true,
            cellCount: 4,
            mapTrack: encodePolyline([[46.54, 11.83], [46.55, 11.85], [46.56, 11.86]]),
        },
        {
            id: 'a-ride',
            sport: 'Ride',
            name: 'Morning Gravel',
            startTime: '2026-03-02T07:30:00Z',
            distanceM: 42000,
            hasTrack: false,
            cellCount: 0,
            bbox: [2.2, 48.8, 2.4, 48.9],
        },
        {
            id: 'a-notrack',
            sport: 'Run',
            name: 'Treadmill Run',
            startTime: '2025-11-01T18:00:00Z',
            distanceM: 5000,
            hasTrack: false,
            cellCount: 0,
        },
    ];

    it('maps sports into buckets and filters cleanly by sport and date bounds', () => {
        expect(activityOverlayBucket('TrailRun')).toBe('run');
        expect(activityOverlayBucket('GravelRide')).toBe('bike');
        expect(activityOverlayBucket('Hike')).toBe('hike');

        const hikesOnly = filterActivitiesForMap(sample, { sports: ['hike'] });
        expect(hikesOnly.map(a => a.id)).toEqual(['a-hike']);

        const y2025 = filterActivitiesForMap(sample, { year: '2025' });
        expect(y2025.map(a => a.id)).toEqual(['a-hike', 'a-notrack']);

        const before2026 = filterActivitiesForMap(sample, { cutoffDate: '2025-12-31' });
        expect(before2026.map(a => a.id)).toEqual(['a-hike', 'a-notrack']);
    });

    it('generates point centroids and local tracks only when spatial geometry exists', () => {
        const geo = buildActivitiesGeoJSON(sample);
        expect(geo.lines.features).toHaveLength(1);
        expect(geo.lines.features[0].properties?.id).toBe('a-hike');

        // a-hike (track midpoint) + a-ride (bbox center); a-notrack has no coords so omitted
        expect(geo.points.features).toHaveLength(2);
        expect(geo.points.features.map(f => f.properties?.id)).toEqual(['a-hike', 'a-ride']);
    });
});
