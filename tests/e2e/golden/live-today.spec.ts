/**
 * Live trip mode (WG-14): the dashboard offers today's trip, Travel mode opens on the trip-local day, past items stay
 * "Not confirmed" until the traveller answers, "Went" records a visit (WG-04) without touching the trip's bookings,
 * the answer can be changed, and tickets come from the trip's own booking records. Everything is made up.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

test.use({ timezoneId: 'Europe/Brussels' });

const ZONE = { lat: 35.68, lng: 139.76, tz: 'Asia/Tokyo' };

test('answer the day’s items from Travel mode', async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  const headers = { Authorization: `Bearer ${session.token}` };
  const place = await (await request.post('/api/places', { headers, data: { name: 'Made-up Temple', lat: 35.7, lon: 139.8, category: 'sight' } })).json();
  const trip = {
    id: 'trip-today', name: 'Made-up Tokyo days', startDate: '2027-03-05', endDate: '2027-03-07', status: 'Upcoming', participants: [session.user.id],
    transports: [{ id: 'leg', itineraryId: 'j', type: 'One-Way', mode: 'Train', provider: 'Made-up Rail', identifier: 'X1', confirmationCode: 'RAIL-777',
      origin: 'Airport', destination: 'Tokyo', departureDate: '2027-03-06', departureTime: '09:00', arrivalDate: '2027-03-06', arrivalTime: '10:00', seatNumber: '4A' }],
    accommodations: [{ id: 'stay', name: 'Made-up Inn', address: '1 Pretend Street', type: 'Hotel', checkInDate: '2027-03-05', checkInTime: '15:00',
      checkOutDate: '2027-03-07', checkOutTime: '10:00', confirmationCode: 'INN-5', coordinates: ZONE }],
    activities: [
      { id: 'act-temple', date: '2027-03-06', time: '07:00', title: 'Made-up Temple', placeId: place.id, coordinates: ZONE, plan: { bookingStatus: 'paid' } },
    ],
  };
  expect((await request.post('/api/trips', { headers, data: trip })).ok()).toBeTruthy();
  await seedSession(page, session.token, session.user);
  // 23:30 in Brussels on the 5th is 07:30 on the 6th in Tokyo: the temple visit has started, the train is ahead.
  await page.clock.setFixedTime(new Date('2027-03-05T22:30:00Z'));

  await page.goto('/');
  const underWay = page.getByRole('region', { name: 'Trips under way' });
  await expect(underWay).toContainText('Day 2 of your trip');
  await underWay.getByRole('button', { name: /Open today/ }).click();

  await expect(page.getByRole('heading', { name: trip.name })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Travel days' })).toContainText('Today');
  await expect(page.getByRole('region', { name: 'Next commitment' })).toContainText('RAIL-777');
  const day = page.getByRole('region', { name: 'Day itinerary' });
  await expect(day).toContainText('Not confirmed');
  await expect(day).toContainText('Fixed · Booked');
  await expect(page.getByRole('region', { name: 'Tickets and bookings' })).toContainText('INN-5');

  await day.getByRole('button', { name: 'I went to Made-up Temple' }).click();
  await expect(day.getByText('Went', { exact: true })).toBeVisible();
  const visits = await (await request.get('/api/visits', { headers })).json();
  expect(visits).toHaveLength(1);
  expect(visits[0]).toMatchObject({ placeId: place.id, outcome: 'visited', tripId: trip.id, itemId: 'act-temple', date: '2027-03-06', timezone: 'Asia/Tokyo' });
  // The booked item itself is untouched.
  const saved = (await (await request.get('/api/trips', { headers })).json()).find((t: any) => t.id === trip.id);
  expect(saved.activities[0]).toMatchObject({ id: 'act-temple', date: '2027-03-06', time: '07:00', plan: { bookingStatus: 'paid' } });

  // A correction: change the answer, then skip it instead.
  await day.getByRole('button', { name: 'Change your answer for Made-up Temple' }).click();
  await day.getByRole('button', { name: 'I skipped Made-up Temple' }).click();
  await expect(day.getByText('Skipped', { exact: true })).toBeVisible();
  const after = await (await request.get('/api/visits', { headers })).json();
  expect(after.map((v: any) => v.outcome)).toEqual(['skipped']);
});
