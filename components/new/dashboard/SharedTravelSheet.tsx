import { useMemo, useState } from 'react';
import { dataService } from '../../../services/mockDb';
import type { DashboardData } from '../../../hooks/useDashboardData';
import { useWanderSync } from '../../../hooks/useWanderSync';
import { workingDaysOf } from '../../../utils/calendarModel';
import { sharedTravelWindows } from '../../../utils/sharedTravelWindows';
import { RpChip, RpSection, RpSheet } from '../ui';
import { TravelWindowCard } from '../calendar/TravelWindowCard';

const collections = ['configs', 'events', 'leave', 'settings'];

export function SharedTravelSheet({ data, onClose }: { data: DashboardData; onClose: () => void }) {
    const [selected, setSelected] = useState(() => new Set(data.memberId ? [data.memberId] : []));
    const query = useWanderSync(`shared-travel-calendar:${data.memberId ?? 'unknown'}`, async () => {
        const [settings, configs, events, leave] = await Promise.all([
            dataService.getWorkspaceSettings(), dataService.getSavedConfigs(),
            dataService.getCustomEvents(), dataService.getLeave(),
        ]);
        return { workingDays: workingDaysOf(settings), configs, events, leave };
    }, [], { collections });
    const result = useMemo(() => query.data && !query.error ? sharedTravelWindows({
        ...query.data, today: data.today, members: data.users.filter(user => selected.has(user.id)),
        trips: data.visibleTrips, entitlements: data.types,
    }) : null, [query.data, query.error, data.today, data.users, data.visibleTrips, data.types, selected]);

    return (
        <RpSheet open onClose={onClose} title="Shared travel dates" width={500}>
            <RpSection title="Travelers">
                <div role="group" aria-label="Travelers" className="flex flex-wrap gap-2">
                    {data.users.map(user => (
                        <RpChip key={user.id} selected={selected.has(user.id)} onClick={() => setSelected(current => {
                            const next = new Set(current);
                            if (next.has(user.id)) next.delete(user.id);
                            else next.add(user.id);
                            return next;
                        })}>{user.name}</RpChip>
                    ))}
                </div>
            </RpSection>
            <div className="mt-4 flex flex-col gap-3">
                {query.error ? (
                    <p role="alert" className="text-sm text-rp-rust">Couldn’t load the calendars. Open shared dates again to retry.</p>
                ) : !result ? <p role="status" className="text-sm text-rp-muted">Checking calendars…</p>
                    : selected.size === 0 ? <p className="text-sm text-rp-muted">Select at least one traveler.</p>
                    : (
                        <>
                            <RpSection title="Dates that work">
                                {result.windows.length ? result.windows.map(window => <TravelWindowCard key={window.start} window={window} />)
                                    : <p className="text-sm text-rp-muted">No shared breaks found in the next 120 days.</p>}
                            </RpSection>
                            {result.nearMiss && (
                                <RpSection title="Near miss">
                                    <TravelWindowCard window={result.nearMiss} />
                                </RpSection>
                            )}
                            <p className="text-xs text-rp-muted">Looks 120 days ahead for 2–5-day breaks with up to 2 new leave days per traveler. Uses saved calendars and trips you can see.</p>
                        </>
                    )}
            </div>
        </RpSheet>
    );
}
