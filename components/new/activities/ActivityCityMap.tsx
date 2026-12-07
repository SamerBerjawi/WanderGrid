import React, { useEffect, useRef } from 'react';
import type { MapPath } from '../../../utils/activityMap';
import { asCityMapEvent, type CityMapCommand, type CityMapState, type LightPreset, type Untagged } from '../../../utils/cityMapStyle';

/**
 * Hike, Bike, Run: the 3D city map. The map itself (Mapbox Standard in Mapbox GL JS v3) runs in its own same-origin
 * frame, city-map.html with cityMapFrame.ts, because MapLibre on this page and Mapbox GL JS break each other in one
 * window. This component hands the frame the token and the data and passes its clicks and errors back.
 * One frame (so one Mapbox map load) per token; data and light changes are sent as updates.
 */

interface Props {
    token: string;
    paths: MapPath[];
    explored: GeoJSON.FeatureCollection | null;
    /** Where to open: the busiest explored neighbourhood (utils/cityMap.ts cityFocus), else the routes. */
    bounds: [[number, number], [number, number]] | null;
    /** Sport group to CSS colour. */
    colors: Record<string, string>;
    exploredColor: string;
    lightPreset: LightPreset;
    selectedId: string | null;
    onSelect: (pick: { id: string; x: number; y: number } | null) => void;
    onTokenError: () => void;
    /** The first Mapbox error, shown on the card so a screenshot says what went wrong. */
    onMapError?: (message: string) => void;
    /** Our city areas: how many the server lists (null: unreadable) and the label of the one in view. */
    onAreas?: (info: { count: number | null; inside: string | null }) => void;
    /** Where the camera stopped, and whether one of our areas covers it. */
    onLook?: (look: { lat: number; lon: number; zoom: number; covered: boolean }) => void;
    /** Bump when new areas were built, so the frame reads the area list again. */
    areasVersion?: number;
}

const boundsKey = (b: Props['bounds']) => (b ? b.flat().map(v => v.toFixed(4)).join(',') : '');

export const ActivityCityMap: React.FC<Props> = ({ token, paths, explored, bounds, colors, exploredColor, lightPreset, selectedId, onSelect, onTokenError, onMapError, onAreas, onLook, areasVersion = 0 }) => {
    const frameRef = useRef<HTMLIFrameElement>(null);
    const state: CityMapState = { token, paths, explored, bounds, colors, exploredColor, lightPreset, selectedId, areasVersion };
    const latest = useRef({ state, onSelect, onTokenError, onMapError, onAreas, onLook });
    latest.current = { state, onSelect, onTokenError, onMapError, onAreas, onLook };
    /** What the frame was last sent, to send only what changed. Null until the frame has its map. */
    const sent = useRef<CityMapState | null>(null);

    const send = (cmd: Untagged<CityMapCommand>) => {
        frameRef.current?.contentWindow?.postMessage({ source: 'hbr-city', ...cmd }, window.location.origin);
    };
    const init = () => {
        sent.current = latest.current.state;
        send({ type: 'init', state: latest.current.state });
    };

    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            if (event.origin !== window.location.origin || event.source !== frameRef.current?.contentWindow) return;
            const ev = asCityMapEvent(event.data);
            if (!ev) return;
            if (ev.type === 'ready') init();
            else if (ev.type === 'select') latest.current.onSelect(ev.pick);
            else if (ev.type === 'tokenError') latest.current.onTokenError();
            else if (ev.type === 'error') latest.current.onMapError?.(ev.message);
            else if (ev.type === 'areas') latest.current.onAreas?.({ count: ev.count, inside: ev.inside });
            else if (ev.type === 'look') latest.current.onLook?.({ lat: ev.lat, lon: ev.lon, zoom: ev.zoom, covered: ev.covered });
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // A new token is a new frame (the key below); its 'ready' sends the whole state again.
    useEffect(() => { sent.current = null; }, [token]);

    useEffect(() => {
        const prev = sent.current;
        if (!prev) return;
        const next: Partial<Omit<CityMapState, 'token'>> = {};
        if (paths !== prev.paths) next.paths = paths;
        if (explored !== prev.explored) next.explored = explored;
        if (colors !== prev.colors) next.colors = colors;
        if (exploredColor !== prev.exploredColor) next.exploredColor = exploredColor;
        if (lightPreset !== prev.lightPreset) next.lightPreset = lightPreset;
        if (selectedId !== prev.selectedId) next.selectedId = selectedId;
        if (boundsKey(bounds) !== boundsKey(prev.bounds)) next.bounds = bounds;
        if (areasVersion !== prev.areasVersion) next.areasVersion = areasVersion;
        if (Object.keys(next).length === 0) return;
        sent.current = { ...prev, ...next };
        send({ type: 'update', state: next });
    });

    return (
        <iframe
            key={token}
            ref={frameRef}
            src="/city-map.html"
            title="3D city map of your activities"
            className="block h-full w-full border-0"
        />
    );
};

export default ActivityCityMap;
