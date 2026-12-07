import { parseDateTime } from '@internationalized/date';
import type { Trip } from '../types';
import { getAirport } from '../services/airportIndex';
import { isProposed } from './tripPlan';
import type { DayItem, TripDay } from './tripItinerary';

const timeOf = (item: DayItem) => item.time?.slice(0, 5) || '';

function zoneFor(item: DayItem, day: string, trip: Trip) {
    if (item.kind === 'transport') {
        const place = item.part === 'depart' ? item.item.origin : item.item.destination;
        if (item.item.mode === 'Flight') return getAirport(place)?.tz;
        return trip.locations?.find(stop => stop.name === place)?.coordinates?.tz;
    }
    return item.item.coordinates?.tz ?? trip.locations?.find(stop => stop.startDate <= day && stop.endDate >= day)?.coordinates?.tz;
}

function instant(item: DayItem, day: string, trip: Trip) {
    const time = timeOf(item);
    if (!/^\d{2}:\d{2}$/.test(time) || item.item.plan?.timeStatus === 'unscheduled') return null;
    const value = `${day}T${time}:00`;
    const zone = zoneFor(item, day, trip);
    if (zone) {
        try { return parseDateTime(value).toDate(zone).getTime(); } catch { /* use the device clock for unknown zones */ }
    }
    const timestamp = new Date(value).getTime();
    return Number.isFinite(timestamp) ? timestamp : null;
}

export function travelDay(trip: Trip, days: TripDay[], date: string, today: string, now: Date) {
    const items = days.find(day => day.date === date)?.items ?? [];
    const candidates = days.flatMap(day => {
        if (date === today ? day.date < today : day.date !== date) return [];
        return day.items.flatMap(item => {
            if (isProposed(item.item) || (item.kind === 'transport' && item.part === 'arrive')) return [];
            const at = instant(item, day.date, trip);
            return at !== null && (date !== today || at >= now.getTime()) ? [{ item, date: day.date, at }] : [];
        });
    });
    const next = candidates.sort((a, b) => a.at - b.at)[0];
    const stays = (trip.accommodations ?? []).filter(stay =>
        !isProposed(stay) && stay.checkInDate <= date && date < stay.checkOutDate);
    return { items, next, stays };
}
