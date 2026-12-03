/**
 * ABT #2478 (found 2026-11-30): the builder decides to keep a loaded coil's stored layout only once the insulation
 * thicknesses MKF reads from it are in (keepStoredCoilLayout records the signature of the wind inputs). The inputs
 * of the coil panel ask for a wind as they mount, and that wind fires after waitingTimeAfterChange (200 ms). When
 * the reads came in later than that, wind() found no signature, wound the coil over its stored layout, and the
 * signature kept a moment later stood for a layout that was gone. On a dev server this happened in 4 of 6 loads of
 * LOADMAS-COIL-1's design; LOADMAS-COIL-1 passes or fails by that timing.
 *
 * This test makes the timing certain: each insulation thickness read is held back 1 s before it goes to the
 * engine (the answer is the engine's own). A wind asked for meanwhile must wait for the decision.
 *
 * Design: pq3540_stacked_1212121_stored_layout.json (LOADMAS-COIL-1's), unchanged.
 */
import { loadMasFile } from './utils/flowDriver.js';
import fs from 'node:fs';
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/index.js';
import { installActivityProbe, activityMark, waitForIdle } from './utils/activity.js';

const FIXTURE = new URL('./fixtures/pq3540_stacked_1212121_stored_layout.json', import.meta.url).pathname;
const WIND = 'magneticBuilderTaskQueue.wind';
const READ_DELAY_MS = 1000;

test('LOADMAS-COIL-5: a wind asked for before the stored layout is decided waits for it, however slow the reads', async ({ page }) => {
  test.setTimeout(300000);
  const stored = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const storedCoordinates = stored.magnetic.coil.turnsDescription.map((turn) => turn.coordinates);

  const alerts = [];
  page.on('dialog', async (dialog) => { alerts.push(dialog.message()); await dialog.accept(); });
  await installActivityProbe(page);
  // Installed in every document (the first one and the reloaded one), before the builder creates its task
  // queue store: the coil panel creates it in the same tick as its first reads, so a plugin is applied to it
  // as it is created.
  await page.addInitScript((delay) => {
    window.__slowReads = 0;
    const install = () => {
      const pinia = document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia;
      if (pinia == null) return false;
      pinia.use(({ store }) => {
        if (store.$id !== 'magneticBuilderTaskQueue') return;
        const read = store.getInsulationThickness;
        store.getInsulationThickness = (...args) => new Promise((resolve) => setTimeout(resolve, delay))
          .then(() => { window.__slowReads += 1; return read(...args); });
      });
      return true;
    };
    const timer = setInterval(() => { if (install()) clearInterval(timer); }, 1);
  }, READ_DELAY_MS);
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__ != null);

  const beforeLoad = await activityMark(page);
  await loadMasFile(page, FIXTURE);
  await Promise.race([
    page.waitForURL('**/magnetic_tool**', { timeout: 120000 }),
    page.waitForEvent('dialog', { timeout: 120000 }),
  ]);
  expect(alerts, 'the load is not refused').toEqual([]);
  await expect(page.locator('[data-cy$="-NumberTurns-container"]').first()).toBeVisible({ timeout: 60000 });
  await waitForIdle(page, { since: beforeLoad, quietMs: 3000, timeout: 180000, label: 'the loaded design' });

  const windsSince = (since) => page.evaluate(({ key, since }) => {
    const probe = window.__omActivity;
    return (probe.completed[key] ?? 0) + probe.failed.filter((failure) => failure.action === key).length - since;
  }, { key: WIND, since });
  const coordinates = () => page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
    .get('mas').mas.magnetic.coil.turnsDescription.map((turn) => [...turn.coordinates]));

  await test.step('loading does not wind', async () => {
    expect(await page.evaluate(() => window.__slowReads), 'the insulation thickness reads went through the slowed path').toBeGreaterThan(0);
    expect(await windsSince(0), 'winds asked of the engine during the load').toBe(0);
    expect(await coordinates()).toEqual(storedCoordinates);
  });

  await test.step('reloading the page does not wind either', async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__omActivity != null);
    const beforeReload = await activityMark(page);
    await expect(page.locator('[data-cy$="-NumberTurns-container"]').first()).toBeVisible({ timeout: 120000 });
    await waitForIdle(page, { since: beforeReload, quietMs: 3000, timeout: 180000, label: 'the reloaded design' });
    expect(await page.evaluate(() => window.__slowReads), 'the reloaded page read through the slowed path').toBeGreaterThan(0);
    expect(await windsSince(0), 'winds asked of the engine after the reload').toBe(0);
    expect(await coordinates()).toEqual(storedCoordinates);
  });
});
