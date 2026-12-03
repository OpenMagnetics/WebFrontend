/**
 * ABT #2478 case 1 (Alf, 2026-11-30: "keep stored; MKF names the turns"). A stored layout is kept as stored even when
 * its turns overlap; a turn that overlaps another in part is a TURNS_OVERLAP simulation finding. Two turns at the very
 * same position stopped the builder's calculations with MKF's ring arithmetic, "Axisymmetric window: flux of a ring
 * through itself" (CALCULATION_INVALID_RESULT), which says nothing a user can act on. MKF now refuses them with its
 * own code, COIL_COINCIDENT_TURNS, naming the two turns, and the Engine log shows it.
 *
 * Design: pq3540_stacked_1212121_stored_layout.json (LOADMAS-COIL-1's), unchanged except that its second turn is
 * moved onto the first. The file's own copy of DMR51W is refused by MKF, so the library's copy is taken from the
 * notice (as in LOADMAS-COIL-1) for the builder to calculate.
 */
import { loadMasFile } from './utils/flowDriver.js';
import fs from 'node:fs';
import { test, expect } from './_coverage.js';
import { BASE_URL, engineLogRecords } from './utils/index.js';
import { installActivityProbe, activityMark, waitForIdle } from './utils/activity.js';

const FIXTURE = new URL('./fixtures/pq3540_stacked_1212121_stored_layout.json', import.meta.url).pathname;

test('LOADMAS-COIL-7: two stored turns at one position are kept, and the Engine log names them with MKF\'s code', async ({ page }, testInfo) => {
  test.setTimeout(300000);
  const mas = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const turns = mas.magnetic.coil.turnsDescription;
  turns[1].coordinates = [...turns[0].coordinates];
  const [first, second] = [turns[0].name, turns[1].name];
  const path = testInfo.outputPath('pq3540_coincident_turns.json');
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
  await waitForIdle(page, { since: beforeLoad, quietMs: 3000, timeout: 180000, label: 'the loaded design' });
  const beforeMaterial = await activityMark(page);
  await page.locator('[data-cy$="-OutdatedCoreMaterial-useLibrary"]').first().click({ timeout: 60000 });
  await waitForIdle(page, { since: beforeMaterial, quietMs: 3000, timeout: 180000, label: 'the design in the library material' });

  const stored = await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
    .get('mas').mas.magnetic.coil.turnsDescription.slice(0, 2).map((turn) => [...turn.coordinates]));
  expect(stored[1], 'the stored layout is kept as stored').toEqual(stored[0]);

  const records = await engineLogRecords(page, { level: 'ERROR' });
  const coincident = records.filter((record) => record.code === 'COIL_COINCIDENT_TURNS');
  expect(coincident.length, `an Engine log error with MKF's code (errors: ${JSON.stringify(records.map((r) => [r.code, r.message]))})`).toBeGreaterThan(0);
  expect(coincident[0].message).toContain(first);
  expect(coincident[0].message).toContain(second);
  expect(records.filter((record) => record.message.includes('flux of a ring through itself')), 'not the ring arithmetic').toEqual([]);
});
