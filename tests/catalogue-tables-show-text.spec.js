/**
 * tests/catalogue-tables-show-text.spec.js
 *
 * ABT #3867. The catalogue tables write their cells with innerHTML (DataTables), and a column without its own
 * renderer handed over the raw value. Names in them come from outside the app too: a shared inventory holds any
 * text its author typed, so markup in a material's manufacturer ran as script in the reader's session.
 *
 * TABLETEXT-1/2: in the material and wire tables of the Library, the engine's rows with markup put into their text
 * fields show that markup as text, in every text column, and none of it becomes an element or runs: neither in the
 * cell nor in the text DataTables searches, which it also decodes through innerHTML when it holds an '&'. The filter
 * by column still lists the value as it was typed, and choosing it finds the row.
 */
import { test, expect } from './_coverage.js';
import { switchDesignFlow } from './utils/designFlow.js';

const attack = (field) => `<img src="x" class="om-attack" onerror="window.__omAttack = true"> A&B ${field}`;

for (const { id, view, action, fields, filterKey } of [
    { id: 'TABLETEXT-1', view: 'materials', action: 'getCoreMaterialsSummary', filterKey: 'manufacturer',
        fields: ['name', 'manufacturer', 'materialType', 'composition', 'family'] },
    { id: 'TABLETEXT-2', view: 'wires', action: 'getWiresSummary', filterKey: 'manufacturer',
        fields: ['name', 'manufacturer', 'type', 'standard', 'standardName'] },
]) {
    test(`${id}: the ${view} table shows markup in the data as text`, async ({ page }) => {
        test.setTimeout(180_000);
        await page.goto('/');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 60_000 });
        await page.locator('[data-cy="Header-library-link"]').click();
        await expect(page.locator('[data-cy="Library-view-materials"]')).toBeVisible({ timeout: 30_000 });
        await page.evaluate(([name, values]) => {
            const taskQueue = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('magneticBuilderTaskQueue');
            const original = taskQueue[name];
            if (typeof original !== 'function') throw new Error(`no taskQueue.${name}`);
            // One of the engine's own rows, with other text in it.
            taskQueue[name] = async (...args) => {
                const rows = await original.apply(taskQueue, args);
                for (const field of Object.keys(values)) if (!(field in rows[0])) throw new Error(`the engine's row has no ${field}`);
                return [{ ...rows[0], ...values }];
            };
        }, [action, Object.fromEntries(fields.map((field) => [field, attack(field)]))]);

        await page.locator(`[data-cy="Library-view-${view}"]`).click();
        const table = page.locator(`[data-cy="Library-main-${view}"] table tbody`);
        await expect(table).toContainText('manufacturer', { timeout: 90_000 });
        for (const field of fields) await expect(table).toContainText(attack(field));
        await expect(page.locator('.om-attack')).toHaveCount(0);
        expect(await page.evaluate(() => window.__omAttack ?? false)).toBe(false);

        await page.locator(`[data-cy$="-filter-${filterKey}"]`).click();
        const options = page.locator(`[data-cy$="-filter-${filterKey}-select"] option`);
        await expect(options).toHaveText([attack('manufacturer')]);
        await page.locator(`[data-cy$="-filter-${filterKey}-select"]`).selectOption(attack('manufacturer'));
        await expect(page.locator(`[data-cy="Library-main-${view}"] [data-cy$="-filter-tag-${filterKey}"]`)).toBeVisible();
        await expect(table).toContainText(attack('name'));
        await expect(page.locator('.om-attack')).toHaveCount(0);
        expect(await page.evaluate(() => window.__omAttack ?? false)).toBe(false);
    });
}
