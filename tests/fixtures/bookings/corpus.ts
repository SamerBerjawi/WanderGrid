// WG-09 booking corpus: made-up confirmations in the shapes real ones take (schema.org markup in a MIME email,
// airline/rail/hotel text, PDF-like text, several languages, cancellations, mixed emails, a boarding-pass barcode).
// Every name, code, number and address is invented. `expect` lists what a correct reading finds, by kind, with the
// fields that identify each booking; `cancelled` counts bookings the email cancels (they must not be imported).

export interface Expected {
    kind: 'transport' | 'stay' | 'activity';
    /** Transport: mode, identifier (no spaces), origin, destination, departureDate, departureTime. */
    mode?: string; identifier?: string; origin?: string; destination?: string; departureDate?: string; departureTime?: string;
    /** Stay: name, checkInDate, checkOutDate. Activity: title, date, time. */
    name?: string; checkInDate?: string; checkOutDate?: string; title?: string; date?: string; time?: string;
    confirmationCode?: string;
}
export interface CorpusCase { id: string; format: 'eml' | 'html' | 'text' | 'pdf-text' | 'barcode'; lang: string; input: string; expect: Expected[]; cancelled?: number }

const mime = (subject: string, html: string, date = 'Mon, 12 Jan 2026 09:00:00 +0100') => `From: "Bookings" <noreply@example.test>
To: traveller@example.test
Subject: ${subject}
Date: ${date}
MIME-Version: 1.0
Content-Type: multipart/alternative; boundary="b1"

--b1
Content-Type: text/plain; charset=utf-8

See the HTML part.

--b1
Content-Type: text/html; charset=utf-8

${html}
--b1--
`;
const ld = (o: unknown) => `<html><head><script type="application/ld+json">${JSON.stringify(o)}</script></head><body><p>Thanks for booking.</p></body></html>`;

export const CORPUS: CorpusCase[] = [
    {
        id: 'schema-flight', format: 'eml', lang: 'en',
        input: mime('Your flight to Lisbon', ld({ '@context': 'http://schema.org', '@type': 'FlightReservation', reservationNumber: 'QX7PLM', reservationStatus: 'http://schema.org/ReservationConfirmed',
            reservationFor: { '@type': 'Flight', flightNumber: '1234', airline: { '@type': 'Airline', name: 'Example Air', iataCode: 'XA' },
                departureAirport: { '@type': 'Airport', iataCode: 'BRU' }, arrivalAirport: { '@type': 'Airport', iataCode: 'LIS' },
                departureTime: '2026-03-03T06:05:00+01:00', arrivalTime: '2026-03-03T07:50:00+00:00' } })),
        expect: [{ kind: 'transport', mode: 'Flight', identifier: 'XA1234', origin: 'BRU', destination: 'LIS', departureDate: '2026-03-03', departureTime: '06:05', confirmationCode: 'QX7PLM' }],
    },
    {
        id: 'schema-hotel', format: 'eml', lang: 'en',
        input: mime('Booking confirmed: Imaginary Harbour Hotel', ld({ '@context': 'http://schema.org', '@type': 'LodgingReservation', reservationNumber: '88412203',
            reservationFor: { '@type': 'LodgingBusiness', name: 'Imaginary Harbour Hotel', address: { '@type': 'PostalAddress', streetAddress: '1 Made-up Quay', addressLocality: 'Lisbon', addressCountry: 'PT' } },
            checkinDate: '2026-03-03T15:00:00+00:00', checkoutDate: '2026-03-07T11:00:00+00:00' })),
        expect: [{ kind: 'stay', name: 'Imaginary Harbour Hotel', checkInDate: '2026-03-03', checkOutDate: '2026-03-07', confirmationCode: '88412203' }],
    },
    {
        id: 'schema-train', format: 'eml', lang: 'en',
        input: mime('Your e-ticket', ld({ '@context': 'http://schema.org', '@type': 'TrainReservation', reservationNumber: 'TRN4471',
            reservationFor: { '@type': 'TrainTrip', trainNumber: '9114', trainCompany: { '@type': 'Organization', name: 'Example Rail' },
                departureStation: { '@type': 'TrainStation', name: 'Made-up Central' }, arrivalStation: { '@type': 'TrainStation', name: 'Imaginary North' },
                departureTime: '2026-04-10T08:52:00+02:00', arrivalTime: '2026-04-10T10:57:00+02:00' } })),
        expect: [{ kind: 'transport', mode: 'Train', identifier: '9114', origin: 'Made-up Central', destination: 'Imaginary North', departureDate: '2026-04-10', departureTime: '08:52' }],
    },
    {
        id: 'schema-ferry', format: 'eml', lang: 'en',
        input: mime('Ferry booking', ld({ '@context': 'http://schema.org', '@type': 'BoatReservation', reservationNumber: 'FY2209',
            reservationFor: { '@type': 'BoatTrip', provider: { '@type': 'Organization', name: 'Example Ferries' },
                departureBoatTerminal: { '@type': 'BoatTerminal', name: 'Made-up Port' }, arrivalBoatTerminal: { '@type': 'BoatTerminal', name: 'Imaginary Island' },
                departureTime: '2026-07-01T09:30:00+02:00', arrivalTime: '2026-07-01T12:00:00+02:00' } })),
        expect: [{ kind: 'transport', mode: 'Ferry', origin: 'Made-up Port', destination: 'Imaginary Island', departureDate: '2026-07-01', departureTime: '09:30' }],
    },
    {
        id: 'schema-car', format: 'eml', lang: 'en',
        input: mime('Car hire confirmed', ld({ '@context': 'http://schema.org', '@type': 'RentalCarReservation', reservationNumber: 'CAR90012',
            reservationFor: { '@type': 'RentalCar', brand: { '@type': 'Brand', name: 'Madeup' }, model: 'Compact', rentalCompany: { '@type': 'Organization', name: 'Example Cars' } },
            pickupLocation: { '@type': 'Place', name: 'Lisbon Airport desk' }, dropoffLocation: { '@type': 'Place', name: 'Lisbon Airport desk' },
            pickupTime: '2026-03-03T09:00:00+00:00', dropoffTime: '2026-03-07T09:00:00+00:00' })),
        expect: [{ kind: 'transport', mode: 'Car Rental', departureDate: '2026-03-03', departureTime: '09:00' }],
    },
    {
        id: 'schema-event', format: 'eml', lang: 'en',
        input: mime('Your tickets', ld({ '@context': 'http://schema.org', '@type': 'EventReservation', reservationNumber: 'EV55',
            reservationFor: { '@type': 'Event', name: 'Made-up Harbour Concert', startDate: '2026-03-05T20:00:00+00:00', location: { '@type': 'Place', name: 'Imaginary Hall' } } })),
        expect: [{ kind: 'activity', title: 'Made-up Harbour Concert', date: '2026-03-05', time: '20:00' }],
    },
    {
        id: 'schema-cancelled', format: 'eml', lang: 'en',
        input: mime('Your booking has been cancelled', ld({ '@context': 'http://schema.org', '@type': 'LodgingReservation', reservationNumber: '88412203', reservationStatus: 'http://schema.org/ReservationCancelled',
            reservationFor: { '@type': 'LodgingBusiness', name: 'Imaginary Harbour Hotel' }, checkinDate: '2026-03-03', checkoutDate: '2026-03-07' })),
        expect: [], cancelled: 1,
    },
    {
        id: 'text-flight-en', format: 'text', lang: 'en',
        input: `Your booking is confirmed
Booking reference: ABC123

Outbound flight
Brussels Charleroi (CRL) to Lisbon (LIS)
FR 1234
Mon, 03 Mar 2026
Depart: 06:05   Arrive: 07:50
`,
        expect: [{ kind: 'transport', mode: 'Flight', identifier: 'FR1234', origin: 'CRL', destination: 'LIS', departureDate: '2026-03-03', departureTime: '06:05' }],
    },
    {
        id: 'text-flight-fr', format: 'text', lang: 'fr',
        input: `Confirmation de votre réservation
Référence de réservation : KQ7ZT2

Vol aller
Bruxelles (BRU) - Nice (NCE)
SN 3583
lundi 9 mars 2026
Départ : 07:15   Arrivée : 09:05
`,
        expect: [{ kind: 'transport', mode: 'Flight', identifier: 'SN3583', origin: 'BRU', destination: 'NCE', departureDate: '2026-03-09', departureTime: '07:15' }],
    },
    {
        id: 'text-flight-de', format: 'text', lang: 'de',
        input: `Ihre Buchungsbestätigung
Buchungscode: 7HJK2P

Hinflug
Frankfurt (FRA) - Wien (VIE)
LH 1232
Dienstag, 14. April 2026
Abflug: 10:40   Ankunft: 12:05
`,
        expect: [{ kind: 'transport', mode: 'Flight', identifier: 'LH1232', origin: 'FRA', destination: 'VIE', departureDate: '2026-04-14', departureTime: '10:40' }],
    },
    {
        id: 'text-hotel-en', format: 'text', lang: 'en',
        input: `Booking confirmation
Made-up Garden Hotel
12 Imaginary Street, Porto
Confirmation number: 5512-0098
Check-in: Friday, 6 March 2026 (from 15:00)
Check-out: Monday, 9 March 2026 (until 11:00)
`,
        expect: [{ kind: 'stay', name: 'Made-up Garden Hotel', checkInDate: '2026-03-06', checkOutDate: '2026-03-09' }],
    },
    {
        id: 'text-hotel-es', format: 'text', lang: 'es',
        input: `Confirmación de la reserva
Hotel Imaginario del Puerto
Calle Inventada 4, Valencia
Número de confirmación: 77120034
Entrada: viernes, 15 de mayo de 2026 (a partir de las 14:00)
Salida: domingo, 17 de mayo de 2026 (hasta las 12:00)
`,
        expect: [{ kind: 'stay', name: 'Hotel Imaginario del Puerto', checkInDate: '2026-05-15', checkOutDate: '2026-05-17' }],
    },
    {
        id: 'pdf-train', format: 'pdf-text', lang: 'en',
        input: `E-TICKET
Example Rail
Booking reference RX42KL
Mon 13 Apr 2026
Train 9114
Made-up Central 08:52
Imaginary North 10:57
Coach 7 Seat 61
`,
        expect: [{ kind: 'transport', mode: 'Train', identifier: '9114', departureDate: '2026-04-13', departureTime: '08:52' }],
    },
    {
        id: 'text-cancelled-flight', format: 'text', lang: 'en',
        input: `Your flight has been cancelled
Booking reference: ZZ91QA
We're sorry: the flight below was cancelled and your booking has been refunded.
XA 2201
Brussels (BRU) to Rome (FCO)
Tue, 17 Mar 2026
Depart: 09:00   Arrive: 11:10
`,
        expect: [], cancelled: 1,
    },
    {
        id: 'text-mixed', format: 'text', lang: 'en',
        input: `Your package holiday
Booking reference: PKG7781

Flights
XA 4410
Brussels (BRU) to Palma (PMI)
Sat, 23 May 2026
Depart: 07:00   Arrive: 09:15

XA 4411
Palma (PMI) to Brussels (BRU)
Sat, 30 May 2026
Depart: 18:30   Arrive: 20:50

Hotel
Imaginary Bay Resort
Check-in: Saturday, 23 May 2026
Check-out: Saturday, 30 May 2026
`,
        expect: [
            { kind: 'transport', mode: 'Flight', identifier: 'XA4410', origin: 'BRU', destination: 'PMI', departureDate: '2026-05-23', departureTime: '07:00' },
            { kind: 'stay', name: 'Imaginary Bay Resort', checkInDate: '2026-05-23', checkOutDate: '2026-05-30' },
            { kind: 'transport', mode: 'Flight', identifier: 'XA4411', origin: 'PMI', destination: 'BRU', departureDate: '2026-05-30', departureTime: '18:30' },
        ],
    },
    {
        id: 'bcbp', format: 'barcode', lang: '-',
        // IATA Resolution 792 boarding pass barcode (made-up passenger and booking): day of year 062 = 3 March.
        input: 'M1TRAVELLER/MADEUP    EQX7PLM BRULISXA 1234 062Y012A0042 100',
        expect: [{ kind: 'transport', mode: 'Flight', identifier: 'XA1234', origin: 'BRU', destination: 'LIS', departureDate: '2026-03-03', confirmationCode: 'QX7PLM' }],
    },
];
