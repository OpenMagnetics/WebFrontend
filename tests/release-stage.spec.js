/**
 * The Release stage of the design-flow redesign (P14): every download of the design in one place.
 *
 * REL-1: without the switch, /release opens the classic magnetic tool.
 * REL-2: a finished design: the MAS file downloads with the design in it, and a circuit model (ngspice) downloads.
 */
import { test, expect } from './_coverage.js';
import { openWizard, runAnalytical, goToMagneticBuilder, runCoreAdviser } from './utils/index.js';
import { adviseAllWiresAndWait } from './utils/builder-helpers.js';
import fs from 'node:fs';

async function switchDesignFlow(page) {
    const egg = page.locator('[data-cy="Footer-design-flow-switch"]');
    for (let i = 0; i < 5; i++) await egg.click();
}

test.describe('Release stage', () => {
    test.describe.configure({ timeout: 300000 });

    test('REL-1: without the switch, /release opens the classic magnetic tool', async ({ page }) => {
        await page.goto('/release');
        await expect(page).toHaveURL(/\/(magnetic_tool|engine_loader)$/, { timeout: 120000 });
        await expect(page.locator('[data-cy="Release"]')).toHaveCount(0);
    });

    test('REL-2: the MAS file and a circuit model download from Release', async ({ page }) => {
        await openWizard(page, 'Buck-link');
        await runAnalytical(page);
        await goToMagneticBuilder(page);
        await runCoreAdviser(page);
        await adviseAllWiresAndWait(page);
        const shape = await page.evaluate(`document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas.magnetic.core.functionalDescription.shape.name`);
        await switchDesignFlow(page);
        await page.locator('[data-cy="DesignFlow-stage-release"]').click();
        await expect(page).toHaveURL(/\/release$/);

        const [mas] = await Promise.all([page.waitForEvent('download'), page.locator('[data-cy="Release-MAS-with-excitations"] button').first().click()]);
        const saved = JSON.parse(fs.readFileSync(await mas.path(), 'utf8'));
        expect(saved.magnetic.core.functionalDescription.shape.name ?? saved.magnetic.core.functionalDescription.shape).toBe(shape);
        expect(saved.inputs.operatingPoints.length).toBeGreaterThan(0);

        const [spice] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator('[data-cy="Release-ngspice"] button').first().click()]);
        const text = fs.readFileSync(await spice.path(), 'utf8');
        expect(text).toMatch(/\.subckt/i);
    });
});
