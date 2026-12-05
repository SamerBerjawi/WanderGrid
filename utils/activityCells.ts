/**
 * Hike, Bike, Run (D-09): exploration on the H3 grid. An activity "visits" every resolution-10 cell its route
 * passes through (about 76 m edge, 0.015 km² per cell, the size of the Traquets hexes). Pure functions.
 */
import { cellToLatLng, getHexagonAreaAvg, gridDisk, latLngToCell } from 'h3-js';
import type { SportActivity } from '../types';
import { decodePolyline, haversineM } from './activityTrack';

export const EXPLORE_RES = 10;
/** The server keeps at most this many cells per activity (backend_files/records.js). */
export const MAX_CELLS = 40000;
/** Samples along each segment so no cell the route crosses is skipped (well under a cell's inner radius). */
const STEP_M = 25;
export const CELL_AREA_KM2 = getHexagonAreaAvg(EXPLORE_RES, 'km2');

/** Cells a route passes through, in order of first visit. */
export const cellsAlongPath = (coords: [number, number][], res = EXPLORE_RES): string[] => {
    const seen = new Set<string>();
    const add = (lat: number, lon: number) => {
        if (seen.size < MAX_CELLS) seen.add(latLngToCell(lat, lon, res));
    };
    if (coords.length === 0) return [];
    add(coords[0][0], coords[0][1]);
    for (let i = 1; i < coords.length && seen.size < MAX_CELLS; i++) {
        const [aLat, aLon] = coords[i - 1];
        const [bLat, bLon] = coords[i];
        const d = haversineM({ lat: aLat, lon: aLon }, { lat: bLat, lon: bLon });
        // A jump over 5 km is a GPS gap (tunnel, a train ride left recording): its ends count, the space between doesn't.
        const steps = d > 5000 ? 1 : Math.max(1, Math.ceil(d / STEP_M));
        for (let s = 1; s <= steps; s++) add(aLat + ((bLat - aLat) * s) / steps, aLon + ((bLon - aLon) * s) / steps);
    }
    return [...seen];
};

/** Cells of an activity's stored track. */
export const activityCells = (track: string | undefined): string[] => (track ? cellsAlongPath(decodePolyline(track)) : []);

/** Activities that have a track but no cells yet (imported before cells existed), with their cells filled in. */
export const withMissingCells = (activities: SportActivity[]): SportActivity[] =>
    activities.filter(a => a.track && !Array.isArray(a.cells)).map(a => ({ ...a, cells: activityCells(a.track) }));

export interface ExplorationSummary {
    cells: number;
    areaKm2: number;
    /** New cells first visited in each year (by the activity's start time). */
    newByYear: Record<string, number>;
    /** First visit of each cell: ISO start time of the earliest activity through it. */
    firstVisit: Map<string, string>;
    /** Cells whose six neighbours are all visited: the solid, fully explored interior. */
    interior: number;
    /** Largest connected group of interior cells (a "cluster", as StatHunters and VeloViewer call it). */
    largestCluster: number;
}

/** Totals over every visited cell. Activities may be in any order. */
export const summarizeExploration = (activities: Pick<SportActivity, 'startTime' | 'cells'>[]): ExplorationSummary => {
    const firstVisit = new Map<string, string>();
    for (const a of [...activities].sort((x, y) => x.startTime.localeCompare(y.startTime))) {
        for (const c of a.cells || []) if (!firstVisit.has(c)) firstVisit.set(c, a.startTime);
    }
    const newByYear: Record<string, number> = {};
    for (const t of firstVisit.values()) newByYear[t.slice(0, 4)] = (newByYear[t.slice(0, 4)] || 0) + 1;

    const interiorCells = new Set<string>();
    for (const c of firstVisit.keys()) {
        if (gridDisk(c, 1).every(n => firstVisit.has(n))) interiorCells.add(c);
    }
    let largestCluster = 0;
    const done = new Set<string>();
    for (const start of interiorCells) {
        if (done.has(start)) continue;
        let size = 0;
        const stack = [start];
        done.add(start);
        while (stack.length) {
            const c = stack.pop()!;
            size++;
            for (const n of gridDisk(c, 1)) if (interiorCells.has(n) && !done.has(n)) { done.add(n); stack.push(n); }
        }
        largestCluster = Math.max(largestCluster, size);
    }
    return {
        cells: firstVisit.size,
        areaKm2: Math.round(firstVisit.size * CELL_AREA_KM2 * 100) / 100,
        newByYear,
        firstVisit,
        interior: interiorCells.size,
        largestCluster,
    };
};

/** How many of an activity's cells were new when it happened (its "exploration score"). */
export const newCellsPerActivity = (activities: Pick<SportActivity, 'id' | 'startTime' | 'cells'>[]): Map<string, number> => {
    const seen = new Set<string>();
    const out = new Map<string, number>();
    for (const a of [...activities].sort((x, y) => x.startTime.localeCompare(y.startTime))) {
        let n = 0;
        for (const c of a.cells || []) if (!seen.has(c)) { seen.add(c); n++; }
        out.set(a.id, n);
    }
    return out;
};

/** Centre of a cell as [lat, lon], for drawing. */
export const cellCenter = (cell: string): [number, number] => cellToLatLng(cell) as [number, number];
