import { getWanderSyncCachedData } from '../hooks/useWanderSync';
import { WorkspaceSettings, Transport } from '../types';

/**
 * Global Date & Currency Formatter Engine
 * Enforces unified formatting across WanderGrid respecting WorkspaceSettings.
 */

// Fallback format when settings are loading or unavailable
const DEFAULT_DATE_FORMAT = 'ddd D MMM, YYYY';
const DEFAULT_CURRENCY = 'USD';

/**
 * Retrieves the currently active date format from cache or local storage.
 */
export function getActiveDateFormat(overrideSettings?: WorkspaceSettings | null): string {
  if (overrideSettings?.dateFormat) return overrideSettings.dateFormat;
  const cached = getWanderSyncCachedData<WorkspaceSettings>('settings') 
    || getWanderSyncCachedData<WorkspaceSettings>('planner_settings');
  if (cached?.dateFormat) return cached.dateFormat;

  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('wandergrid_workspace_settings') : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.dateFormat) return parsed.dateFormat;
    }
  } catch {
    // Ignore storage parsing issues
  }

  return DEFAULT_DATE_FORMAT;
}

/**
 * Retrieves the currently active currency code from cache or local storage.
 */
export function getActiveCurrency(overrideSettings?: WorkspaceSettings | null): string {
  if (overrideSettings?.currency) return overrideSettings.currency;
  const cached = getWanderSyncCachedData<WorkspaceSettings>('settings') 
    || getWanderSyncCachedData<WorkspaceSettings>('planner_settings');
  if (cached?.currency) return cached.currency;

  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('wandergrid_workspace_settings') : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.currency) return parsed.currency;
    }
  } catch {
    // Ignore storage parsing issues
  }

  return DEFAULT_CURRENCY;
}

export type DateFormatterStyle = 
  | 'numeric'        // e.g. 09/02/2026 or 02/09/2026 or 2026-09-02
  | 'short'          // e.g. Sep 2 or 2 Sep
  | 'short-with-year'// e.g. Sep 2, 2026 or 2 Sep 2026
  | 'medium'         // e.g. Sep 2, 2026
  | 'long'           // e.g. September 2, 2026
  | 'weekday-short'  // e.g. Wed, Sep 2 or Wed, 2 Sep
  | 'weekday-long'   // e.g. Wednesday, Sep 2, 2026
  | 'month-year'    // e.g. Sep 2026
  | 'month-short';   // e.g. Sep

// One formatter per name style, made once: toLocaleDateString builds a new formatter on every call, which made long
// lists of dates (a Trip Studio plan has hundreds) spend most of their render time here. Same output.
const NAME_FORMAT = {
  monthShort: new Intl.DateTimeFormat('en-US', { month: 'short' }),
  monthLong: new Intl.DateTimeFormat('en-US', { month: 'long' }),
  weekdayShort: new Intl.DateTimeFormat('en-US', { weekday: 'short' }),
  weekdayLong: new Intl.DateTimeFormat('en-US', { weekday: 'long' }),
};

/**
 * Safely parse date value into a valid Date object or null
 */
function parseSafeDate(date: string | Date | number | null | undefined): Date | null {
  if (!date) return null;
  if (date instanceof Date) return isNaN(date.getTime()) ? null : date;
  
  if (typeof date === 'string') {
    // If it's a date-only string like YYYY-MM-DD, parse as local or resilient date
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      const [y, m, d] = date.split('-').map(Number);
      return new Date(y, m - 1, d);
    }
  }
  const parsed = new Date(date);
  return isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Format a single date value according to style and active workspace settings.
 */
export function formatDate(
  date: string | Date | number | null | undefined,
  style: DateFormatterStyle = 'short-with-year',
  settingsOrFormat?: WorkspaceSettings | string | null
): string {
  const d = parseSafeDate(date);
  if (!d) return 'TBD';

  const formatPreference = typeof settingsOrFormat === 'string' 
    ? settingsOrFormat 
    : getActiveDateFormat(settingsOrFormat);

  const isDayFirst = formatPreference === 'DD/MM/YYYY';
  const isIso = formatPreference === 'YYYY-MM-DD';
  const isCustomWeekday = formatPreference === 'ddd D MMM, YYYY' 
    || formatPreference === 'Mon 21 Sep, 2026'
    || formatPreference === 'EEE d MMM, yyyy'
    || formatPreference === 'ddd DD MMM, YYYY';

  const year = d.getFullYear();
  const monthNum = String(d.getMonth() + 1).padStart(2, '0');
  const dayNum = String(d.getDate()).padStart(2, '0');

  const monthShort = NAME_FORMAT.monthShort.format(d);
  const monthLong = NAME_FORMAT.monthLong.format(d);
  const weekdayShort = NAME_FORMAT.weekdayShort.format(d);
  const weekdayLong = NAME_FORMAT.weekdayLong.format(d);

  switch (style) {
    case 'numeric':
      if (isIso) return `${year}-${monthNum}-${dayNum}`;
      if (isDayFirst) return `${dayNum}/${monthNum}/${year}`;
      if (isCustomWeekday) return `${weekdayShort} ${d.getDate()} ${monthShort}, ${year}`;
      return `${monthNum}/${dayNum}/${year}`;

    case 'short':
      if (isIso) return `${monthNum}-${dayNum}`;
      if (isCustomWeekday) return `${weekdayShort} ${d.getDate()} ${monthShort}`;
      return isDayFirst ? `${d.getDate()} ${monthShort}` : `${monthShort} ${d.getDate()}`;

    case 'short-with-year':
      if (isIso) return `${year}-${monthNum}-${dayNum}`;
      if (isCustomWeekday) return `${weekdayShort} ${d.getDate()} ${monthShort}, ${year}`;
      return isDayFirst ? `${d.getDate()} ${monthShort} ${year}` : `${monthShort} ${d.getDate()}, ${year}`;

    case 'medium':
      if (isIso) return `${year}-${monthNum}-${dayNum}`;
      if (isCustomWeekday) return `${weekdayShort} ${d.getDate()} ${monthShort}, ${year}`;
      return isDayFirst ? `${d.getDate()} ${monthShort}, ${year}` : `${monthShort} ${d.getDate()}, ${year}`;

    case 'long':
      if (isIso) return `${year}-${monthNum}-${dayNum}`;
      if (isCustomWeekday) return `${weekdayLong} ${d.getDate()} ${monthLong}, ${year}`;
      return isDayFirst ? `${d.getDate()} ${monthLong} ${year}` : `${monthLong} ${d.getDate()}, ${year}`;

    case 'weekday-short':
      if (isIso) return `${weekdayShort}, ${year}-${monthNum}-${dayNum}`;
      if (isCustomWeekday) return `${weekdayShort} ${d.getDate()} ${monthShort}`;
      return isDayFirst 
        ? `${weekdayShort}, ${d.getDate()} ${monthShort}` 
        : `${weekdayShort}, ${monthShort} ${d.getDate()}`;

    case 'weekday-long':
      if (isIso) return `${weekdayLong}, ${year}-${monthNum}-${dayNum}`;
      if (isCustomWeekday) return `${weekdayLong} ${d.getDate()} ${monthLong}, ${year}`;
      return isDayFirst 
        ? `${weekdayLong}, ${d.getDate()} ${monthLong} ${year}` 
        : `${weekdayLong}, ${monthLong} ${d.getDate()}, ${year}`;

    case 'month-year':
      if (isIso) return `${year}-${monthNum}`;
      return `${monthShort} ${year}`;

    case 'month-short':
      return monthShort;

    default:
      if (isIso) return `${year}-${monthNum}-${dayNum}`;
      if (isCustomWeekday) return `${weekdayShort} ${d.getDate()} ${monthShort}, ${year}`;
      return isDayFirst ? `${d.getDate()} ${monthShort} ${year}` : `${monthShort} ${d.getDate()}, ${year}`;
  }
}

/**
 * Formats a date range cleanly (e.g. "Mon 21 – Fri 25 Sep, 2026" or "Sep 2 – Sep 10, 2026" or "2026-09-02 – 2026-09-10")
 */
export function formatDateRange(
  startDate: string | Date | number | null | undefined,
  endDate: string | Date | number | null | undefined,
  settingsOrFormat?: WorkspaceSettings | string | null
): string {
  const s = parseSafeDate(startDate);
  const e = parseSafeDate(endDate);

  if (!s && !e) return 'TBD';
  if (!s && e) return formatDate(e, 'short-with-year', settingsOrFormat);
  if (s && !e) return formatDate(s, 'short-with-year', settingsOrFormat);
  if (!s || !e) return 'TBD';

  const formatPreference = typeof settingsOrFormat === 'string' 
    ? settingsOrFormat 
    : getActiveDateFormat(settingsOrFormat);
  const isDayFirst = formatPreference === 'DD/MM/YYYY';
  const isIso = formatPreference === 'YYYY-MM-DD';
  const isCustomWeekday = formatPreference === 'ddd D MMM, YYYY' 
    || formatPreference === 'Mon 21 Sep, 2026'
    || formatPreference === 'EEE d MMM, yyyy'
    || formatPreference === 'ddd DD MMM, YYYY';

  const sYear = s.getFullYear();
  const eYear = e.getFullYear();
  const sMonth = NAME_FORMAT.monthShort.format(s);
  const eMonth = NAME_FORMAT.monthShort.format(e);
  const sWeekday = NAME_FORMAT.weekdayShort.format(s);
  const eWeekday = NAME_FORMAT.weekdayShort.format(e);
  const sDay = s.getDate();
  const eDay = e.getDate();

  // Same day
  if (s.getTime() === e.getTime()) {
    return formatDate(s, 'short-with-year', settingsOrFormat);
  }

  // ISO Format Range: YYYY-MM-DD – YYYY-MM-DD
  if (isIso) {
    return `${formatDate(s, 'numeric', settingsOrFormat)} – ${formatDate(e, 'numeric', settingsOrFormat)}`;
  }

  // Custom Weekday Format Range (Mon 21 – Fri 25 Sep, 2026)
  if (isCustomWeekday) {
    // Same month & year
    if (sYear === eYear && sMonth === eMonth) {
      return `${sWeekday} ${sDay} – ${eWeekday} ${eDay} ${sMonth}, ${sYear}`;
    }
    // Same year, different months
    if (sYear === eYear) {
      return `${sWeekday} ${sDay} ${sMonth} – ${eWeekday} ${eDay} ${eMonth}, ${sYear}`;
    }
    // Different years
    return `${sWeekday} ${sDay} ${sMonth}, ${sYear} – ${eWeekday} ${eDay} ${eMonth}, ${eYear}`;
  }

  // Same month & year
  if (sYear === eYear && sMonth === eMonth) {
    if (isDayFirst) {
      return `${sDay} – ${eDay} ${sMonth} ${sYear}`;
    }
    return `${sMonth} ${sDay} – ${eDay}, ${sYear}`;
  }

  // Same year, different months
  if (sYear === eYear) {
    if (isDayFirst) {
      return `${sDay} ${sMonth} – ${eDay} ${eMonth} ${sYear}`;
    }
    return `${sMonth} ${sDay} – ${eMonth} ${eDay}, ${sYear}`;
  }

  // Different years
  if (isDayFirst) {
    return `${sDay} ${sMonth} ${sYear} – ${eDay} ${eMonth} ${eYear}`;
  }
  return `${sMonth} ${sDay}, ${sYear} – ${eMonth} ${eDay}, ${sYear}`;
}

/**
 * Formats a monetary amount into a standardized currency string using Intl.NumberFormat.
 */
export function formatCurrency(
  amount: number | string | null | undefined,
  currencyCode?: string,
  options?: Intl.NumberFormatOptions
): string {
  const numericAmount = typeof amount === 'string' ? parseFloat(amount) : Number(amount ?? 0);
  if (isNaN(numericAmount)) return '$0';

  const curr = currencyCode || getActiveCurrency();
  
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: curr,
      maximumFractionDigits: 2,
      minimumFractionDigits: Number.isInteger(numericAmount) ? 0 : 2,
      ...options
    }).format(numericAmount);
  } catch {
    // Fallback if currency code is unknown
    return `$${numericAmount.toLocaleString('en-US')}`;
  }
}

/**
 * Returns symbol for currency code (e.g. "USD" -> "$", "EUR" -> "€")
 */
export function getCurrencySymbol(currencyCode?: string): string {
  const code = currencyCode || getActiveCurrency();
  try {
    const formatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: code });
    const parts = formatter.formatToParts(0);
    const symbolPart = parts.find(p => p.type === 'currency');
    return symbolPart ? symbolPart.value : '$';
  } catch {
    return '$';
  }
}

/**
 * Calculates total transport cost for a list of transport legs.
 * 
 * TODO: Deeper architectural fix — store cost once per itinerary at the itinerary level
 * instead of per-leg-with-a-convention. For now, aggregate by itineraryId (or id)
 * to avoid double counting or zeroing out cost when leg index 0 is deleted/isolated.
 */
export function calculateTransportCost(transports?: (Transport | Partial<Transport>)[] | null): number {
  if (!transports || transports.length === 0) return 0;

  const groupCosts: Record<string, number> = {};

  for (const t of transports) {
    if (!t) continue;
    const key = t.itineraryId || t.id || `leg_${Math.random()}`;
    const cost = typeof t.cost === 'number' && !isNaN(t.cost) ? t.cost : 0;

    // Aggregate by itineraryId: pick the first non-zero cost encountered, or retain initial 0
    if (groupCosts[key] === undefined || (groupCosts[key] === 0 && cost > 0)) {
      groupCosts[key] = cost;
    }
  }

  return Object.values(groupCosts).reduce((sum, c) => sum + c, 0);
}
