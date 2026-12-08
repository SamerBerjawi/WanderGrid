/**
 * Achievements from evidence (WG-24): a confirmed visit to a nature place and a recorded hike show up as stamps that
 * say what they were counted from; deleting the visit takes the stamp back down. Everything is made up.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

test('stamps from confirmed visits and workouts, recounted after a delete', async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  const headers = { Authorization: `Bearer ${session.token}` };
  const lake = await (await request.post('/api/places', { headers, data: { name: 'Made-up lake', lat: 46.5, lon: 8.1, category: 'nature' } })).json();
  expect((await request.post('/api/visits', { headers, data: { id: 'visit-e2e-lake-01', placeId: lake.id, outcome: 'visited', date: '2025-06-01', precision: 'day', source: 'manual' } })).ok()).toBeTruthy();
  expect((await request.post('/api/activities', { headers, data: { id: 'file-e2e-hike', sport: 'Hike', startTime: '2025-06-01T08:00:00Z', source: 'file', distanceM: 12_000, elevationGainM: 1_100 } })).status()).toBe(201);
  await seedSession(page, session.token, session.user);

  await page.goto('/atlas');
  await page.getByRole('button', { name: 'Achievements' }).first().click();
  const stamps = page.getByRole('list', { name: 'Stamps' });
  await expect(stamps.getByRole('listitem', { name: /^Into the wild: level 1 of 4\. 1 nature places you went to.*Counted from visits you confirmed at places marked Nature\./ })).toBeVisible();
  await expect(stamps.getByRole('listitem', { name: /^Been there: not earned yet\. 1 places you went to/ })).toBeVisible();
  await expect(stamps.getByRole('listitem', { name: /^Summit seeker: level 1 of 4\. 1,100 metres climbed/ })).toBeVisible();
  await expect(stamps.getByRole('listitem', { name: /^Trail miles: not earned yet\. 12 kilometres hiked or walked/ })).toBeVisible();

  expect((await request.delete('/api/visits/visit-e2e-lake-01', { headers })).ok()).toBeTruthy();
  await page.reload();
  await page.getByRole('button', { name: 'Achievements' }).first().click();
  await expect(page.getByRole('list', { name: 'Stamps' }).getByRole('listitem', { name: /^Into the wild: not earned yet\. 0 nature places/ })).toBeVisible();
});
