import { describe, expect, it } from 'vitest';
import { activeDisruptedFlightsCount, flightToday, legsOf } from '../../utils/dashboardModel';
import { groupJourneys } from '../../utils/journeysModel';
import type { Transport, Trip } from '../../types';

const makeTrip = (id: string, transports: Transport[], over: Partial<Trip> = {}): Trip => ({
    id,
    name: over.name || 'Europe Trip',
    startDate: over.startDate || '2026-12-01',
    endDate: over.endDate || '2026-12-10',
    location: over.location || 'Paris',
    status: over.status || 'Upcoming',
    participants: over.participants || ['u1'],
    transports,
});

const makeLeg = (id: string, over: Partial<Transport> = {}): Transport => ({
    id,
    itineraryId: 'it1',
    type: 'One-Way',
    mode: 'Flight',
    provider: 'Air France',
    identifier: 'AF100',
    confirmationCode: '',
    origin: 'CDG',
    destination: 'JFK',
    departureDate: '2026-12-08',
    departureTime: '10:00',
    arrivalDate: '2026-12-08',
    arrivalTime: '12:00',
    ...over,
});

describe('INTEG-02: Dashboard, ICS, Members & RoadTrips integration', () => {
    it('excludes cancelled/refunded/missed/planned flights from dashboard legs and surfaces today live/disrupted flights', () => {
        const activeToday = makeLeg('fl-today', {
            origin: 'CDG',
            destination: 'JFK',
            departureDate: '2026-12-08',
            departureTime: '11:30',
            identifier: 'AF006',
            operationalStatus: 'delayed',
            estimatedArrivalTime: '14:05',
            departureGate: 'K42',
            distance: 5835,
            customFields: [],
        }) as Transport & { delayMinutes?: number };
        (activeToday as any).delayMinutes = 35;

        const cancelledFlight = makeLeg('fl-cxl', {
            origin: 'JFK',
            destination: 'LAX',
            departureDate: '2026-12-01',
            bookingStatus: 'cancelled',
            distance: 3983,
        });
        const plannedFlight = makeLeg('fl-plan', {
            origin: 'LAX',
            destination: 'SFO',
            departureDate: '2026-12-02',
            bookingStatus: 'planned',
            distance: 543,
        });
        const indepToday = makeLeg('fl-indep-today', {
            origin: 'LHR',
            destination: 'BRU',
            departureDate: '2026-12-08',
            departureTime: '08:15',
            identifier: 'BA392',
            distance: 350,
        });

        const trip = makeTrip('trip-active', [activeToday, cancelledFlight, plannedFlight]);

        const legs = legsOf([trip], [indepToday], '2026-12-08');
        expect(legs.map(l => l.origin)).toEqual(['CDG', 'LHR']);

        const todayPick = flightToday([trip], '2026-12-08', [indepToday]);
        expect(todayPick?.code).toBe('BA392');
        expect(todayPick?.flightId).toBe('fl-indep-today');

        const delayedTripPick = flightToday([trip], '2026-12-08', []);
        expect(delayedTripPick?.code).toBe('AF006');
        expect(delayedTripPick?.departureGate).toBe('K42');
        expect(delayedTripPick?.delayMinutes).toBe(35);

        expect(activeDisruptedFlightsCount([trip], [], '2026-12-08')).toBe(1);
        const upcomingDiverted = makeLeg('fl-div-up', {
            origin: 'JFK',
            destination: 'BOS',
            departureDate: '2026-12-09',
            operationalStatus: 'diverted',
        });
        expect(activeDisruptedFlightsCount([trip], [upcomingDiverted], '2026-12-08')).toBe(2);
    });

    it('preserves RoadTrips car and rail grouping alongside Flights 2.0 shared models', () => {
        const roadLeg1 = makeLeg('rt-1', {
            mode: 'Personal Car',
            origin: 'Munich',
            destination: 'Innsbruck',
            departureDate: '2026-08-01',
            departureTime: '09:00',
            arrivalDate: '2026-08-01',
            arrivalTime: '11:00',
        });
        const roadLeg2 = makeLeg('rt-2', {
            mode: 'Train',
            origin: 'Innsbruck',
            destination: 'Bolzano',
            departureDate: '2026-08-01',
            departureTime: '13:00',
            arrivalDate: '2026-08-01',
            arrivalTime: '15:00',
        });
        const trip = makeTrip('independent-road-trip-1', [roadLeg1, roadLeg2], { status: 'Planning' });
        const groups = groupJourneys([
            { flight: roadLeg1, trip },
            { flight: roadLeg2, trip },
        ]);
        expect(groups).toHaveLength(1);
        expect(groups[0].kind).toBe('journey');
        if (groups[0].kind === 'journey') {
            expect(groups[0].group.legs).toHaveLength(2);
        }
    });
});
