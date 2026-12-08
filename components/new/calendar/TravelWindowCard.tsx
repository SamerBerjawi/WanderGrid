import { formatDate, formatDateRange } from '../../../utils/formatters';
import type { SharedTravelWindow } from '../../../utils/sharedTravelWindows';

const leaveLabel = (days: number, unit = 'day') => `${days} ${unit}${days === 1 ? '' : 's'}`;

export function TravelWindowCard({ window, includeDates = false }: { window: SharedTravelWindow; includeDates?: boolean }) {
    return (
        <div className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset/60 p-3">
            <h4 className="text-sm font-semibold text-rp-ink">{formatDateRange(window.start, window.end)} · {leaveLabel(window.days)}</h4>
            <dl className="grid gap-2 text-sm">
                {window.travelers.map(traveler => {
                    const { blocker, conditional } = traveler;
                    const condition = conditional ?? blocker?.kind;
                    return (
                        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3" key={traveler.id}>
                            <dt className="break-words text-rp-ink">{traveler.name}</dt>
                            <dd className="text-right text-rp-muted">
                                {blocker?.kind === 'trip' ? `${leaveLabel(blocker.days)} overlap with a trip`
                                    : blocker?.kind === 'unknown' ? 'Leave balance unavailable'
                                    : blocker?.kind === 'leave' ? `${leaveLabel(blocker.days, 'leave day')} short`
                                    : traveler.leaveDays ? leaveLabel(traveler.leaveDays, 'leave day') : 'No new leave'}
                            </dd>
                            {condition === 'approval' || condition === 'holiday-coverage' ? (
                                <dd className="col-span-2 text-xs text-rp-ochre">
                                    {condition === 'approval' ? 'Conditional · leave approval' : 'Conditional · holiday data incomplete'}
                                </dd>
                            ) : null}
                            {includeDates && traveler.additionalLeave.length > 0 ? (
                                <dd className="col-span-2 text-xs text-rp-muted">
                                    {traveler.additionalLeave.map(day => `${formatDate(day.date, 'weekday-short')}${day.portion === 'am' ? ' (morning)' : day.portion === 'pm' ? ' (afternoon)' : day.days === 0.5 ? ' (half day)' : ''}`).join(', ')}
                                </dd>
                            ) : null}
                        </div>
                    );
                })}
            </dl>
        </div>
    );
}
