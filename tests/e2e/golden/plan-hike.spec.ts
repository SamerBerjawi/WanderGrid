/**
 * Hiking planner (WG-12): on the Moves page a GPX route with heights becomes a planned hike with distance, climb and
 * an estimated time, is put on a trip day and linked to a recorded hike that follows it. Saving it never creates or
 * changes an activity. Route, trip and workout are made up.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

const Y = new Date().getFullYear() + 1;
const TRIP = { id: 'trip-hike', name: 'Made-up mountain week', startDate: `${Y}-07-01`, endDate: `${Y}-07-04`, participants: [] as string[], activities: [] as any[] };

// A made-up climb: 31 points north along one meridian, about 3.3 km, 300 m up.
const PTS = Array.from({ length: 31 }, (_, i) => [46 + i * 0.001, 8, 1000 + i * 10] as const);
const GPX = `<?xml version="1.0"?><gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1"><rte><name>Made-up ridge</name>${PTS.map(([la, lo, e]) => `<rtept lat="${la}" lon="${lo}"><ele>${e}</ele></rtept>`).join('')}</rte></gpx>`;

const encode = (pts: ReadonlyArray<readonly [number, number, ...unknown[]]>) => {
  let out = ''; let pLat = 0; let pLon = 0;
  const enc = (v: number) => { let n = v < 0 ? ~(v << 1) : v << 1; while (n >= 0x20) { out += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5; } out += String.fromCharCode(n + 63); };
  for (const [la, lo] of pts) { const a = Math.round(la * 1e5); const b = Math.round(lo * 1e5); enc(a - pLat); enc(b - pLon); pLat = a; pLon = b; }
  return out;
};
const HIKE = { id: 'act-hike-1', sport: 'Hike', name: 'Made-up ridge walk', startTime: '2026-05-02T07:30:00Z', source: 'file', distanceM: 3300, movingTimeS: 4000, elapsedTimeS: 4300, track: encode(PTS), bbox: [8, 46, 8, 46.03], cells: ['8a754e64992ffff'] };

let headers: Record<string, string>;
test.beforeEach(async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  headers = { Authorization: `Bearer ${session.token}` };
  await seedSession(page, session.token, session.user);
  expect((await request.post('/api/trips', { headers, data: { ...TRIP, participants: [session.user.id] } })).ok()).toBeTruthy();
  expect((await request.post('/api/activities', { headers, data: HIKE })).status()).toBe(201);
});

test('import a GPX route, see its figures, put it on a trip day and link the recorded hike', async ({ page, request }) => {
  await page.goto('/activities');
  await page.getByRole('button', { name: 'Plan a hike' }).click();
  const sheet = page.getByTestId('hike-sheet');
  await expect(sheet).toBeVisible();

  await sheet.getByLabel('GPX file').setInputFiles({ name: 'ridge.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(GPX) });
  const metrics = sheet.getByTestId('hike-metrics');
  await expect(metrics).toContainText('3.3 km');
  await expect(metrics).toContainText('300 m up');
  await expect(metrics).toContainText('Time (estimate)');
  await expect(sheet.getByText('Elevation: from the GPX file.', { exact: false })).toBeVisible();
  await expect(sheet.getByRole('textbox', { name: 'Name' })).toHaveValue('Made-up ridge');

  await sheet.getByRole('combobox', { name: 'Trip' }).selectOption(TRIP.id);
  await sheet.getByRole('combobox', { name: 'Day' }).selectOption(`${Y}-07-02`);
  const match = sheet.getByRole('list', { name: 'Recorded hikes that follow this route' });
  await match.getByRole('button', { name: /Made-up ridge walk/ }).click();
  await page.getByRole('button', { name: 'Save plan' }).click();

  const card = page.getByTestId('planned-hikes');
  await expect(card.getByRole('button', { name: /Made-up ridge/ })).toContainText('Trip: Made-up mountain week');
  await expect(card).toContainText('linked to a recorded hike');

  const saved = await (await request.get('/api/planned-routes', { headers })).json();
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ name: 'Made-up ridge', sport: 'hike', source: 'gpx', elevationSource: 'gpx', tripId: TRIP.id, date: `${Y}-07-02`, activityId: HIKE.id });
  // Planning added no workout and left the recorded one alone.
  const acts = await (await request.get('/api/activities', { headers })).json();
  expect(acts).toHaveLength(1);
  expect(acts[0]).toMatchObject({ id: HIKE.id, name: HIKE.name });
});
