/**
 * Add places (WG-05 slice 5b): a shared short map link is expanded (server route stubbed here: the test never leaves
 * the machine) and saved into a new collection with its provenance; a CSV imported twice adds nothing the second
 * time; a link from another site fails clearly. All places, links and files are made up.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

let headers: Record<string, string>;
test.beforeEach(async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  headers = { Authorization: `Bearer ${session.token}` };
  await page.addInitScript(() => sessionStorage.setItem('wandergrid_atlas_new_autoscan', '1'));
  await seedSession(page, session.token, session.user);
});

const openPlaces = async (page: any) => {
  await page.goto('/atlas');
  await page.getByRole('tab', { name: /Places/ }).click();
};
const captureSheet = (page: any) => page.locator('[role="dialog"]').filter({ hasText: 'Add places' }).last();

test('a shared short link becomes a place in a new collection', async ({ page, request }) => {
  let asked = '';
  await page.route('**/api/places/resolve-link', async (route: any) => {
    asked = route.request().postDataJSON().url;
    await route.fulfill({ json: { url: 'https://www.google.com/maps/place/Made+Up+Lighthouse/data=!3d12.5!4d22.25', link: { source: 'google', lat: 12.5, lon: 22.25, precision: 'pin', name: 'Made Up Lighthouse' } } });
  });
  await openPlaces(page);
  await page.getByRole('button', { name: 'Add from a link or file' }).click();
  const sheet = captureSheet(page);
  await sheet.getByLabel('Links, coordinates, Plus Codes or names').fill('Made Up Lighthouse\nhttps://maps.app.goo.gl/MadeUp123');
  await sheet.getByRole('button', { name: 'Read' }).click();
  await expect(sheet.getByText('New places (1)')).toBeVisible({ timeout: 15_000 });
  expect(asked).toBe('https://maps.app.goo.gl/MadeUp123');
  await sheet.getByLabel('Also put them in a collection').selectOption('new');
  await sheet.getByLabel('Collection name').fill('Coast ideas');
  await sheet.getByRole('button', { name: 'Save 1' }).click();
  await expect(page.getByRole('button', { name: /Made Up Lighthouse/ })).toBeVisible({ timeout: 15_000 });

  const places = await (await request.get('/api/places', { headers })).json();
  expect(places).toHaveLength(1);
  expect(places[0]).toMatchObject({ name: 'Made Up Lighthouse', lat: 12.5, lon: 22.25, capture: { kind: 'link' } });
  const collections = await (await request.get('/api/collections', { headers })).json();
  expect(collections[0]).toMatchObject({ name: 'Coast ideas', kind: 'manual', placeIds: [places[0].id] });
  const saved = await (await request.get('/api/saved-places', { headers })).json();
  expect(saved.map((s: any) => s.placeId)).toEqual([places[0].id]);
});

test('importing the same CSV twice adds nothing the second time', async ({ page, request }) => {
  const csv = 'name,lat,lon,note,tags\n"Harbour Steps, east",12.01,22.01,Sunset spot,views\nQuiet Bakery,12.02,22.02,,food\n\n';
  const pick = async () => {
    const sheet = captureSheet(page);
    await sheet.getByRole('tab', { name: 'File' }).click();
    await sheet.getByLabel('Choose a file').setInputFiles({ name: 'harbour.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    return sheet;
  };
  await openPlaces(page);
  await page.getByRole('button', { name: 'Add from a link or file' }).click();
  let sheet = await pick();
  await expect(sheet.getByText('New places (2)')).toBeVisible({ timeout: 15_000 });
  await expect(sheet.getByText(/harbour\.csv: 2 places, 1 skipped/)).toBeVisible();
  await sheet.getByRole('button', { name: 'Save 2' }).click();
  await expect(page.getByRole('button', { name: /Quiet Bakery/ })).toBeVisible({ timeout: 15_000 });
  const first = await (await request.get('/api/places', { headers })).json();
  expect(first).toHaveLength(2);
  expect(first.every((p: any) => p.capture?.kind === 'csv' && p.capture?.file === 'harbour.csv')).toBe(true);
  const notes = await (await request.get('/api/saved-places', { headers })).json();
  expect(notes.find((s: any) => s.note === 'Sunset spot')?.tags).toEqual(['views']);

  await page.getByRole('button', { name: 'Add places', exact: true }).click();
  sheet = await pick();
  await expect(sheet.getByText('Already saved (2)')).toBeVisible({ timeout: 15_000 });
  await expect(sheet.getByRole('radio', { name: /Already saved: “Quiet Bakery”/ })).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('button', { name: 'Save 2' }).click();
  await expect(captureSheet(page)).toBeHidden({ timeout: 15_000 });
  expect(await (await request.get('/api/places', { headers })).json()).toHaveLength(2);
});

test('a link from another site fails clearly and nothing can be saved', async ({ page, request }) => {
  await openPlaces(page);
  await page.getByRole('button', { name: 'Add from a link or file' }).click();
  const sheet = captureSheet(page);
  await sheet.getByLabel('Links, coordinates, Plus Codes or names').fill('https://example.com/not-a-map\n95, 10');
  await sheet.getByRole('button', { name: 'Read' }).click();
  await expect(sheet.getByText('Could not be read (2)')).toBeVisible({ timeout: 15_000 });
  await expect(sheet.getByText(/not a supported map link/)).toBeVisible();
  await expect(sheet.getByText(/latitude must be between -90 and 90/)).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Save 0' })).toBeDisabled();
  expect(await (await request.get('/api/places', { headers })).json()).toHaveLength(0);
});

test('a place shared to the installed app opens Add places, already read', async ({ page, request }) => {
  await page.route('**/api/places/resolve-link', (route: any) => route.fulfill({ json: { url: 'https://maps.apple.com/place?coordinate=12.4,22.4&name=Made%20Up%20Dunes', link: { source: 'apple', lat: 12.4, lon: 22.4, precision: 'pin', name: 'Made Up Dunes' } } }));
  await page.goto('/atlas?title=Made%20Up%20Dunes&text=&url=' + encodeURIComponent('https://maps.apple/p/MadeUpDunes'));
  const sheet = captureSheet(page);
  await expect(sheet.getByText('New places (1)')).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/atlas$/);
  await sheet.getByRole('button', { name: 'Save 1' }).click();
  await page.getByRole('button', { name: /Made Up Dunes/ }).click();
  await expect(page.getByText(/From a map link · /)).toBeVisible();
  const places = await (await request.get('/api/places', { headers })).json();
  expect(places[0]).toMatchObject({ name: 'Made Up Dunes', capture: { kind: 'link' } });
});
