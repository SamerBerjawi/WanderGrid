/**
 * Track validation, gap segmentation, coverage threshold evaluation, and manual GPX/KML/GeoJSON
 * track parser for Flights 2.0 & shared Map 2.0 route contracts (DATA-07).
 */

export interface FlightTrackPoint {
    lat: number;
    lng: number;
    timestampMs?: number;
    altitudeM?: number | null;
    source?: string;
}

export interface ValidatedTrackResult {
    segments: FlightTrackPoint[][];
    flatLonLat: [number, number][];
    pointCount: number;
    droppedCount: number;
    gapCount: number;
    coverageRatio: number;
    isPartial: boolean;
    actualDistanceKm: number | null;
    plannedDistanceKm: number | null;
}

const EARTH_RADIUS_KM = 6371;
const MAX_PLAUSIBLE_SPEED_KMH = 1400;
const TRANSPONDER_TIME_GAP_MS = 10 * 60_000;
const SPATIAL_GAP_KM = 250;
const COVERAGE_FULL_THRESHOLD = 0.85;

const toRad = (deg: number) => (deg * Math.PI) / 180;

export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
    const dLat = toRad(bLat - aLat);
    const dLng = toRad(bLng - aLng);
    const s1 = Math.sin(dLat / 2);
    const s2 = Math.sin(dLng / 2);
    const h = s1 * s1 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * s2 * s2;
    return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function isValidCoordinate(lat: unknown, lng: unknown): boolean {
    if (typeof lat !== 'number' || typeof lng !== 'number') return false;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    if (lat === 0 && lng === 0) return false;
    return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/**
 * Validates raw track points, filters implausible jumps and duplicates, splits segments across
 * transponder gaps (never fabricating bridge lines), computes coverage ratio against planned
 * origin->destination span, and returns actual flown distance only when coverage >= 85%.
 */
export function validateAndSegmentTrack(
    rawPoints: FlightTrackPoint[],
    originLonLat?: [number, number] | null,
    destLonLat?: [number, number] | null
): ValidatedTrackResult {
    let droppedCount = 0;
    const valid: FlightTrackPoint[] = [];

    for (const p of rawPoints || []) {
        if (!p || !isValidCoordinate(p.lat, p.lng)) {
            droppedCount++;
            continue;
        }
        valid.push({
            lat: p.lat,
            lng: p.lng,
            timestampMs: typeof p.timestampMs === 'number' && Number.isFinite(p.timestampMs) ? p.timestampMs : undefined,
            altitudeM: typeof p.altitudeM === 'number' && Number.isFinite(p.altitudeM) ? p.altitudeM : p.altitudeM ?? null,
            source: p.source,
        });
    }

    // Sort chronologically if timestamps are present
    const hasTimestamps = valid.some(p => p.timestampMs !== undefined);
    if (hasTimestamps) {
        valid.sort((a, b) => (a.timestampMs ?? 0) - (b.timestampMs ?? 0));
    }

    const segments: FlightTrackPoint[][] = [];
    let currentSeg: FlightTrackPoint[] = [];
    let prevAccepted: FlightTrackPoint | null = null;

    for (const pt of valid) {
        if (!prevAccepted) {
            currentSeg = [pt];
            prevAccepted = pt;
            continue;
        }

        const dtMs = pt.timestampMs !== undefined && prevAccepted.timestampMs !== undefined
            ? pt.timestampMs - prevAccepted.timestampMs
            : null;

        const stepKm = haversineKm(prevAccepted.lat, prevAccepted.lng, pt.lat, pt.lng);

        // Deduplicate simultaneous/co-located points
        if ((dtMs !== null && dtMs === 0 && stepKm < 0.5) || stepKm < 0.01) {
            droppedCount++;
            continue;
        }

        // Reject implausible instantaneous supersonic/teleported spikes
        if (dtMs !== null && dtMs > 0) {
            const speedKmh = stepKm / (dtMs / 3_600_000);
            if (speedKmh > MAX_PLAUSIBLE_SPEED_KMH) {
                droppedCount++;
                continue;
            }
        } else if (stepKm > 900) {
            droppedCount++;
            continue;
        }

        const isGap = (dtMs !== null && dtMs > TRANSPONDER_TIME_GAP_MS) || stepKm > SPATIAL_GAP_KM;
        if (isGap) {
            if (currentSeg.length > 0) segments.push(currentSeg);
            currentSeg = [pt];
        } else {
            currentSeg.push(pt);
        }
        prevAccepted = pt;
    }
    if (currentSeg.length > 0) segments.push(currentSeg);

    let flownSegmentKm = 0;
    const flatLonLat: [number, number][] = [];
    for (const seg of segments) {
        for (let i = 0; i < seg.length; i++) {
            flatLonLat.push([seg[i].lng, seg[i].lat]);
            if (i > 0) {
                flownSegmentKm += haversineKm(seg[i - 1].lat, seg[i - 1].lng, seg[i].lat, seg[i].lng);
            }
        }
    }

    const plannedDistanceKm = originLonLat && destLonLat &&
        isValidCoordinate(originLonLat[1], originLonLat[0]) &&
        isValidCoordinate(destLonLat[1], destLonLat[0])
        ? Math.round(haversineKm(originLonLat[1], originLonLat[0], destLonLat[1], destLonLat[0]))
        : null;

    let coverageRatio = 0;
    if (plannedDistanceKm && plannedDistanceKm > 0 && flatLonLat.length >= 2) {
        // Penetration along planned great-circle: account for gaps by comparing connected segment distance
        // vs planned geodesic and checking origin/destination capture radius.
        const first = segments[0][0];
        const lastSeg = segments[segments.length - 1];
        const last = lastSeg[lastSeg.length - 1];
        const missingOriginKm = Math.max(0, haversineKm(originLonLat![1], originLonLat![0], first.lat, first.lng) - 35);
        const missingDestKm = Math.max(0, haversineKm(last.lat, last.lng, destLonLat![1], destLonLat![0]) - 35);
        const effectiveUncoveredRatio = (missingOriginKm + missingDestKm) / plannedDistanceKm;
        const segmentRatio = Math.min(1, flownSegmentKm / plannedDistanceKm);
        coverageRatio = Math.max(0, Math.min(1, Math.min(segmentRatio, 1 - effectiveUncoveredRatio)));
    } else if (flatLonLat.length >= 2 && segments.length === 1) {
        coverageRatio = 1;
    } else if (segments.length > 1) {
        coverageRatio = 0.5;
    }

    const roundedCoverage = Math.round(coverageRatio * 100) / 100;
    const isPartial = flatLonLat.length < 2 || segments.length > 1 || roundedCoverage < COVERAGE_FULL_THRESHOLD;
    const actualDistanceKm = !isPartial && flownSegmentKm > 0 ? Math.round(flownSegmentKm) : null;

    return {
        segments,
        flatLonLat,
        pointCount: flatLonLat.length,
        droppedCount,
        gapCount: Math.max(0, segments.length - 1),
        coverageRatio: roundedCoverage,
        isPartial,
        actualDistanceKm,
        plannedDistanceKm,
    };
}

function parseIsoMs(raw?: string | null): number | undefined {
    if (!raw) return undefined;
    const ms = Date.parse(raw.trim());
    return Number.isFinite(ms) ? ms : undefined;
}

/**
 * Parses manual GPX, KML, or GeoJSON flight tracks into validated FlightTrackPoint records
 * marked with `source: 'manual_import'`.
 */
export function parseManualTrackFile(content: string, filename = ''): FlightTrackPoint[] {
    const raw = String(content || '').trim();
    if (!raw) return [];
    const ext = filename.toLowerCase().split('.').pop() || '';
    const pts: FlightTrackPoint[] = [];

    if (ext === 'geojson' || ext === 'json' || raw.startsWith('{')) {
        try {
            const obj = JSON.parse(raw);
            const visitGeo = (geom: any, props?: any) => {
                if (!geom) return;
                if (geom.type === 'Feature') { visitGeo(geom.geometry, geom.properties); return; }
                if (geom.type === 'FeatureCollection') {
                    for (const f of geom.features || []) visitGeo(f.geometry, f.properties);
                    return;
                }
                const times: unknown[] = props?.coordTimes || props?.times || [];
                if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) {
                    geom.coordinates.forEach((c: any[], idx: number) => {
                        if (Array.isArray(c) && c.length >= 2) {
                            pts.push({
                                lng: Number(c[0]),
                                lat: Number(c[1]),
                                altitudeM: typeof c[2] === 'number' ? c[2] : undefined,
                                timestampMs: parseIsoMs(typeof times[idx] === 'string' ? times[idx] : undefined),
                                source: 'manual_import',
                            });
                        }
                    });
                } else if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
                    for (const line of geom.coordinates) {
                        for (const c of line || []) {
                            if (Array.isArray(c) && c.length >= 2) {
                                pts.push({ lng: Number(c[0]), lat: Number(c[1]), altitudeM: typeof c[2] === 'number' ? c[2] : undefined, source: 'manual_import' });
                            }
                        }
                    }
                } else if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
                    pts.push({
                        lng: Number(geom.coordinates[0]),
                        lat: Number(geom.coordinates[1]),
                        altitudeM: typeof geom.coordinates[2] === 'number' ? geom.coordinates[2] : undefined,
                        timestampMs: parseIsoMs(props?.time || props?.timestamp),
                        source: 'manual_import',
                    });
                }
            };
            visitGeo(obj);
            return pts.filter(p => isValidCoordinate(p.lat, p.lng));
        } catch {
            return [];
        }
    }

    // GPX (<trkpt lat="..." lon="...">...</trkpt> or self-closing)
    if (ext === 'gpx' || /<gpx[\s>]|<trkpt[\s>]/i.test(raw)) {
        const blockRe = /<trkpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/trkpt>)/gi;
        let m: RegExpExecArray | null;
        while ((m = blockRe.exec(raw))) {
            const attrs = m[1] || '';
            const inner = m[2] || '';
            const latM = attrs.match(/\blat=["']([^"']+)["']/i);
            const lonM = attrs.match(/\blon=["']([^"']+)["']/i);
            if (!latM || !lonM) continue;
            const lat = Number(latM[1]);
            const lng = Number(lonM[1]);
            const timeM = inner.match(/<time>([^<]+)<\/time>/i);
            const eleM = inner.match(/<ele>([^<]+)<\/ele>/i);
            if (isValidCoordinate(lat, lng)) {
                pts.push({
                    lat,
                    lng,
                    timestampMs: parseIsoMs(timeM?.[1]),
                    altitudeM: eleM && Number.isFinite(Number(eleM[1])) ? Number(eleM[1]) : undefined,
                    source: 'manual_import',
                });
            }
        }
        return pts;
    }

    // KML (<gx:Track> or <coordinates>lon,lat,alt</coordinates>)
    if (ext === 'kml' || /<kml[\s>]|<coordinates>|gx:Track/i.test(raw)) {
        const whenMatches = Array.from(raw.matchAll(/<when>([^<]+)<\/when>/gi)).map(x => parseIsoMs(x[1]));
        const gxCoordMatches = Array.from(raw.matchAll(/<gx:coord>([^<]+)<\/gx:coord>/gi));
        if (gxCoordMatches.length > 0) {
            gxCoordMatches.forEach((x, idx) => {
                const parts = x[1].trim().split(/\s+/);
                if (parts.length >= 2) {
                    const lng = Number(parts[0]);
                    const lat = Number(parts[1]);
                    const alt = parts[2] !== undefined ? Number(parts[2]) : undefined;
                    if (isValidCoordinate(lat, lng)) {
                        pts.push({ lat, lng, altitudeM: Number.isFinite(alt) ? alt : undefined, timestampMs: whenMatches[idx], source: 'manual_import' });
                    }
                }
            });
            return pts;
        }

        const coordBlocks = Array.from(raw.matchAll(/<coordinates>([\s\S]*?)<\/coordinates>/gi));
        for (const blk of coordBlocks) {
            const tuples = blk[1].trim().split(/\s+/);
            for (const tup of tuples) {
                const parts = tup.split(',');
                if (parts.length >= 2) {
                    const lng = Number(parts[0]);
                    const lat = Number(parts[1]);
                    const alt = parts[2] !== undefined ? Number(parts[2]) : undefined;
                    if (isValidCoordinate(lat, lng)) {
                        pts.push({ lat, lng, altitudeM: Number.isFinite(alt) ? alt : undefined, source: 'manual_import' });
                    }
                }
            }
        }
        return pts;
    }

    return [];
}
