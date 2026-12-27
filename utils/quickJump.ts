import type { Trip } from '../types';
import { PATHS } from './routes';
import { canonicalCountryName, normalizeCountryCode } from '../services/countryRegistry';
import { getFlagEmoji } from '../services/routeCorridor';
import { formatDate } from './formatters';

export type QuickJumpCategory = 'page' | 'trip' | 'country' | 'flight' | 'action';

export interface QuickJumpItem {
  id: string;
  category: QuickJumpCategory;
  title: string;
  subtitle?: string;
  badge?: string;
  keywords: string;
  path?: string;
  actionId?: 'toggle-theme';
}

export interface QuickJumpVisitedRecord {
  id?: string;
  type?: string;
  code?: string;
  countryCode?: string;
  name?: string;
  status?: string;
  lived?: boolean;
  isLived?: boolean;
  isWishlist?: boolean;
  visited?: boolean;
  upcoming?: boolean;
}

export interface QuickJumpFlightRecord {
  id?: string;
  origin?: string;
  destination?: string;
  originCode?: string;
  destCode?: string;
  carrier?: string;
  airline?: string;
  flightNumber?: string;
  departureDate?: string;
  aircraft?: string;
  aircraftType?: string;
  tripId?: string;
  tripName?: string;
}

const CORE_PAGES: Array<{ path: string; title: string; subtitle: string; keywords: string }> = [
  { path: PATHS.dashboard, title: 'Dashboard', subtitle: 'Overview & travel hero', keywords: 'home summary overview' },
  { path: PATHS.trips, title: 'Trips', subtitle: 'All journeys & plans', keywords: 'planner itineraries journeys' },
  { path: PATHS.flights, title: 'Flights', subtitle: 'Logbook, passport & fleet', keywords: 'aviation planes airlines airports delays' },
  { path: PATHS.calendar, title: 'Calendar', subtitle: 'Leave & travel timeline', keywords: 'schedule dates holidays leave' },
  { path: PATHS.atlas, title: 'Atlas', subtitle: 'Countries, cities & places', keywords: 'world passport visited wishlist' },
  { path: PATHS.activities, title: 'Moves', subtitle: 'Hikes, rides & runs', keywords: 'activities strava sports workouts' },
  { path: PATHS.map, title: 'Map', subtitle: 'Interactive routes & globe', keywords: 'globe routes explore worldmap' },
  { path: PATHS.roadtrips, title: 'Road trips', subtitle: 'Overland drives & rail', keywords: 'driving trains rail overland' },
  { path: PATHS.studio, title: 'Trip Studio', subtitle: 'Draft & plan itineraries', keywords: 'studio planner draft builder' },
  { path: PATHS.settings, title: 'Settings', subtitle: 'Preferences, sync & backup', keywords: 'preferences theme backup restore account' },
];

const CATEGORY_ORDER: Record<QuickJumpCategory, number> = {
  trip: 0,
  country: 1,
  flight: 2,
  page: 3,
  action: 4,
};

const countryStatusLabel = (v: QuickJumpVisitedRecord): string => {
  const s = (v.status || '').toLowerCase();
  if (v.isLived || v.lived || s.includes('lived') || s.includes('live')) return 'Lived';
  if (v.isWishlist || s.includes('wish')) return 'Wishlist';
  if (v.upcoming || s.includes('upcom') || s.includes('plan')) return 'Upcoming';
  return 'Visited';
};

export function buildQuickJumpIndex(input: {
  trips?: Trip[];
  visited?: QuickJumpVisitedRecord[];
  flights?: QuickJumpFlightRecord[];
  hiddenPaths?: string[];
  isDark?: boolean;
}): QuickJumpItem[] {
  const { trips = [], visited = [], flights = [], hiddenPaths = [], isDark = false } = input;
  const hidden = new Set(hiddenPaths);
  const items: QuickJumpItem[] = [];

  for (const page of CORE_PAGES) {
    if (hidden.has(page.path)) continue;
    items.push({
      id: `page:${page.path}`,
      category: 'page',
      title: page.title,
      subtitle: page.subtitle,
      keywords: `${page.title} ${page.subtitle} ${page.keywords}`.toLowerCase(),
      path: page.path,
    });
  }

  const activeTrips = trips
    .filter((t) => t && t.id && !t.archived)
    .slice()
    .sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));

  for (const trip of activeTrips) {
    const startLabel = trip.startDate ? formatDate(trip.startDate, 'short-with-year') : '';
    const subtitleParts = [trip.location || '', startLabel].filter(Boolean);
    const title = trip.name || trip.location || 'Untitled trip';
    items.push({
      id: `trip:${trip.id}`,
      category: 'trip',
      title,
      subtitle: subtitleParts.join(' · ') || 'Trip',
      badge: trip.startDate ? trip.startDate.slice(0, 4) : undefined,
      keywords: `${title} ${trip.location || ''} ${trip.startDate || ''} ${trip.classification || ''}`.toLowerCase(),
      path: PATHS.trip(trip.id),
    });
  }

  const seenCountries = new Set<string>();
  for (const v of visited) {
    if (!v) continue;
    if (v.type && v.type.toLowerCase() !== 'country') continue;
    const rawCode = v.code || v.countryCode || '';
    const code = normalizeCountryCode(rawCode);
    if (!code || code.length < 2 || seenCountries.has(code)) continue;
    seenCountries.add(code);
    const name = canonicalCountryName(code, v.name || code);
    const flag = getFlagEmoji(code.slice(0, 2));
    const status = countryStatusLabel(v);
    items.push({
      id: `country:${code}`,
      category: 'country',
      title: flag ? `${flag} ${name}` : name,
      subtitle: status,
      badge: code,
      keywords: `${name} ${code} ${status} country atlas`.toLowerCase(),
      path: `${PATHS.atlas}?country=${encodeURIComponent(code)}`,
    });
  }

  const sortedFlights = flights
    .filter((f) => f && (f.origin || f.originCode) && (f.destination || f.destCode))
    .slice()
    .sort((a, b) => (b.departureDate || '').localeCompare(a.departureDate || ''))
    .slice(0, 150);

  for (let i = 0; i < sortedFlights.length; i++) {
    const f = sortedFlights[i];
    const orig = (f.originCode || f.origin || '').trim();
    const dest = (f.destCode || f.destination || '').trim();
    const title = `${orig} → ${dest}`;
    const carrier = f.carrier || f.airline || '';
    const fn = f.flightNumber || '';
    const dateLabel = f.departureDate ? formatDate(f.departureDate, 'short-with-year') : '';
    const aircraft = f.aircraft || f.aircraftType || '';
    const subtitle = [[carrier, fn].filter(Boolean).join(' '), dateLabel, aircraft].filter(Boolean).join(' · ') || 'Flight';
    const hasLinkedTrip = Boolean(f.tripId && f.tripId !== 'unassigned');
    items.push({
      id: `flight:${f.id || `${orig}-${dest}-${i}`}`,
      category: 'flight',
      title,
      subtitle,
      badge: fn || undefined,
      keywords: `${orig} ${dest} ${carrier} ${fn} ${dateLabel} ${aircraft} ${f.tripName || ''} flight`.toLowerCase(),
      path: hasLinkedTrip ? PATHS.trip(f.tripId!) : PATHS.flights,
    });
  }

  items.push({
    id: 'action:toggle-theme',
    category: 'action',
    title: isDark ? 'Switch to light mode' : 'Switch to dark mode',
    subtitle: 'Appearance',
    keywords: 'theme dark light appearance mode switch toggle',
    actionId: 'toggle-theme',
  });

  return items;
}

const scoreItem = (item: QuickJumpItem, fullQuery: string, tokens: string[]): number => {
  const titleLower = item.title.toLowerCase();
  const haystack = `${titleLower} ${(item.subtitle || '').toLowerCase()} ${(item.badge || '').toLowerCase()} ${item.keywords}`;
  if (!tokens.every((tok) => haystack.includes(tok))) return -1;

  if (titleLower === fullQuery || (item.badge || '').toLowerCase() === fullQuery) return 100;
  if (titleLower.startsWith(fullQuery)) return 80;
  const words = titleLower.split(/[\s→·/-]+/).filter(Boolean);
  if (words.some((w) => w.startsWith(fullQuery))) return 60;
  if (titleLower.includes(fullQuery)) return 40;
  return 25;
};

export function searchQuickJump(items: QuickJumpItem[], query: string, limit = 24): QuickJumpItem[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    const pages = items.filter((i) => i.category === 'page');
    const recentTrips = items.filter((i) => i.category === 'trip').slice(0, 4);
    const actions = items.filter((i) => i.category === 'action');
    return [...recentTrips, ...pages, ...actions].slice(0, limit);
  }

  const tokens = normalized.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: QuickJumpItem; score: number; index: number }> = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const score = scoreItem(item, normalized, tokens);
    if (score >= 0) scored.push({ item, score, index: i });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const catDiff = CATEGORY_ORDER[a.item.category] - CATEGORY_ORDER[b.item.category];
    if (catDiff !== 0) return catDiff;
    return a.index - b.index;
  });

  return scored.slice(0, limit).map((entry) => entry.item);
}
