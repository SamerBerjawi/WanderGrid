/**
 * Attached files (WG-30, C-06): an imported Wallet pass is kept with its trip and listed under Bookings; a journal
 * entry takes a photo; Travel mode shows the trip's ticket files and, after saving the trip for offline, opens them
 * with no connection. Every pass, photo and PDF is made up.
 */
import { zipSync, strToU8 } from '../../../node_modules/fflate/esm/index.mjs';
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

const Y = new Date().getFullYear() + 1;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

let headers: Record<string, string>;
let userId: string;
test.beforeEach(async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  headers = { Authorization: `Bearer ${session.token}` };
  userId = session.user.id;
  await seedSession(page, session.token, session.user);
});

const upload = async (request: any, q: Record<string, string>, body: Buffer) => {
  const res = await request.post(`/api/attachments?${new URLSearchParams(q)}`, { headers: { ...headers, 'Content-Type': 'application/octet-stream' }, data: body });
  expect(res.status(), await res.text()).toBe(201);
  return res.json();
};

test('an imported Wallet pass is kept with the trip and listed under Bookings', async ({ page, request }) => {
  const TRIP = { id: 'trip-files', name: 'Made-up Lisbon files', startDate: `${Y}-03-02`, endDate: `${Y}-03-08`, participants: [userId] };
  expect((await request.post('/api/trips', { headers, data: TRIP })).ok()).toBeTruthy();
  const doy = String(Math.round((Date.UTC(Y, 2, 3) - Date.UTC(Y, 0, 1)) / 86400000) + 1).padStart(3, '0');
  const passJson = JSON.stringify({
    formatVersion: 1, passTypeIdentifier: 'pass.test.example', serialNumber: 's1', teamIdentifier: 'T', organizationName: 'Example Air', description: 'Boarding pass',
    relevantDate: `${Y}-03-03T06:05:00+01:00`, barcodes: [{ format: 'PKBarcodeFormatQR', message: `M1TRAVELLER/MADEUP    EQX7PLM BRULISXA 1234 ${doy}Y012A0042 100`, messageEncoding: 'iso-8859-1' }],
    boardingPass: { transitType: 'PKTransitTypeAir', primaryFields: [{ key: 'origin', value: 'BRU' }, { key: 'destination', value: 'LIS' }] },
  });
  const pkpass = Buffer.from(zipSync({ 'pass.json': strToU8(passJson), 'manifest.json': strToU8('{}') }));

  await page.goto(`/trip/${TRIP.id}`);
  await page.getByRole('button', { name: `${TRIP.name} actions` }).first().click();
  await page.getByRole('menuitem', { name: 'Import a booking' }).click();
  await page.getByLabel('Email file to import').setInputFiles({ name: 'boarding.pkpass', mimeType: 'application/vnd.apple.pkpass', buffer: pkpass });
  await page.getByRole('button', { name: /Find bookings/ }).click();
  await expect(page.getByRole('checkbox', { name: /Keep the original file with the trip/ })).toBeChecked();
  await page.getByRole('button', { name: `Add 1 to ${TRIP.name}` }).click();
  await expect(page.getByRole('list', { name: 'Booking import result' })).toContainText('The original file was kept with the trip');

  const kept = await (await request.get(`/api/attachments?kind=trip&entity=${TRIP.id}`, { headers })).json();
  expect(kept.attachments.map((a: any) => [a.name, a.mediaType])).toEqual([['boarding.pkpass', 'application/vnd.apple.pkpass']]);

  await page.evaluate(() => localStorage.setItem('wandergrid_trip_new_tab', 'bookings'));
  await page.goto(`/trip/${TRIP.id}`);
  const files = page.getByTestId('attachments-trip');
  await expect(files.getByRole('list', { name: 'Tickets and booking files' })).toContainText('boarding.pkpass');
  await expect(files).toContainText('Wallet pass');
  await expect(files).toContainText('Only you see files you add.');
});

test('a journal entry takes a photo', async ({ page, request }) => {
  const TRIP = { id: 'trip-photo', name: 'Made-up harbour days', startDate: '2027-05-07', endDate: '2027-05-09', participants: [userId] };
  expect((await request.post('/api/trips', { headers, data: TRIP })).ok()).toBeTruthy();
  expect((await request.post('/api/journal', { headers, data: { id: 'journal-aaaaaaaa-0001', tripId: TRIP.id, date: '2027-05-07', title: 'Harbour day', body: 'Made-up words.' } })).status()).toBe(201);
  await page.addInitScript(() => localStorage.setItem('wandergrid_trip_new_tab', 'journal'));
  await page.goto(`/trip/${TRIP.id}`);
  await page.getByRole('button', { name: 'Edit Harbour day' }).click();
  const photos = page.getByTestId('journal-sheet').getByTestId('attachments-journal');
  await expect(photos).toContainText('No photos yet');
  await photos.locator('input[type=file]').setInputFiles({ name: 'harbour.png', mimeType: 'image/png', buffer: PNG });
  await expect(photos.getByRole('list', { name: 'Photos' })).toContainText('harbour.png');
  await expect(photos.locator('img')).toHaveCount(1);
  // A PDF is not a journal photo.
  await photos.locator('input[type=file]').setInputFiles({ name: 'ticket.pdf', mimeType: 'application/pdf', buffer: PDF });
  await expect(page.getByText(/ticket\.pdf: A PDF cannot be attached to a journal entry/)).toBeVisible();
  await expect(photos.getByRole('listitem')).toHaveCount(1);
});

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow', timezoneId: 'Europe/Brussels' });
  test('Travel mode keeps the ticket files with the offline copy', async ({ page, context, request }) => {
    const TRIP = { id: 'trip-tickets', name: 'Made-up ticket trip', startDate: '2027-03-05', endDate: '2027-03-07', status: 'Upcoming', privacy: 'Private', participants: [userId] };
    expect((await request.post('/api/trips', { headers, data: TRIP })).ok()).toBeTruthy();
    await upload(request, { kind: 'trip', entity: TRIP.id, name: 'train-ticket.pdf', label: 'Made-up train ticket' }, PDF);
    await page.clock.setFixedTime(new Date('2027-03-05T08:00:00Z'));
    await page.goto(`/trip/${TRIP.id}/today`);
    await expect(page.getByTestId('attachments-trip')).toContainText('Made-up train ticket');
    await page.getByRole('button', { name: 'Save for offline' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    // The save carries on after the copy shows as saved: wait until the file is in this account's file cache.
    await expect.poll(() => page.evaluate(async () => {
      const name = (await caches.keys()).find(k => k.startsWith('wandergrid-files:'));
      return name ? (await (await caches.open(name)).keys()).length : 0;
    })).toBe(2);

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('status').filter({ hasText: 'Offline copy' })).toBeVisible();
    const kept = page.getByTestId('travel-offline-files');
    await expect(kept).toContainText('Made-up train ticket');
    await expect(kept.getByRole('button', { name: 'Open train-ticket.pdf' })).toBeVisible();
  });
});
