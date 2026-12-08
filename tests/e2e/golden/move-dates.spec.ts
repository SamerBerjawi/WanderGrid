/**
 * Moving a trip's dates (WG-10): the Move dates preview moves the trip and its flexible items, keeps a booked stay on
 * its dates unless ticked, lists the checks, saves only on confirm, and Undo puts every moved field back. Made-up data.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

const Y = new Date().getFullYear() + 1;
const TRIP = {
  id: 'trip-move', name: 'Made-up lake week', startDate: `${Y}-06-01`, endDate: `${Y}-06-04`, participants: [] as string[],
  accommodations: [{ id: 'stay-1', name: 'Imaginary Lodge', address: '', type: 'Hotel', checkInDate: `${Y}-06-01`, checkInTime: '', checkOutDate: `${Y}-06-04`, checkOutTime: '', confirmationCode: 'MADEUP1' }],
  activities: [
    { id: 'act-walk', date: `${Y}-06-02`, time: '', title: 'Shore walk' },
    { id: 'act-boat', date: `${Y}-06-03`, time: '', title: 'Boat trip', plan: { bookingStatus: 'unbooked' } },
  ],
};

let headers: Record<string, string>;
test.beforeEach(async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  headers = { Authorization: `Bearer ${session.token}` };
  await seedSession(page, session.token, session.user);
  const created = await request.post('/api/trips', { headers, data: { ...TRIP, participants: [session.user.id] } });
  expect(created.ok()).toBeTruthy();
});

const stored = async (request: any) => (await (await request.get('/api/trips', { headers })).json()).find((t: any) => t.id === TRIP.id);

test('move a trip a week later: flexible items move, the booked stay keeps its dates, Undo restores', async ({ page, request }) => {
  await page.goto(`/trip/${TRIP.id}`);
  await page.getByRole('button', { name: `${TRIP.name} actions` }).click();
  await page.getByRole('menuitem', { name: 'Move dates' }).click();
  const sheet = page.getByTestId('shift-sheet');
  await expect(sheet).toBeVisible();

  await sheet.getByLabel('New start date').fill(`${Y}-06-08`);
  await expect(sheet.getByText('7 days later')).toBeVisible();
  await expect(sheet.getByText(/^2 items of 3 move/)).toBeVisible();
  const walk = sheet.getByRole('checkbox', { name: /Shore walk/ });
  const lodge = sheet.getByRole('checkbox', { name: /Imaginary Lodge/ });
  await expect(walk).toBeChecked();
  await expect(lodge).not.toBeChecked();
  await expect(sheet.getByText('Fixed: it has a booking reference')).toBeVisible();
  await expect(sheet.getByText(/Imaginary Lodge keeps its date/)).toHaveCount(0); // shown as the row's Fixed line
  await expect(sheet.getByRole('list', { name: 'Check before moving' })).toContainText('No stay for the nights');

  // Nothing is saved before confirming.
  expect((await stored(request)).startDate).toBe(`${Y}-06-01`);
  await page.getByRole('button', { name: 'Move the trip' }).click();
  await expect.poll(async () => (await stored(request)).startDate).toBe(`${Y}-06-08`);
  const moved = await stored(request);
  expect(moved.endDate).toBe(`${Y}-06-11`);
  expect(moved.activities.find((a: any) => a.id === 'act-walk').date).toBe(`${Y}-06-09`);
  expect(moved.activities.find((a: any) => a.id === 'act-boat').date).toBe(`${Y}-06-10`);
  expect(moved.accommodations[0].checkInDate).toBe(`${Y}-06-01`);
  expect(moved.plan.history).toHaveLength(1);

  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect.poll(async () => (await stored(request)).startDate).toBe(`${Y}-06-01`);
  const back = await stored(request);
  expect(back.activities.find((a: any) => a.id === 'act-walk').date).toBe(`${Y}-06-02`);
  expect(back.plan.history[0].undoneAt).toBeTruthy();
});
