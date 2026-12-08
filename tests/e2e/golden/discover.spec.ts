/**
 * Discover nearby (WG-06): from a saved place, nearby places from the library show with their distance and can be
 * saved; asking the outside sources when they cannot be reached says so and keeps the results. Places are made up.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

let headers: Record<string, string>;
test.beforeEach(async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  headers = { Authorization: `Bearer ${session.token}` };
  await page.addInitScript(() => { localStorage.setItem('wandergrid_atlas_new_tab', 'places'); sessionStorage.setItem('wandergrid_atlas_new_autoscan', '1'); });
  await seedSession(page, session.token, session.user);
});

test('nearby places from a saved place can be saved; unreachable sources are reported', async ({ page, request }) => {
  const add = async (name: string, lat: number, lon: number, category: string) => (await (await request.post('/api/places', { headers, data: { name, lat, lon, category } })).json());
  const hotel = await add('Made-up Harbour Hotel', 41.0, 2.0, 'stay');
  await add('Imaginary Lighthouse', 41.003, 2.002, 'sight');
  await add('Far Away Castle', 42.0, 3.0, 'sight');

  await page.goto('/atlas');
  await page.getByRole('button', { name: /Made-up Harbour Hotel/ }).click();
  await page.locator('[role="dialog"]').filter({ hasText: 'My notes (only you see these)' }).last().getByRole('button', { name: 'Nearby', exact: true }).click();
  const sheet = page.locator('[role="dialog"]').filter({ hasText: 'Discover nearby' }).last();
  await expect(sheet.getByText('Around Made-up Harbour Hotel')).toBeVisible();
  const list = sheet.getByRole('list', { name: 'Places nearby' });
  await expect(list.getByText('Imaginary Lighthouse')).toBeVisible({ timeout: 15_000 });
  await expect(list.getByText('Far Away Castle')).toHaveCount(0);
  await expect(list.getByText(/^3[0-9]0 m · Sight · Places library$/)).toBeVisible();

  await list.getByRole('button', { name: 'Save Imaginary Lighthouse' }).click();
  await expect(list.locator('li').filter({ hasText: 'Imaginary Lighthouse' }).getByText('Saved')).toBeVisible();
  const saved = await (await request.get('/api/saved-places', { headers })).json();
  const places = await (await request.get('/api/places', { headers })).json();
  expect(places).toHaveLength(3);
  expect(saved.map((s: any) => s.placeId)).toContain(places.find((p: any) => p.name === 'Imaginary Lighthouse').id);
  expect(hotel.id).toBeTruthy();

  await sheet.getByRole('button', { name: 'Also search OpenStreetMap and Wikipedia' }).click();
  await expect(sheet.getByRole('status')).toContainText(/OpenStreetMap (did not answer|took too long).*showing the rest/, { timeout: 30_000 });
  await expect(list.getByText('Imaginary Lighthouse')).toBeVisible();
});

test('a nearby place goes onto a trip day as an idea linked to the place, once (WG-07)', async ({ page, request }) => {
  const add = async (name: string, lat: number, lon: number, category: string) => (await (await request.post('/api/places', { headers, data: { name, lat, lon, category } })).json());
  await add('Made-up Harbour Hotel', 41.0, 2.0, 'stay');
  await add('Imaginary Lighthouse', 41.003, 2.002, 'sight');
  const year = new Date().getFullYear() + 1;
  const trip = await (await request.post('/api/trips', { headers, data: { id: 'trip-coast', name: 'Made-up coast trip', startDate: `${year}-05-01`, endDate: `${year}-05-03`, participants: [] } })).json();
  expect(trip.id).toBe('trip-coast');

  await page.goto('/atlas');
  await page.getByRole('button', { name: /Made-up Harbour Hotel/ }).click();
  await page.locator('[role="dialog"]').filter({ hasText: 'My notes (only you see these)' }).last().getByRole('button', { name: 'Nearby', exact: true }).click();
  const sheet = page.locator('[role="dialog"]').filter({ hasText: 'Discover nearby' }).last();
  const list = sheet.getByRole('list', { name: 'Places nearby' });
  await expect(list.getByText('Imaginary Lighthouse')).toBeVisible({ timeout: 15_000 });

  await list.getByRole('button', { name: 'Add Imaginary Lighthouse to a trip' }).click();
  const form = list.getByRole('form', { name: 'Add Imaginary Lighthouse to a trip' });
  await expect(form.getByLabel('Trip')).toHaveValue('trip-coast');
  await form.getByLabel('Day').selectOption(`${year}-05-02`);
  await form.getByRole('button', { name: 'Add as an idea' }).click();
  await expect(page.getByText('Imaginary Lighthouse added to Made-up coast trip')).toBeVisible();
  await expect(list.locator('li').filter({ hasText: 'Imaginary Lighthouse' }).getByText('Saved')).toBeVisible();

  const after = await (await request.get('/api/trips', { headers })).json();
  const acts = after.find((t: any) => t.id === 'trip-coast').activities;
  const places = await (await request.get('/api/places', { headers })).json();
  const lighthouse = places.find((p: any) => p.name === 'Imaginary Lighthouse');
  expect(acts).toHaveLength(1);
  expect(acts[0]).toMatchObject({ title: 'Imaginary Lighthouse', placeId: lighthouse.id, date: `${year}-05-02`, plan: { bookingStatus: 'candidate' } });

  // Adding it again is refused as a duplicate.
  await list.getByRole('button', { name: 'Add Imaginary Lighthouse to a trip' }).click();
  await list.getByRole('form', { name: 'Add Imaginary Lighthouse to a trip' }).getByRole('button', { name: 'Add as an idea' }).click();
  await expect(page.getByText('Imaginary Lighthouse is already on Made-up coast trip')).toBeVisible();
});

test('the map page asks to zoom in before searching a world-sized view (WG-07)', async ({ page }) => {
  await page.goto('/map');
  await page.getByRole('button', { name: 'Discover nearby places' }).first().click();
  await page.getByRole('button', { name: 'Discover in this map view' }).click();
  await expect(page.getByText(/Zoom in to a city or region first|the map view is too large/)).toBeVisible({ timeout: 15_000 });
});
