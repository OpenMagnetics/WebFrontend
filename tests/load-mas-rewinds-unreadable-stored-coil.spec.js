/**
 * ABT #2478 case 3 (Alf, 2026-11-29: "rewind on load, with a notice"). Files saved by older engines carry stored
 * layouts the current engine cannot read: in a sweep of 153 user files, 7 had an insulation section with no layers in
 * the coil's layers description, so MKF answers COIL_NOT_PROCESSED when the builder reads its thickness. The builder
 * then neither kept the stored layout nor wound the coil again: the design opened in a state nothing could fix
 * short of a manual change, with an error in the Engine log that never cleared.
 *
 * The builder now decides on MKF's ErrorCode (the engine answers it as a field, never read from the message): a
 * coil loaded wound whose stored layout is COIL_NOT_PROCESSED is wound again from its settings, the Engine log says
 * so, and the thicknesses are read again from the new coil.
 *
 * Design: pq3540_stacked_1212121_stored_layout.json (LOADMAS-COIL-1's, a coil the builder keeps as stored),
 * unchanged except that the layers of its insulation section 'Insulation between Primary and Secondary section 1'
 * are taken out of the stored layers description, as in the users' files.
 */
import { loadMasFile } from './utils/flowDriver.js';
import fs from 'node:fs';
import { test, expect } from './_coverage.js';
import { BASE_URL, engineLogMessages } from './utils/index.js';
import { installActivityProbe, activityMark, waitForIdle } from './utils/activity.js';

const FIXTURE = new URL('./fixtures/pq3540_stacked_1212121_stored_layout.json', import.meta.url).pathname;
const SECTION = 'Insulation between Primary and Secondary section 1';
const WIND = 'magneticBuilderTaskQueue.wind';

test('LOADMAS-COIL-4: a coil loaded with a stored layout MKF calls not processed is wound again, with a notice', async ({ page }, testInfo) => {
  test.setTimeout(300000);
  const mas = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const layers = mas.magnetic.coil.layersDescription;
  const kept = layers.filter((layer) => layer.section !== SECTION);
  expect(layers.length - kept.length, 'the fixture holds layers of the insulation section').toBeGreaterThan(0);
  mas.magnetic.coil.layersDescription = kept;
  const path = testInfo.outputPath('pq3540_insulation_section_without_layers.json');
  fs.writeFileSync(path, JSON.stringify(mas));

  const alerts = [];
  page.on('dialog', async (dialog) => { alerts.push(dialog.message()); await dialog.accept(); });
  await installActivityProbe(page);
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__ != null);
  await page.waitForFunction(() => !window.location.pathname.includes('engine_loader'), null, { timeout: 60000 });
  const beforeLoad = await activityMark(page);
  await loadMasFile(page, path);
  await Promise.race([
    page.waitForURL('**/magnetic_tool**', { timeout: 120000 }),
    page.waitForEvent('dialog', { timeout: 120000 }),
  ]);
  expect(alerts, 'the load is not refused').toEqual([]);
  await expect(page.locator('[data-cy$="-NumberTurns-container"]').first()).toBeVisible({ timeout: 60000 });
  await waitForIdle(page, { since: beforeLoad, quietMs: 3000, timeout: 180000, label: 'the loaded design' });

  const winds = await page.evaluate((wind) => window.__omActivity.completed[wind] ?? 0, WIND);
  expect(winds, 'the coil was wound again').toBeGreaterThan(0);

  const layersOfSection = await page.evaluate((section) => document.querySelector('#app').__vue_app__.config
    .globalProperties.$pinia._s.get('mas').mas.magnetic.coil.layersDescription.filter((layer) => layer.section === section).length,
  SECTION);
  expect(layersOfSection, 'the wound coil has layers in the insulation section').toBeGreaterThan(0);

  const warnings = await engineLogMessages(page, { source: 'Winding', level: 'WARNING' });
  expect(warnings.some((message) => message.includes("stored layout could not be used, so the coil was wound again")),
    `the Engine log says the coil was wound again (warnings: ${JSON.stringify(warnings)})`).toBe(true);
});
