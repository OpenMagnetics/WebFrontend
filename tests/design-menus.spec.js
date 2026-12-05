/**
 * The design flow's New and Continue menus in the header (design-flow P15): every design worked on in the flow is
 * kept in this browser, the last one first, and Continue opens any of them.
 *
 * MENU-1: without the switch the header keeps New Magnetic, and the flow's menus are not there.
 * MENU-2: with the switch, a converter design made in the flow is kept; New > An empty bench starts another one
 *         and the first stays kept; Continue opens the first again, with its own magnetic.
 */
import { test, expect } from './_coverage.js';
import { runAnalytical, designMagneticBtn, analyticalBtn } from './utils/index.js';
import { adviseAllWiresAndWait } from './utils/builder-helpers.js';

const store = (name) => `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('${name}')`;

async function switchDesignFlow(page) {
    const egg = page.locator('[data-cy="Footer-design-flow-switch"]');
    for (let i = 0; i < 5; i++) await egg.click();
}

test.describe('Design menus', () => {
    test.describe.configure({ timeout: 300000 });

    test('MENU-1: without the switch the header keeps New Magnetic and has no flow menus', async ({ page }) => {
        await page.goto('/');
        await expect(page.locator('[data-cy="Header-new-magnetic-toggle"]')).toBeVisible();
        await expect(page.locator('[data-cy="Header-New"]')).toHaveCount(0);
        await expect(page.locator('[data-cy="Header-Continue"]')).toHaveCount(0);
    });

    test('MENU-2: designs made in the flow are kept, New starts another, Continue opens the first again', async ({ page }) => {
        await page.goto('/');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        await expect(page.locator('[data-cy="Header-new-magnetic-toggle"]')).toHaveCount(0);

        // A buck design from New > From a converter, designed on the bench.
        await page.locator('[data-cy="Header-New"]').click();
        await page.locator('[data-cy="Header-New-converter"]').click();
        await page.locator('[data-cy="Specify-converter-Buck"]').click();
        await expect(analyticalBtn(page)).toBeVisible({ timeout: 30000 });
        await runAnalytical(page);
        await designMagneticBtn(page).click();
        await expect(page).toHaveURL(/\/build$/, { timeout: 60000 });
        await page.locator('[data-cy="BuildBench-MagneticBuilder-Core-Advise-button"]').click();
        await expect.poll(() => page.evaluate(`${store('mas')}.mas.magnetic.core.functionalDescription.shape?.name ?? null`), { timeout: 120000 }).not.toBeNull();
        await page.locator('[data-cy="BuildBench-MagneticBuilder-Bench-node-windings"]').click();
        await adviseAllWiresAndWait(page);
        const buckShape = await page.evaluate(`${store('mas')}.mas.magnetic.core.functionalDescription.shape.name`);
        await expect.poll(() => page.evaluate(`${store('localDesigns')}.designs.length`), { timeout: 30000 }).toBe(1);
        await expect.poll(() => page.evaluate(`${store('localDesigns')}.designs[0].mas.magnetic.core.functionalDescription.shape?.name ?? null`), { timeout: 30000 }).toBe(buckShape);

        // New > An empty bench: another design; the buck stays kept.
        await page.locator('[data-cy="Header-New"]').click();
        await page.locator('[data-cy="Header-New-empty"]').click();
        await expect(page).toHaveURL(/\/build$/);
        await expect(page.locator('[data-cy="BuildBench-MagneticBuilder-Bench-node-core"]')).toContainText('not set', { timeout: 30000 });

        await page.locator('[data-cy="Header-Continue"]').click();
        const kept = page.locator('[data-cy="Header-Continue-design"]');
        await expect(kept.first()).toBeVisible();
        const buck = kept.filter({ hasText: /buck/i });
        await expect(buck).toHaveCount(1);

        // Continue opens the buck again, with its own core.
        await buck.click();
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        await expect.poll(() => page.evaluate(`${store('mas')}.mas.magnetic.core.functionalDescription.shape?.name ?? null`), { timeout: 60000 }).toBe(buckShape);
    });
});
