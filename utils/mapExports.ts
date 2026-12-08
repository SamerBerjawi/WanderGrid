import { splitAntimeridianLine } from './mapBounds';
import type { MapAppearanceSettings } from '../types/mapAppearance';
import type { MapAnnotation } from './mapAnnotations';
import type { MapModel, MapPlace, MapRoute } from '../components/new/map/mapModel';

/**
 * Pure GeoJSON (RFC 7946), KML 2.2, GPX 1.1 exporters, privacy redaction, preview summaries,
 * and basemap CORS/exportability inspection (STORY-03).
 */

export type MapExportFormat = 'geojson' | 'kml' | 'gpx';

export interface MapExportOptions {
    includeRoutes: boolean;
    includePlaces: boolean;
    includeAnnotations: boolean;
    redactPreciseLocations: boolean;
    redactDates: boolean;
    redactIdentifiers: boolean;
}

export const DEFAULT_MAP_EXPORT_OPTIONS: MapExportOptions = {
    includeRoutes: true,
    includePlaces: true,
    includeAnnotations: true,
    redactPreciseLocations: false,
    redactDates: false,
    redactIdentifiers: false,
};

export interface BasemapExportability {
    exportable: boolean;
    attribution: string;
    fallbackBasemap?: 'liberty' | 'dark';
    reason?: string;
}

const OPENFREEMAP_ATTRIBUTION = '© OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors';

export const checkBasemapExportable = (effectiveBasemap: MapAppearanceSettings['basemap'] | string): BasemapExportability => {
    switch (effectiveBasemap) {
        case 'liberty':
        case 'bright':
        case 'positron':
        case 'dark':
        case 'fiord':
            return {
                exportable: true,
                attribution: OPENFREEMAP_ATTRIBUTION,
            };
        case 'satellite':
            return {
                exportable: false,
                attribution: 'Imagery © Esri World Imagery',
                fallbackBasemap: 'liberty',
                reason: 'Satellite raster tiles block cross-origin canvas export. Switch temporarily to an open Streets/Dark basemap for PNG snapshots.',
            };
        case 'ocean':
            return {
                exportable: false,
                attribution: 'Basemap © Esri World Ocean',
                fallbackBasemap: 'liberty',
                reason: 'Ocean raster tiles restrict cross-origin canvas reading. Switch to Streets or Dark to capture a PNG snapshot.',
            };
        case 'citylights':
            return {
                exportable: false,
                attribution: 'Night lights © NASA Earth Observatory / GIBS',
                fallbackBasemap: 'dark',
                reason: 'NASA GIBS imagery restricts cross-origin PNG export. Switch temporarily to Dark for a snapshot.',
            };
        default:
            return {
                exportable: true,
                attribution: OPENFREEMAP_ATTRIBUTION,
            };
    }
};

export const escapeXml = (raw: unknown): string =>
    String(raw ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

const roundCoord = (pt: [number, number], redactPrecise: boolean): [number, number] =>
    redactPrecise
        ? [Math.round(pt[0] * 10) / 10, Math.round(pt[1] * 10) / 10]
        : [Number(pt[0].toFixed(6)), Number(pt[1].toFixed(6))];

const geometryForRoute = (r: MapRoute, opts: MapExportOptions) => {
    const track = !opts.redactPreciseLocations
        ? r.pathVariants?.find(v => v.track && v.track.length >= 2)?.track
        : undefined;
    const points = (track ?? [r.from, r.to]).map(pt => roundCoord(pt, opts.redactPreciseLocations));
    return { segments: splitAntimeridianLine(points), provenance: track ? 'recorded' : 'geodesic' };
};

const lineGeometry = (segments: [number, number][][]): GeoJSON.LineString | GeoJSON.MultiLineString =>
    segments.length === 1
        ? { type: 'LineString', coordinates: segments[0] }
        : { type: 'MultiLineString', coordinates: segments };

export interface ExportPreviewSummary {
    routesCount: number;
    recordedTracksCount: number;
    placesCount: number;
    annotationsCount: number;
    redactedFields: string[];
    approxBytes: number;
}

export const summarizeExportPreview = (
    model: MapModel,
    annotations: MapAnnotation[],
    opts: MapExportOptions,
): ExportPreviewSummary => {
    const routesCount = opts.includeRoutes ? model.routes.length : 0;
    const recordedTracksCount = opts.includeRoutes && !opts.redactPreciseLocations
        ? model.routes.filter(r => r.pathVariants?.some(v => v.track && v.track.length >= 2)).length
        : 0;
    const seenPlaces = new Map<string, MapPlace>();
    if (opts.includePlaces) {
        for (const p of [...model.places, ...model.airports]) {
            if (!seenPlaces.has(p.id)) seenPlaces.set(p.id, p);
        }
    }
    const placesCount = seenPlaces.size;
    const annotationsCount = opts.includeAnnotations ? (opts.redactIdentifiers ? 0 : annotations.length) : 0;
    const redactedFields: string[] = [];
    if (opts.redactPreciseLocations) redactedFields.push('GPS tracks & exact coordinates (rounded ~11 km)');
    if (opts.redactDates) redactedFields.push('Departure/creation dates');
    if (opts.redactIdentifiers) redactedFields.push('Carrier/flight numbers, trip IDs & personal notes');

    const jsonSample = exportMapToGeoJSON(model, annotations, opts);
    return {
        routesCount,
        recordedTracksCount,
        placesCount,
        annotationsCount,
        redactedFields,
        approxBytes: new TextEncoder().encode(jsonSample).length,
    };
};

export const exportMapToGeoJSON = (
    model: MapModel,
    annotations: MapAnnotation[],
    opts: MapExportOptions,
): string => {
    const features: GeoJSON.Feature[] = [];

    if (opts.includeRoutes) {
        for (const r of model.routes) {
            const { segments, provenance } = geometryForRoute(r, opts);
            if (!segments.length) continue;
            const dates = opts.redactDates ? [] : [...new Set(r.legs.map(l => l.date?.slice(0, 10)).filter(Boolean))].sort();
            const props: Record<string, unknown> = {
                featureType: provenance === 'recorded' ? 'track' : 'route',
                mode: r.mode,
                status: r.status,
                count: r.count,
                distanceKm: Math.round(r.totalDistanceKm ?? r.distanceKm ?? 0),
                provenance,
                origin: opts.redactPreciseLocations ? 'Redacted' : r.origin,
                destination: opts.redactPreciseLocations ? 'Redacted' : r.destination,
            };
            if (!opts.redactDates && dates.length > 0) {
                props.firstDate = dates[0];
                props.lastDate = dates[dates.length - 1];
            }
            if (!opts.redactIdentifiers) {
                const providers = [...new Set(r.legs.map(l => l.provider).filter(Boolean))];
                const tripNames = [...new Set(r.legs.map(l => l.tripName).filter(Boolean))];
                if (providers.length > 0) props.providers = providers;
                if (tripNames.length > 0) props.trips = tripNames;
            }
            features.push({
                type: 'Feature',
                properties: props,
                geometry: lineGeometry(segments),
            });
        }
    }

    if (opts.includePlaces) {
        const seen = new Set<string>();
        for (const p of [...model.places, ...model.airports]) {
            if (seen.has(p.id)) continue;
            seen.add(p.id);
            features.push({
                type: 'Feature',
                properties: {
                    featureType: 'place',
                    kind: p.kind,
                    label: opts.redactPreciseLocations ? 'Place (redacted)' : p.label,
                    visits: p.count,
                },
                geometry: { type: 'Point', coordinates: roundCoord(p.coords, opts.redactPreciseLocations) },
            });
        }
    }

    if (opts.includeAnnotations && !opts.redactIdentifiers) {
        for (const a of annotations) {
            const pts = a.coordinates.map(pt => roundCoord(pt, opts.redactPreciseLocations));
            const geometry: GeoJSON.Geometry | null =
                a.kind === 'point' && pts.length >= 1 ? { type: 'Point', coordinates: pts[0] }
                : a.kind === 'line' && pts.length >= 2 ? lineGeometry(splitAntimeridianLine(pts))
                : a.kind === 'polygon' && pts.length >= 3 ? { type: 'Polygon', coordinates: [[...pts, pts[0]]] }
                : null;
            if (!geometry) continue;
            features.push({
                type: 'Feature',
                properties: {
                    featureType: 'annotation',
                    name: a.name,
                    ...(a.note ? { note: a.note } : {}),
                    ...(!opts.redactDates && a.createdAt ? { createdAt: a.createdAt.slice(0, 10) } : {}),
                },
                geometry,
            });
        }
    }

    return JSON.stringify({
        type: 'FeatureCollection',
        generator: 'WanderGrid Map 2.0',
        attribution: OPENFREEMAP_ATTRIBUTION,
        features,
    }, null, 2);
};

export const exportMapToKML = (
    model: MapModel,
    annotations: MapAnnotation[],
    opts: MapExportOptions,
): string => {
    const folders: string[] = [];

    if (opts.includeRoutes && model.routes.length > 0) {
        const placemarks = model.routes.flatMap(r => {
            const { segments, provenance } = geometryForRoute(r, opts);
            if (!segments.length) return [];
            const lines = segments.map(segment => {
                const coords = segment.map(([lng, lat]) => `${lng},${lat},0`).join(' ');
                return `<LineString><tessellate>1</tessellate><coordinates>${coords}</coordinates></LineString>`;
            });
            const name = opts.redactPreciseLocations ? `${r.mode} route` : `${r.origin} to ${r.destination}`;
            const desc = [
                `Mode: ${r.mode}`,
                `Distance: ${Math.round(r.totalDistanceKm ?? r.distanceKm ?? 0)} km`,
                `Provenance: ${provenance}`,
                ...(!opts.redactDates ? r.legs.map(l => l.date?.slice(0, 10)).filter(Boolean).slice(0, 1).map(d => `Date: ${d}`) : []),
            ].join(' · ');
            return `      <Placemark>
        <name>${escapeXml(name)}</name>
        <description>${escapeXml(desc)}</description>
        ${lines.length === 1 ? lines[0] : `<MultiGeometry>${lines.join('')}</MultiGeometry>`}
      </Placemark>`;
        }).join('\n');
        folders.push(`    <Folder><name>Routes &amp; Tracks</name>\n${placemarks}\n    </Folder>`);
    }

    if (opts.includePlaces) {
        const seen = new Set<string>();
        const placemarks: string[] = [];
        for (const p of [...model.places, ...model.airports]) {
            if (seen.has(p.id)) continue;
            seen.add(p.id);
            const [lng, lat] = roundCoord(p.coords, opts.redactPreciseLocations);
            const name = opts.redactPreciseLocations ? `Visited ${p.kind}` : p.label;
            placemarks.push(`      <Placemark>
        <name>${escapeXml(name)}</name>
        <Point><coordinates>${lng},${lat},0</coordinates></Point>
      </Placemark>`);
        }
        if (placemarks.length > 0) {
            folders.push(`    <Folder><name>Places &amp; Airports</name>\n${placemarks.join('\n')}\n    </Folder>`);
        }
    }

    if (opts.includeAnnotations && !opts.redactIdentifiers && annotations.length > 0) {
        const placemarks = annotations.map(a => {
            const pts = a.coordinates.map(pt => roundCoord(pt, opts.redactPreciseLocations).map(String).concat('0').join(','));
            const geom = a.kind === 'point'
                ? `<Point><coordinates>${pts[0]}</coordinates></Point>`
                : a.kind === 'line'
                    ? `<LineString><tessellate>1</tessellate><coordinates>${pts.join(' ')}</coordinates></LineString>`
                    : `<Polygon><outerBoundaryIs><LinearRing><coordinates>${[...pts, pts[0]].join(' ')}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
            return `      <Placemark>
        <name>${escapeXml(a.name)}</name>
        ${a.note ? `<description>${escapeXml(a.note)}</description>` : ''}
        ${geom}
      </Placemark>`;
        }).join('\n');
        folders.push(`    <Folder><name>Annotations</name>\n${placemarks}\n    </Folder>`);
    }

    return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>WanderGrid Travel Export</name>
${folders.join('\n')}
  </Document>
</kml>`;
};

export const exportMapToGPX = (
    model: MapModel,
    annotations: MapAnnotation[],
    opts: MapExportOptions,
): string => {
    const wpts: string[] = [];
    const trks: string[] = [];

    if (opts.includePlaces) {
        const seen = new Set<string>();
        for (const p of [...model.places, ...model.airports]) {
            if (seen.has(p.id)) continue;
            seen.add(p.id);
            const [lng, lat] = roundCoord(p.coords, opts.redactPreciseLocations);
            const name = opts.redactPreciseLocations ? `Place ${seen.size}` : p.label;
            wpts.push(`  <wpt lat="${lat}" lon="${lng}"><name>${escapeXml(name)}</name></wpt>`);
        }
    }

    if (opts.includeRoutes) {
        for (const r of model.routes) {
            const { segments } = geometryForRoute(r, opts);
            if (!segments.length) continue;
            const name = opts.redactPreciseLocations ? `${r.mode} route` : `${r.origin} -> ${r.destination}`;
            const firstDate = !opts.redactDates ? r.legs.map(l => l.date?.slice(0, 10)).find(Boolean) : undefined;
            const trksegs = segments.map(segment => {
                const points = segment.map(([lng, lat]) => `      <trkpt lat="${lat}" lon="${lng}" />`).join('\n');
                return `    <trkseg>\n${points}\n    </trkseg>`;
            }).join('\n');
            trks.push(`  <trk>
    <name>${escapeXml(name)}</name>${firstDate ? `\n    <desc>Departure date: ${escapeXml(firstDate)}</desc>` : ''}
    <type>${escapeXml(r.mode)}</type>
${trksegs}
  </trk>`);
        }
    }

    if (opts.includeAnnotations && !opts.redactIdentifiers) {
        for (const a of annotations) {
            if (a.kind === 'point' && a.coordinates[0]) {
                const [lng, lat] = roundCoord(a.coordinates[0], opts.redactPreciseLocations);
                wpts.push(`  <wpt lat="${lat}" lon="${lng}"><name>${escapeXml(a.name)}</name></wpt>`);
            } else if (a.coordinates.length >= 2) {
                const pts = (a.kind === 'polygon' ? [...a.coordinates, a.coordinates[0]] : a.coordinates)
                    .map(pt => roundCoord(pt, opts.redactPreciseLocations));
                const trkpts = pts.map(([lng, lat]) => `      <trkpt lat="${lat}" lon="${lng}" />`).join('\n');
                trks.push(`  <trk>
    <name>${escapeXml(a.name)}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>`);
            }
        }
    }

    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="WanderGrid Map 2.0" xmlns="http://www.topografix.com/GPX/1/1">
${wpts.join('\n')}
${trks.join('\n')}
</gpx>`;
};

export const triggerFileDownload = (filename: string, content: string, mimeType: string): void => {
    if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};
