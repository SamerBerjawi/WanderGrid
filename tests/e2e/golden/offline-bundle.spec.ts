/**
 * Offline bundles (WG-15): saving a trip keeps its places and the member's answers with it, an older copy is
 * migrated to the new format, the readiness check reads the copy back, and signing out removes the account's
 * copies from the device. Everything is made up.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

test('save, migrate, check and sign out', async ({ page, request }, info) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  const headers = { Authorization: `Bearer ${session.token}` };
  const place = await (await request.post('/api/places', { headers, data: { name: 'Made-up Harbour Inn', lat: 41.15, lon: -8.61, category: 'stay' } })).json();
  const trip = {
    id: 'trip-porto', name: 'Made-up Porto weekend', startDate: '2027-05-07', endDate: '2027-05-09', status: 'Upcoming', participants: [session.user.id],
    accommodations: [{ id: 'stay', name: 'Made-up Harbour Inn', address: '1 Quay', type: 'Hotel', checkInDate: '2027-05-07', checkInTime: '15:00',
      checkOutDate: '2027-05-09', checkOutTime: '11:00', confirmationCode: 'QUAY-1', placeId: place.id, coordinates: { lat: 41.15, lng: -8.61 } }],
  };
  expect((await request.post('/api/trips', { headers, data: trip })).ok()).toBeTruthy();
  expect((await request.post('/api/visits', { headers, data: { id: 'visit-e2e-porto-1', placeId: place.id, outcome: 'visited', date: '2027-05-07', precision: 'day', tripId: trip.id, itemId: 'stay', itemKind: 'stay', source: 'trip' } })).ok()).toBeTruthy();
  await seedSession(page, session.token, session.user);
  // A copy in the old format (v2) from before this change.
  const old = { tripId: 'trip-old', name: 'Made-up old weekend', startDate: '2026-01-02', endDate: '2026-01-03', savedAt: Date.now() - 3_600_000, tiles: 12,
    trip: { id: 'trip-old', name: 'Made-up old weekend', startDate: '2026-01-02', endDate: '2026-01-03', status: 'Past', participants: [session.user.id] } };
  await page.addInitScript(([id, value]) => {
    if (!localStorage.getItem(`wandergrid_offline_v3:server:${id}:trip-old`)) localStorage.setItem(`wandergrid_offline_v2:server:${id}:trip-old`, value);
  }, [encodeURIComponent(session.user.id), JSON.stringify(old)] as const);

  await page.goto(`/trip/${trip.id}`);
  await page.getByRole('button', { name: `${trip.name} actions` }).click();
  await page.getByText('Save for offline', { exact: true }).click();
  await expect(page.getByText('Saved for offline', { exact: true })).toBeVisible();
  // Saving writes the new format with the place and the answer.
  await expect.poll(() => page.evaluate(id => {
    const raw = localStorage.getItem(`wandergrid_offline_v3:server:${id}:trip-porto`);
    const v = raw ? JSON.parse(raw) : null;
    return v ? [v.version, v.placesKept.length, v.visits.length] : null;
  }, encodeURIComponent(session.user.id))).toEqual([3, 1, 1]);

  await page.goto('/trips');
  await page.getByRole('button', { name: 'Saved for offline' }).first().click();
  const list = page.getByRole('list', { name: 'Saved trips' });
  await expect(list.getByRole('listitem', { name: 'Made-up old weekend' })).toContainText('saved 1 hour ago');
  const porto = list.getByRole('listitem', { name: trip.name });
  await expect(porto).toContainText('1 place');
  await porto.getByRole('button', { name: `Check ${trip.name} works offline` }).click();
  await expect(porto.getByRole('status')).toContainText('Ready: the trip reads back whole, 1 place and 1 answer are kept');
  await expect(page.getByTestId('offline-policy')).toContainText('Signing out removes them');
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('wandergrid_offline_v2:')))).toEqual([]);

  if (info.project.name !== 'desktop') return;
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('wandergrid_offline_')).length)).toBe(0);
});
