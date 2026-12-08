import { describe, expect, it } from 'vitest';
import {
    bcbpToTransports,
    exportFlightsTrackGeoJson,
    exportFlightsTrackGpx,
    parseBcbpString,
    parseFlightyCsv,
    parseIcsFlights,
    parseMyFlightradar24Csv,
} from '../../utils/flightDocuments';
import { flight, record } from './helpers';

describe('DOC-01 IATA BCBP & ICS document extraction', () => {
    it('decodes single and multi-leg IATA BCBP boarding passes accurately without inventing barcodes', () => {
        const leg1 = 'M1' + 'DOE/JOHN'.padEnd(20, ' ') + 'E' + 'ABC123 '.padEnd(7, ' ') + 'BRU' + 'JFK' + 'DL ' + '0402 ' + '300' + 'Y' + '012A' + '0001 ' + '0' + '00';
        const parsed1 = parseBcbpString(leg1, 2026);
        expect(parsed1).toHaveLength(1);
        expect(parsed1[0]).toMatchObject({
            passengerName: 'DOE/JOHN',
            confirmationCode: 'ABC123',
            origin: 'BRU',
            destination: 'JFK',
            carrierCode: 'DL',
            flightNumber: '402',
            identifier: 'DL402',
            departureDate: '2026-10-27',
            travelClass: 'Economy',
            seatNumber: '12A',
        });

        const leg2 =
            'M2' + 'DOE/JOHN'.padEnd(20, ' ') + 'E' +
            'XYZ999 ' + 'BRU' + 'AMS' + 'KL ' + '1720 ' + '300' + 'J' + '002A' + '0001 ' + '0' + '00' +
            'XYZ999 ' + 'AMS' + 'JFK' + 'KL ' + '0641 ' + '300' + 'J' + '003K' + '0002 ' + '0' + '00';
        const transports = bcbpToTransports(parseBcbpString(leg2, 2026));
        expect(transports).toHaveLength(2);
        expect(transports[0]).toMatchObject({ origin: 'BRU', destination: 'AMS', identifier: 'KL1720', seatNumber: '2A', travelClass: 'Business' });
        expect(transports[1]).toMatchObject({ origin: 'AMS', destination: 'JFK', identifier: 'KL641', seatNumber: '3K', travelClass: 'Business' });
        expect(parseBcbpString('NOT-A-BCBP')).toEqual([]);
    });

    it('unfolds RFC 5545 ICS events into flight segments', () => {
        const ics = [
            'BEGIN:VCALENDAR',
            'BEGIN:VEVENT',
            'SUMMARY:Flight KL 641 AM',
            ' S -> JFK',
            'DTSTART:20261208T092000Z',
            'DTEND:20261208T171500Z',
            'END:VEVENT',
            'END:VCALENDAR',
        ].join('\r\n');

        const parsed = parseIcsFlights(ics);
        expect(parsed).toHaveLength(1);
        expect(parsed[0]).toMatchObject({
            origin: 'AMS',
            destination: 'JFK',
            identifier: 'KL641',
            departureDate: '2026-12-08',
            departureTime: '09:20',
            arrivalTime: '17:15',
        });
    });
});

describe('DOC-02 Flighty, myFlightradar24 CSV & track exports', () => {
    it('parses Flighty and myFlightradar24 CSV formats cleanly', () => {
        const flightyCsv = [
            'Date,Airline,Flight,From,To,Gate Departure (Scheduled),Gate Departure (Actual),Gate Arrival (Scheduled),Gate Arrival (Actual),Aircraft Type Name,Tail Number,Seat,Cabin Class,PNR',
            '2025-10-10,SN,123,BRU,NRT,2025-10-10T13:10,2025-10-10T13:20,2025-10-11T09:30,2025-10-11T09:35,Airbus A350-900,OO-SFA,4A,Business,PNR123',
        ].join('\n');
        const fy = parseFlightyCsv(flightyCsv);
        expect(fy).toHaveLength(1);
        expect(fy[0]).toMatchObject({
            identifier: 'SN123',
            origin: 'BRU',
            destination: 'NRT',
            actualDepartureTime: '13:20',
            actualArrivalTime: '09:35',
            tailNumber: 'OO-SFA',
            travelClass: 'Business',
        });

        const fr24Csv = [
            'Date,Flight number,From,To,Dep time,Arr time,Airline,Aircraft,Registration,Seat number,Seat type,Flight class',
            '2024-06-05,BA175,London Heathrow (LHR),New York JFK (JFK),10:00,13:05,British Airways (BA/BAW),Boeing 777-300ER,G-STBA,32C,Aisle,Economy',
        ].join('\n');
        const fr = parseMyFlightradar24Csv(fr24Csv);
        expect(fr).toHaveLength(1);
        expect(fr[0]).toMatchObject({
            origin: 'LHR',
            destination: 'JFK',
            tailNumber: 'G-STBA',
            seatNumber: '32C',
            seatType: 'Aisle',
        });
    });

    it('exports recorded tracks as valid GeoJSON and GPX', () => {
        const r = record(flight('tr1', 'AMS', 'LHR', '2026-12-08', '09:00', '2026-12-08', '09:30', {
            track: [[4.76, 52.31], [-0.45, 51.47]],
            trackMetadata: { source: 'opensky', coverageRatio: 0.95, isPartial: false, segmentCount: 1, actualDistanceKm: 370 },
        }));
        const gj = JSON.parse(exportFlightsTrackGeoJson([r]));
        expect(gj.type).toBe('FeatureCollection');
        expect(gj.features[0].properties.trackBasis).toBe('verified_full');
        const gpx = exportFlightsTrackGpx([r]);
        expect(gpx).toContain('<trkpt lat="52.31" lon="4.76" />');
    });

    it('does not bridge a recorded gap in bulk track exports', () => {
        const r = record(flight('gap', 'AMS', 'LHR', '2026-12-08', '09:00', '2026-12-08', '09:30', {
            trackTelemetry: [
                { lat: 52.3, lng: 4.76 }, { lat: 52.3, lng: 4.7 },
                { lat: 52.3, lng: 4.6, segmentStart: true }, { lat: 52.3, lng: 4.5 },
            ],
        }));
        const [feature] = JSON.parse(exportFlightsTrackGeoJson([r])).features;
        expect(feature.geometry.type).toBe('MultiLineString');
        expect(feature.geometry.coordinates.map((line: unknown[]) => line.length)).toEqual([2, 2]);
        expect(exportFlightsTrackGpx([r]).match(/<trkseg>/g)).toHaveLength(2);
    });
});
