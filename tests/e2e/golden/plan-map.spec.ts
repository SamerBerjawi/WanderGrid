/**
 * Map-first planning (WG-08): the trip's Map tab lists a day's items beside the map; an item moves to another day
 * from the list (keyboard-friendly), a booked one does not; a place pinned at the map's middle and a saved place near
 * the trip become ordinary activities on the day. Trips and places are made up.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

const Y = new Date().getFullYear() + 1;
const TRIP = {
  id: 'trip-plan', name: 'Made-up harbour weekend', startDate: `${Y}-05-01`, endDate: `${Y}-05-03`, participants: [] as string[],
  accommodations: [{ id: 'stay-1', name: 'Imaginary Inn', address: '', type: 'Hotel', checkInDate: `${Y}-05-01`, checkInTime: '15:00', checkOutDate: `${Y}-05-03`, checkOutTime: '11:00', coordinates: { lat: 41.0, lng: 2.0 } }],
  activities: [
    { id: 'act-tiles', date: `${Y}-05-01`, time: '16:00', title: 'Tile museum', coordinates: { lat: 41.003, lng: 2.002 } },
    { id: 'act-concert', date: `${Y}-05-01`, time: '20:00', title: 'Harbour concert', coordinates: { lat: 41.004, lng: 2.004 }, plan: { bookingStatus: 'booked' } },
  ],
};

let headers: Record<string, string>;
test.beforeEach(async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  headers = { Authorization: `Bearer ${session.token}` };
  await page.addInitScript(() => { localStorage.setItem('wandergrid_trip_new_tab', 'plan'); });
  await seedSession(page, session.token, session.user);
  const created = await request.post('/api/trips', { headers, data: { ...TRIP, participants: [session.user.id] } });
  expect(created.ok()).toBeTruthy();
  const place = await (await request.post('/api/places', { headers, data: { name: 'Made-up Lighthouse', lat: 41.02, lon: 2.03, category: 'sight' } })).json();
  await request.post('/api/saved-places', { headers, data: { id: 'saved-aaaaaaaa-0002', placeId: place.id } });
});

const activities = async (request: any) => (await (await request.get('/api/trips', { headers })).json()).find((t: any) => t.id === TRIP.id).activities;

test('plan a day from the map tab: move, keep booked items, pin a place, add a saved place', async ({ page, request }) => {
  await page.goto(`/trip/${TRIP.id}`);
  const plan = page.getByRole('region', { name: 'Plan on the map' });
  await expect(plan.getByRole('img', { name: /Map of Made-up harbour weekend/ })).toBeVisible({ timeout: 20_000 });
  const day = plan.getByRole('list', { name: 'This day' });
  await expect(day.getByText('Imaginary Inn', { exact: true })).toBeVisible();
  await expect(day.getByText('Tile museum', { exact: true })).toBeVisible();

  // Selecting a row marks it (the map flies there); the booked concert cannot move here.
  await day.getByRole('button', { name: /Tile museum/ }).first().click();
  await expect(day.getByRole('button', { name: /Tile museum/ }).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(day.locator('li').filter({ hasText: 'Harbour concert' }).getByText(/Booked: it stays on its day here/)).toBeVisible();
  await expect(day.getByLabel('Day for Harbour concert')).toHaveCount(0);

  // Move the museum to day 2 from its day select.
  await day.getByLabel('Day for Tile museum').selectOption(`${Y}-05-02`);
  await expect(day.getByText('Tile museum', { exact: true })).toHaveCount(0);
  await expect.poll(async () => (await activities(request)).find((a: any) => a.id === 'act-tiles').date).toBe(`${Y}-05-02`);

  // Pin a place at the middle of the map.
  await plan.getByRole('button', { name: 'Pin a place' }).click();
  await plan.getByRole('button', { name: 'Use the middle of the map' }).click();
  await plan.getByLabel('Name').fill('Made-up viewpoint');
  await plan.getByRole('button', { name: 'Add to the trip' }).click();
  await expect(day.getByText('Made-up viewpoint', { exact: true })).toBeVisible();
  await expect.poll(async () => (await activities(request)).find((a: any) => a.title === 'Made-up viewpoint')).toMatchObject({ date: `${Y}-05-01`, plan: { bookingStatus: 'candidate' } });
  const pinned = (await activities(request)).find((a: any) => a.title === 'Made-up viewpoint');
  expect(Number.isFinite(pinned.coordinates.lat) && Number.isFinite(pinned.coordinates.lng)).toBe(true);

  // A saved place near the trip goes on the day, linked to the library place.
  await plan.getByRole('button', { name: 'Saved places' }).click();
  await plan.getByRole('list', { name: 'Saved places near this trip' }).getByRole('button', { name: 'Add Made-up Lighthouse' }).click();
  await expect(day.getByText('Made-up Lighthouse', { exact: true })).toBeVisible();
  const places = await (await request.get('/api/places', { headers })).json();
  await expect.poll(async () => (await activities(request)).find((a: any) => a.title === 'Made-up Lighthouse')?.placeId).toBe(places.find((p: any) => p.name === 'Made-up Lighthouse').id);

  // The same items show in the itinerary.
  await page.getByRole('tab', { name: 'Itinerary' }).click().catch(async () => { await page.getByRole('button', { name: 'Itinerary' }).first().click(); });
  await expect(page.getByText('Made-up Lighthouse').first()).toBeVisible();
});
