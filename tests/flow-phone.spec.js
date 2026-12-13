/**
 * The design flow on a phone, 390 px wide (ABT #3605; drawing approved by Alf on 2026-12-13).
 *
 * PHONE-1: on every stage the page is as wide as the screen, and the five stages of the bar fit it and can be pressed.
 * PHONE-2: Build is one page: the drawing, the next step, the results, the parts, the spec sheet and the dock follow
 *          one another without overlapping; a dock line opens its panel right below it, a part closes when pressed
 *          again, and the next step brings the spec sheet into view.
 * PHONE-3: Specify's ways in are tabs above the requirements, which take the width and show their numbers whole.
 */
import { test, expect } from './_coverage.js';
import { openWizard, runAnalytical, goToMagneticBuilder, runCoreAdviser } from './utils/index.js';
import { adviseAllWiresAndWait } from './utils/builder-helpers.js';
import { switchDesignFlow } from './utils/designFlow.js';

const PHONE = Object.freeze({ width: 390, height: 844 });
const BENCH = 'BuildBench-MagneticBuilder-Bench';
const cy = (page, name) => page.locator(`[data-cy="${name}"]`);

async function buckOnPhone(page) {
    await openWizard(page, 'Buck-link');
    await runAnalytical(page);
    await goToMagneticBuilder(page);
    await runCoreAdviser(page);
    await adviseAllWiresAndWait(page);
    await switchDesignFlow(page);
    await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
    await page.setViewportSize(PHONE);
}

test.describe('Design flow on a phone', () => {
    test.describe.configure({ timeout: 300000 });

    test('PHONE-1: every stage fits the screen, and the stage bar reaches all five', async ({ page }) => {
        await buckOnPhone(page);
        for (const stage of ['verify', 'release', 'explore', 'specify', 'build']) {
            await cy(page, 'DesignFlow-stage-' + stage).click();
            await expect(page).toHaveURL(new RegExp(`/${stage}(\\?.*)?$`));
            await expect(cy(page, 'DesignFlow-stage-' + stage)).toHaveAttribute('aria-current', 'step');
            const bar = await page.locator('[data-cy^="DesignFlow-stage-"]').evaluateAll((els) => els.map((el) => ({ right: el.getBoundingClientRect().right, cut: el.scrollWidth > el.clientWidth })));
            expect(bar).toHaveLength(5);
            for (const item of bar) {
                expect(item.right).toBeLessThanOrEqual(PHONE.width);
                expect(item.cut).toBe(false);
            }
            await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${stage} is as wide as the screen` }).toBeLessThanOrEqual(PHONE.width);
        }
    });

    test('PHONE-2: Build is one page, in the order of the drawing, and its lines open in place', async ({ page }) => {
        await buckOnPhone(page);
        await expect(cy(page, `${BENCH}-drawing-basic`).locator('svg').first()).toBeVisible({ timeout: 120000 });
        const box = async (name) => cy(page, name).evaluate((el) => { const b = el.getBoundingClientRect(); return { top: b.top + scrollY, bottom: b.bottom + scrollY, left: b.left, right: b.right }; });
        const order = [`${BENCH}-Canvas`, `${BENCH}-Next`, `${BENCH}-Results`, `${BENCH}-node-core`, `${BENCH}-node-windings`, `${BENCH}-node-arrangement`, `${BENCH}-SpecSheet`, `${BENCH}-Dock-tab-numbers`, `${BENCH}-Dock-tab-fit`];
        const boxes = [];
        for (const name of order) boxes.push(await box(name));
        for (let i = 1; i < boxes.length; i += 1) expect(boxes[i].top, `${order[i]} starts below ${order[i - 1]}`).toBeGreaterThanOrEqual(boxes[i - 1].bottom - 1);
        expect(boxes[0].bottom - boxes[0].top, 'the drawing has room').toBeGreaterThan(250);

        // A dock line opens right below itself, above the next line.
        await cy(page, `${BENCH}-Dock-tab-loop`).click();
        const [line, panel, next] = [await box(`${BENCH}-Dock-tab-loop`), await box(`${BENCH}-Dock-loop`), await box(`${BENCH}-Dock-tab-thermal`)];
        expect(panel.top).toBeGreaterThanOrEqual(line.bottom - 1);
        expect(next.top).toBeGreaterThanOrEqual(panel.bottom - 1);
        expect(panel.right).toBeLessThanOrEqual(PHONE.width);
        await cy(page, `${BENCH}-Dock-tab-loop`).click();

        const core = cy(page, `${BENCH}-node-core`);
        await core.click();
        await expect(cy(page, `${BENCH}-editor-core`)).toBeVisible();
        await core.click();
        await expect(cy(page, `${BENCH}-editor-core`)).toBeHidden();

        await cy(page, `${BENCH}-Next-button`).click();
        await expect(cy(page, `${BENCH}-SpecSheet-body`)).toBeInViewport();
    });

    test('PHONE-3: the ways into Specify are tabs above the requirements', async ({ page }) => {
        await buckOnPhone(page);
        await cy(page, 'DesignFlow-stage-specify').click();
        const ways = await cy(page, 'Specify-ways').boundingBox();
        const requirements = await cy(page, 'Specify-requirements').boundingBox();
        expect(ways.width).toBeGreaterThan(350);
        expect(requirements.y).toBeGreaterThanOrEqual(ways.y + ways.height - 1);
        expect(requirements.width).toBeGreaterThan(350);

        // The inductance's bounds (minimum, nominal, maximum) show their whole numbers.
        const bounds = await page.locator('[data-cy="Specify-requirements"] .dwt-field:has(.dwt-group) input').evaluateAll((els) => els.map((el) => ({ value: el.value, cut: el.scrollWidth > el.clientWidth })));
        expect(bounds.length).toBeGreaterThanOrEqual(3);
        for (const bound of bounds) expect(bound.cut, `${bound.value} is cut`).toBe(false);
    });
});
