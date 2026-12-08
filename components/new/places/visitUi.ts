import type { VisitOutcome, VisitRecord } from '../../../backend_files/places/visitCore.mjs';
import { formatDate } from '../../../utils/formatters';
import { CalendarCheck, Prohibit, XCircle, type Icon } from '../../ui/hugeicons';

/** Words and icons for what happened at a place (WG-04). */
export const OUTCOME_LABEL: Record<VisitOutcome, string> = { visited: 'Visited', skipped: 'Skipped', canceled: 'Canceled' };
export const OUTCOME_ICON: Record<VisitOutcome, Icon> = { visited: CalendarCheck, skipped: XCircle, canceled: Prohibit };

const MONTH = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });

/** A visit's date as precise as it was recorded: a day, a month or only a year. */
export const visitDateLabel = (v: Pick<VisitRecord, 'date' | 'precision' | 'time'>): string => {
    if (v.precision === 'year') return v.date;
    if (v.precision === 'month') {
        const [y, m] = v.date.split('-').map(Number);
        return MONTH.format(new Date(y, m - 1, 1));
    }
    return [formatDate(v.date, 'short-with-year'), v.time || ''].filter(Boolean).join(' · ');
};
