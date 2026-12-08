/**
 * Workouts and trips (WG-21): a recorded hike during a trip is offered on its card; the member links it to the trip,
 * ticks a place the route passed (which records no visit), marks the planned route it followed, downloads WanderGrid's
 * GPX copy. Nothing becomes a visit. Trip, places and routes are made up.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

const Y = new Date().getFullYear() + 1;
const PTS = Array.from({ length: 31 }, (_, i) => [46 + i * 0.001, 8] as const);
const encode = (pts: ReadonlyArray<readonly [number, number]>) => {
  let out = ''; let pLat = 0; let pLon = 0;
  const enc = (v: number) => { let n = v < 0 ? ~(v << 1) : v << 1; while (n >= 0x20) { out += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5; } out += String.fromCharCode(n + 63); };
  for (const [la, lo] of pts) { const a = Math.round(la * 1e5); const b = Math.round(lo * 1e5); enc(a - pLat); enc(b - pLon); pLat = a; pLon = b; }
  return out;
};
const HIKE = { id: 'file-hike-1', sport: 'Hike', name: 'Made-up ridge walk', startTime: `${Y}-07-02T07:30:00Z`, source: 'file', externalId: 'ridge.gpx', distanceM: 3300, movingTimeS: 4000, track: encode(PTS), bbox: [8, 46, 8, 46.03] };

test('link a recorded hike to its trip, a place and its planned route and download a GPX copy', async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  const headers = { Authorization: `Bearer ${session.token}` };
  const hut = await (await request.post('/api/places', { headers, data: { name: 'Made-up mountain hut', lat: 46.015, lon: 8.0008, category: 'sight' } })).json();
  const trip = {
    id: 'trip-ridge', name: 'Made-up mountain week', startDate: `${Y}-07-01`, endDate: `${Y}-07-04`, participants: [session.user.id],
    activities: [{ id: 'act-hut', date: `${Y}-07-02`, time: '10:00', title: 'Made-up mountain hut', placeId: hut.id, coordinates: { lat: 46.015, lng: 8.0008 } }],
  };
  expect((await request.post('/api/trips', { headers, data: trip })).ok()).toBeTruthy();
  expect((await request.post('/api/activities', { headers, data: HIKE })).status()).toBe(201);
  const route = { id: 'route-made-up-ridge', name: 'Made-up ridge', sport: 'hike', source: 'drawn', points: PTS.map(([a, b]) => [a, b, null]) };
  expect((await request.post('/api/planned-routes', { headers, data: route })).ok()).toBeTruthy();
  await seedSession(page, session.token, session.user);

  await page.goto(`/activities?activity=${HIKE.id}`);
  const box = page.getByTestId('activity-trip');
  await expect(box).toContainText('This was during Made-up mountain week');
  await box.getByRole('group', { name: 'Trips on that day' }).getByRole('button', { name: /Made-up mountain week/ }).click();
  await box.getByRole('checkbox', { name: /Made-up mountain hut/ }).check();
  await box.getByRole('button', { name: 'Link to Made-up mountain week' }).click();
  await expect(box).toContainText('Part of Made-up mountain week');
  await expect(box).toContainText('Passed: Made-up mountain hut');

  await expect(box).toContainText('Covers 100% of your planned route Made-up ridge');
  await box.getByRole('button', { name: 'Mark as followed' }).click();
  await expect(box).toContainText('Followed your planned route Made-up ridge');

  const [file] = await Promise.all([page.waitForEvent('download'), box.getByRole('button', { name: 'Download GPX' }).click()]);
  expect(file.suggestedFilename()).toBe(`Made-up-ridge-walk-${Y}-07-02.gpx`);
  await expect(box).toContainText('Add the original file below to keep it here.');
  const files = page.getByTestId('attachments-activity');
  await files.locator('input[type=file]').setInputFiles({ name: 'ridge.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from('<?xml version="1.0"?>\n<gpx version="1.1" creator="made-up"><trk><name>Made-up ridge</name></trk></gpx>') });
  await expect(files.getByRole('list', { name: 'Original files' })).toContainText('ridge.gpx');
  await expect(files).toContainText('GPX file');

  // Nothing became a visit; the planned route points at the workout.
  expect(((await (await request.get('/api/visits', { headers })).json()) as any[]).length).toBe(0);
  expect(((await (await request.get('/api/planned-routes', { headers })).json()) as any[])[0].activityId).toBe(HIKE.id);
  const stored = await (await request.get(`/api/activities/${HIKE.id}`, { headers })).json();
  expect(stored.trip).toMatchObject({ tripId: trip.id, day: `${Y}-07-02`, placeIds: [hut.id] });
});
