/**
 * The Build bench of the design-flow redesign (Alf, 2026-12-01): both designs are in production and
 * an easter egg switches between them; both have to work.
 *
 * BENCH-1: without the switch, /build opens the classic builder.
 * BENCH-2: five clicks on the footer logo switch this browser to the bench; the bench shows the open
 *          design's structure as the classic builder holds it, and the engine draws it.
 * BENCH-3: a change made on the bench is the design's: the classic builder shows it after switching back.
 */
import { test, expect } from './_coverage.js';
import { openWizard, runAnalytical, goToMagneticBuilder, runCoreAdviser } from './utils/index.js';
import { adviseAllWiresAndWait, numberInput } from './utils/builder-helpers.js';

const MB = 'BuildBench-MagneticBuilder';
const store = (name) => `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('${name}')`;

async function switchDesignFlow(page) {
    const egg = page.locator('[data-cy="Footer-design-flow-switch"]');
    for (let i = 0; i < 5; i++) await egg.click();
}

async function buckDesignInBuilder(page) {
    await openWizard(page, 'Buck-link');
    await runAnalytical(page);
    await goToMagneticBuilder(page);
    await runCoreAdviser(page);
    await adviseAllWiresAndWait(page);
}

test.describe('Build bench', () => {
    test.describe.configure({ timeout: 240000 });

    test('BENCH-1: without the switch, /build opens the classic builder', async ({ page }) => {
        await page.goto('/build');
        // A first visit passes through the engine loader, which then sends the browser on: to the
        // classic builder, never to the bench.
        await expect(page).toHaveURL(/\/magnetic_tool$/, { timeout: 60000 });
        await expect(page.locator(`[data-cy="${MB}-LayoutBench"]`)).toHaveCount(0);
        await expect(page.locator('[data-cy="Header-build-bench-link"]')).toHaveCount(0);
    });

    test('BENCH-2: the easter egg opens the bench on the open design, drawn by the engine', async ({ page }) => {
        await buckDesignInBuilder(page);
        const mas = await page.evaluate(`JSON.parse(JSON.stringify(${store('mas')}.mas.magnetic))`);
        const shape = typeof mas.core.functionalDescription.shape === 'string' ? mas.core.functionalDescription.shape : mas.core.functionalDescription.shape.name;

        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);
        await expect(page.locator(`[data-cy="${MB}-LayoutBench"]`)).toBeVisible();

        // The structure states what the classic builder holds.
        await expect(page.locator(`[data-cy="${MB}-Bench-node-core"]`)).toContainText(shape);
        const turns = mas.coil.functionalDescription[0].numberTurns;
        await expect(page.locator(`[data-cy="${MB}-Bench-node-windings"]`)).toContainText(`${turns} turns`);
        await expect(page.locator(`[data-cy="${MB}-Bench-node-arrangement"]`)).not.toContainText('not wound yet');

        // The engine draws the section, and a second view can sit beside it.
        await expect(page.locator(`[data-cy="${MB}-Bench-drawing-basic"] svg`).first()).toBeVisible({ timeout: 60000 });
        await page.locator(`[data-cy="${MB}-Bench-View-button"]`).click();
        await page.locator(`[data-cy="${MB}-Bench-side-by-side"]`).click();
        await expect(page.locator(`[data-cy="${MB}-Bench-drawing-magnetic_field"] svg`).first()).toBeVisible({ timeout: 60000 });
        await expect(page.locator(`[data-cy="${MB}-Bench-View-summary"]`)).toHaveText('Section, Geometry and H field');

        // The numbers are in the dock, closed until asked for.
        await expect(page.locator(`[data-cy="${MB}-Bench-Dock-numbers"]`)).toBeHidden();
        await page.locator(`[data-cy="${MB}-Bench-Dock-tab-numbers"]`).click();
        await expect(page.locator(`[data-cy="${MB}-Bench-Dock-numbers"]`)).toBeVisible();
    });

    test('BENCH-3: a change made on the bench is the design\'s, and the classic builder shows it', async ({ page }) => {
        await buckDesignInBuilder(page);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);

        const turnsNow = () => page.evaluate(`${store('mas')}.mas.magnetic.coil.functionalDescription[0].numberTurns`);
        const turns = (await turnsNow()) + 3;
        await page.locator(`[data-cy="${MB}-Bench-node-windings"]`).click();
        const benchTurns = numberInput(page.locator(`[data-cy="${MB}-Bench-editor-windings"] [data-cy$="-NumberTurns-container"]`).first());
        await benchTurns.click({ clickCount: 3 });
        await benchTurns.fill(String(turns));
        await benchTurns.press('Tab');
        await expect.poll(turnsNow, { timeout: 30000 }).toBe(turns);
        await expect(page.locator(`[data-cy="${MB}-Bench-node-windings"]`)).toContainText(`${turns} turns`);

        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/magnetic_tool$/);
        await expect(page.locator('[data-cy="Header-build-bench-link"]')).toHaveCount(0);
        await expect(numberInput(page.locator('[data-cy$="-NumberTurns-container"]').first())).toHaveValue(String(turns), { timeout: 60000 });
    });
});
