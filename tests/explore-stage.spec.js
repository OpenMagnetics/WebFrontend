/**
 * The Explore stage of the design-flow redesign (P12): candidates (today's magnetic adviser), two candidates side
 * by side, and cores like the design's (today's core cross-referencer), on the same switch as the Build bench.
 *
 * EXP-1: without the switch, /explore opens the classic magnetic tool.
 * EXP-2: "Like this part" starts the cross-referencer from the design's own core; Compare says it needs candidates.
 * EXP-3 (tests/scenarios/explore-compare.spec.js, @heavy): two adviser candidates compared.
 */
import { test, expect } from './_coverage.js';
import { runAnalytical, designMagneticBtn, analyticalBtn } from './utils/index.js';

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

test.describe('Explore stage', () => {
    test.describe.configure({ timeout: 420000 });

    test('EXP-1: without the switch, /explore opens the classic magnetic tool', async ({ page }) => {
        await page.goto('/explore');
        await expect(page).toHaveURL(/\/(magnetic_tool|engine_loader)$/, { timeout: 120000 });
        await expect(page.locator('[data-cy="Explore-views"]')).toHaveCount(0);
    });

    test('EXP-2: Like this part starts from the design\'s core; Compare needs candidates', async ({ page }) => {
        await buckDesign(page);
        // The bench advises a core so the design has one to compare against.
        await page.locator('[data-cy="BuildBench-MagneticBuilder-Bench-node-core"]').click();
        await page.locator('[data-cy="BuildBench-MagneticBuilder-Core-Advise-button"]').click();
        await expect.poll(() => page.evaluate(`${store('mas')}.mas.magnetic.core.functionalDescription.shape?.name ?? null`), { timeout: 120000 }).not.toBeNull();
        const shape = await page.evaluate(`${store('mas')}.mas.magnetic.core.functionalDescription.shape.name`);

        await page.locator('[data-cy="DesignFlow-stage-explore"]').click();
        await expect(page).toHaveURL(/\/explore/);
        await page.locator('[data-cy="Explore-view-compare"]').click();
        await expect(page.locator('[data-cy="Explore-compare-empty"]')).toBeVisible();

        await page.locator('[data-cy="Explore-view-like"]').click();
        await expect(page.locator('[data-cy="Explore-like"]')).toBeVisible();
        expect(await page.evaluate(`${store('crossReferencer')}.coreReferenceInputs.core.functionalDescription.shape`)).toBe(shape);
    });
});
