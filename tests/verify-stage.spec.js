/**
 * The Verify stage of the design-flow redesign (P13): the design checked whole, on the same switch as the bench.
 *
 * VER-1: without the switch, /verify opens the classic magnetic tool.
 * VER-2: a finished design: the results strip shows this design's simulation (made on the page, Verify opened
 *        straight after a reload), the whole spec sheet with MKF's verdicts, and "Go to" opens the part on the bench.
 */
import { test, expect } from './_coverage.js';
import { openWizard, runAnalytical, goToMagneticBuilder, runCoreAdviser } from './utils/index.js';
import { adviseAllWiresAndWait } from './utils/builder-helpers.js';

const store = (name) => `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('${name}')`;

async function switchDesignFlow(page) {
    const egg = page.locator('[data-cy="Footer-design-flow-switch"]');
    for (let i = 0; i < 5; i++) await egg.click();
}

test.describe('Verify stage', () => {
    test.describe.configure({ timeout: 300000 });

    test('VER-1: without the switch, /verify opens the classic magnetic tool', async ({ page }) => {
        await page.goto('/verify');
        await expect(page).toHaveURL(/\/(magnetic_tool|engine_loader)$/, { timeout: 120000 });
        await expect(page.locator('[data-cy="Verify"]')).toHaveCount(0);
    });

    test('VER-2: the strip and the whole sheet for the design as it is, and Go to opens the part on the bench', async ({ page }) => {
        await openWizard(page, 'Buck-link');
        await runAnalytical(page);
        await goToMagneticBuilder(page);
        await runCoreAdviser(page);
        await adviseAllWiresAndWait(page);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);

        // Straight to Verify in a fresh page load: nothing has simulated in it, so the page simulates the design itself.
        await page.goto('/verify');
        await expect(page).toHaveURL(/\/verify$/, { timeout: 120000 });
        const strip = page.locator('[data-cy="Verify-Bench-Results"]');
        await expect(strip).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
        const lm = await page.evaluate(`${store('mas')}.mas.outputs[0].inductance.magnetizingInductance.magnetizingInductance.nominal`);
        await expect(page.locator('[data-cy="Verify-Bench-Results-magnetizingInductance"]')).toHaveAttribute('data-value', String(lm));

        // The sheet is open in full, with MKF's verdict on the magnetizing inductance.
        await expect(page.locator('[data-cy="Verify-Bench-SpecSheet-body"]')).toBeVisible();
        const row = page.locator('[data-cy="Verify-Bench-SpecSheet-row-magnetizingInductance-0"]');
        await expect(row).toHaveAttribute('data-verdict', /^(pass|fail)$/, { timeout: 60000 });

        // A failing requirement's Go to opens its part on the bench.
        await page.evaluate(`${store('mas')}.mas.inputs.designRequirements.magnetizingInductance = { maximum: 1e-12 }`);
        await expect(row).toHaveAttribute('data-verdict', 'fail', { timeout: 30000 });
        await page.locator('[data-cy="Verify-Bench-SpecSheet-go-magnetizingInductance-0"]').click();
        await expect(page).toHaveURL(/\/build$/);
        await expect(page.locator('[data-cy="BuildBench-MagneticBuilder-Bench-node-core"]')).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });
    });
});
