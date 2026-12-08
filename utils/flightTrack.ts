/**
 * Track validation, gap segmentation, coverage threshold evaluation, and manual GPX/KML/GeoJSON
 * track parser for Flights 2.0 & shared Map 2.0 route contracts (DATA-07).
 */

import type { Transport } from '../types';

export interface FlightTrackPoint {
    lat: number;
    lng: number;
    timestampMs?: number;
    altitudeM?: number | null;
    speedKmh?: number | null;
    headingDeg?: number | null;
    source?: string;
    segmentStart?: boolean;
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
    let segmentStart = false;

    for (const p of rawPoints || []) {
        segmentStart ||= p?.segmentStart === true;
        if (!p || !isValidCoordinate(p.lat, p.lng)) {
            droppedCount++;
            continue;
        }
        valid.push({
            lat: p.lat,
            lng: p.lng,
            timestampMs: typeof p.timestampMs === 'number' && Math.abs(p.timestampMs) <= 8.64e15 ? p.timestampMs : undefined,
            altitudeM: Number.isFinite(p.altitudeM) ? p.altitudeM : null,
            speedKmh: Number.isFinite(p.speedKmh) ? p.speedKmh : null,
            headingDeg: Number.isFinite(p.headingDeg) ? p.headingDeg : null,
            source: p.source,
            ...(segmentStart && valid.length > 0 ? { segmentStart: true } : {}),
        });
        segmentStart = false;
    }

    // Sort chronologically if timestamps are present
    if (valid.every(p => p.timestampMs !== undefined && !p.segmentStart)) {
        valid.sort((a, b) => a.timestampMs! - b.timestampMs!);
    }

    const segments: FlightTrackPoint[][] = [];
    let currentSeg: FlightTrackPoint[] = [];
    let prevAccepted: FlightTrackPoint | null = null;

    for (const pt of valid) {
        if (!prevAccepted || pt.segmentStart) {
            if (currentSeg.length > 0) segments.push(currentSeg);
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
            currentSeg = [{ ...pt, segmentStart: true }];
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
    const appendSegment = (points: FlightTrackPoint[]) => {
        if (pts.length && points.length) points[0].segmentStart = true;
        for (const point of points) pts.push(point);
    };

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
                const speeds: unknown[] = props?.speeds || props?.speedKmh || [];
                const headings: unknown[] = props?.headings || props?.headingDeg || [];
                if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) {
                    const line: FlightTrackPoint[] = [];
                    geom.coordinates.forEach((c: any[], idx: number) => {
                        if (Array.isArray(c) && isValidCoordinate(c[1], c[0])) {
                            const spd = typeof speeds[idx] === 'number' && Number.isFinite(speeds[idx]) ? (speeds[idx] as number) : undefined;
                            const hdg = typeof headings[idx] === 'number' && Number.isFinite(headings[idx]) ? (headings[idx] as number) : undefined;
                            line.push({
                                lng: c[0],
                                lat: c[1],
                                altitudeM: typeof c[2] === 'number' ? c[2] : undefined,
                                speedKmh: spd,
                                headingDeg: hdg,
                                timestampMs: parseIsoMs(typeof times[idx] === 'string' ? times[idx] : undefined),
                                source: 'manual_import',
                            });
                        }
                    });
                    appendSegment(line);
                } else if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
                    geom.coordinates.forEach((coordinates: unknown, index: number) => visitGeo(
                        { type: 'LineString', coordinates },
                        { times: times[index], speeds: speeds[index], headings: headings[index] },
                    ));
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
        const segments = Array.from(raw.matchAll(/<trkseg\b[^>]*>([\s\S]*?)<\/trkseg>/gi));
        if (segments.length) {
            for (const segment of segments) appendSegment(parseManualTrackFile(segment[1], 'track.gpx'));
            return pts;
        }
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
            const spdM = inner.match(/<(?:[\w-]+:)?speed>([^<]+)<\/(?:[\w-]+:)?speed>/i);
            const crsM = inner.match(/<(?:[\w-]+:)?(?:course|heading)>([^<]+)<\/(?:[\w-]+:)?(?:course|heading)>/i);
            if (isValidCoordinate(lat, lng)) {
                const rawSpd = spdM && Number.isFinite(Number(spdM[1])) ? Number(spdM[1]) : undefined;
                const rawCrs = crsM && Number.isFinite(Number(crsM[1])) ? Number(crsM[1]) : undefined;
                pts.push({
                    lat,
                    lng,
                    timestampMs: parseIsoMs(timeM?.[1]),
                    altitudeM: eleM && Number.isFinite(Number(eleM[1])) ? Number(eleM[1]) : undefined,
                    // GPX <speed> is meters/second per schema
                    speedKmh: rawSpd !== undefined && rawSpd >= 0 ? Math.round(rawSpd * 3.6) : undefined,
                    headingDeg: rawCrs !== undefined && rawCrs >= 0 && rawCrs <= 360 ? Math.round(rawCrs) : undefined,
                    source: 'manual_import',
                });
            }
        }
        return pts;
    }

    // KML (<gx:Track> or <coordinates>lon,lat,alt</coordinates>)
    if (ext === 'kml' || /<kml[\s>]|<coordinates>|gx:Track/i.test(raw)) {
        const tracks = Array.from(raw.matchAll(/<gx:Track\b[^>]*>([\s\S]*?)<\/gx:Track>/gi));
        if (tracks.length) {
            for (const track of tracks) appendSegment(parseManualTrackFile(track[1], 'track.kml'));
            return pts;
        }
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
            const line: FlightTrackPoint[] = [];
            const tuples = blk[1].trim().split(/\s+/);
            for (const tup of tuples) {
                const parts = tup.split(',');
                if (parts.length >= 2) {
                    const lng = Number(parts[0]);
                    const lat = Number(parts[1]);
                    const alt = parts[2] !== undefined ? Number(parts[2]) : undefined;
                    if (isValidCoordinate(lat, lng)) {
                        line.push({ lat, lng, altitudeM: Number.isFinite(alt) ? alt : undefined, source: 'manual_import' });
                    }
                }
            }
            appendSegment(line);
        }
        return pts;
    }

    return [];
}

/** Reconstructs stored observations without drawing through a known but unrecoverable legacy gap. */
export function readFlightTrack(flight: Pick<Transport, 'track' | 'trackTelemetry' | 'trackMetadata'>): FlightTrackPoint[][] {
    if (flight.trackMetadata?.source === 'unverified') return [];
    if (!flight.trackTelemetry?.length && flight.trackMetadata?.segmentCount === 1 &&
        !flight.trackMetadata.isPartial && flight.trackMetadata.coverageRatio >= COVERAGE_FULL_THRESHOLD) {
        // Older verified tracks may have been simplified after validation.
        const points = (flight.track || []).map(([lng, lat]) => ({ lng, lat }));
        return points.length >= 2 && points.every(p => isValidCoordinate(p.lat, p.lng)) ? [points] : [];
    }
    const points = flight.trackTelemetry?.length
        ? flight.trackTelemetry
        : (flight.track || []).map(([lng, lat]) => ({ lng, lat }));
    const { segments } = validateAndSegmentTrack(points);
    return segments.length >= (flight.trackMetadata?.segmentCount ?? 0) ? segments : [];
}

export interface TelemetryStats {
    maxAltitudeM: number | null;
    avgAltitudeM: number | null;
    maxSpeedKmh: number | null;
    avgSpeedKmh: number | null;
    speedSource: 'reported' | 'derived' | 'none';
    elapsedSeconds: number | null;
    observedDistanceKm: number | null;
    hasAltitude: boolean;
    hasSpeed: boolean;
    hasTimestamps: boolean;
    pointCount: number;
    segmentCount: number;
    isCoordinateOnly: boolean;
}

export interface TrackChartPoint {
    index: number;
    segmentIndex: number;
    progressRatio: number;
    elapsedMin: number | null;
    distanceKm: number;
    altitudeM: number | null;
    speedKmh: number | null;
    lat: number;
    lng: number;
    headingDeg: number | null;
    timestampMs?: number;
}

function bearingDeg(aLat: number, aLng: number, bLat: number, bLng: number): number {
    const phi1 = toRad(aLat);
    const phi2 = toRad(bLat);
    const dLam = toRad(bLng - aLng);
    const y = Math.sin(dLam) * Math.cos(phi2);
    const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
    return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

/**
 * Builds ordered telemetry chart points across validated discrete segments.
 * Distance accumulates within segments only (gaps do not add distance or derive speed).
 */
export function buildTrackChartSeries(segments: FlightTrackPoint[][]): TrackChartPoint[] {
    const flatTotal = segments.reduce((sum, seg) => sum + seg.length, 0);
    if (flatTotal === 0) return [];

    let firstTimestampMs: number | undefined;
    for (const seg of segments) {
        for (const p of seg) {
            if (p.timestampMs !== undefined && Number.isFinite(p.timestampMs)) {
                firstTimestampMs = firstTimestampMs === undefined ? p.timestampMs : Math.min(firstTimestampMs, p.timestampMs);
            }
        }
    }

    const out: TrackChartPoint[] = [];
    let cumulativeKm = 0;
    let globalIdx = 0;

    segments.forEach((seg, segIdx) => {
        for (let i = 0; i < seg.length; i++) {
            const p = seg[i];
            const prev = i > 0 ? seg[i - 1] : null;
            if (prev) {
                cumulativeKm += haversineKm(prev.lat, prev.lng, p.lat, p.lng);
            }

            let speedKmh: number | null =
                typeof p.speedKmh === 'number' && Number.isFinite(p.speedKmh) ? Math.round(p.speedKmh) : null;
            if (
                speedKmh === null &&
                prev &&
                prev.timestampMs !== undefined &&
                p.timestampMs !== undefined &&
                p.timestampMs - prev.timestampMs >= 5000 &&
                p.timestampMs - prev.timestampMs <= TRANSPONDER_TIME_GAP_MS
            ) {
                const segKm = haversineKm(prev.lat, prev.lng, p.lat, p.lng);
                const spd = segKm / ((p.timestampMs - prev.timestampMs) / 3_600_000);
                if (spd >= 0 && spd <= MAX_PLAUSIBLE_SPEED_KMH) {
                    speedKmh = Math.round(spd);
                }
            }

            const headingDeg =
                typeof p.headingDeg === 'number' && Number.isFinite(p.headingDeg)
                    ? Math.round(p.headingDeg)
                    : prev
                        ? bearingDeg(prev.lat, prev.lng, p.lat, p.lng)
                        : null;

            const elapsedMin =
                firstTimestampMs !== undefined && p.timestampMs !== undefined
                    ? Math.round(((p.timestampMs - firstTimestampMs) / 60_000) * 10) / 10
                    : null;

            out.push({
                index: globalIdx,
                segmentIndex: segIdx,
                progressRatio: flatTotal > 1 ? globalIdx / (flatTotal - 1) : 1,
                elapsedMin,
                distanceKm: Math.round(cumulativeKm * 10) / 10,
                altitudeM: typeof p.altitudeM === 'number' && Number.isFinite(p.altitudeM) ? Math.round(p.altitudeM) : null,
                speedKmh,
                lat: p.lat,
                lng: p.lng,
                headingDeg,
                timestampMs: p.timestampMs,
            });
            globalIdx++;
        }
    });

    return out;
}

/**
 * Summarizes telemetry without fabricating unavailable altitude, speed, or elapsed time.
 */
export function deriveTelemetryStats(segments: FlightTrackPoint[][]): TelemetryStats {
    const series = buildTrackChartSeries(segments);
    const alts = series.map(p => p.altitudeM).filter((v): v is number => v !== null);
    const reportedSpeeds: number[] = [];
    let minTs: number | null = null;
    let maxTs: number | null = null;

    for (const seg of segments) {
        for (const p of seg) {
            if (typeof p.speedKmh === 'number' && Number.isFinite(p.speedKmh)) {
                reportedSpeeds.push(Math.round(p.speedKmh));
            }
            if (typeof p.timestampMs === 'number' && Number.isFinite(p.timestampMs)) {
                minTs = minTs === null ? p.timestampMs : Math.min(minTs, p.timestampMs);
                maxTs = maxTs === null ? p.timestampMs : Math.max(maxTs, p.timestampMs);
            }
        }
    }

    const derivedSpeeds = series.map(p => p.speedKmh).filter((v): v is number => v !== null);
    const activeSpeeds = reportedSpeeds.length > 0 ? reportedSpeeds : derivedSpeeds;
    const speedSource: TelemetryStats['speedSource'] =
        reportedSpeeds.length > 0 ? 'reported' : derivedSpeeds.length > 0 ? 'derived' : 'none';

    const lastDist = series.length > 0 ? series[series.length - 1].distanceKm : 0;
    const hasAltitude = alts.length > 0;
    const hasSpeed = activeSpeeds.length > 0;
    const hasTimestamps = minTs !== null && maxTs !== null && maxTs > minTs;

    return {
        maxAltitudeM: hasAltitude ? Math.max(...alts) : null,
        avgAltitudeM: hasAltitude ? Math.round(alts.reduce((a, b) => a + b, 0) / alts.length) : null,
        maxSpeedKmh: hasSpeed ? Math.max(...activeSpeeds) : null,
        avgSpeedKmh: hasSpeed ? Math.round(activeSpeeds.reduce((a, b) => a + b, 0) / activeSpeeds.length) : null,
        speedSource,
        elapsedSeconds: hasTimestamps ? Math.round((maxTs! - minTs!) / 1000) : null,
        observedDistanceKm: lastDist > 0 ? Math.round(lastDist) : null,
        hasAltitude,
        hasSpeed,
        hasTimestamps,
        pointCount: series.length,
        segmentCount: segments.length,
        isCoordinateOnly: series.length > 0 && !hasAltitude && !hasSpeed && !hasTimestamps,
    };
}

function escapeXml(raw: string): string {
    return raw
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Exports observed flight track segments as GeoJSON, GPX, or KML without bridging across transponder gaps.
 */
export function exportObservedTrack(
    segments: FlightTrackPoint[][],
    format: 'gpx' | 'kml' | 'geojson',
    meta?: { identifier?: string; origin?: string; destination?: string }
): string {
    const cleanSegments = (segments || []).filter(s => s.length > 0);
    const title = [meta?.identifier, meta?.origin && meta?.destination ? `${meta.origin}-${meta.destination}` : '']
        .filter(Boolean)
        .join(' ') || 'WanderGrid Flight Track';

    if (format === 'geojson') {
        const geometry =
            cleanSegments.length <= 1
                ? {
                    type: 'LineString',
                    coordinates: (cleanSegments[0] || []).map(p =>
                        p.altitudeM !== undefined && p.altitudeM !== null ? [p.lng, p.lat, p.altitudeM] : [p.lng, p.lat]
                    ),
                }
                : {
                    type: 'MultiLineString',
                    coordinates: cleanSegments.map(seg =>
                        seg.map(p =>
                            p.altitudeM !== undefined && p.altitudeM !== null ? [p.lng, p.lat, p.altitudeM] : [p.lng, p.lat]
                        )
                    ),
                };
        return JSON.stringify(
            {
                type: 'FeatureCollection',
                features: [
                    {
                        type: 'Feature',
                        properties: {
                            name: title,
                            segmentCount: cleanSegments.length,
                            hasGaps: cleanSegments.length > 1,
                        },
                        geometry,
                    },
                ],
            },
            null,
            2
        );
    }

    if (format === 'gpx') {
        const trksegs = cleanSegments
            .map(seg => {
                const pts = seg
                    .map(p => {
                        const children: string[] = [];
                        if (typeof p.altitudeM === 'number' && Number.isFinite(p.altitudeM)) {
                            children.push(`<ele>${p.altitudeM}</ele>`);
                        }
                        if (typeof p.timestampMs === 'number' && Number.isFinite(p.timestampMs)) {
                            children.push(`<time>${new Date(p.timestampMs).toISOString()}</time>`);
                        }
                        if (children.length === 0) {
                            return `      <trkpt lat="${p.lat}" lon="${p.lng}"/>`;
                        }
                        return `      <trkpt lat="${p.lat}" lon="${p.lng}">${children.join('')}</trkpt>`;
                    })
                    .join('\n');
                return `    <trkseg>\n${pts}\n    </trkseg>`;
            })
            .join('\n');

        return [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<gpx version="1.1" creator="WanderGrid Flights" xmlns="http://www.topografix.com/GPX/1/1">',
            '  <trk>',
            `    <name>${escapeXml(title)}</name>`,
            trksegs,
            '  </trk>',
            '</gpx>',
        ].join('\n');
    }

    const placemarks = cleanSegments
        .map((seg, idx) => {
            const coords = seg
                .map(p =>
                    typeof p.altitudeM === 'number' && Number.isFinite(p.altitudeM)
                        ? `${p.lng},${p.lat},${p.altitudeM}`
                        : `${p.lng},${p.lat}`
                )
                .join(' ');
            return [
                '    <Placemark>',
                `      <name>${escapeXml(cleanSegments.length > 1 ? `${title} (Segment ${idx + 1})` : title)}</name>`,
                '      <LineString>',
                '        <tessellate>1</tessellate>',
                `        <coordinates>${coords}</coordinates>`,
                '      </LineString>',
                '    </Placemark>',
            ].join('\n');
        })
        .join('\n');

    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<kml xmlns="http://www.opengis.net/kml/2.2">',
        '  <Document>',
        `    <name>${escapeXml(title)}</name>`,
        placemarks,
        '  </Document>',
        '</kml>',
    ].join('\n');
}

export type RoutePresentationKind = 'recorded' | 'partial' | 'planned' | 'estimated';

export interface RoutePresentation {
    kind: RoutePresentationKind;
    label: string;
    badgeTone: 'emerald' | 'amber' | 'indigo' | 'slate';
    coverageRatio: number | null;
    gapCount: number;
    pointCount: number;
}

/**
 * Classifies how a flight's path should be presented visually and truthfully on maps/cards.
 */
export function classifyRoutePresentation(
    flight: Pick<
        Transport,
        'track' | 'trackTelemetry' | 'trackMetadata' | 'plannedRoutePath' | 'originLat' | 'originLng' | 'destLat' | 'destLng'
    >
): RoutePresentation {
    const originLonLat: [number, number] | null =
        isValidCoordinate(flight.originLat, flight.originLng) ? [flight.originLng!, flight.originLat!] : null;
    const destLonLat: [number, number] | null =
        isValidCoordinate(flight.destLat, flight.destLng) ? [flight.destLng!, flight.destLat!] : null;

    const segments = readFlightTrack(flight);
    const points = segments.flat();
    if (segments.some(segment => segment.length >= 2)) {
        const validated = validateAndSegmentTrack(points, originLonLat, destLonLat);
        const sparseLegacy = !flight.trackTelemetry?.length && flight.trackMetadata?.segmentCount === 1 &&
            !flight.trackMetadata.isPartial && flight.trackMetadata.coverageRatio >= COVERAGE_FULL_THRESHOLD;
        const partial = Boolean(flight.trackMetadata?.isPartial) || (!sparseLegacy && validated.isPartial);
        return {
            kind: partial ? 'partial' : 'recorded',
            label: partial ? 'Partial Track' : 'Recorded Path',
            badgeTone: partial ? 'amber' : 'emerald',
            coverageRatio: flight.trackMetadata?.coverageRatio ?? validated.coverageRatio,
            gapCount: segments.length - 1,
            pointCount: points.length,
        };
    }

    if (flight.plannedRoutePath && flight.plannedRoutePath.length >= 2) {
        return {
            kind: 'planned',
            label: 'Planned Route',
            badgeTone: 'indigo',
            coverageRatio: null,
            gapCount: 0,
            pointCount: flight.plannedRoutePath.length,
        };
    }

    return {
        kind: 'estimated',
        label: 'Estimated Great-Circle',
        badgeTone: 'slate',
        coverageRatio: null,
        gapCount: 0,
        pointCount: originLonLat && destLonLat ? 2 : 0,
    };
}
