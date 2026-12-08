import fs from 'node:fs';
import path from 'node:path';
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

/**
 * Flights 2.1 Visual QA & Interactive Acceptance E2E (`FUI-057`, `A28`).
 * Uses purely synthetic aviation fixtures and captures responsive screenshots across
 * desktop (1440x900), tablet (768x1024), narrow mobile (320x568), standard mobile (390x844),
 * and large mobile (430x932) in Light and Dark themes.
 */

const QA_DIR = '/Users/samerberjawi/.gemini/antigravity/brain/3dfa4fea-08f2-4ee3-bacf-8ad9b0665e19/scratch/qa_screenshots';

function ensureQaDir() {
  fs.mkdirSync(QA_DIR, { recursive: true });
}

const SYNTHETIC_TRIPS = [
  {
    id: 'trip-e2e-active',
    name: 'Tokyo Spring Return',
    location: 'Tokyo',
    startDate: '2027-04-10',
    endDate: '2027-04-20',
    status: 'Upcoming',
    privacy: 'Private',
    participants: [ADMIN.id],
    transports: [
      {
        id: 'flt-e2e-out',
        itineraryId: 'it-e2e-1',
        type: 'Round Trip',
        mode: 'Flight',
        provider: 'Swiss',
        providerCode: 'LX',
        identifier: 'LX 160',
        confirmationCode: 'E2EPNR1',
        origin: 'ZRH',
        destination: 'NRT',
        originLat: 47.4647,
        originLng: 8.5492,
        destLat: 35.7647,
        destLng: 140.3864,
        departureDate: '2027-04-10',
        departureTime: '13:00',
        arrivalDate: '2027-04-11',
        arrivalTime: '09:30',
        departureTimezone: 'Europe/Zurich',
        arrivalTimezone: 'Asia/Tokyo',
        departureTerminal: 'E',
        departureGate: 'E32',
        vehicleModel: 'Boeing 777-300ER',
        tailNumber: 'HB-JNA',
        travelClass: 'Business',
        seatNumber: '6A',
        seatType: 'Window',
        distance: 9590,
        passengers: [ADMIN.id],
      },
      {
        id: 'flt-e2e-ret',
        itineraryId: 'it-e2e-1',
        type: 'Round Trip',
        mode: 'Flight',
        provider: 'Swiss',
        providerCode: 'LX',
        identifier: 'LX 161',
        confirmationCode: 'E2EPNR1',
        origin: 'NRT',
        destination: 'ZRH',
        originLat: 35.7647,
        originLng: 140.3864,
        destLat: 47.4647,
        destLng: 8.5492,
        departureDate: '2027-04-20',
        departureTime: '11:20',
        arrivalDate: '2027-04-20',
        arrivalTime: '18:10',
        departureTimezone: 'Asia/Tokyo',
        arrivalTimezone: 'Europe/Zurich',
        vehicleModel: 'Boeing 777-300ER',
        tailNumber: 'HB-JNB',
        distance: 9590,
        passengers: [ADMIN.id],
      },
    ],
  },
  {
    id: 'trip-e2e-past',
    name: 'European Archive',
    location: 'Germany',
    startDate: '2025-05-01',
    endDate: '2025-05-04',
    status: 'Past',
    privacy: 'Private',
    participants: [ADMIN.id],
    transports: [
      {
        id: 'flt-e2e-past-1',
        itineraryId: 'it-e2e-2',
        type: 'One-Way',
        mode: 'Flight',
        provider: 'Lufthansa',
        providerCode: 'LH',
        identifier: 'LH 1005',
        confirmationCode: 'E2EPAST1',
        origin: 'BRU',
        destination: 'FRA',
        originLat: 50.9014,
        originLng: 4.4844,
        destLat: 50.0379,
        destLng: 8.5622,
        departureDate: '2025-05-01',
        departureTime: '08:00',
        arrivalDate: '2025-05-01',
        arrivalTime: '09:10',
        actualDepartureTime: '08:40',
        actualTakeoffTime: '08:54',
        actualLandingTime: '09:28',
        actualArrivalTime: '09:35',
        departureTimezone: 'Europe/Brussels',
        arrivalTimezone: 'Europe/Berlin',
        vehicleModel: 'Airbus A320neo',
        tailNumber: 'D-AINB',
        aircraftReferenceDate: '2018-04-12',
        travelClass: 'Economy',
        seatNumber: '14A',
        seatType: 'Window',
        distance: 315,
        trackTelemetry: [
          { lat: 50.9014, lng: 4.4844, timestampMs: Date.parse('2025-05-01T06:54:00Z'), altitudeM: 600, speedKmh: 380 },
          { lat: 50.71, lng: 5.44, timestampMs: Date.parse('2025-05-01T07:02:00Z'), altitudeM: 5400, speedKmh: 640 },
          { lat: 50.52, lng: 6.4, timestampMs: Date.parse('2025-05-01T07:10:00Z'), altitudeM: 8800, speedKmh: 790 },
          { lat: 50.28, lng: 7.48, timestampMs: Date.parse('2025-05-01T07:19:00Z'), altitudeM: 6200, speedKmh: 680 },
          { lat: 50.0379, lng: 8.5622, timestampMs: Date.parse('2025-05-01T07:28:00Z'), altitudeM: 450, speedKmh: 310 },
        ],
        track: [[4.4844, 50.9014], [5.44, 50.71], [6.4, 50.52], [7.48, 50.28], [8.5622, 50.0379]],
        trackMetadata: { source: 'manual_import', coverageRatio: 1, isPartial: false, segmentCount: 1 },
        passengers: [ADMIN.id],
      },
      {
        id: 'flt-e2e-past-2',
        itineraryId: 'it-e2e-2',
        type: 'One-Way',
        mode: 'Flight',
        provider: 'Lufthansa',
        providerCode: 'LH',
        identifier: 'LH 1012',
        origin: 'FRA',
        destination: 'MUC',
        originLat: 50.0379,
        originLng: 8.5622,
        destLat: 48.3538,
        destLng: 11.7861,
        departureDate: '2025-05-01',
        departureTime: '11:30',
        arrivalDate: '2025-05-01',
        arrivalTime: '12:30',
        actualDepartureTime: '11:28',
        actualArrivalTime: '12:24',
        departureTimezone: 'Europe/Berlin',
        arrivalTimezone: 'Europe/Berlin',
        vehicleModel: 'Airbus A320neo',
        tailNumber: 'D-AINB',
        aircraftReferenceDate: '2018-04-12',
        distance: 300,
        passengers: [ADMIN.id],
      },
    ],
  },
];

async function setTheme(page: any, dark: boolean) {
  await page.evaluate((isDark: boolean) => {
    document.documentElement.classList.toggle('dark', isDark);
  }, dark);
  await page.waitForTimeout(120);
}

async function assertNoHorizontalOverflow(page: any, label: string) {
  const overflow = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: window.innerWidth,
  }));
  expect(overflow.scrollW, `${label}: horizontal overflow ${overflow.scrollW} > ${overflow.clientW}`).toBeLessThanOrEqual(overflow.clientW + 2);
}

test('Flights 2.1 desktop & responsive Light/Dark visual QA and core workflows', async ({ page, request }) => {
  ensureQaDir();
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  const headers = { Authorization: `Bearer ${session.token}` };
  for (const t of SYNTHETIC_TRIPS) {
    expect((await request.post('/api/trips', { headers, data: t })).ok()).toBeTruthy();
  }
  await seedSession(page, session.token, session.user);

  const pageErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  // 1. Desktop 1440x900 Light & Dark — My Flights Active/Finished & Flight Detail Split Modal
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/flights');
  await expect(page.getByTestId('my-flights-journeys')).toBeVisible({ timeout: 15_000 });
  await setTheme(page, false);
  await assertNoHorizontalOverflow(page, 'desktop-1440-myflights-light');
  await page.screenshot({ path: path.join(QA_DIR, '1440-myflights-active-light.png') });

  await setTheme(page, true);
  await page.screenshot({ path: path.join(QA_DIR, '1440-myflights-active-dark.png') });
  await setTheme(page, false);

  // Switch to Finished tab and open Finished Flight Detail (Desktop Split + Track Explorer)
  await page.getByRole('tab', { name: /Finished/i }).click();
  await page.getByText('BRU').first().click();
  await expect(page.getByTestId('flight-detail-desktop-split')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('historical-weather-notice')).toBeVisible();
  await expect(page.locator('text=E2EPAST1')).toHaveCount(0); // PNR masked by default
  await page.screenshot({ path: path.join(QA_DIR, '1440-detail-split-light.png') });

  await page.getByRole('tab', { name: 'Track' }).click();
  await expect(page.getByTestId('track-explorer')).toBeVisible();
  await page.getByRole('button', { name: 'Close flight details' }).click();

  // 2. Passport, Delay Report, Aircraft Report, Share Card Modal (Desktop Light + Dark)
  await page.goto('/flights?view=stats');
  await expect(page.getByTestId('aviation-passport-hub')).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: path.join(QA_DIR, '1440-passport-hub-light.png') });

  await page.getByRole('button', { name: /Open Passport/i }).click();
  await expect(page.getByTestId('aviation-passport-fullscreen')).toBeVisible();
  await assertNoHorizontalOverflow(page, 'desktop-1440-passport-light');
  await page.screenshot({ path: path.join(QA_DIR, '1440-passport-cover-light.png') });
  await page.getByRole('button', { name: 'Close Aviation Passport' }).click();

  await page.getByRole('button', { name: /Delay Report/i }).click();
  await expect(page.getByTestId('delay-report-fullscreen')).toBeVisible();
  await page.screenshot({ path: path.join(QA_DIR, '1440-delay-report-light.png') });
  await page.getByRole('button', { name: 'Close Delay Report' }).click();

  await page.getByRole('button', { name: /Aircraft Report/i }).click();
  await expect(page.getByTestId('aircraft-report-fullscreen')).toBeVisible();
  await page.screenshot({ path: path.join(QA_DIR, '1440-aircraft-report-dark.png') });
  await setTheme(page, true);
  await page.screenshot({ path: path.join(QA_DIR, '1440-aircraft-report-actually-dark.png') });
  await setTheme(page, false);
  await page.getByRole('button', { name: 'Share Card' }).click();
  await expect(page.getByTestId('report-share-modal')).toBeVisible();
  await page.screenshot({ path: path.join(QA_DIR, '1440-share-modal-light.png') });
  await page.getByRole('button', { name: 'Close share preview' }).click();
  await page.getByRole('button', { name: 'Close Aircraft Report' }).click();

  // 3. Responsive Matrix: Tablet (768x1024), Large Phone (430x932), Standard Phone (390x844), Narrow Phone (320x568)
  for (const vp of [
    { width: 768, height: 1024, tag: '768-tablet' },
    { width: 430, height: 932, tag: '430-mobile' },
    { width: 390, height: 844, tag: '390-mobile' },
    { width: 320, height: 568, tag: '320-narrow' },
  ]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/flights');
    await expect(page.getByTestId('my-flights-journeys')).toBeVisible();
    await assertNoHorizontalOverflow(page, `${vp.tag}-light`);
    await page.screenshot({ path: path.join(QA_DIR, `${vp.tag}-myflights-light.png`) });

    if (vp.width < 640) {
      await page.getByRole('tab', { name: /Finished/i }).click();
      await page.getByText('BRU').first().click();
      await expect(page.getByTestId('flight-detail-mobile-sheet')).toBeVisible();
      await setTheme(page, true);
      await page.screenshot({ path: path.join(QA_DIR, `${vp.tag}-mobile-sheet-dark.png`) });
      await setTheme(page, false);
      await page.getByRole('button', { name: 'Close flight details' }).click();
    }
  }

  expect(pageErrors, 'Uncaught browser page errors').toEqual([]);
});
