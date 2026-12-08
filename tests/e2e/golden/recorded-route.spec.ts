/**
 * Recorded vs planned (WG-20): a member connects their own Dawarich (here a tiny made-up server on this machine that
 * the admin allows), reads the recorded route for a trip, sees the distance and what was left out, confirms one
 * suggested visit and turns down another, then deletes the recorded route and disconnects. Every point is made up.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

const Y = new Date().getFullYear() + 1;
const T0 = Date.parse(`${Y}-05-01T10:00:00Z`) / 1000;
const POINTS: Array<{ latitude: number; longitude: number; timestamp: number }> = [];
// A walk north, a 20-minute stop at the made-up museum, a walk on, a 15-minute stop at the made-up bakery.
for (let i = 0; i < 10; i++) POINTS.push({ latitude: 41.0 + i * 0.0003, longitude: 2.0, timestamp: T0 + i * 60 });
for (let i = 0; i < 21; i++) POINTS.push({ latitude: 41.003, longitude: 2.002, timestamp: T0 + 600 + i * 60 });
for (let i = 0; i < 10; i++) POINTS.push({ latitude: 41.003 + i * 0.0002, longitude: 2.002 + i * 0.0002, timestamp: T0 + 1900 + i * 60 });
for (let i = 0; i < 16; i++) POINTS.push({ latitude: 41.005, longitude: 2.004, timestamp: T0 + 2500 + i * 60 });

let server: http.Server;
let host = '';
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://x');
    if (req.headers.authorization !== 'Bearer made-up-key') { res.writeHead(401).end('{}'); return; }
    if (u.pathname !== '/api/v1/points') { res.writeHead(404).end('{}'); return; }
    const body = u.searchParams.get('per_page') === '1' ? POINTS.slice(0, 1) : u.searchParams.get('page') === '1' ? POINTS : [];
    res.writeHead(200, { 'Content-Type': 'application/json', 'X-Total-Pages': '1' }).end(JSON.stringify(body));
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(async () => { await new Promise(r => server.close(r)); });

test('connect Dawarich, read the route, answer suggestions, delete it', async ({ page, request }) => {
  test.setTimeout(90_000);
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  const headers = { Authorization: `Bearer ${session.token}` };
  const museum = await (await request.post('/api/places', { headers, data: { name: 'Made-up Tile Museum', lat: 41.003, lon: 2.002, category: 'museum' } })).json();
  const bakery = await (await request.post('/api/places', { headers, data: { name: 'Made-up Bakery', lat: 41.005, lon: 2.004, category: 'food' } })).json();
  const trip = {
    id: 'trip-recorded', name: 'Made-up harbour day', startDate: `${Y}-05-01`, endDate: `${Y}-05-02`, status: 'Upcoming', participants: [session.user.id],
    activities: [
      { id: 'act-museum', date: `${Y}-05-01`, time: '12:00', title: 'Made-up Tile Museum', placeId: museum.id, coordinates: { lat: 41.003, lng: 2.002 } },
      { id: 'act-bakery', date: `${Y}-05-01`, time: '13:00', title: 'Made-up Bakery', placeId: bakery.id, coordinates: { lat: 41.005, lng: 2.004 } },
    ],
  };
  expect((await request.post('/api/trips', { headers, data: trip })).ok()).toBeTruthy();
  await page.addInitScript(() => { localStorage.setItem('wandergrid_trip_new_tab', 'plan'); });
  await seedSession(page, session.token, session.user);

  await page.goto(`/trip/${trip.id}`);
  const recorded = page.getByTestId('trip-recorded');
  await expect(recorded.getByRole('heading', { name: 'Where you actually went' })).toBeVisible();
  await recorded.getByRole('button', { name: 'Connect Dawarich' }).click();
  const sheet = page.getByTestId('dawarich-sheet');
  await sheet.getByRole('textbox', { name: 'Dawarich address' }).fill(`http://${host}`);
  await sheet.getByLabel(/^API key/).fill('made-up-key');
  await sheet.getByRole('checkbox', { name: new RegExp(`Allow ${host.replace(/\./g, '\\.')}`) }).check();
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(sheet).toBeHidden();

  await recorded.getByRole('button', { name: 'Read recorded route' }).click();
  await expect(recorded.getByTestId('recorded-summary')).toContainText(`points kept of ${POINTS.length}`);
  await expect(recorded.getByTestId('recorded-summary')).toContainText('2 stops');
  const asks = recorded.getByRole('list', { name: 'Suggested visits' });
  await expect(asks.getByRole('listitem')).toHaveCount(2);

  await asks.getByRole('button', { name: 'I was at Made-up Tile Museum' }).click();
  await expect(page.getByText('Saved: you went to Made-up Tile Museum.')).toBeVisible();
  await asks.getByRole('button', { name: 'I was not at Made-up Bakery' }).click();
  await expect(recorded.getByText(/No stops near the trip's places/)).toBeVisible();
  const visits = await (await request.get('/api/visits', { headers })).json();
  expect(visits.filter((v: any) => v.tripId === trip.id).map((v: any) => v.itemId)).toEqual(['act-museum']);

  // The key never comes back from the server.
  expect(JSON.stringify(await (await request.get('/api/dawarich/link', { headers })).json())).not.toContain('made-up-key');

  await recorded.getByRole('button', { name: 'Delete the recorded route' }).click();
  await expect(recorded.getByRole('button', { name: 'Read recorded route' })).toBeVisible();
  expect((await (await request.get(`/api/dawarich/trips/${trip.id}`, { headers })).json()).track).toBeNull();

  // Read it again, then disconnect: the key and every recorded route go.
  await recorded.getByRole('button', { name: 'Read recorded route' }).click();
  await expect(recorded.getByTestId('recorded-summary')).toBeVisible();
  await recorded.getByRole('button', { name: 'Disconnect', exact: true }).click();
  const hold = page.getByRole('button', { name: /Hold to disconnect/ });
  await hold.hover();
  await page.mouse.down();
  await page.waitForTimeout(2500);
  await page.mouse.up();
  await expect(recorded.getByRole('button', { name: 'Connect Dawarich' })).toBeVisible();
  await expect(recorded.getByTestId('recorded-summary')).toBeHidden();
  expect((await (await request.get('/api/dawarich/link', { headers })).json()).connected).toBe(false);
  expect((await (await request.get(`/api/dawarich/trips/${trip.id}`, { headers })).json()).track).toBeNull();
});
