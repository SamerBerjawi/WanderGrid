// Moving a whole trip to other dates: when the trip's start date changes, everything planned on it can move by the same
// number of days, so a plan does not have to be made again. Pure; dates are ISO days and all arithmetic is in UTC.
import type { Accommodation, Activity, Transport, Trip } from '../types';
import { shiftDate } from './tripItinerary';

/** Whole days from one ISO date to another (negative when earlier); 0 when either is missing. */
export const daysBetween = (from: string | undefined, to: string | undefined): number => {
    if (!from || !to) return 0;
    const a = Date.parse(`${from.slice(0, 10)}T00:00:00Z`), b = Date.parse(`${to.slice(0, 10)}T00:00:00Z`);
    return Number.isNaN(a) || Number.isNaN(b) ? 0 : Math.round((b - a) / 86_400_000);
};

const move = (date: string | undefined, days: number) => (date ? shiftDate(date, days) : date);

/**
 * A leg on other dates. What was recorded on the day it was flown (actual times, gates, aircraft, the flown track,
 * the live-data mark) is dropped, because it belongs to the old day; the booking itself is kept.
 */
export const shiftTransport = <T extends Partial<Transport>>(t: T, days: number): T => {
    if (!days) return t;
    const { actualDepartureTime: _a, actualArrivalTime: _b, departureGate: _c, arrivalGate: _d, tailNumber: _e, track: _f, liveDataSource: _g, ...rest } = t;
    return { ...rest, departureDate: move(t.departureDate, days), arrivalDate: move(t.arrivalDate, days) } as T;
};

export const shiftStay = <T extends Partial<Accommodation>>(a: T, days: number): T =>
    (days ? { ...a, checkInDate: move(a.checkInDate, days), checkOutDate: move(a.checkOutDate, days) } : a);

export const shiftActivity = <T extends Partial<Activity>>(a: T, days: number): T => (days && a.date ? { ...a, date: move(a.date, days) } : a);

/**
 * The parts of a trip the trip form does not edit item by item: its stops, the plan's days, stays and day trips, and
 * the days marked as not counted. Legs, stays and activities are moved with the functions above.
 */
export const shiftTripPlan = (trip: Trip, days: number): Pick<Trip, 'locations' | 'plan' | 'excludedDates'> => {
    if (!days) return { locations: trip.locations, plan: trip.plan, excludedDates: trip.excludedDates };
    const plan = trip.plan
        ? {
            ...trip.plan,
            ...(trip.plan.days ? { days: trip.plan.days.map(d => ({ ...d, date: shiftDate(d.date, days) })) } : {}),
            ...(trip.plan.stays ? { stays: trip.plan.stays.map(s => ({ ...s, checkIn: shiftDate(s.checkIn, days), checkOut: shiftDate(s.checkOut, days) })) } : {}),
            ...(trip.plan.dayTrips ? { dayTrips: trip.plan.dayTrips.map(d => ({ ...d, date: shiftDate(d.date, days) })) } : {}),
        }
        : trip.plan;
    return {
        locations: trip.locations?.map(l => ({ ...l, startDate: move(l.startDate, days)!, endDate: move(l.endDate, days)! })),
        plan,
        excludedDates: trip.excludedDates?.map(d => shiftDate(d, days)),
    };
};

/** A whole trip moved by `days`: its dates and everything dated on it. Spending already logged keeps its own dates. */
export const shiftTrip = (trip: Trip, days: number): Trip => {
    if (!days) return trip;
    return {
        ...trip,
        startDate: shiftDate(trip.startDate, days),
        endDate: trip.endDate ? shiftDate(trip.endDate, days) : trip.endDate,
        transports: trip.transports?.map(t => shiftTransport(t, days)),
        accommodations: trip.accommodations?.map(a => shiftStay(a, days)),
        activities: trip.activities?.map(a => shiftActivity(a, days)),
        ...shiftTripPlan(trip, days),
    };
};

/** How much of a trip has dates of its own, for the form's "move the plan too" line. */
export const datedItems = (trip: Pick<Trip, 'transports' | 'accommodations' | 'activities' | 'locations' | 'plan'>) => ({
    legs: (trip.transports || []).filter(t => t.departureDate).length,
    stays: (trip.accommodations || []).filter(a => a.checkInDate).length,
    activities: (trip.activities || []).filter(a => a.date).length,
    days: (trip.plan?.days || []).length,
    stops: (trip.locations || []).filter(l => l.startDate).length,
});
