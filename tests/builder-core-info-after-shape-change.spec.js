/**
 * ABT #2490: after a shape change in the core panel, Core Info priced the new core with the coil still wound
 * on the previous one. MKF refused the turns ("Slot correction: a conductor at (0.003524, -0.002296) is not on
 * the window side of the column face x = 0.020500": the turns of a P 14/8 on a P 100/30) and the error reached
 * the console and the panel, although the coil was wound for the new bobbin a moment later.
 *
 * Cause: Core Info priced on coreProcessed. A change made in the core panel builds a new bobbin next, and the
 * coil is only wound again once it is built; the core panel says so (bobbinRegenerationPending) in its own
 * handler of the same action, which ran after Core Info's.
 *
 * Now Core Info reads that flag after every handler has run, waits for the completed change, and prices the
 * wound design.
 */
import { loadMasFile } from './utils/flowDriver.js';
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/index.js';
import { installActivityProbe, activityMark, waitForIdle } from './utils/activity.js';

const FIXTURE = new URL('./fixtures/etd49_wound_10uH_5T.json', import.meta.url).pathname;

const coreLossesShown = (page) => page.locator('.coreinfo-panel [data-cy$="-CoreLosses-container"]').first().innerText();

test('INFO-2490: after a shape change Core Info prices the new core with the coil wound on it', async ({ page }) => {
  test.setTimeout(400000);
  const alerts = [];
  const consoleErrors = [];
  page.on('dialog', async (dialog) => { alerts.push(dialog.message()); await dialog.accept(); });
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  await installActivityProbe(page);
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__ != null);
  const loadMark = await activityMark(page);
  await loadMasFile(page, FIXTURE);
  await page.waitForURL('**/magnetic_tool**', { timeout: 120000 });
  expect(alerts, 'the load is not refused').toEqual([]);
  await waitForIdle(page, { since: loadMark, quietMs: 4000, timeout: 200000, label: 'the loaded design' });
  const turnsBefore = await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
    .get('mas').mas.magnetic.coil.turnsDescription?.[0]?.coordinates);
  expect(turnsBefore, 'the loaded design is wound').toBeTruthy();

  // The premise: a much larger shape of the same family, so the old turns sit far inside the new column.
  const changeMark = await activityMark(page);
  await page.locator('[data-cy$="-AdvancedCoreInfo-ShapeNames-select"]').first().click();
  await page.getByRole('option', { name: /^ETD 59\// }).first().click();
  await page.waitForFunction(() => {
    const shape = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas.magnetic.core.functionalDescription.shape;
    return (typeof shape === 'string' ? shape : shape?.name ?? '').startsWith('ETD 59/');
  }, null, { timeout: 60000 });
  await waitForIdle(page, { since: changeMark, quietMs: 4000, timeout: 200000, label: 'the shape change' });

  const turnsAfter = await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
    .get('mas').mas.magnetic.coil.turnsDescription?.[0]?.coordinates);
  expect(turnsAfter, 'the coil is wound again on the new bobbin').toBeTruthy();
  expect(turnsAfter[0], 'the turns moved out to the new column').not.toBeCloseTo(turnsBefore[0], 4);
  expect(consoleErrors.filter((text) => /Exception|INVALID_INPUT/.test(text)), 'no engine refusal reaches the console').toEqual([]);
  await expect(page.locator('[data-cy$="-CoreInfo-SimulationError"]')).toHaveCount(0);
  const afterChange = await coreLossesShown(page);

  const resimulateMark = await activityMark(page);
  await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('state').resimulate());
  await waitForIdle(page, { since: resimulateMark, quietMs: 4000, timeout: 200000, label: 'resimulate' });
  expect(afterChange, 'the core losses shown after the change are those of the wound design').toBe(await coreLossesShown(page));
});
