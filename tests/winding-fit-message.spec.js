/**
 * ABT #3527: Coil Info said "fill factor above 100 %" next to a cell that read "100 %". The message now names the number
 * that is over and the cell prints the same digits. The engine decides whether the winding fits (windingFits); its
 * calculate_filling_factor answer is stubbed here, the rest of the app and of the engine run for real.
 */
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils.js';
import { loadMasFile } from './utils/flowDriver.js';
import { stubEngineCalls } from './utils/engineStub.js';

// Sections stacked along the height of a rectangular window.
const FIXTURE = new URL('./fixtures/e16_contiguous_two_windings.json', import.meta.url).pathname;

const answer = (factors) => JSON.stringify({ areaFillingFactor: 0.610681, contiguousFillingFactor: 0.77, overlappingFillingFactor: 0.9,
  maxLayerFillingFactor: 1, windingFits: false, ...factors });

async function openWith(page, factors) {
  await stubEngineCalls(page, { calculate_filling_factor: answer(factors) });
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await loadMasFile(page, FIXTURE);
  await page.waitForURL('**/magnetic_tool**', { timeout: 60000 });
  const cell = page.locator('.coilinfo-cell', { hasText: /height/i }).locator('[data-cy$="-FillingFactor-number-label"]');
  await expect(cell).toBeVisible({ timeout: 90000 });
  return { cell, warning: page.locator('[data-cy$="-WindingDoesNotFit-warning"]') };
}

// [what is over, the engine's factors, the height cell, the message]
const CASES = [
  ['the height by the last digits of the engine grid', { contiguousFillingFactor: 1.0000000613424578 }, '100.00001',
    'it takes 100.00001 % of the window height'],
  ['the height by 0.04 %', { contiguousFillingFactor: 1.0004 }, '100.04', 'it takes 100.04 % of the window height'],
  ['the height by 0.3 %', { contiguousFillingFactor: 1.003 }, '100.3', 'it takes 100.3 % of the window height'],
  ['a layer, while the height is not', { maxLayerFillingFactor: 1.04 }, '77', 'its fullest layer is filled to 104 %'],
];

for (const [index, [what, factors, cellText, reason]] of CASES.entries()) {
  test(`FITMSG-${index + 1}: over is ${what}: the message and the cell print the same number`, async ({ page }) => {
    test.setTimeout(180000);
    const { cell, warning } = await openWith(page, factors);
    await expect(warning).toHaveText(`Winding does not fit this core: ${reason}. Advise a new wire or pick a larger core.`);
    await expect(cell).toHaveText(cellText);
  });
}

test('FITMSG-5: a winding that fits has no message', async ({ page }) => {
  test.setTimeout(180000);
  const { cell, warning } = await openWith(page, { contiguousFillingFactor: 1, windingFits: true });
  await expect(cell).toHaveText('100');
  await expect(warning).toHaveCount(0);
});
