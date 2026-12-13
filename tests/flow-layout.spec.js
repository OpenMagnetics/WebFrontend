/**
 * What a user sees on the stages of the design flow is whole and readable (walkthrough of 2026-12-12).
 *
 * FLOWLAY-1: a flyback through Specify, Build and Verify at 1500 x 900: the waveform and operating-point buttons are
 *            not cut off, the bench's section drawing lies inside its panel, the results strip prints no
 *            floating-point leftovers, and the manufacturing rules' text keeps a readable width.
 * FLOWLAY-2: a value rounded for display prints at most the decimals it was rounded to (imports the source module, so
 *            it needs the dev server).
 * FLOWLAY-3: the header is one line, 56 px high, on every stage from 1200 px up, and nothing in it overlaps (ABT #3582).
 */
import { test, expect } from './_coverage.js';
import { openDesignFlow, openWizardInSpecify, designMagneticToBench, adviseOnBench, goToStage } from './utils/designFlow.js';
import { getWizard, runAnalytical } from './utils/index.js';
import { BENCH, benchLayout, resultsStrip } from './utils/flowDriver.js';

/** The visible buttons an ancestor that hides its overflow cuts, or that stick out of `card`. */
const cutButtons = (page, card) => page.evaluate((card) => [...document.querySelectorAll('button')].filter((button) => button.offsetParent != null).flatMap((button) => {
    const own = button.getBoundingClientRect();
    for (let box = button.parentElement; box != null && box !== document.body; box = box.parentElement) {
        const clips = ['hidden', 'clip'].includes(getComputedStyle(box).overflowX) || box.matches(card);
        const around = box.getBoundingClientRect();
        if (clips && (own.right > around.right + 1 || own.left < around.left - 1)) return [button.innerText.trim() || button.dataset.cy];
    }
    return [];
}), card);

test.describe('Design flow layout', () => {
    test.describe.configure({ timeout: 400000 });

    test('FLOWLAY-1: nothing is cut off from Specify to Verify', async ({ page }) => {
        await page.setViewportSize({ width: 1500, height: 900 });
        await openWizardInSpecify(page, getWizard('flyback'));
        await runAnalytical(page);
        expect.soft(await cutButtons(page, '.compact-card'), 'buttons cut on the converter page').toEqual([]);

        await designMagneticToBench(page);
        await adviseOnBench(page);
        await expect(resultsStrip(page)).toHaveAttribute('data-outputs', 'current', { timeout: 240000 });
        const drawing = page.locator(`[data-cy="${BENCH}-Bench-drawing-basic"]`);
        await expect(drawing.locator('svg').first()).toBeVisible();
        await goToStage(page, 'verify');
        await goToStage(page, 'build');
        await expect(benchLayout(page)).toBeVisible();
        await expect(drawing.locator('.plot-loading')).toHaveCount(0, { timeout: 120000 });
        await expect(drawing.locator('svg').first()).toBeVisible();
        const [panel, svg] = [await drawing.boundingBox(), await drawing.locator('svg').first().boundingBox()];
        expect.soft(svg.y, 'the drawing starts inside its panel').toBeGreaterThanOrEqual(panel.y);
        expect.soft(svg.y + svg.height, 'and ends inside it').toBeLessThanOrEqual(panel.y + panel.height);
        expect.soft(svg.height, 'and still fills it').toBeGreaterThan(panel.height * 0.7);

        await goToStage(page, 'verify');
        const rules = page.locator('.mfr-table tbody tr');
        await expect(rules.first()).toBeVisible({ timeout: 120000 });
        const narrowest = Math.min(...await rules.evaluateAll((rows) => rows.filter((row) => row.offsetParent !== null).map((row) => row.children[1].getBoundingClientRect().width)));
        expect.soft(narrowest, 'the rules text column').toBeGreaterThan(400);

        await goToStage(page, 'specify');
        await expect(page.getByRole('button', { name: 'Duplicate' }).first()).toBeVisible({ timeout: 60000 });
        expect.soft(await cutButtons(page, '.op-card'), 'buttons cut on the requirements page').toEqual([]);
    });

    test('FLOWLAY-2: a rounded value prints no floating-point leftovers', async ({ page }) => {
        await page.goto('/');
        const shown = await page.evaluate(async () => {
            const { formatPower, formatTemperature } = await import('/WebSharedComponents/assets/js/utils.js');
            return [formatPower(2.4170001).label, formatTemperature(56.5990001).label, formatPower(0.0529041).label];
        });
        expect(shown.map(String)).toEqual(['2.417', '56.599', '52.904']);
    });

    for (const width of [1200, 1280, 1500, 1920]) {
        test(`FLOWLAY-3: the header keeps its height on every stage at ${width} px`, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 });
            await openDesignFlow(page);
            for (const stage of ['specify', 'explore', 'build', 'verify', 'release']) {
                await goToStage(page, stage);
                const header = await page.locator('#header_wrapper').evaluate((bar) => {
                    const parts = [...bar.querySelectorAll('button, a')].filter((part) => part.offsetParent != null && part.closest('.dropdown-menu') == null)
                        .map((part) => ({ name: part.innerText.trim() || part.dataset.cy, box: part.getBoundingClientRect() })).sort((a, b) => a.box.left - b.box.left);
                    return {
                        height: bar.getBoundingClientRect().height,
                        overlaps: parts.slice(1).filter((part, i) => part.box.left < parts[i].box.right - 1).map((part) => part.name),
                        outside: parts.filter((part) => part.box.right > innerWidth || part.box.bottom > bar.getBoundingClientRect().bottom || part.box.top < 0).map((part) => part.name),
                    };
                });
                expect(header, stage).toEqual({ height: 56, overlaps: [], outside: [] });
            }
            await page.screenshot({ path: test.info().outputPath('header.png'), clip: { x: 0, y: 0, width, height: 160 } });
        });
    }
});
