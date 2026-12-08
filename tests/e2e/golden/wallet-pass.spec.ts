/**
 * Reservation import (WG-09): an Apple Wallet boarding pass (.pkpass) is read from its barcode into a reviewed
 * flight on the trip; a cancellation email adds nothing and says so. Pass, codes and names are made up.
 */
import { zipSync, strToU8 } from '../../../node_modules/fflate/esm/index.mjs';
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

const Y = new Date().getFullYear() + 1;
const TRIP = { id: 'trip-pass', name: 'Made-up Lisbon trip', startDate: `${Y}-03-02`, endDate: `${Y}-03-08` };
// Day of the year of 3 March (not a leap year unless Y is one).
const doy = String(Math.round((Date.UTC(Y, 2, 3) - Date.UTC(Y, 0, 1)) / 86400000) + 1).padStart(3, '0');
const BCBP = `M1TRAVELLER/MADEUP    EQX7PLM BRULISXA 1234 ${doy}Y012A0042 100`;

let headers: Record<string, string>;
test.beforeEach(async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  headers = { Authorization: `Bearer ${session.token}` };
  await seedSession(page, session.token, session.user);
  expect((await request.post('/api/trips', { headers, data: { ...TRIP, participants: [session.user.id] } })).ok()).toBeTruthy();
});

const openImport = async (page: any) => {
  await page.goto(`/trip/${TRIP.id}`);
  await page.getByRole('button', { name: `${TRIP.name} actions` }).first().click();
  await page.getByRole('menuitem', { name: 'Import a booking' }).click();
};

test('a Wallet boarding pass becomes a flight on the trip', async ({ page, request }) => {
  const passJson = JSON.stringify({
    formatVersion: 1, passTypeIdentifier: 'pass.test.example', serialNumber: 's1', teamIdentifier: 'T', organizationName: 'Example Air', description: 'Boarding pass',
    relevantDate: `${Y}-03-03T06:05:00+01:00`, barcodes: [{ format: 'PKBarcodeFormatQR', message: BCBP, messageEncoding: 'iso-8859-1' }],
    boardingPass: { transitType: 'PKTransitTypeAir', primaryFields: [{ key: 'origin', value: 'BRU' }, { key: 'destination', value: 'LIS' }] },
  });
  const pkpass = Buffer.from(zipSync({ 'pass.json': strToU8(passJson), 'manifest.json': strToU8('{}') }));
  await openImport(page);
  await page.getByLabel('Email file to import').setInputFiles({ name: 'boarding.pkpass', mimeType: 'application/vnd.apple.pkpass', buffer: pkpass });
  await page.getByRole('button', { name: /Find bookings/ }).click();
  await expect(page.getByText(/XA ?1234/).first()).toBeVisible();
  await page.getByRole('button', { name: `Add 1 to ${TRIP.name}` }).click();
  await expect.poll(async () => {
    const trip = (await (await request.get('/api/trips', { headers })).json()).find((t: any) => t.id === TRIP.id);
    return (trip.transports || []).map((t: any) => [t.identifier, t.origin, t.destination, t.departureDate, t.departureTime, t.confirmationCode]);
  }).toEqual([['XA 1234', 'BRU', 'LIS', `${Y}-03-03`, '06:05', 'QX7PLM']]);
});

test('a cancellation email adds nothing and says so', async ({ page }) => {
  await openImport(page);
  await page.getByLabel('Or paste the email').fill(`Your flight has been cancelled\nBooking reference: ZZ91QA\nXA 2201\nBrussels (BRU) to Rome (FCO)\nTue, 17 Mar ${Y}\nDepart: 09:00   Arrive: 11:10`);
  await page.getByRole('button', { name: /Find bookings/ }).click();
  await expect(page.getByText(/That is a cancellation: the booking it cancels was not added/)).toBeVisible();
});
