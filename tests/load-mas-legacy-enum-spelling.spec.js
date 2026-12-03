/**
 * Since WF 3e2bf221 (2026-11-13) the loader asks MKF for the core type of the shape family, and since a4bf62a9
 * for the current name of the shape, BEFORE checkAndFixMas puts enum values into their current spelling. A
 * planar design saved before the MAS enum sweep (RFC 0007) carries the shape family as 'planar e' / 'planar el'
 * / 'planar er'; MKF refused it ("'planar er' is not a MAS core shape family"), so every such file was refused.
 * A sweep of 153 user files on 2026-11-29 found 28 refused this way; with the fix all 28 open without an error.
 *
 * Design: planar_elp38_sections_without_margin.json, unchanged except that its shape family is written in the
 * spelling MAS used before the sweep ('planar e' for 'planarE').
 */
import { loadMasFile } from './utils/flowDriver.js';
import fs from 'node:fs';
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/env.js';

const FIXTURE = new URL('./fixtures/planar_elp38_sections_without_margin.json', import.meta.url).pathname;

test('LOADMAS-ENUM-1: a planar design with the pre-sweep shape family spelling loads', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const current = fs.readFileSync(FIXTURE, 'utf8');
  const legacy = current.replace(/"family":\s*"planarE"/g, '"family": "planar e"');
  expect(legacy, 'the fixture holds the planarE family').not.toBe(current);
  const legacyPath = testInfo.outputPath('planar_elp38_legacy_family.json');
  fs.writeFileSync(legacyPath, legacy);

  const alerts = [];
  page.on('dialog', async (dialog) => { alerts.push(dialog.message()); await dialog.accept(); });
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForFunction(() => !window.location.pathname.includes('engine_loader'), null, { timeout: 60000 });
  await loadMasFile(page, legacyPath);
  await Promise.race([
    page.waitForURL('**/magnetic_tool**', { timeout: 90000 }),
    page.waitForEvent('dialog', { timeout: 90000 }),
  ]);
  expect(alerts, 'the load is not refused').toEqual([]);
  const family = await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
    .get('mas').mas.magnetic.core.functionalDescription.shape.family);
  expect(family).toBe('planarE');
});
