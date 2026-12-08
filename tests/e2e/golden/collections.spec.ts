/**
 * Collections (WG-04 slice 4c): a list the member keeps and a smart collection worked out from rules; the smart one
 * follows a new visit without being rewritten; a place sheet puts a place in a list; a trip item links to a place
 * picked from a collection. All places and trips are made up.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

const year = new Date().getFullYear() + 1;
const P = (id: string, name: string, category: string, lat: number) => ({ id: `place-0e2e0003-${id}`, name, lat, lon: 22, category, countryCode: 'PT', locality: 'Riverside' });
const TILE = P('aaa1', 'River Tile Museum', 'museum', 12.0);
const COACH = P('aaa2', 'Old Coach Museum', 'museum', 12.01);
const CAFE = P('aaa3', 'Quay Café', 'food', 12.02);
const TRIP = {
  id: 'trip-collections', name: 'River Days', location: 'Riverside', startDate: `${year}-06-01`, endDate: `${year}-06-03`, status: 'Upcoming', privacy: 'Private', participants: [ADMIN.id],
  activities: [{ id: 'act-free', title: 'Morning museum', type: 'Museum', date: `${year}-06-02`, time: '10:00', location: 'Riverside' }],
};

let headers: Record<string, string>;
test.beforeEach(async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  headers = { Authorization: `Bearer ${session.token}` };
  for (const p of [TILE, COACH, CAFE]) {
    expect((await request.post('/api/places', { headers, data: p })).status()).toBe(201);
    expect((await request.post('/api/saved-places', { headers, data: { id: `saved-${p.id.slice(6)}`, placeId: p.id } })).status()).toBe(201);
  }
  expect((await request.post('/api/trips', { headers, data: TRIP })).ok()).toBeTruthy();
  await page.addInitScript(() => sessionStorage.setItem('wandergrid_atlas_new_autoscan', '1'));
  await seedSession(page, session.token, session.user);
});

const openCollections = async (page: any) => {
  await page.goto('/atlas');
  await page.getByRole('tab', { name: /Places/ }).click();
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
};

test('a list keeps chosen places in order; a smart collection follows a new visit', async ({ page, request }) => {
  await openCollections(page);
  await page.getByRole('button', { name: 'New collection' }).click();
  let sheet = page.locator('[role="dialog"]').filter({ hasText: 'New collection' }).last();
  await sheet.getByLabel('Name').fill('Riverside favourites');
  await sheet.getByRole('button', { name: `Add ${CAFE.name}` }).click();
  await sheet.getByRole('button', { name: `Add ${TILE.name}` }).click();
  await sheet.getByRole('button', { name: 'Save collection' }).click();
  await expect(page.getByRole('heading', { name: 'Riverside favourites' })).toBeVisible({ timeout: 15_000 });
  const list = (await (await request.get('/api/collections', { headers })).json())[0];
  expect(list).toMatchObject({ kind: 'manual', placeIds: [CAFE.id, TILE.id] });

  await page.getByRole('button', { name: 'All collections' }).click();
  await page.getByRole('button', { name: 'New collection' }).click();
  sheet = page.locator('[role="dialog"]').filter({ hasText: 'New collection' }).last();
  await sheet.getByLabel('Name').fill('Museums to see');
  await sheet.getByRole('button', { name: /Smart/ }).click();
  await sheet.getByRole('button', { name: 'Category' }).click();
  await expect(sheet.getByText(/Matches now \(2\)/)).toBeVisible();
  await sheet.getByRole('button', { name: 'Save collection' }).click();
  await expect(page.getByRole('heading', { name: 'Museums to see' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: new RegExp(COACH.name) })).toBeVisible();

  // A visit to one of them: the smart collection drops it without being rewritten.
  await request.post('/api/visits', { headers, data: { id: 'visit-0e2e0003-aaaa', placeId: COACH.id, outcome: 'visited', date: `${year - 2}-05-01` } });
  await openCollections(page);
  const tile = page.getByRole('button', { name: /Museums to see/ });
  await expect(tile).toContainText('1');
  const smart = (await (await request.get('/api/collections', { headers })).json()).find((c: any) => c.kind === 'smart');
  expect(smart.rule).toEqual({ v: 1, match: 'all', conditions: [{ field: 'state', values: ['not_visited'] }, { field: 'category', values: ['museum'] }] });
  expect((await (await request.get(`/api/collections/${smart.id}/places`, { headers })).json()).map((p: any) => p.name)).toEqual([TILE.name]);
});

test('a place sheet puts the place in a list, and a trip item links to a place from a collection', async ({ page, request }) => {
  await request.post('/api/collections', { headers, data: { id: 'collection-0e2e0001-aaaa', name: 'Rainy day', kind: 'manual', placeIds: [] } });
  await page.goto('/atlas');
  await page.getByRole('tab', { name: /Places/ }).click();
  await page.getByRole('button', { name: /^Places/ }).first().click();
  await page.getByRole('button', { name: new RegExp(TILE.name) }).first().click();
  const sheet = page.locator('[role="dialog"]').filter({ hasText: 'My collections' }).last();
  await sheet.getByRole('group', { name: 'In my lists' }).getByRole('button', { name: 'Rainy day' }).click();
  await expect(sheet.getByRole('group', { name: 'In my lists' }).getByRole('button', { name: 'Rainy day' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await (await request.get('/api/collections', { headers })).json())[0].placeIds).toEqual([TILE.id]);

  await page.goto(`/trip/${TRIP.id}`);
  await page.getByRole('button', { name: `Edit ${TRIP.name}` }).first().click();
  await page.getByRole('button', { name: 'Activities' }).click();
  await page.getByRole('button', { name: 'Edit Morning museum' }).click();
  await page.getByRole('button', { name: 'Link to a saved place' }).click();
  const picker = page.locator('[role="dialog"]').filter({ hasText: 'From a collection' }).last();
  await picker.getByRole('button', { name: 'Rainy day' }).click();
  await picker.getByRole('button', { name: new RegExp(TILE.name) }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => {
    const trips = await (await request.get('/api/trips', { headers })).json();
    return trips.find((t: any) => t.id === TRIP.id)?.activities[0]?.placeId;
  }, { timeout: 15_000 }).toBe(TILE.id);
});
