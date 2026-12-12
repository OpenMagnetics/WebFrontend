/**
 * Explore stage of the design-flow redesign (P12), the long part: the adviser's candidates (several minutes).
 *
 * EXP-3: two adviser candidates compared with the numbers each was simulated with, the difference of the second
 *        from the first, and "Open in Build" puts that candidate on the bench.
 * EXP-4: the candidates are a table with each one's own simulated losses and box; changed preferences say the table
 *        is for the ones before; "Open in Build" puts that candidate on the bench (ABT #3582).
 */
import { test, expect } from '../_coverage.js';
import { switchDesignFlow } from '../utils/designFlow.js';
import { runAnalytical, designMagneticBtn, analyticalBtn, runMagneticAdviser } from '../utils/index.js';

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

    test('EXP-4: the candidates are a table, and Open in Build puts one on the bench @heavy', async ({ page }) => {
        await page.setViewportSize({ width: 1500, height: 900 });
        await buckDesign(page);
        await page.locator('[data-cy="DesignFlow-stage-explore"]').click();
        await expect(page.locator('[data-cy="MagneticBuilder-MagneticAdviser-no-candidates"]')).toContainText('No candidates yet');
        const found = await runMagneticAdviser(page, { timeoutMs: 300000 });
        expect(found).toBeGreaterThan(1);
        const rows = page.locator('[data-cy^="MagneticBuilder-MagneticAdviser-candidate-"]');
        await expect(rows).toHaveCount(found);
        const expected = await page.evaluate(`${store('adviseCache')}.currentMasAdvises.map(({ mas }) => mas.outputs[0].coreLosses.coreLosses + mas.outputs[0].windingLosses.windingLosses)`);
        for (const [i, losses] of expected.entries()) {
            const [value, unit] = (await rows.nth(i).locator('td').nth(2).innerText()).split(' ');
            expect(Number(value) * { W: 1, mW: 1e-3 }[unit], `total losses of candidate ${i + 1}`).toBeCloseTo(losses, 3);
            await expect(rows.nth(i).locator('td').nth(4)).toHaveText(/^[\d.]+ × [\d.]+ × [\d.]+ mm$/, { timeout: 60000 });
        }
        await page.screenshot({ path: test.info().outputPath('explore.png') });

        const scores = await page.evaluate(`${store('adviseCache')}.currentMasAdvises.map((advise) => advise.weightedTotalScoring)`);
        expect(scores, 'best first').toEqual([...scores].sort((a, b) => b - a));
        const last = found - 1;
        const core = await page.evaluate(`JSON.stringify(${store('adviseCache')}.currentMasAdvises[${last}].mas.magnetic.core.functionalDescription.shape)`);
        await page.locator(`[data-cy="MagneticBuilder-MagneticAdviser-advise-${last}-select-button"]`).click();
        await expect(page).toHaveURL(/\/build$/);
        expect(await page.evaluate(`JSON.stringify(${store('mas')}.mas.magnetic.core.functionalDescription.shape)`)).toBe(core);

        // Back in Explore the candidates are still there; another preference makes them the answer to the one before.
        await page.locator('[data-cy="DesignFlow-stage-explore"]').click();
        await expect(rows).toHaveCount(found);
        const open = page.locator('[data-cy="MagneticBuilder-MagneticAdviser-advise-0-select-button"]');
        await expect(open).toBeEnabled();
        await page.getByRole('slider', { name: 'Size' }).press('ArrowRight');
        await expect(page.getByText('These are for the preferences before')).toBeVisible();
        await expect(open).toBeDisabled();
    });
});
