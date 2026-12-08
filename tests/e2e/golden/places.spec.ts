/**
 * Places (WG-03 slice 3b): the Atlas Places tab lists a saved place and the trip that uses it; notes are the
 * member's own; a trip activity links to a saved place through the picker, which offers the existing place
 * before a new one. All places and positions are made up.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

const year = new Date().getFullYear() + 1;
const PLACE = { id: 'place-0e2e0001-aaaa', name: 'Fountain Square Gallery', lat: 10.0001, lon: 20.0001, category: 'museum', countryCode: 'PT', locality: 'Oldtown' };
const TRIP = {
  id: 'trip-places', name: 'Gallery Weekend', location: 'Oldtown', startDate: `${year}-05-01`, endDate: `${year}-05-03`, status: 'Upcoming', privacy: 'Private', participants: [ADMIN.id],
  activities: [
    { id: 'act-linked', title: 'Morning at the gallery', type: 'Activity', date: `${year}-05-01`, time: '10:00', location: 'Oldtown', placeId: PLACE.id },
    { id: 'act-free', title: 'Fountain Square Gallery', type: 'Activity', date: `${year}-05-02`, time: '11:00', location: 'Oldtown', coordinates: { lat: 10.0002, lng: 20.0001 } },
  ],
};

let headers: Record<string, string>;
test.beforeEach(async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  headers = { Authorization: `Bearer ${session.token}` };
  expect((await request.post('/api/places', { headers, data: PLACE })).status()).toBe(201);
  expect((await request.post('/api/trips', { headers, data: TRIP })).ok()).toBeTruthy();
  await seedSession(page, session.token, session.user);
});

test('the Places tab lists a place with the trip that uses it, and keeps my rating', async ({ page, request }) => {
  // The Atlas offers a scan of the trips once per session when it is empty; that is not what this test is about.
  await page.addInitScript(() => sessionStorage.setItem('wandergrid_atlas_new_autoscan', '1'));
  await page.goto('/atlas');
  await page.getByRole('tab', { name: /Places/ }).click();
  const tile = page.getByRole('button', { name: new RegExp(PLACE.name) }).first();
  await expect(tile).toBeVisible({ timeout: 20_000 });
  await expect(tile).toContainText('1 trip item');
  await tile.click();
  const sheet = page.getByRole('dialog', { name: PLACE.name }).or(page.locator('[role="dialog"]').filter({ hasText: 'My notes' })).first();
  await expect(sheet.getByRole('button', { name: new RegExp(TRIP.name) })).toBeVisible();
  // WG-04: an upcoming linked item is shown as planned, not as a visit.
  await expect(sheet.getByLabel('Planned')).toContainText(TRIP.name);
  await sheet.getByRole('button', { name: '4 of 5' }).click();
  await sheet.getByLabel('Note').fill('Go early');
  await sheet.getByRole('button', { name: /Add to my places/ }).click();
  await expect(page.getByText('Saved to your places.')).toBeVisible();
  const saved = await (await request.get('/api/saved-places', { headers })).json();
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ placeId: PLACE.id, rating: 4, note: 'Go early' });
});

test('a trip activity links to the saved place the picker finds', async ({ page, request }) => {
  await page.goto(`/trip/${TRIP.id}`);
  await page.getByRole('button', { name: `Edit ${TRIP.name}` }).first().click();
  await page.getByRole('button', { name: 'Activities' }).click();
  await page.getByRole('button', { name: `Edit ${PLACE.name}` }).click();
  await page.getByRole('button', { name: 'Link to a saved place' }).click();
  const picker = page.locator('[role="dialog"]').filter({ hasText: 'Find a new place' }).last();
  const existing = picker.getByRole('button', { name: new RegExp(PLACE.name) }).first();
  await expect(existing).toContainText('Same place');
  await existing.click();
  await expect(page.getByText(PLACE.name).filter({ hasNot: page.locator('input') }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => {
    const trips = await (await request.get('/api/trips', { headers })).json();
    return trips.find((t: any) => t.id === TRIP.id)?.activities.find((a: any) => a.id === 'act-free')?.placeId;
  }, { timeout: 15_000 }).toBe(PLACE.id);
});

test('Find in my trips proposes links and new places, and writes nothing until Save', async ({ page, request }) => {
  await page.addInitScript(() => sessionStorage.setItem('wandergrid_atlas_new_autoscan', '1'));
  await page.goto('/atlas');
  await page.getByRole('tab', { name: /Places/ }).click();
  await page.getByRole('button', { name: 'Find in my trips' }).first().click();
  const sheet = page.locator('[role="dialog"]').filter({ hasText: 'Find places in your trips' }).last();
  await expect(sheet.getByText(/Already saved: link them \(1\)/)).toBeVisible({ timeout: 20_000 });
  expect((await (await request.get('/api/places', { headers })).json())).toHaveLength(1);
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/linked 1 trip item/)).toBeVisible();
  const trips = await (await request.get('/api/trips', { headers })).json();
  expect(trips.find((t: any) => t.id === TRIP.id).activities.find((a: any) => a.id === 'act-free').placeId).toBe(PLACE.id);
  // Running it again proposes nothing that is already linked.
  await page.getByRole('button', { name: 'Find in my trips' }).first().click();
  await expect(page.getByText('Nothing to add')).toBeVisible({ timeout: 20_000 });
});
