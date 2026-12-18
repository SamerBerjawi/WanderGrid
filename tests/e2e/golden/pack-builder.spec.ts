/**
 * Pack builder (WG-29): an admin builds a destination pack in the app, reviews what the rules picked and what they
 * left out, switches a place off, renames a destination, adds a sourced season, saves, publishes, and the pack is
 * installed. The server reads the made-up Fakeland (backend test fixture), never a real source; the browser's
 * Belgium request is rewritten to Fakeland's made-up code.
 */
import { test, expect, ADMIN, resetDb, apiRegister, seedSession } from '../support/fixtures';

test('build, review, edit and publish a pack', async ({ page, request }) => {
  await resetDb(request);
  const session = await apiRegister(request, ADMIN);
  const headers = { Authorization: `Bearer ${session.token}` };
  await seedSession(page, session.token, session.user);
  // Fakeland's code (ZZ) is not a real country, so the form cannot offer it: swap it in on the way out.
  await page.route('**/api/studio/pack-drafts', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const body = route.request().postDataJSON();
    expect(body.countries).toEqual([{ code: 'BE', timezone: 'Europe/Brussels' }]);
    await route.continue({ postData: JSON.stringify({ ...body, countries: [{ code: 'ZZ', timezone: 'Europe/Brussels' }] }) });
  });

  await page.goto('/studio');
  await page.getByRole('button', { name: 'Install a pack' }).click();
  await page.getByRole('button', { name: 'Build a pack' }).click();
  await expect(page.getByText('No drafts yet.')).toBeVisible();
  await page.getByRole('button', { name: 'New pack' }).click();
  await page.getByRole('combobox', { name: 'Country' }).selectOption('BE');
  await expect(page.getByRole('combobox', { name: 'Time zone' })).toHaveValue('Europe/Brussels');
  await page.getByRole('button', { name: 'Build the draft' }).click();

  await expect(page.getByText(/Ready to review/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('3 destinations and 15 places will be published.')).toBeVisible();
  const alpha = page.getByRole('article').filter({ has: page.getByRole('checkbox', { name: 'Alpha City' }) });
  await expect(alpha).toContainText('Picked: Listed under Cities on Wikivoyage');
  // What the rules left out, and why.
  await page.getByText(/Outside the discovery radius from the destination/).click();
  await expect(page.getByRole('link', { name: 'Q991007' })).toBeVisible();

  // Edits: a place off, a destination renamed, a season with its source.
  await alpha.getByRole('checkbox', { name: 'Alpha Castle' }).uncheck();
  await alpha.getByText('Edit Alpha City').click();
  await alpha.getByRole('textbox', { name: 'Name' }).first().fill('Alpha');
  await expect(page.getByText('3 destinations and 14 places will be published.')).toBeVisible();
  await page.getByText('Add a season').click();
  await page.getByRole('textbox', { name: 'What' }).fill('Made-up lantern festival');
  await page.getByRole('textbox', { name: 'From (MM-DD)' }).fill('02-10');
  await page.getByRole('textbox', { name: 'To (MM-DD)' }).fill('02-14');
  await page.getByRole('group', { name: 'Where' }).getByRole('checkbox', { name: 'Alpha' }).check();
  await page.getByRole('textbox', { name: 'Source name' }).fill('Made-up tourism office');
  await page.getByRole('textbox', { name: 'Source link' }).fill('https://example.org/lanterns');
  await page.getByRole('button', { name: 'Add the season' }).click();
  await expect(page.getByRole('link', { name: 'Made-up tourism office' })).toBeVisible();
  await page.getByRole('button', { name: 'Save edits' }).click();
  await expect(page.getByText('The draft makes a valid pack')).toBeVisible();

  await page.getByRole('button', { name: 'Publish the pack' }).click();
  await expect(page.getByText(/Published version \d{4}\.\d{2}\.\d{2}/)).toBeVisible();

  const packs = (await (await request.get('/api/studio/packs', { headers })).json()).packs;
  const zz = packs.find((p: { id: string }) => p.id === 'zz');
  expect(zz.installed.origin).toBe('builder');
  expect(zz.manifest.counts).toMatchObject({ destinations: 3, places: 14, seasons: 1 });
  const dests = await (await request.get('/api/studio/destinations?pack=zz', { headers })).json();
  expect(dests.destinations.map((d: { name: string }) => d.name)).toContain('Alpha');

  // Closing the builder goes back to the packs list, where the pack says it was built in the app.
  await page.keyboard.press('Escape');
  await expect(page.getByText(/built in the app/)).toBeVisible();
});
