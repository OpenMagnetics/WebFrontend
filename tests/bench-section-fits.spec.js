/**
 * The bench's section fits its space (ABT #3921): sized from the canvas in both directions, and again when the canvas
 * changes, with no new drawing asked of the engine.
 *
 * FITS-1: as opened, with a dock tab open, closed again, and in a larger and a phone's window, the whole drawing is inside
 *         the canvas and fills it one way.
 */
import { test, expect } from './_coverage.js';
import { openWizardInSpecify, designMagneticToBench, adviseOnBench } from './utils/designFlow.js';
import { getWizard } from './utils/index.js';

const MB = 'BuildBench-MagneticBuilder';

/** How much of the canvas the drawing takes each way, and how far it sticks out of it (px). */
const fit = (page) => page.evaluate((mb) => {
    const canvas = document.querySelector(`[data-cy="${mb}-Bench-drawing-basic"]`);
    const drawing = canvas?.querySelector('.scaling-svg-container svg');
    if (drawing == null) return null;
    const style = getComputedStyle(canvas);
    const outer = canvas.getBoundingClientRect();
    const room = { width: outer.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), height: outer.height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) };
    const box = drawing.getBoundingClientRect();
    return { wide: box.width / room.width, tall: box.height / room.height, out: Math.max(box.bottom - outer.bottom, outer.top - box.top, box.right - outer.right, outer.left - box.left) };
}, MB);

async function expectFits(page, state) {
    await expect.poll(async () => {
        const now = await fit(page);
        if (now == null) return 'no drawing';
        if (now.out > 1) return `sticks out ${now.out.toFixed(0)} px`;
        return Math.max(now.wide, now.tall) > 0.9 ? 'fits' : `takes ${(now.wide * 100).toFixed(0)} % by ${(now.tall * 100).toFixed(0)} %`;
    }, { message: state, timeout: 20000 }).toBe('fits');
}

test('FITS-1: the section fits the canvas as opened, beside an open dock, and at other window sizes', async ({ page }) => {
    test.setTimeout(200000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await openWizardInSpecify(page, getWizard('buck'));
    await designMagneticToBench(page);
    await adviseOnBench(page);
    await expectFits(page, 'as opened, 1280 px');
    const tab = page.locator(`[data-cy="${MB}-Bench-Dock-tab-numbers"]`);
    await tab.click();
    await expectFits(page, 'with the numbers open');
    await tab.click();
    await expectFits(page, 'with the numbers closed again');
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expectFits(page, '1920 px');
    await page.setViewportSize({ width: 390, height: 800 });
    await expectFits(page, 'a phone, 390 px');
});
