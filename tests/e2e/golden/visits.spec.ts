/**
 * Visits (WG-04 slice 4b): a past trip item linked to a saved place asks "Did you go?" and records nothing until the
 * member answers; a second visit is added by hand with its own rating; the Visits view lists both by year. All
 * places, trips and dates are made up.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

const past = new Date().getFullYear() - 2;
const PLACE = { id: 'place-0e2e0002-aaaa', name: 'Harbour Tile Museum', lat: 11.0001, lon: 21.0001, category: 'museum', countryCode: 'PT', locality: 'Porto Novo' };
const TRIP = {
  id: 'trip-visits', name: 'Tile Weekend', location: 'Porto Novo', startDate: `${past}-04-10`, endDate: `${past}-04-12`, status: 'Completed', privacy: 'Private', participants: [ADMIN.id],
  activities: [{ id: 'act-tiles', title: 'Tile museum morning', type: 'Museum', date: `${past}-04-11`, time: '10:00', location: 'Porto Novo', placeId: PLACE.id }],
};

let headers: Record<string, string>;
test.beforeEach(async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  headers = { Authorization: `Bearer ${session.token}` };
  expect((await request.post('/api/places', { headers, data: PLACE })).status()).toBe(201);
  expect((await request.post('/api/trips', { headers, data: TRIP })).ok()).toBeTruthy();
  await page.addInitScript(() => sessionStorage.setItem('wandergrid_atlas_new_autoscan', '1'));
  await seedSession(page, session.token, session.user);
});

test('a past linked trip item asks "Did you go?" and only the answer records a visit', async ({ page, request }) => {
  await page.goto('/atlas');
  await page.getByRole('tab', { name: /Places/ }).click();
  await page.getByRole('button', { name: /^Visits/ }).click();
  const prompts = page.getByRole('region', { name: 'Did you go?' });
  await expect(prompts.getByText(PLACE.name)).toBeVisible({ timeout: 20_000 });
  // The trip is long over, and still nothing is recorded.
  expect(await (await request.get('/api/visits', { headers })).json()).toHaveLength(0);
  await prompts.getByRole('button', { name: 'Yes, I went' }).click();
  await expect(page.getByText('Added to your visits.')).toBeVisible();
  await expect(prompts).toHaveCount(0);
  const visits = await (await request.get('/api/visits', { headers })).json();
  expect(visits).toHaveLength(1);
  expect(visits[0]).toMatchObject({ placeId: PLACE.id, outcome: 'visited', date: `${past}-04-11`, time: '10:00', tripId: TRIP.id, itemId: 'act-tiles', source: 'trip' });
  await expect(page.getByRole('region', { name: String(past) }).getByText(PLACE.name)).toBeVisible();
});

test('a second visit is added by hand with its own rating; both show by year', async ({ page, request }) => {
  await request.post('/api/visits', { headers, data: { id: 'visit-0e2e0001-aaaa', placeId: PLACE.id, outcome: 'visited', date: `${past}-04-11`, rating: 3, tripId: TRIP.id, itemId: 'act-tiles', source: 'trip' } });
  await page.goto('/atlas');
  await page.getByRole('tab', { name: /Places/ }).click();
  await page.getByRole('button', { name: /^Places/ }).first().click();
  await page.getByRole('button', { name: new RegExp(PLACE.name) }).first().click();
  const sheet = page.locator('[role="dialog"]').filter({ hasText: 'My visits' }).last();
  await expect(sheet.getByRole('button', { name: /Edit visit: Visited/ })).toBeVisible({ timeout: 20_000 });
  await sheet.getByRole('button', { name: 'Add a visit' }).click();
  const form = page.locator('[role="dialog"]').filter({ hasText: 'Add a visit' }).last();
  await form.getByRole('button', { name: 'Month' }).click();
  await form.getByLabel('Month').fill(`${past + 1}-09`);
  await form.getByRole('button', { name: '5 of 5' }).click();
  await form.getByLabel('Note').fill('Better with the new wing');
  await form.getByRole('button', { name: 'Save visit' }).click();
  await expect(page.locator('[role="dialog"]').filter({ hasText: 'My visits' }).last().getByRole('button', { name: /Edit visit/ })).toHaveCount(2);
  const visits = await (await request.get('/api/visits', { headers })).json();
  expect(visits.map((v: any) => [v.date, v.precision || 'day', v.rating]).sort()).toEqual([[`${past}-04-11`, 'day', 3], [`${past + 1}-09`, 'month', 5]]);

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Visits/ }).click();
  await expect(page.getByRole('region', { name: String(past + 1) }).getByText(PLACE.name)).toBeVisible();
  await expect(page.getByRole('region', { name: String(past) }).getByText(PLACE.name)).toBeVisible();
});

test('the trip page asks about its own past places', async ({ page, request }) => {
  await page.goto(`/trip/${TRIP.id}`);
  const prompts = page.getByRole('region', { name: 'Did you go?' });
  await expect(prompts.getByText('Tile museum morning')).toBeVisible({ timeout: 20_000 });
  await prompts.getByRole('button', { name: 'Skipped' }).click();
  await expect(prompts).toHaveCount(0);
  const visits = await (await request.get('/api/visits', { headers })).json();
  expect(visits).toHaveLength(1);
  expect(visits[0]).toMatchObject({ outcome: 'skipped', tripId: TRIP.id, itemId: 'act-tiles' });
});
