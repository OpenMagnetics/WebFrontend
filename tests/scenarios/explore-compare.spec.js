/**
 * Explore stage of the design-flow redesign (P12), the long part: the adviser's candidates (several minutes).
 *
 * EXP-3: two adviser candidates compared with the numbers each was simulated with, the difference of the second
 *        from the first, and "Open in Build" puts that candidate on the bench.
 */
import { test, expect } from '../_coverage.js';
import { runAnalytical, designMagneticBtn, analyticalBtn, runMagneticAdviser } from '../utils/index.js';

async function switchDesignFlow(page) {
    const egg = page.locator('[data-cy="Footer-design-flow-switch"]');
    for (let i = 0; i < 5; i++) await egg.click();
}

/** A buck design made in Specify, handed to the bench. */
async function buckDesign(page) {
    await page.goto('/');
    await switchDesignFlow(page);
    await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
    await page.locator('[data-cy="DesignFlow-stage-specify"]').click();
    await page.locator('[data-cy="Specify-way-converter"]').click();
    await page.locator('[data-cy="Specify-converter-Buck"]').click();
    await expect(analyticalBtn(page)).toBeVisible({ timeout: 30000 });
    await runAnalytical(page);
    await designMagneticBtn(page).click();
    await expect(page).toHaveURL(/\/build$/, { timeout: 60000 });
}

const store = (name) => `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('${name}')`;

test.describe('Explore stage, candidates', () => {
    test.describe.configure({ timeout: 420000 });

    test('EXP-3: two adviser candidates compared, and Open in Build puts one on the bench @heavy', async ({ page }) => {
        await buckDesign(page);
        await page.locator('[data-cy="DesignFlow-stage-explore"]').click();
        await expect(page).toHaveURL(/\/explore/);
        const found = await runMagneticAdviser(page, { timeoutMs: 300000 });
        expect(found, 'the adviser proposes at least two candidates for a buck').toBeGreaterThan(1);

        await page.locator('[data-cy="Explore-view-compare"]').click();
        const table = page.locator('[data-cy="Explore-compare-table"]');
        await expect(table).toBeVisible();
        // Each value is the candidate's own simulated number, as the bench's strip shows it.
        const expected = await page.evaluate(`${store('adviseCache')}.currentMasAdvises.slice(0, 2).map((a) => a.mas.outputs[0].windingLosses.windingLosses)`);
        const row = page.locator('[data-cy="Explore-compare-row-windingLosses"] td');
        await expect(row).toHaveCount(3);
        for (const [i, losses] of expected.entries()) {
            const shown = await row.nth(i).innerText();
            const watts = Number(shown.split(' ')[0]) * (shown.includes('mW') ? 1e-3 : shown.includes('µW') || shown.includes('μW') ? 1e-6 : 1);
            expect(watts).toBeCloseTo(losses, 3);
        }

        const second = await page.evaluate(`JSON.stringify(${store('adviseCache')}.currentMasAdvises[1].mas.magnetic.core.functionalDescription.shape)`);
        await page.locator('[data-cy="Explore-compare-open-1"]').click();
        await expect(page).toHaveURL(/\/build$/);
        expect(await page.evaluate(`JSON.stringify(${store('mas')}.mas.magnetic.core.functionalDescription.shape)`)).toBe(second);
    });
});
