import { test, expect, ADMIN, PARTNER, apiRegister, resetDb, seedSession } from '../support/fixtures';

for (const freshDashboard of [true, false]) {
    test(`shows shared dates and leave for selected travelers (${freshDashboard ? 'empty Dashboard' : 'Where next widget'})`, async ({ page, request }) => {
        await resetDb(request);
        const session = await apiRegister(request, ADMIN);
        expect((await request.post('/api/users', {
            headers: { Authorization: `Bearer ${session.token}` }, data: PARTNER,
        })).status()).toBe(201);
        if (!freshDashboard) {
            expect((await request.post('/api/trips', {
                headers: { Authorization: `Bearer ${session.token}` },
                data: { id: 'existing', name: 'Existing trip', status: 'Past', startDate: '2021-06-05', endDate: '2021-06-07' },
            })).status()).toBe(201);
        }
        await seedSession(page, session.token, session.user);
        await page.goto('/dashboard');
        await page.getByRole('button', { name: 'Shared dates', exact: true }).click();

        const travelers = page.getByRole('group', { name: 'Travelers' });
        await expect(travelers.getByRole('button', { name: ADMIN.name })).toHaveAttribute('aria-pressed', 'true');
        await travelers.getByRole('button', { name: PARTNER.name }).click();
        await expect(travelers.getByRole('button', { name: PARTNER.name })).toHaveAttribute('aria-pressed', 'true');
        const result = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Dates that work' }) });
        await expect(result.getByText(ADMIN.name, { exact: true }).first()).toBeVisible();
        await expect(result.getByText(PARTNER.name, { exact: true }).first()).toBeVisible();
        await expect(result.getByText('No new leave', { exact: true }).first()).toBeVisible();
    });
}
