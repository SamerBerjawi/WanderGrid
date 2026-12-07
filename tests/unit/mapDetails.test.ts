import { describe, expect, it } from 'vitest';
import { buildMapModel } from '../../components/new/map/mapModel';
import { buildAirportIntel, buildCountryIntel, buildRouteIntel } from '../../utils/mapDetails';
import type { ScratchCityPin } from '../../hooks/useExpeditionMapData';
import type { Trip, User } from '../../types';

const makeUsers = (): User[] => [
    { id: 'u1', name: 'Sam', role: 'Admin', leaveBalance: 20, takenLeave: 0, allowance: 20 },
    { id: 'u2', name: 'Maya', role: 'Partner', leaveBalance: 20, takenLeave: 0, allowance: 20 },
];

describe('mapDetails (UX-05)', () => {
    it('builds country intelligence distinguishing confirmed vs transit trips without inventing missing dates', () => {
        const trips: Trip[] = [
            {
                id: 'tr-jp',
                name: 'Japan Spring',
                location: 'Tokyo, Japan',
                startDate: '2025-04-01',
                endDate: '2025-04-10',
                status: 'Past',
                participants: ['u1', 'u2'],
                coordinates: { lat: 35.676, lng: 139.65, countryCode: 'JP', country: 'Japan' },
                transports: [
                    {
                        id: 'l-nrt',
                        itineraryId: 'i1',
                        type: 'One-Way',
                        mode: 'Flight',
                        provider: 'ANA',
                        identifier: 'NH212',
                        confirmationCode: '',
                        origin: 'LHR',
                        destination: 'HND',
                        originLat: 51.47,
                        originLng: -0.45,
                        destLat: 35.549,
                        destLng: 139.779,
                        departureDate: '2025-04-01',
                        departureTime: '11:00',
                        arrivalDate: '2025-04-02',
                        arrivalTime: '08:00',
                    },
                ],
            },
            {
                id: 'tr-layover',
                name: 'Transit Stop',
                location: 'Seoul',
                startDate: '2025-08-01',
                endDate: '2025-08-12',
                status: 'Past',
                participants: ['u1'],
                transports: [
                    {
                        id: 'l-lay',
                        itineraryId: 'i2',
                        type: 'One-Way',
                        mode: 'Flight',
                        provider: 'JAL',
                        identifier: 'JL1',
                        confirmationCode: '',
                        origin: 'SFO',
                        destination: 'NRT',
                        originLat: 37.62,
                        originLng: -122.38,
                        destLat: 35.764,
                        destLng: 140.386,
                        departureDate: '2025-08-01',
                        departureTime: '12:00',
                        arrivalDate: '2025-08-02',
                        arrivalTime: '16:00',
                        isLayover: true,
                    },
                ],
            },
            {
                id: 'tr-undated',
                name: 'Someday Kyoto',
                location: 'Kyoto, Japan',
                startDate: '',
                endDate: '',
                status: 'Planning',
                participants: ['u1'],
            },
        ];

        const pins: ScratchCityPin[] = [
            {
                id: 'pin-tokyo',
                name: 'Tokyo',
                lat: 35.676,
                lng: 139.65,
                countryCode: 'JP',
                statuses: ['visited'],
                tripIds: ['tr-jp'],
                source: 'both',
            },
        ];

        const intel = buildCountryIntel('JP', 'Japan', trips, pins, makeUsers(), '2026-06-15');
        expect(intel.confirmedTripCount).toBe(2); // tr-jp + tr-undated
        expect(intel.transitOnlyTripCount).toBe(1); // tr-layover
        expect(intel.pastTrips).toHaveLength(2);
        expect(intel.planningTrips).toHaveLength(1);
        expect(intel.planningTrips[0].firstDate).toBeNull();
        expect(intel.firstVisitDate).toBe('2025-04-01');
        expect(intel.lastVisitDate).toBe('2025-04-10');
        expect(intel.travelDays).toBe(10);
        expect(intel.cities.map(c => c.id)).toEqual(['pin-tokyo']);
        expect(intel.travelers.map(t => t.name)).toEqual(['Maya', 'Sam']);
    });

    it('builds airport and route intelligence with directional legs and carriers', () => {
        const roundTrip: Trip = {
            id: 't-rt',
            name: 'London Hop',
            location: 'Paris',
            startDate: '2026-03-01',
            endDate: '2026-03-05',
            status: 'Past',
            participants: ['u1'],
            transports: [
                {
                    id: 'out',
                    itineraryId: 'i1',
                    type: 'Round Trip',
                    mode: 'Flight',
                    provider: 'British Airways',
                    identifier: 'BA304',
                    confirmationCode: '',
                    origin: 'LHR',
                    destination: 'CDG',
                    originLat: 51.47,
                    originLng: -0.45,
                    destLat: 49.01,
                    destLng: 2.55,
                    departureDate: '2026-03-01',
                    departureTime: '09:00',
                    arrivalDate: '2026-03-01',
                    arrivalTime: '11:20',
                    distance: 344,
                },
                {
                    id: 'ret',
                    itineraryId: 'i1',
                    type: 'Round Trip',
                    mode: 'Flight',
                    provider: 'Air France',
                    identifier: 'AF1680',
                    confirmationCode: '',
                    origin: 'CDG',
                    destination: 'LHR',
                    originLat: 49.01,
                    originLng: 2.55,
                    destLat: 51.47,
                    destLng: -0.45,
                    departureDate: '2026-03-05',
                    departureTime: '18:00',
                    arrivalDate: '2026-03-05',
                    arrivalTime: '18:25',
                    distance: 344,
                },
            ],
        };

        const model = buildMapModel([roundTrip], { mode: 'all', groupAirports: false, today: '2026-06-15' });
        const lhr = model.airports.find(a => a.id === 'LHR')!;
        const lhrIntel = buildAirportIntel(lhr, model);
        expect(lhrIntel.departures).toBe(1);
        expect(lhrIntel.arrivals).toBe(1);
        expect(lhrIntel.distinctJourneys).toBe(2);
        expect(lhrIntel.carriers.map(c => c.name)).toEqual(['Air France', 'British Airways']);
        expect(lhrIntel.firstDate).toBe('2026-03-01');
        expect(lhrIntel.lastDate).toBe('2026-03-05');

        const route = model.routes[0];
        const routeIntel = buildRouteIntel(route);
        expect(routeIntel.allLegs).toHaveLength(2);
        expect(routeIntel.forwardLegs).toHaveLength(1);
        expect(routeIntel.reverseLegs).toHaveLength(1);
        expect(routeIntel.distinctTrips).toBe(1);
        expect(routeIntel.operators).toHaveLength(2);
    });
});
