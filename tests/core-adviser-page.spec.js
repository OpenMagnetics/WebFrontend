/**
 * The Core Adviser page, entered with a design that was not calculated yet, and its results. Both texts about the inductance
 * threw: an empty outputs was read as if it had an entry, and MKF writes the magnetizing inductance under `inductance`.
 */
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils.js';
import { loadMasFile } from './utils/flowDriver.js';

const FIXTURE = new URL('./fixtures/default_two_winding_pq2715.json', import.meta.url).pathname;

test('CORE-ADV-1: an advised core shows its inductance, on its card and in its details', async ({ page }) => {
  test.setTimeout(400000);
  const faults = [];
  page.on('console', (message) => { if (/magnetizingInductance|coreReluctance/.test(message.text())) faults.push(message.text()); });
  page.on('pageerror', (error) => faults.push(error.message));
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await loadMasFile(page, FIXTURE);
  await page.waitForURL('**/magnetic_tool**', { timeout: 60000 });
  // Its button is on the tool selector, which the builder's storyline does not show.
  await page.evaluate(() => {
    document.querySelector('#app').__vue_app__.config.globalProperties.$stateStore.getCurrentToolState().subsection = 'toolSelector';
  });
  await page.locator('[data-cy$="-magnetic-core-adviser-button"]').first().click({ timeout: 60000 });
  await expect(page.getByText(/^Mag\. Ind\.: [\d.]+ .?H$/).first()).toBeVisible({ timeout: 300000 });

  await page.getByRole('button', { name: 'Details' }).first().click();
  const advised = await page.evaluate(() => {
    const { magnetic, outputs } = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas;
    const { coreReluctance, magnetizingInductance } = outputs[0].inductance.magnetizingInductance;
    return { coreReluctance, inductance: magnetizingInductance.nominal, turns: magnetic.coil.functionalDescription[0].numberTurns };
  });
  const text = await page.getByText(/permeance \(AL value\)/).innerText({ timeout: 30000 });
  const [, value, prefix] = text.match(/of ([\d.]+) (.?)H\/turn²/);
  const shown = Number(value) * { n: 1e-9, 'μ': 1e-6, 'µ': 1e-6, u: 1e-6 }[prefix];
  expect(shown / (1 / advised.coreReluctance), text).toBeCloseTo(1, 1);
  expect(shown / (advised.inductance / advised.turns ** 2), 'the permeance the engine\'s inductance has').toBeCloseTo(1, 1);
  expect(faults).toEqual([]);
});
