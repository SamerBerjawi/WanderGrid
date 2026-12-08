import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SportActivitySummary, Transport, Trip } from '../types';
import { dataService } from '../services/mockDb';
import { dataService as liveData } from '../services/dataService';
import { places as placesApi } from '../services/places';
import type { PlaceRecord } from '../backend_files/places/placeCore.mjs';
import type { VisitRecord } from '../backend_files/places/visitCore.mjs';
import { loadContinents } from '../services/countryContinents';
import { normalizeCountryCode } from '../services/countryRegistry';
import { legsOf } from '../utils/dashboardModel';
import { buildEvidenceStamps, buildStamps, heritageToCheck, type Stamp } from '../utils/achievements';
import { todayISO } from '../utils/tripsModel';
import { useModules } from './useModules';

const me = (): string | undefined => {
    try { return JSON.parse(localStorage.getItem('wandergrid_session_user') || 'null')?.id; } catch { return undefined; }
};

/** The member's visits and the places they point at, merged-away places included so a merge never counts twice. */
const visitsAndPlaces = async (): Promise<{ visits: VisitRecord[]; places: PlaceRecord[] }> => {
    const [visits, live] = await Promise.all([placesApi.visits(), placesApi.list()]);
    const known = new Set(live.map(p => p.id));
    const missing = [...new Set(visits.map(v => v.placeId).filter(id => !known.has(id)))];
    const extra = missing.length ? await placesApi.list(missing).catch(() => []) : [];
    return { visits, places: [...live, ...extra] };
};

/**
 * Achievements for the Atlas: reads the trips and flights when the sheet opens (the Atlas page itself holds only
 * places), then counts the stamps from them and the countries it was given. Loads nothing while closed. WG-24: also
 * the member's confirmed visits and, when Moves is on for them, their own workouts; if those cannot be read the
 * stamps from them are left out rather than shown as zero.
 */
export interface HeritageCheck { pending: number; checking: boolean; available: boolean; run: () => Promise<number> }

export const useAchievements = (open: boolean, countryCodes: string[]): { stamps: Stamp[]; loading: boolean; failed: boolean; heritage: HeritageCheck } => {
    const [trips, setTrips] = useState<Trip[] | null>(null);
    const [flights, setFlights] = useState<Transport[]>([]);
    const [continents, setContinents] = useState<Map<string, string>>(new Map());
    const [evidence, setEvidence] = useState<{ visits: VisitRecord[]; places: PlaceRecord[] } | null>(null);
    const [activities, setActivities] = useState<SportActivitySummary[] | null>(null);
    const [failed, setFailed] = useState(false);
    const memberId = me();
    const modules = useModules(memberId);
    const movesOn = !modules.disabled.includes('activities') && !modules.hidden.includes('activities');

    useEffect(() => {
        if (!open) return;
        let live = true;
        setFailed(false);
        Promise.all([dataService.getTrips(), dataService.getFlights(), loadContinents()])
            .then(([t, f, c]) => { if (live) { setTrips(t || []); setFlights((f || []) as Transport[]); setContinents(c); } })
            .catch(() => { if (live) setFailed(true); });
        visitsAndPlaces().then(e => { if (live) setEvidence(e); }).catch(() => { if (live) setEvidence(null); });
        return () => { live = false; };
    }, [open]);

    useEffect(() => {
        if (!open || !movesOn) { setActivities(null); return; }
        let live = true;
        liveData.getActivities({ summary: true }).then(a => { if (live) setActivities((a || []) as SportActivitySummary[]); }).catch(() => { if (live) setActivities(null); });
        return () => { live = false; };
    }, [open, movesOn]);

    // WG-30: heritage designations are read from Wikidata only when the member asks, for places they went to.
    const [checking, setChecking] = useState(false);
    const toCheck = useMemo(() => (evidence ? heritageToCheck(evidence.visits, evidence.places, todayISO()) : []), [evidence]);
    const checkHeritage = useCallback(async (): Promise<number> => {
        if (!toCheck.length) return 0;
        setChecking(true);
        try {
            let read = 0;
            const fresh = new Map<string, PlaceRecord>();
            for (let i = 0; i < toCheck.length; i += 100) {
                const r = await placesApi.heritage(toCheck.slice(i, i + 100));
                read += r.read;
                for (const p of r.places) fresh.set(p.id, p);
            }
            setEvidence(e => (e ? { ...e, places: e.places.map(p => fresh.get(p.id) || p) } : e));
            return read;
        } finally { setChecking(false); }
    }, [toCheck]);

    const key = countryCodes.join('|');
    const stamps = useMemo(() => {
        if (!trips) return [];
        const today = todayISO();
        const base = buildStamps({
            today,
            countries: [...new Set(countryCodes.map(normalizeCountryCode))],
            continentOf: code => continents.get(normalizeCountryCode(code)),
            trips,
            legs: legsOf(trips, flights, today),
            flights,
        });
        const extra = buildEvidenceStamps({ today, memberId, visits: evidence?.visits || [], places: evidence?.places || [], trips, activities: movesOn ? activities : null });
        // Visit stamps only when the visits could be read; workout stamps only when Moves is on and they were read.
        return [...base, ...extra.filter(s => (s.id === 'together') || (['hiking', 'climb'].includes(s.id) ? !!activities : !!evidence))];
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [trips, flights, continents, key, evidence, activities, movesOn, memberId]);

    return { stamps, loading: open && !trips && !failed, failed, heritage: { pending: toCheck.length, checking, available: !placesApi.isLocal(), run: checkHeritage } };
};
