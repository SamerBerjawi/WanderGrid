import { test, expect, ADMIN, apiRegister, resetDb, seedSession } from '../support/fixtures';

test('Map 2.0 opens a filtered flight link and renders a revocable public snapshot', async ({ page, request }, testInfo) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  const headers = { Authorization: `Bearer ${session.token}` };
  const date = `${new Date().getFullYear() + 1}-06-01`;
  const flight = {
    id: 'map-review-flight',
    mode: 'Flight',
    identifier: 'WG 101',
    origin: 'JFK',
    destination: 'LIS',
    originLng: -73.7781,
    originLat: 40.6413,
    destLng: -9.1342,
    destLat: 38.7742,
    departureDate: date,
    departureTime: '10:00',
    arrivalDate: date,
    arrivalTime: '20:00',
  };
  expect((await request.post('/api/flights', { headers, data: flight })).ok()).toBeTruthy();
  await seedSession(page, session.token, session.user);
  await page.route('https://**/*', route => route.abort());
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await page.goto('/map?flightId=map-review-flight&from=JFK&to=LIS&mode=flight');
  await expect(page.getByText('Filters adjusted to show linked item')).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: testInfo.outputPath('linked-flight.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(page.getByText('Filters adjusted to show linked item')).toHaveCount(0);

  const created = await request.post('/api/map/shares', {
    headers,
    data: {
      snapshot: {
        title: 'Synthetic Atlantic map',
        totals: { journeys: 1, corridors: 1, distanceKm: 5405, countriesCount: 0 },
        places: [{ coords: [-73.7781, 40.6413], label: 'Synthetic private label' }],
        routes: [{ from: [-73.7781, 40.6413], to: [-9.1342, 38.7742], mode: 'flight', origin: 'Synthetic private origin' }],
      },
    },
  });
  expect(created.status()).toBe(201);
  const { token } = await created.json();
  const response = await request.get(`/api/public/map/${token}`);
  expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow');
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(await response.text()).not.toContain('Synthetic private');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/m/${token}`);
  const heading = page.getByRole('heading', { name: 'Synthetic Atlantic map' });
  await expect(heading).toBeVisible();
  expect(await heading.evaluate(el => getComputedStyle(el).getPropertyValue('--rp-surface').trim())).not.toBe('');
  await page.screenshot({ path: testInfo.outputPath('public-snapshot.png'), animations: 'disabled' });
  expect((await request.delete(`/api/map/shares/${token}`, { headers })).ok()).toBeTruthy();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Shared map unavailable' })).toBeVisible();
  expect(errors).toEqual([]);
});
