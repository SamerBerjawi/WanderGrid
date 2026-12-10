import type { Page } from '@playwright/test';
import { test, expect, ADMIN, PARTNER, resetDb, apiRegister, seedSession } from '../support/fixtures';

/**
 * Flights 2.1 Visual QA & Interactive Acceptance E2E (`FUI-057`, `A28`).
 * Uses purely synthetic aviation fixtures and captures responsive screenshots across
 * desktop (1440x900), tablet (768x1024), narrow mobile (320x568), standard mobile (390x844),
 * and large mobile (430x932) in Light and Dark themes.
 */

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

async function setTheme(page: Page, dark: boolean) {
  const toggle = page.getByRole('button', { name: 'Dark theme' });
  await expect(toggle).toHaveAttribute('aria-pressed', /true|false/);
  if (await toggle.getAttribute('aria-pressed') !== String(dark)) await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', String(dark));
  const html = page.locator('html');
  if (dark) await expect(html).toHaveClass(/(?:^|\s)dark(?:\s|$)/);
  else await expect(html).not.toHaveClass(/(?:^|\s)dark(?:\s|$)/);
  await expect(html).not.toHaveAttribute('data-theme-reveal', /.*/);
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: window.innerWidth,
  }));
  expect(overflow.scrollW, `${label}: horizontal overflow ${overflow.scrollW} > ${overflow.clientW}`).toBeLessThanOrEqual(overflow.clientW + 2);
}

test('Flights 2.1 desktop & responsive Light/Dark visual QA and core workflows', async ({ page, request }, testInfo) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  await page.clock.setFixedTime(new Date('2026-12-08T12:00:00Z'));
  await page.route('https://**/*', route => route.abort());
  await page.addInitScript(() => {
    window.addEventListener('securitypolicyviolation', event => {
      console.error('[CSP]', event.violatedDirective, event.blockedURI);
    });
  });
  const headers = { Authorization: `Bearer ${session.token}` };
  expect((await request.post('/api/users', { headers, data: PARTNER })).ok()).toBeTruthy();
  for (const t of SYNTHETIC_TRIPS) {
    expect((await request.post('/api/trips', { headers, data: t })).ok()).toBeTruthy();
  }
  await seedSession(page, session.token, session.user);

  const pageErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.on('console', message => {
    if (message.text().startsWith('[CSP]')) pageErrors.push(message.text());
  });

  // 1. Desktop 1440x900 Light & Dark — My Flights Active/Finished & Flight Detail Split Modal
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/flights?view=log');
  await expect(page.getByTestId('my-flights-journeys')).toBeVisible({ timeout: 15_000 });
  await setTheme(page, false);
  await assertNoHorizontalOverflow(page, 'desktop-1440-myflights-light');
  await page.screenshot({ path: testInfo.outputPath('1440-myflights-active-light.png') });

  await setTheme(page, true);
  await page.screenshot({ path: testInfo.outputPath('1440-myflights-active-dark.png') });
  await setTheme(page, false);

  // Switch to Finished tab and open Finished Flight Detail (Desktop Split + Track Explorer)
  await page.getByRole('tab', { name: /Finished/i }).click();
  await page.getByText('BRU').first().click();
  await expect(page.getByTestId('flight-detail-desktop-split')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('historical-weather-notice')).toBeVisible();
  await expect(page.locator('text=E2EPAST1')).toHaveCount(0); // PNR masked by default
  await page.screenshot({ path: testInfo.outputPath('1440-detail-split-light.png') });

  await page.getByRole('tab', { name: 'Track' }).click();
  const explorer = page.getByTestId('track-explorer');
  await expect(explorer).toBeVisible();
  await explorer.locator('input[type="file"]').setInputFiles({
    name: 'two-legs.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from('<gpx><trk><trkseg><trkpt lat="50.9" lon="4.48"/><trkpt lat="50.9" lon="4.6"/></trkseg><trkseg><trkpt lat="50.9" lon="4.7"/><trkpt lat="50.9" lon="4.8"/></trkseg></trk></gpx>'),
  });
  await expect(page.getByTestId('observed-route-path')).toHaveAttribute('d', /^M[^M]+M[^M]+$/);
  await expect(page.getByTestId('flight-detail-map')).toContainText('1 gap');
  await page.goBack();
  await expect(page.getByTestId('flight-detail-desktop-split')).toHaveCount(0);
  await page.goForward();
  await expect(page.getByTestId('flight-detail-desktop-split')).toBeVisible();
  await expect(page.getByTestId('observed-route-path')).toHaveAttribute('d', /^M[^M]+M[^M]+$/);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('flight-detail-desktop-split')).toHaveCount(0);

  // 2. Passport, Delay Report, Aircraft Report, Share Card Modal (Desktop Light + Dark)
  await page.goto('/flights?view=stats');
  await expect(page.getByTestId('aviation-passport-hub')).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: testInfo.outputPath('1440-passport-hub-light.png') });

  await page.getByRole('button', { name: /Open Passport/i }).click();
  await expect(page.getByTestId('aviation-passport-fullscreen')).toBeVisible();
  await assertNoHorizontalOverflow(page, 'desktop-1440-passport-light');
  await page.screenshot({ path: testInfo.outputPath('1440-passport-cover-light.png') });
  await page.getByRole('button', { name: 'Close Aviation Passport' }).click();

  await page.getByRole('button', { name: /Delay Report/i }).click();
  await expect(page.getByTestId('delay-report-fullscreen')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('1440-delay-report-light.png') });
  await page.getByRole('button', { name: 'Close Delay Report' }).click();

  await setTheme(page, true);
  await page.getByRole('button', { name: /Aircraft Report/i }).click();
  const aircraft = page.getByTestId('aircraft-report-fullscreen');
  await expect(aircraft).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('1440-aircraft-report-dark.png') });
  await aircraft.getByRole('combobox', { name: 'Filter aircraft report by traveler' }).selectOption({ label: ADMIN.name });
  const share = aircraft.getByRole('button', { name: 'Share Card' });
  await share.click();
  const preview = page.getByTestId('report-share-modal');
  const label = preview.getByRole('checkbox', { name: 'Show traveler label' });
  await expect(label).not.toBeChecked();
  await label.check();
  await page.screenshot({ path: testInfo.outputPath('1440-share-modal-dark.png') });
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await expect(aircraft).toBeVisible();
  await expect(share).toBeFocused();
  await share.click();
  await expect(label).not.toBeChecked();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(aircraft).toHaveCount(0);

  // 3. Responsive Matrix: Tablet (768x1024), Large Phone (430x932), Standard Phone (390x844), Narrow Phone (320x568)
  for (const vp of [
    { width: 768, height: 1024, tag: '768-tablet' },
    { width: 430, height: 932, tag: '430-mobile' },
    { width: 390, height: 844, tag: '390-mobile' },
    { width: 320, height: 568, tag: '320-narrow' },
  ]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/flights?view=log');
    await expect(page.getByTestId('my-flights-journeys')).toBeVisible();
    await setTheme(page, false);
    await assertNoHorizontalOverflow(page, `${vp.tag}-light`);
    await page.screenshot({ path: testInfo.outputPath(`${vp.tag}-myflights-light.png`) });

    if (vp.width < 640) {
      const stage = page.getByRole('tablist', { name: 'Journey timeline stage' });
      await expect(stage).toBeInViewport();
      await setTheme(page, true);
      await page.screenshot({ path: testInfo.outputPath(`${vp.tag}-myflights-dark.png`) });
      await page.getByRole('tab', { name: /Finished/i }).click();
      await page.getByText('BRU').first().click();
      await expect(page.getByTestId('flight-detail-mobile-sheet')).toBeVisible();
      await expect(page.getByTestId('observed-route-path')).toHaveAttribute('d', /^M[^M]+M[^M]+$/);
      await expect(page.getByRole('img', { name: 'Flight path BRU to FRA' }).locator('g.fill-rp-line path').first()).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`${vp.tag}-mobile-sheet-dark.png`) });
      await page.getByRole('button', { name: 'Close flight details' }).click();
    }
  }

  expect(pageErrors, 'Uncaught browser page errors').toEqual([]);
});
