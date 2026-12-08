import { join } from 'node:path';
import { test, expect, ADMIN, PARTNER, resetDb, apiRegister, seedSession } from '../support/fixtures';

test('Calendar views and leave range selection with synthetic household data', async ({ page, request }, info) => {
    const screenshots = process.env.CALENDAR_SCREENSHOTS;
    test.setTimeout(screenshots && info.project.name === 'desktop' ? 180_000 : 45_000);
    await resetDb(request);
    const session = await apiRegister(request, ADMIN);
    const headers = { Authorization: `Bearer ${session.token}` };
    const year = 2026;
    const accrual = { period: 'yearly', amount: 25 };
    const carryOver = { enabled: true, maxDays: 5, expiryType: 'months', expiryMonths: 3 };
    const annual = { id: 'qa-annual', name: 'Annual leave', category: 'Annual', color: 'green', yearStartMonth: 4, accrual, carryOver };
    expect((await request.put('/api/entitlements/qa-annual', { headers, data: annual })).ok()).toBeTruthy();
    expect((await request.post('/api/users', { headers, data: { ...PARTNER, workingDays: [1, 2, 4, 5] } })).ok()).toBeTruthy();
    const admin = { ...session.user, policies: [{ entitlementId: annual.id, year, isActive: true, accrual, carryOver }], holidayCalendars: ['BE'] };
    expect((await request.put(`/api/users/${encodeURIComponent(ADMIN.id)}`, { headers, data: admin })).ok()).toBeTruthy();
    expect((await request.post('/api/trips', { headers, data: {
        id: 'qa-travel', name: 'Winter by the coast', location: 'Synthetic destination',
        startDate: '2026-12-29', endDate: '2027-01-03', status: 'Upcoming', participants: [ADMIN.id, PARTNER.id],
    } })).ok()).toBeTruthy();
    expect((await request.post('/api/leave', { headers, data: {
        id: 'qa-half-day', memberId: ADMIN.id, name: 'Morning off', state: 'requested', entitlementId: annual.id,
        startDate: '2026-12-10', endDate: '2026-12-10', durationMode: 'all_am',
    } })).ok()).toBeTruthy();
    await seedSession(page, session.token, admin);
    await page.addInitScript(() => {
        if (!localStorage.getItem('wandergrid_theme_preference')) {
            localStorage.setItem('wandergrid_theme_preference', 'light');
        }
    });
    await page.clock.setFixedTime(new Date(2026, 11, 8, 12));
    const sizes = screenshots && info.project.name === 'desktop' ? [320, 390, 768, 1440] : [page.viewportSize()!.width];
    const themes = screenshots && info.project.name === 'desktop' ? ['light', 'dark'] : ['light'];
    const toolbar = page.getByLabel('Calendar tools');
    for (const width of sizes) {
        await page.setViewportSize({ width, height: width < 768 ? 844 : 960 });
        for (const theme of themes) {
            if (page.url() !== 'about:blank') {
                await page.evaluate(mode => localStorage.setItem('wandergrid_theme_preference', mode), theme);
            }
            const apiRequests: string[] = [];
            const count = (req: { url(): string }) => {
                const url = new URL(req.url());
                if (url.pathname.startsWith('/api/')) apiRequests.push(url.pathname);
            };
            page.on('request', count);
            const start = Date.now();
            await page.goto('/calendar');
            await expect(page.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible();
            await expect(page.getByRole('tab', { name: 'Month', exact: true })).toBeVisible();
            await expect.poll(() => page.locator('html').evaluate(el => el.classList.contains('dark'))).toBe(theme === 'dark');
            await expect(page.locator('button[data-iso="2026-12-10"]')).toHaveAccessibleName(/Morning off/i);
            if (width <= 390) {
                const todayButton = page.getByRole('region', { name: 'Calendar', exact: true })
                    .getByRole('button', { name: 'Today', exact: true });
                const bounds = await todayButton.boundingBox();
                expect(bounds).not.toBeNull();
                expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
                const options = await toolbar.getByRole('button', { name: 'Calendar options', exact: true }).boundingBox();
                expect(options).not.toBeNull();
                expect(options!.x + options!.width).toBeLessThanOrEqual(width);
            }
            console.log(JSON.stringify({ width, theme, readyMs: Date.now() - start, apiRequestsAtReady: apiRequests.length }));
            page.off('request', count);

            const capture = async (label: string) => {
                if (screenshots) await page.screenshot({ path: join(screenshots, `${width}-${theme}-${label}.png`), animations: 'disabled', fullPage: true, mask: [page.getByLabel('Calendar link')] });
            };
            await capture('month');
            const today = page.locator('button[data-iso="2026-12-08"]');
            if (info.project.name === 'mobile') {
                await today.tap();
                await expect(page.getByRole('dialog')).toBeVisible();
                await page.getByRole('dialog').getByRole('button', { name: 'Add leave', exact: true }).first().tap();
                await expect(page.getByRole('dialog', { name: /add leave/i })).toBeVisible();
            } else {
                await today.focus();
                await page.keyboard.press('Shift+ArrowRight');
                await page.keyboard.press('Enter');
                await expect(page.getByRole('dialog', { name: /add leave/i })).toBeVisible();
                await capture('leave');
                await page.reload();
            }
            if (!screenshots || info.project.name === 'mobile') continue;
            for (const name of ['Week', 'Year', 'Schedule', 'Month']) {
                await page.getByRole('tab', { name, exact: true }).click();
                if (name !== 'Month') await capture(name.toLowerCase());
            }
            for (const [name, label] of [['Leave optimizer', 'optimizer'], ['Holidays', 'holidays'], ['Calendar options', 'sync']]) {
                await toolbar.getByRole('button', { name, exact: true }).click();
                await expect(page.getByRole('dialog')).toBeVisible();
                if (label === 'sync') await page.getByText('What to sync', { exact: true }).scrollIntoViewIfNeeded();
                await capture(label);
                await page.reload();
            }
            await page.goto('/settings');
            await page.getByRole('button', { name: 'Leave', exact: true })
                .or(page.getByRole('tab', { name: 'Leave', exact: true })).click();
            await expect(page.getByText('Annual leave', { exact: true }).first()).toBeVisible();
            await capture('settings');
        }
    }
});

test('Calendar keeps the last successful leave snapshot after an entitlement refresh fails', async ({ page, request }) => {
    await resetDb(request);
    const session = await apiRegister(request, ADMIN);
    const headers = { Authorization: `Bearer ${session.token}` };
    const today = new Date(2026, 11, 8, 12);
    const accrual = { period: 'yearly', amount: 25 };
    const carryOver = { enabled: false, maxDays: 0, expiryType: 'none' };
    const type = { id: 'qa-entitlement', name: 'Annual allowance', category: 'Annual', color: 'green', accrual, carryOver, yearStartMonth: 4 };
    expect((await request.put(`/api/entitlements/${type.id}`, { headers, data: type })).ok()).toBeTruthy();
    const admin = { ...session.user, policies: [{ entitlementId: type.id, year: today.getFullYear(), isActive: true, accrual, carryOver }] };
    expect((await request.put(`/api/users/${encodeURIComponent(ADMIN.id)}`, { headers, data: admin })).ok()).toBeTruthy();
    await seedSession(page, session.token, admin);
    await page.clock.setFixedTime(today);
    await page.goto('/calendar');
    const balance = page.getByRole('region', { name: 'Leave', exact: true });
    await expect(balance.getByText('25 days left', { exact: true })).toBeVisible();

    await page.route('**/api/entitlements', route => route.fulfill({ status: 400, json: { error: 'Synthetic policy load failure' } }));
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { collections: ['entitlements'] } })));
    await expect(page.getByText('Showing the last loaded data.', { exact: false })).toBeVisible();
    await expect(balance.getByText('25 days left', { exact: true })).toBeVisible();

    await page.unroute('**/api/entitlements');
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByText('Showing the last loaded data.', { exact: false })).toHaveCount(0);
    await expect(balance.getByText('25 days left', { exact: true })).toBeVisible();
});

test('Calendar finds a two-day window without using leave', async ({ request, page }, info) => {
    await resetDb(request);
    const session = await apiRegister(request, ADMIN);
    await seedSession(page, session.token, session.user);
    await page.clock.setFixedTime(new Date(2026, 11, 8, 12));
    await page.goto('/calendar');
    await page.getByRole('button', { name: 'Find a travel window', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Find a travel window' });
    await sheet.getByLabel('Days away', { exact: true }).fill('2');
    await sheet.getByLabel('Max leave per traveler', { exact: true }).fill('0');
    await sheet.getByRole('button', { name: 'Search windows' }).click();
    await expect(sheet.getByText('No new leave', { exact: true }).first()).toBeVisible();
    if (process.env.CALENDAR_SCREENSHOTS) {
        await page.screenshot({
            path: join(process.env.CALENDAR_SCREENSHOTS, `${info.project.name}-travel-window.png`),
            animations: 'disabled',
        });
    }
});
