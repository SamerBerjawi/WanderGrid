/**
 * API platform (WG-01): an admin turns Moves off for the workspace (menu entry gone, page explains, data kept) and on
 * again; a member makes an API token, sees it once, uses it, and revokes it. All data is made up.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

let headers: Record<string, string>;
test.beforeEach(async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  headers = { Authorization: `Bearer ${session.token}` };
  await seedSession(page, session.token, session.user);
});

const openSection = async (page: any, id: string) => {
  await page.addInitScript((tab: string) => localStorage.setItem('wandergrid_settings_new_tab', tab), id);
  await page.goto('/settings');
};

test('turning Moves off hides it, keeps its data, and turning it on brings it back', async ({ page, request }) => {
  const run = { id: 'act-e2e-1', sport: 'Run', name: 'Made-up run', startTime: '2026-05-02T07:30:00Z', source: 'file', distanceM: 5000, movingTimeS: 1600, elapsedTimeS: 1700, track: '??_ibE_ibE', bbox: [0, 0, 0.02, 0.02], cells: ['8a754e64992ffff'] };
  expect((await request.post('/api/activities', { headers, data: run })).status()).toBe(201);

  await openSection(page, 'features');
  const moves = page.getByRole('switch', { name: /^Moves/ });
  await expect(moves).toBeChecked();
  await moves.click();
  await expect(moves).not.toBeChecked();
  await expect.poll(async () => (await (await request.get('/api/settings', { headers })).json()).modules).toEqual({ disabled: ['activities'] });

  await page.goto('/activities');
  await expect(page.getByText('Moves is turned off')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Moves' }).or(page.getByRole('button', { name: 'Moves', exact: true }))).toHaveCount(0);
  expect((await request.post('/api/activities', { headers, data: { ...run, id: 'act-e2e-2' } })).status()).toBe(403);
  expect(await (await request.get('/api/activities', { headers })).json()).toHaveLength(1);

  await page.getByRole('button', { name: 'Open Features settings' }).click();
  await page.getByRole('switch', { name: /^Moves/ }).click();
  await expect.poll(async () => (await (await request.get('/api/settings', { headers })).json()).modules).toEqual({ disabled: [] });
  await page.goto('/activities');
  await expect(page.getByText('Moves is turned off')).toHaveCount(0);
});

test('a member makes a token, sees it once, uses it and revokes it', async ({ page, request }) => {
  await openSection(page, 'api');
  await page.getByRole('button', { name: 'New token' }).click();
  const sheet = page.locator('[role="dialog"]').filter({ hasText: 'New API token' }).last();
  await sheet.getByLabel('Name').fill('Home dashboard');
  await sheet.getByRole('switch', { name: /^Read places/ }).click();
  await sheet.getByRole('button', { name: 'Make token' }).click();
  const secret = (await page.getByTestId('new-api-token').textContent())!.trim();
  expect(secret).toMatch(/^wgt_[A-Za-z0-9_-]{43}$/);
  await page.getByRole('button', { name: 'Done' }).click();

  const list = page.getByRole('list', { name: 'Your API tokens' });
  await expect(list.getByText('Home dashboard')).toBeVisible();
  await expect(list.getByText('Read trips · Read places')).toBeVisible();
  await expect(page.getByText(secret)).toHaveCount(0);

  const me = await request.get('/api/v1/auth/me', { headers: { Authorization: `Bearer ${secret}` } });
  expect(me.status()).toBe(200);
  expect((await request.get('/api/v1/flights', { headers: { Authorization: `Bearer ${secret}` } })).status()).toBe(403);

  await list.getByRole('button', { name: 'Revoke Home dashboard' }).click();
  const hold = page.locator('[role="dialog"]').filter({ hasText: 'Revoke Home dashboard?' }).last();
  const btn = hold.getByRole('button', { name: /Hold to revoke/ });
  // hover() waits for the sheet to finish sliding in, so the press lands on the button.
  await btn.hover();
  await page.mouse.down();
  await page.waitForTimeout(2500);
  await page.mouse.up();
  await expect(list.getByText('Revoked', { exact: true })).toBeVisible({ timeout: 15_000 });
  expect((await request.get('/api/v1/auth/me', { headers: { Authorization: `Bearer ${secret}` } })).status()).toBe(401);
});
