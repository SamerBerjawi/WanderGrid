import { useEffect, useMemo, useState } from 'react';
import type { SavedConfig } from '../types';
import type { DashboardData } from './useDashboardData';
import { dataService } from '../services/mockDb';
import { getCoordinatesSync } from '../services/geocoding';
import { centroidOf, loadCentroids, type LatLng } from '../services/countryCentroids';
import { affectsCollections } from './useWanderSync';
import { configsFor, dayWeight, holidayDays, leaveContext, tripDates, workingDaysOf } from '../utils/calendarModel';
import { countsAsLeave } from '../utils/leaveEntry';
import { useLeaveEntries } from './useLeaveEntries';
import { buildIdeas, canUseTravelLeave, type Candidate, type Idea } from '../utils/whereNext';

/**
 * Where next? ideas for the Dashboard: loads the holiday calendars and workspace settings, then pairs the member's
 * coming days off (utils/whereNext.ts) with the wishlist.
 */

const sessionUserId = (): string | undefined => {
    try { return JSON.parse(localStorage.getItem('wandergrid_session_user') || 'null')?.id; } catch { return undefined; }
};

export const useWhereNextIdeas = (data: DashboardData): Idea[] => {
    const [configs, setConfigs] = useState<SavedConfig[]>([]);
    const [workingDays, setWorkingDays] = useState<number[]>(workingDaysOf(null));
    const [startAirport, setStartAirport] = useState<string | undefined>();
    const [centroids, setCentroids] = useState<Map<string, LatLng>>(new Map());
    const { leave, available } = useLeaveEntries();

    useEffect(() => {
        let live = true;
        loadCentroids().then(c => { if (live) setCentroids(c); });
        const load = () => {
            dataService.getSavedConfigs().then(c => { if (live) setConfigs(c || []); }).catch(() => { /* no holidays: weekends are used */ });
            dataService.getWorkspaceSettings().then(s => { if (live) { setWorkingDays(workingDaysOf(s)); setStartAirport(s.defaultStartingAirport || undefined); } }).catch(() => { /* defaults */ });
        };
        load();
        const onUpdate = (e: Event) => { if (affectsCollections(e, ['configs', 'settings'])) load(); };
        window.addEventListener('wandergrid_db_updated', onUpdate);
        return () => { live = false; window.removeEventListener('wandergrid_db_updated', onUpdate); };
    }, []);

    return useMemo(() => {
        if (data.wishlist.length === 0) return [];
        const me = data.users.find(u => u.id === sessionUserId());
        const holidays = me ? holidayDays(configsFor(configs, [me]), me.holidayWeekendRule, workingDays) : [];
        const ctx = leaveContext(workingDays, holidays);
        const booked = new Set<string>();
        leave.filter(e => countsAsLeave(e) && (!me || e.memberId === me.id)).forEach(e => {
            tripDates(e).forEach(iso => { if (dayWeight(e, iso, ctx) >= 1) booked.add(iso); });
        });
        const homePoint = startAirport ? getCoordinatesSync(startAirport) : undefined;
        const places: Candidate[] = data.wishlist.map(item => {
            const at = centroidOf(centroids, item.code) ?? getCoordinatesSync(item.name);
            return { id: item.id, name: item.name, code: item.code, notes: item.notes, lat: at?.lat, lng: at?.lng };
        });
        return buildIdeas({
            today: data.today, workingDays, holidays, booked, places,
            canUseLeave: dates => dates.length === 0 || Boolean(me && available &&
                canUseTravelLeave({ user: me, leave, entitlements: data.types, today: data.today, ctx }, dates)),
            trips: data.trips.filter(t => !me || (t.participants || []).includes(me.id)),
            home: homePoint ? { lat: homePoint.lat, lng: homePoint.lng } : undefined,
        });
    }, [data.wishlist, data.users, data.trips, data.today, configs, workingDays, startAirport, centroids, leave, available, data.types]);
};
