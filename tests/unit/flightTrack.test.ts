import { describe, expect, it } from 'vitest';
import { parseManualTrackFile, validateAndSegmentTrack } from '../../utils/flightTrack';

describe('validateAndSegmentTrack (DATA-07)', () => {
    const ams: [number, number] = [4.7639, 52.3086];
    const lhr: [number, number] = [-0.4543, 51.4700];

    it('drops invalid coordinates, sorts chronologically, filters implausible supersonic jumps, and segments transponder gaps', () => {
        const t0 = Date.parse('2026-12-08T09:00:00Z');
        const points = validateAndSegmentTrack([
            { lat: 52.31, lng: 4.76, timestampMs: t0 },
            { lat: 0, lng: 0, timestampMs: t0 + 30_000 }, // invalid 0,0
            { lat: 95, lng: 10, timestampMs: t0 + 40_000 }, // out of bounds
            { lat: 52.10, lng: 3.10, timestampMs: t0 + 15 * 60_000 }, // normal point (gap > 10m from t0 -> new segment)
            { lat: -33.94, lng: 151.17, timestampMs: t0 + 16 * 60_000 }, // implausible 1-min jump to Sydney
            { lat: 51.80, lng: 1.50, timestampMs: t0 + 25 * 60_000 }, // valid point
            { lat: 51.47, lng: -0.45, timestampMs: t0 + 35 * 60_000 },
        ], ams, lhr);

        expect(points.droppedCount).toBeGreaterThanOrEqual(3);
        expect(points.gapCount).toBe(1);
        expect(points.segments).toHaveLength(2);
        // Never computes full actual distance across segmented partial traces with gaps
        expect(points.isPartial).toBe(true);
        expect(points.actualDistanceKm).toBeNull();
    });

    it('computes actualDistanceKm when single continuous trace covers >= 85% of origin-to-destination', () => {
        const t0 = Date.parse('2026-12-08T09:00:00Z');
        const continuous = validateAndSegmentTrack([
            { lat: 52.31, lng: 4.76, timestampMs: t0 },
            { lat: 52.10, lng: 3.20, timestampMs: t0 + 9 * 60_000 },
            { lat: 51.90, lng: 1.80, timestampMs: t0 + 18 * 60_000 },
            { lat: 51.65, lng: 0.40, timestampMs: t0 + 27 * 60_000 },
            { lat: 51.47, lng: -0.45, timestampMs: t0 + 36 * 60_000 },
        ], ams, lhr);

        expect(continuous.gapCount).toBe(0);
        expect(continuous.isPartial).toBe(false);
        expect(continuous.coverageRatio).toBeGreaterThanOrEqual(0.85);
        expect(continuous.actualDistanceKm).toBeGreaterThan(340);
    });
});

describe('parseManualTrackFile (DATA-07)', () => {
    it('parses GPX <trkpt> elements with altitude and UTC timestamps', () => {
        const gpx = `<gpx><trk><trkseg>
            <trkpt lat="52.3086" lon="4.7639"><ele>10</ele><time>2026-12-08T09:00:00Z</time></trkpt>
            <trkpt lat="51.4700" lon="-0.4543"><ele>25</ele><time>2026-12-08T09:50:00Z</time></trkpt>
        </trkseg></trk></gpx>`;
        const pts = parseManualTrackFile(gpx, 'flight.gpx');
        expect(pts).toHaveLength(2);
        expect(pts[0]).toMatchObject({ lat: 52.3086, lng: 4.7639, altitudeM: 10, source: 'manual_import' });
        expect(pts[1].timestampMs).toBe(Date.parse('2026-12-08T09:50:00Z'));
    });

    it('parses KML coordinates and GeoJSON LineString/FeatureCollection cleanly', () => {
        const kml = `<kml><Document><Placemark><LineString><coordinates>4.7639,52.3086,10 -0.4543,51.4700,25</coordinates></LineString></Placemark></Document></kml>`;
        expect(parseManualTrackFile(kml, 'trace.kml')).toHaveLength(2);

        const geojson = JSON.stringify({
            type: 'FeatureCollection',
            features: [{
                type: 'Feature',
                properties: { coordTimes: ['2026-12-08T09:00:00Z', '2026-12-08T09:50:00Z'] },
                geometry: { type: 'LineString', coordinates: [[4.7639, 52.3086], [-0.4543, 51.47]] },
            }],
        });
        const geoPts = parseManualTrackFile(geojson, 'flight.geojson');
        expect(geoPts).toHaveLength(2);
        expect(geoPts[0].source).toBe('manual_import');
    });
});
