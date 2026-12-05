/**
 * The Library of the design-flow redesign (P15): the engine's core shapes, core materials and wires as tables on a
 * page (the tables the builder's editors open in a window), and the way to the catalogue of parts.
 *
 * LIB-1: without the switch, /library opens the classic catalogue.
 * LIB-2: with the switch, each table lists the engine's own entries (as many rows as the engine returns), and
 *        Catalogue parts leads to the catalogue.
 */
import { test, expect } from './_coverage.js';

async function switchDesignFlow(page) {
    const egg = page.locator('[data-cy="Footer-design-flow-switch"]');
    for (let i = 0; i < 5; i++) await egg.click();
}

test.describe('Library', () => {
    test.describe.configure({ timeout: 300000 });

    test('LIB-1: without the switch, /library opens the classic catalogue', async ({ page }) => {
        await page.goto('/library');
        await expect(page).toHaveURL(/\/(catalog|engine_loader)$/, { timeout: 120000 });
        await expect(page.locator('[data-cy="Library-views"]')).toHaveCount(0);
    });

    test('LIB-2: shapes, materials and wires are the engine\'s, and parts lead to the catalogue', async ({ page }) => {
        await page.goto('/');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        await page.locator('[data-cy="Header-library-link"]').click();
        await expect(page).toHaveURL(/\/library/);
        const taskQueue = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('magneticBuilderTaskQueue')`;

        // Core shapes: one row per shape name the engine knows.
        const summary = page.locator('[data-cy^="Library"][data-cy$="-filter-count"]').first();
        await expect(summary).toBeVisible({ timeout: 120000 });
        const shapes = await page.evaluate(`${taskQueue}.processAllCoresFromShapes().then((c) => new Set(c.map((x) => x.functionalDescription.shape.name)).size)`);
        await expect(summary).toContainText(String(shapes));

        await page.locator('[data-cy="Library-view-materials"]').click();
        const materials = await page.evaluate(`${taskQueue}.getCoreMaterialsSummary().then((m) => m.length)`);
        await expect(summary).toContainText(String(materials), { timeout: 120000 });

        await page.locator('[data-cy="Library-view-wires"]').click();
        const wires = await page.evaluate(`${taskQueue}.getWiresSummary().then((w) => w.length)`);
        await expect(summary).toContainText(String(wires), { timeout: 120000 });

        await page.locator('[data-cy="Library-view-parts"]').click();
        await page.locator('[data-cy="Library-open-catalogue"]').click();
        await expect(page).toHaveURL(/\/catalog/);
    });
});
