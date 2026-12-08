import fs from 'node:fs';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

async function saveShot(page: Page, testInfo: TestInfo, name: string) {
  const dir = process.env.ATLAS_SHOT_DIR;
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, name) });
  }
  await page.screenshot({ path: testInfo.outputPath(name) });
}

async function setTheme(page: Page, dark: boolean) {
  await page.evaluate((isDark: boolean) => {
    document.documentElement.classList.toggle('dark', isDark);
  }, dark);
  await page.waitForTimeout(120);
}

test('Atlas baseline & visual QA at 1440, 768, and 390 in light and dark mode', async ({ page, request }, testInfo) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  const headers = { Authorization: `Bearer ${session.token}` };

  expect((await request.post('/api/visited', {
    headers,
    data: { id: 'country_JP', type: 'country', code: 'JP', name: 'Japan', residenceStatus: 'visited', visitDate: '2024-05-12', isManual: true },
  })).ok()).toBeTruthy();
  expect((await request.post('/api/visited', {
    headers,
    data: { id: 'city_tokyo_jp', type: 'city', code: 'Tokyo', name: 'Tokyo', countryCode: 'JP', countryName: 'Japan', lat: 35.68, lng: 139.77, isManual: true },
  })).ok()).toBeTruthy();
  expect((await request.post('/api/visited', {
    headers,
    data: { id: 'country_PT', type: 'country', code: 'PT', name: 'Portugal', residenceStatus: 'wishlist', isManual: true },
  })).ok()).toBeTruthy();

  await seedSession(page, session.token, session.user);

  const pageErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  for (const vp of [
    { width: 1440, height: 900, tag: '1440-desktop' },
    { width: 768, height: 1024, tag: '768-tablet' },
    { width: 390, height: 844, tag: '390-mobile' },
  ]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/atlas');
    await expect(page.getByRole('heading', { name: 'Travel Atlas' })).toBeVisible({ timeout: 20_000 });
    await setTheme(page, false);
    await saveShot(page, testInfo, `${vp.tag}-atlas-light.png`);
    await setTheme(page, true);
    await saveShot(page, testInfo, `${vp.tag}-atlas-dark.png`);
  }

  // Interactive checks across ALL 6 Atlas 2.0 subviews & Data Quality Center
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/atlas?country=JP');
  await expect(page.getByRole('heading', { name: 'Japan' })).toBeVisible({ timeout: 20_000 });
  await setTheme(page, false);
  await page.waitForTimeout(420);
  await expect(page.getByText('1 of 47 visited')).toBeVisible({ timeout: 10_000 });
  await saveShot(page, testInfo, '1440-country-profile-light.png');

  // Close sheet, visit Bucket List, Passport, and Insights subviews
  await page.getByRole('button', { name: 'Close' }).first().click();
  await page.waitForTimeout(250);

  await page.getByRole('tab', { name: /Bucket List/i }).click();
  await expect(page.getByText('Portugal')).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(350);
  await saveShot(page, testInfo, '1440-bucketlist-light.png');

  await page.getByRole('tab', { name: /Passport/i }).click();
  await expect(page.getByRole('heading', { name: 'WanderGrid Travel Passport' })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('heading', { name: 'Historical Time Machine' })).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(350);
  await saveShot(page, testInfo, '1440-passport-light.png');

  await page.getByRole('tab', { name: /Insights/i }).click();
  await expect(page.getByRole('heading', { name: /Exploration Insights/i })).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(350);
  await saveShot(page, testInfo, '1440-insights-light.png');

  await page.getByRole('button', { name: /Open Data Quality Center/i }).click();
  await page.waitForTimeout(400);
  await expect(page.getByRole('heading', { name: 'Atlas Data Quality Center' })).toBeVisible({ timeout: 10_000 });
  await saveShot(page, testInfo, '1440-quality-center-light.png');

  expect(pageErrors).toEqual([]);
});
