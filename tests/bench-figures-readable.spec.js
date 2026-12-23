/**
 * The engine's drawings are readable on the bench's own page (ABT #3921, #3008): MKF paints them for a light page, and
 * the bench gives their neutral greys its own colours.
 *
 * READABLE-1: the core maps' scales, the B-H loop, the waveforms and the thermal circuit write their text in a colour
 *             that stands out from the page (contrast at least 4.5), and lay no light sheet under themselves.
 */
import { test, expect } from './_coverage.js';
import { openWizardInSpecify, designMagneticToBench, adviseOnBench } from './utils/designFlow.js';
import { getWizard } from './utils/index.js';

const MB = 'BuildBench-MagneticBuilder';

/** The neutral texts of a drawing with too little contrast with the page, and the light sheets under it. */
const unreadable = (drawing) => drawing.evaluate((root) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const rgba = (color) => {
        canvas.clearRect(0, 0, 1, 1);
        canvas.fillStyle = color;
        canvas.fillRect(0, 0, 1, 1);
        return [...canvas.getImageData(0, 0, 1, 1).data];
    };
    const luminance = (color) => {
        const [r, g, b] = rgba(color).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    let ground = root;
    while (rgba(getComputedStyle(ground).backgroundColor)[3] < 255) ground = ground.parentElement;
    const page = luminance(getComputedStyle(ground).backgroundColor);
    const contrast = (color) => (Math.max(luminance(color), page) + 0.05) / (Math.min(luminance(color), page) + 0.05);
    const neutral = (color) => { const [r, g, b] = rgba(color); return Math.max(r, g, b) - Math.min(r, g, b) < 12; };
    const texts = [...root.querySelectorAll('svg text')].map((el) => [el.textContent.trim(), getComputedStyle(el).fill]).filter(([text]) => text !== '');
    const area = root.querySelector('svg').getBoundingClientRect();
    const sheets = [...root.querySelectorAll('svg rect')].filter((el) => {
        const box = el.getBoundingClientRect();
        const fill = getComputedStyle(el).fill;
        return box.width * box.height > 0.5 * area.width * area.height && fill !== 'none' && rgba(fill)[3] > 200 && contrast(fill) > 4.5;
    });
    return { texts: texts.length, dim: texts.filter(([, fill]) => neutral(fill) && contrast(fill) < 4.5).map(([text]) => text), sheets: sheets.length };
});

test('READABLE-1: the engine\'s drawings are written in the page\'s colours', async ({ page }) => {
    test.setTimeout(300000);
    await page.setViewportSize({ width: 1280, height: 1800 });
    await openWizardInSpecify(page, getWizard('buck'));
    await designMagneticToBench(page);
    await adviseOnBench(page);
    const expectReadable = async (drawing, what) => {
        await expect(drawing.locator('svg text').first()).toBeVisible({ timeout: 120000 });
        const { texts, ...faults } = await unreadable(drawing);
        expect(texts, `${what} has text`).toBeGreaterThan(2);
        expect(faults, what).toEqual({ dim: [], sheets: 0 });
    };
    for (const mode of ['core_flux_density', 'core_loss_density']) {
        await page.locator(`[data-cy="${MB}-Bench-View-button"]`).click();
        await page.locator(`[data-cy="${MB}-Bench-lens-${mode}"]`).click();
        await page.locator(`[data-cy="${MB}-Bench-View-button"]`).click();
        await expectReadable(page.locator(`[data-cy="${MB}-Bench-drawing-${mode}"]`), mode);
    }
    for (const [tab, keys] of [['loop', ['bhLoopAnimation', 'bhWaveformAnimation']], ['thermal', ['thermalCircuit']]]) {
        await page.locator(`[data-cy="${MB}-Bench-Dock-tab-${tab}"]`).click();
        for (const key of keys) {
            const drawing = page.locator(`[data-cy="${MB}-Bench-Drawings-${key}"]`);
            await expectReadable(drawing, key);
            await drawing.screenshot({ path: test.info().outputPath(`${key}.png`) });
        }
    }
});
