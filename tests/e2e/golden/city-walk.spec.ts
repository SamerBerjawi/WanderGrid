/**
 * City Walk Builder (WG-11): from the trip's Map tab, a themed walk from the day's stay is built from library places
 * nearby, says which figures are estimates and which visit times are assumed, and its stops are added to the day as
 * unbooked activities with tentative times, linked to their library places. Places are made up.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

const Y = new Date().getFullYear() + 1;
const TRIP = {
  id: 'trip-walk', name: 'Made-up old town days', startDate: `${Y}-09-10`, endDate: `${Y}-09-12`, participants: [] as string[],
  accommodations: [{ id: 'stay-w', name: 'Imaginary Guesthouse', address: '', type: 'Hotel', checkInDate: `${Y}-09-10`, checkInTime: '15:00', checkOutDate: `${Y}-09-12`, checkOutTime: '11:00', coordinates: { lat: 45.0, lng: 7.0 } }],
  activities: [] as any[],
};
const PLACES = [
  { name: 'Made-up Bell Tower', lat: 45.002, lon: 7.001, category: 'sight' },
  { name: 'Made-up Town Hall', lat: 45.003, lon: 6.998, category: 'sight' },
  { name: 'Made-up Glass Museum', lat: 44.999, lon: 7.003, category: 'museum' },
  { name: 'Made-up Noodle Bar', lat: 45.001, lon: 7.002, category: 'food' },
];

let headers: Record<string, string>;
test.beforeEach(async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  headers = { Authorization: `Bearer ${session.token}` };
  await page.addInitScript(() => { localStorage.setItem('wandergrid_trip_new_tab', 'plan'); });
  await seedSession(page, session.token, session.user);
  expect((await request.post('/api/trips', { headers, data: { ...TRIP, participants: [session.user.id] } })).ok()).toBeTruthy();
  for (const p of PLACES) expect((await request.post('/api/places', { headers, data: p })).ok()).toBeTruthy();
});

const activities = async (request: any) => (await (await request.get('/api/trips', { headers })).json()).find((t: any) => t.id === TRIP.id).activities || [];

test('build a historic walk from the stay and add it to the day', async ({ page, request }) => {
  await page.goto(`/trip/${TRIP.id}`);
  const plan = page.getByRole('region', { name: 'Plan on the map' });
  await expect(plan.getByRole('img', { name: /Map of Made-up old town days/ })).toBeVisible({ timeout: 20_000 });
  await plan.getByRole('button', { name: 'Plan a walk' }).click();

  const sheet = page.getByTestId('walk-sheet');
  const stops = sheet.getByRole('list', { name: 'Stops' });
  await expect(stops.getByText('Made-up Bell Tower', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(stops.getByText('Made-up Glass Museum', { exact: true })).toBeVisible();
  await expect(stops.getByText('Made-up Noodle Bar', { exact: true })).toHaveCount(0); // not historic
  await expect(sheet.getByTestId('walk-totals')).toContainText('estimate');
  await expect(stops.getByText(/Visit 1 h \(assumed\)/)).toBeVisible();

  // Take one out; the walk is rebuilt without it.
  await stops.getByRole('button', { name: 'Take out Made-up Town Hall' }).click();
  await expect(stops.getByText('Made-up Town Hall', { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: /^Add 2 stops/ }).click();
  await expect.poll(async () => (await activities(request)).length).toBe(2);
  const acts = await activities(request);
  for (const a of acts) {
    expect(a).toMatchObject({ date: `${Y}-09-10`, plan: { bookingStatus: 'unbooked', timeStatus: 'tentative' } });
    expect(a.placeId).toBeTruthy();
    expect(a.time >= '10:00').toBe(true);
    expect(a.description).toContain('Historic architecture walk');
  }
  await expect(plan.getByRole('list', { name: 'This day' }).getByText('Made-up Bell Tower', { exact: true })).toBeVisible();
});
