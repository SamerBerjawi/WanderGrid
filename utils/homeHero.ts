import type { Trip } from '../types';
import { ORBIT_KM } from './dashboardModel';
import { formatDateRange } from './formatters';

export interface HomeHeroFlightToday {
    code?: string;
    provider?: string;
    origin?: string;
    destination?: string;
    time?: string;
    tripId?: string;
    flightId?: string;
    liveStatus?: string;
    delayMinutes?: number;
    departureGate?: string;
    departureTerminal?: string;
}

export type HomeHeroState =
    | {
        kind: 'travel-day';
        trips: Array<{ trip: Trip; day: number }>;
        flightToday: HomeHeroFlightToday | null;
    }
    | {
        kind: 'pre-trip';
        trip: Trip;
        daysUntil: number;
        dateRange: string;
        destination: string;
    }
    | {
        kind: 'between-trips';
        km: number;
        flights: number;
        countries: number;
        cities: number;
        orbits: number;
        worldShare: number;
        storyLine: string;
        nextTrip?: { trip: Trip; daysUntil: number; dateRange: string };
    }
    | { kind: 'empty' };

/** Formats raw travel totals into a concise narrative sentence for the Home hero. */
export function travelStoryLine(km: number, countries: number, orbits?: number): string {
    const laps = orbits ?? (km / ORBIT_KM);
    const countryPhrase = `${countries} ${countries === 1 ? 'country' : 'countries'}`;
    if (laps >= 1) {
        return `${laps.toFixed(1)}× around the Earth across ${countryPhrase}.`;
    }
    if (km > 0) {
        return `${Math.round(km).toLocaleString('en-US')} km explored across ${countryPhrase}.`;
    }
    if (countries > 0) {
        return `${countryPhrase} logged so far — add a flight to chart your distance.`;
    }
    return 'Plan your next escape and watch your story unfold.';
}

export interface ResolveHomeHeroInput {
    isEmpty: boolean;
    underWay: Array<{ trip: Trip; day: number }>;
    flightNow?: HomeHeroFlightToday | null;
    next?: { trip: Trip; days: number } | null;
    totals: { km: number; flights: number; nights: number; trips: number };
    countriesCount: number;
    citiesCount: number;
    worldShare: number;
}

/**
 * Selects the single context-aware Home hero state:
 * 1. `travel-day`: an active trip today or a flight departing today
 * 2. `pre-trip`: next upcoming trip within 30 days
 * 3. `between-trips`: editorial summary + next far-out trip if any
 * 4. `empty`: no data yet
 */
export function resolveHomeHeroState(input: ResolveHomeHeroInput): HomeHeroState {
    if (input.isEmpty) return { kind: 'empty' };

    const flightToday = input.flightNow?.origin && input.flightNow?.destination ? input.flightNow : null;
    if (input.underWay.length > 0 || flightToday) {
        return {
            kind: 'travel-day',
            trips: input.underWay,
            flightToday,
        };
    }

    if (input.next?.trip && input.next.days >= 0 && input.next.days <= 30) {
        const trip = input.next.trip;
        return {
            kind: 'pre-trip',
            trip,
            daysUntil: input.next.days,
            dateRange: trip.startDate ? formatDateRange(trip.startDate, trip.endDate || trip.startDate) : 'Dates TBD',
            destination: trip.location || trip.locations?.[0]?.name || '',
        };
    }

    const orbits = input.totals.km / ORBIT_KM;
    const nextTrip = input.next?.trip && input.next.days > 30
        ? {
            trip: input.next.trip,
            daysUntil: input.next.days,
            dateRange: input.next.trip.startDate
                ? formatDateRange(input.next.trip.startDate, input.next.trip.endDate || input.next.trip.startDate)
                : 'Dates TBD',
        }
        : undefined;

    return {
        kind: 'between-trips',
        km: input.totals.km,
        flights: input.totals.flights,
        countries: input.countriesCount,
        cities: input.citiesCount,
        orbits,
        worldShare: input.worldShare,
        storyLine: travelStoryLine(input.totals.km, input.countriesCount, orbits),
        nextTrip,
    };
}
