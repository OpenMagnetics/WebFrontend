/**
 * The bench's Numbers tab (ABT #3923).
 *
 * NUMBERS-1: every number has its name in full, none cut, none twice under one heading, its symbol beside it; a
 *            millionth is written with the micro sign.
 */
import { test, expect } from './_coverage.js';
import { openWizardInSpecify, designMagneticToBench, adviseOnBench } from './utils/designFlow.js';
import { getWizard } from './utils/index.js';

const MB = 'BuildBench-MagneticBuilder';

test('NUMBERS-1: the numbers are listed with their names in full', async ({ page }) => {
    test.setTimeout(200000);
    await page.setViewportSize({ width: 1280, height: 1300 });
    await openWizardInSpecify(page, getWizard('buck'));
    await designMagneticToBench(page);
    await adviseOnBench(page);
    await page.evaluate(() => { document.querySelector('#app').__vue_app__.config.globalProperties.$settingsStore.magneticBuilderSettings.advancedMode = true; });
    await page.locator(`[data-cy="${MB}-Bench-Dock-tab-numbers"]`).click();
    const tab = page.locator(`[data-cy="${MB}-Bench-Dock-numbers"]`);
    await expect(tab).toContainText('Proximity effect losses', { timeout: 60000 });
    const read = await tab.evaluate((root) => [...root.querySelectorAll('.dim-ro-row')].filter((row) => row.getClientRects().length > 0).map((row) => {
        const name = row.querySelector('[data-cy$="-title"]');
        const value = row.querySelector('.dim-ro-value-row');
        const heading = row.closest('.coreinfo-grid, .wireinfo-grid, .coilinfo-grid');
        return {
            name: name.textContent.trim(),
            cut: name.scrollWidth > name.clientWidth + 1 || value.scrollWidth > value.clientWidth + 1,
            text: value.innerText.replace(/\s+/g, ' ').trim(),
            under: [...root.querySelectorAll('.coreinfo-grid, .wireinfo-grid, .coilinfo-grid')].indexOf(heading),
        };
    }));
    await tab.screenshot({ path: test.info().outputPath('numbers.png') });
    expect(read.length).toBeGreaterThan(25);
    expect(read.filter((row) => row.cut)).toEqual([]);
    expect(read.filter((row) => !/^((AC|DC) [a-z]{3,}|[A-Z][a-z]{2,})/.test(row.name) || row.name.includes('.')).map((row) => row.name)).toEqual([]);
    const keys = read.map((row) => `${row.under} ${row.name}`);
    expect(keys.filter((key, i) => keys.indexOf(key) !== i), 'named twice under one heading').toEqual([]);
    expect(read.filter((row) => /\bu(H|m|W|T|Ω|A)/.test(row.text)).map((row) => row.text)).toEqual([]);
    expect(read.some((row) => /µ(H|m|W|T|Ω)/.test(row.text))).toBe(true);
});
