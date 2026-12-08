/**
 * Travel journal (WG-18): from Travel mode a traveller opens a new entry for the day, writes it with a mood,
 * highlights and a linked place they went to, edits it, exports it, and a fellow traveller on the same trip never
 * sees it. Everything is made up.
 */
import { test, expect, ADMIN, PARTNER, resetDb, apiLogin, apiRegister, seedSession } from '../support/fixtures';

test('write, edit and export a private journal entry', async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  const headers = { Authorization: `Bearer ${session.token}` };
  expect((await request.post('/api/users', { headers, data: PARTNER })).status()).toBe(201);
  const pal = await (await apiLogin(request, PARTNER.email, PARTNER.password)).json();
  const place = await (await request.post('/api/places', { headers, data: { name: 'Made-up Tile Museum', lat: 41.15, lon: -8.61, category: 'museum' } })).json();
  const trip = {
    id: 'trip-journal', name: 'Made-up Porto weekend', startDate: '2027-05-07', endDate: '2027-05-09', status: 'Upcoming', participants: [session.user.id, pal.user.id],
    activities: [{ id: 'act-museum', date: '2027-05-08', time: '10:00', title: 'Made-up Tile Museum', placeId: place.id }],
  };
  expect((await request.post('/api/trips', { headers, data: trip })).ok()).toBeTruthy();
  expect((await request.post('/api/visits', { headers, data: { id: 'visit-e2e-museum-1', placeId: place.id, outcome: 'visited', date: '2027-05-08', precision: 'day', tripId: trip.id, itemId: 'act-museum', itemKind: 'activity', source: 'trip' } })).ok()).toBeTruthy();
  await seedSession(page, session.token, session.user);
  await page.clock.setFixedTime(new Date('2027-05-08T18:00:00Z'));

  await page.goto(`/trip/${trip.id}/today`);
  await page.getByRole('button', { name: 'Write in your journal' }).click();
  const sheet = page.getByTestId('journal-sheet');
  await expect(sheet.getByRole('combobox', { name: 'Day' })).toHaveValue('2027-05-08');
  await sheet.getByRole('textbox', { name: 'Title' }).fill('Blue tiles all day');
  await sheet.getByRole('group', { name: 'Mood (optional)' }).getByRole('button', { name: 'Great' }).click();
  await sheet.getByRole('textbox', { name: /Highlights/ }).fill('The cloister\nCustard tarts');
  await sheet.getByRole('textbox', { name: 'What happened' }).fill('A made-up day by the river.');
  await sheet.getByRole('group', { name: 'Places that day' }).getByRole('button', { name: /Made-up Tile Museum · went/ }).click();
  await page.getByRole('button', { name: 'Save entry' }).click();

  const day = page.getByRole('list', { name: 'Journal days' });
  const card = day.getByRole('article', { name: 'Blue tiles all day' });
  await expect(card).toContainText('Great');
  await expect(card).toContainText('Custard tarts');
  await expect(card).toContainText('Places: Made-up Tile Museum');
  await expect(day).toContainText('Day 2');

  const saved = await (await request.get('/api/journal', { headers })).json();
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ tripId: trip.id, date: '2027-05-08', mood: 'great', highlights: ['The cloister', 'Custard tarts'], placeIds: [place.id], itemIds: ['act-museum'], visitIds: ['visit-e2e-museum-1'] });

  await card.getByRole('button', { name: 'Edit Blue tiles all day' }).click();
  await page.getByTestId('journal-sheet').getByRole('textbox', { name: 'What happened' }).fill('Changed made-up words.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card).toContainText('Changed made-up words.');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('made-up-porto-weekend-journal.md');

  // A fellow traveller on the same trip sees none of it.
  const palEntries = await (await request.get('/api/journal', { headers: { Authorization: `Bearer ${pal.token}` } })).json();
  expect(palEntries).toEqual([]);
});
