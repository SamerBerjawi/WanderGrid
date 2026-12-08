import { test, expect, ADMIN, apiRegister, resetDb, seedSession } from '../support/fixtures';

test('keeps a failed route edit and saves it when retried', async ({ page, request }) => {
    await resetDb(request);
    const session = await apiRegister(request, ADMIN);
    const headers = { Authorization: `Bearer ${session.token}` };
    const trip = {
        id: 'baltic-route', name: 'Baltic Route', location: 'Stockholm',
        startDate: '2024-08-12', endDate: '2024-08-14', status: 'Completed', privacy: 'Private',
        transports: [{ id: 'crossing', itineraryId: 'baltic', type: 'One-Way', mode: 'Ferry',
            origin: 'Stockholm, Sweden', destination: 'Mariehamn, Finland',
            originLat: 59.33, originLng: 18.07, destLat: 60.1, destLng: 19.94,
            departureDate: '2024-08-12', departureTime: '09:00', arrivalDate: '2024-08-12', arrivalTime: '15:00' }],
    };
    expect((await request.post('/api/trips', { headers, data: trip })).ok()).toBeTruthy();
    await seedSession(page, session.token, session.user);
    await page.goto(`/trip/${trip.id}`);
    await page.getByRole('tab', { name: 'Route', exact: true }).click();
    const cruise = page.getByRole('button', { name: 'Cruise', exact: true });
    await cruise.click();
    await page.route(`**/api/trips/${trip.id}`, async route => {
        await route.fulfill({ status: 409, json: { error: 'Could not save this route' } });
    }, { times: 1 });
    await page.getByRole('button', { name: 'Save route' }).click();
    await expect(page.getByText('Could not save this route', { exact: true })).toBeVisible();
    await expect(cruise).toHaveAttribute('aria-pressed', 'true');

    const saved = page.waitForResponse(response => response.url().endsWith(`/api/trips/${trip.id}`) && response.request().method() === 'PUT');
    await page.getByRole('button', { name: /Try again|Save route/ }).click();
    expect((await saved).ok()).toBeTruthy();
    await expect(page.getByText('Route saved', { exact: true })).toBeVisible();
    await expect(page.getByText('Unsaved route changes')).toHaveCount(0);
    await page.reload();
    await expect(cruise).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Add a leg', exact: true }).click();
    await page.getByRole('button', { name: 'Save route' }).click();
    await expect(page.getByText('Fill in the date and both places for each leg, or remove the incomplete leg.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove leg 2' })).toBeVisible();
});
