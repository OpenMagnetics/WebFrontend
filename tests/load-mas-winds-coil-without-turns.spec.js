/**
 * ABT #2478 case 2 (Alf, 2026-11-30: close it with a guard). A file whose coil has no turns description (saved before
 * it was wound) is wound on load by the coil panel from its own settings, through the builder's wind, not left with
 * whatever the loader's completion produced. Without sections in the file there is no order to read back, so the
 * panel's default order is used.
 *
 * The load leaves such a coil without turns (MKF's completion does not wind it), so the turns on screen are the
 * builder's wind; several of the panel's events ask for it. Revert-checked with the panel's winding switched off.
 *
 * Design: pq3540_stacked_1212121_stored_layout.json (LOADMAS-COIL-1's), unchanged except that its turns, layers and
 * sections descriptions are taken out.
 */
import { loadMasFile } from './utils/flowDriver.js';
import fs from 'node:fs';
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/index.js';
import { installActivityProbe, activityMark, waitForIdle } from './utils/activity.js';

const FIXTURE = new URL('./fixtures/pq3540_stacked_1212121_stored_layout.json', import.meta.url).pathname;
const WIND = 'magneticBuilderTaskQueue.wind';

test('LOADMAS-COIL-6: a coil loaded without turns is wound by the builder from the coil panel', async ({ page }, testInfo) => {
  test.setTimeout(300000);
  const mas = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const coil = mas.magnetic.coil;
  for (const key of ['turnsDescription', 'layersDescription', 'sectionsDescription']) {
    expect(coil[key], `the fixture holds a ${key}`).toBeTruthy();
    delete coil[key];
  }
  const expectedTurns = coil.functionalDescription.reduce((sum, winding) => sum + winding.numberTurns * winding.numberParallels, 0);
  const path = testInfo.outputPath('pq3540_without_turns.json');
  fs.writeFileSync(path, JSON.stringify(mas));

  const alerts = [];
  page.on('dialog', async (dialog) => { alerts.push(dialog.message()); await dialog.accept(); });
  await installActivityProbe(page);
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__ != null);
  const beforeLoad = await activityMark(page);
  await loadMasFile(page, path);
  await Promise.race([
    page.waitForURL('**/magnetic_tool**', { timeout: 120000 }),
    page.waitForEvent('dialog', { timeout: 120000 }),
  ]);
  expect(alerts, 'the load is not refused').toEqual([]);
  await expect(page.locator('[data-cy$="-NumberTurns-container"]').first()).toBeVisible({ timeout: 60000 });
  await waitForIdle(page, { since: beforeLoad, quietMs: 3000, timeout: 180000, label: 'the loaded design' });

  const winds = await page.evaluate((key) => window.__omActivity.completed[key] ?? 0, WIND);
  expect(winds, 'the builder wound the coil').toBeGreaterThan(0);
  const turns = await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
    .get('mas').mas.magnetic.coil.turnsDescription?.length ?? 0);
  expect(turns, 'every turn of every parallel is wound').toBe(expectedTurns);
});
