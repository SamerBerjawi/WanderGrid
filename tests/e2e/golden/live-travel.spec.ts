import { test, expect, ADMIN, apiRegister, resetDb, seedSession } from '../support/fixtures';

test.use({ serviceWorkers: 'allow', timezoneId: 'Europe/Brussels' });

for (const saveInTravelMode of [true, false]) {
    test(`opens a saved booking and stay offline (${saveInTravelMode ? 'reload' : 'first visit'})`, async ({ page, context, request }) => {
        await resetDb(request);
        const session = await apiRegister(request, ADMIN);
        const headers = { Authorization: `Bearer ${session.token}` };
        const trip = {
            id: 'travel-day', name: 'Travel Mode Trip', location: 'Brussels',
            startDate: '2027-03-05', endDate: '2027-03-07', status: 'Upcoming', privacy: 'Private',
            transports: [{ id: 'train', itineraryId: 'journey', type: 'One-Way', mode: 'Train',
                origin: 'Brussels Central', destination: 'Ghent', departureDate: '2027-03-05', departureTime: '12:30',
                arrivalDate: '2027-03-05', arrivalTime: '13:15', confirmationCode: 'RAIL-123', seatNumber: '12C' }],
            accommodations: [{ id: 'stay', name: 'Canal Hotel', address: 'Canal Street 10, Ghent', type: 'Hotel',
                checkInDate: '2027-03-05', checkOutDate: '2027-03-07', checkInTime: '16:00', checkOutTime: '11:00',
                confirmationCode: 'HOTEL-321' }],
        };
        expect((await request.post('/api/trips', { headers, data: trip })).ok()).toBeTruthy();
        await seedSession(page, session.token, session.user);
        await page.clock.setFixedTime(new Date('2027-03-05T08:00:00Z'));

        await page.goto(`/trip/${trip.id}`);
        if (saveInTravelMode) {
            await page.getByRole('button', { name: 'Travel mode', exact: true }).click();
            await expect(page.getByRole('heading', { name: trip.name })).toBeVisible();
            await expect(page.getByRole('region', { name: 'Next commitment' })).toContainText('RAIL-123');
            await expect(page.getByRole('region', { name: 'Tonight’s stay' }).getByRole('link', { name: 'Directions' }))
                .toHaveAttribute('href', /Canal%20Street%2010/);
            await page.getByRole('button', { name: 'Save for offline' }).click();
            await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
        } else {
            await page.getByRole('button', { name: `${trip.name} actions` }).click();
            await page.getByText('Save for offline', { exact: true }).click();
            await expect(page.getByText('Saved for offline', { exact: true })).toBeVisible();
        }
        await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

        await context.setOffline(true);
        if (saveInTravelMode) await page.reload();
        else await page.goto(`/trip/${trip.id}/today`);
        await expect(page.getByRole('status').filter({ hasText: 'Offline copy' })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Next commitment' })).toContainText('RAIL-123');
        await expect(page.getByRole('region', { name: 'Tonight’s stay' })).toContainText('Canal Street 10, Ghent');
        await expect(page.getByRole('region', { name: 'Tonight’s stay' })).toContainText('HOTEL-321');
        await expect(page.getByRole('link', { name: 'Directions' })).toHaveCount(0);
        await page.getByRole('button', { name: 'Next day' }).click();
        await expect(page.getByRole('region', { name: 'Stay that night' })).toContainText('Canal Hotel');
    });
}
