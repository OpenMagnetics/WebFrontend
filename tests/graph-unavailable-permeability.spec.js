/**
 * ABT #1873 (from #1861): where MKF cannot even estimate a core's complex permeability, the impedance
 * sweep stops there instead of throwing, and the curve carries `unavailableRanges`. The builder says
 * where the curve stops and why in the data-limits pill under the chart. MKF only cuts with material
 * data extrapolation switched off (with it on, the stretch is estimated and drawn dashed, which
 * GRAPH-ESTIMATED guards).
 *
 * Mirrors MKF's own guard (TestImpedance.cpp, A103 refused above its table at 1e8 Hz, swept 1 MHz to
 * 1 GHz): the core of 04_forward_xfmr_e3216_n87.json in material A103, unchanged otherwise.
 */
import { loadMasFile } from './utils/flowDriver.js';
import fs from 'node:fs';
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/env.js';

const FIXTURE = new URL('./fixtures/04_forward_xfmr_e3216_n87.json', import.meta.url).pathname;

async function openApp(page) {
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForFunction(() => !window.location.pathname.includes('engine_loader'), null, { timeout: 60000 });
}

test('GRAPH-UNAVAILABLE: with extrapolation off, the impedance curve stops past A103\'s table and the pill says where and why', async ({ page }, testInfo) => {
  test.setTimeout(240000);
  const mas = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  expect(mas.magnetic.core.functionalDescription.material, 'the fixture names its material').toBe('N87');
  mas.magnetic.core.functionalDescription.material = 'A103';
  const path = testInfo.outputPath('e3216_a103.json');
  fs.writeFileSync(path, JSON.stringify(mas));

  await openApp(page);
  await page.evaluate(() => {
    document.querySelector('#app').__vue_app__.config.globalProperties.$settingsStore.magneticBuilderSettings.allowMaterialDataExtrapolation = false;
  });
  await openApp(page);
  expect(await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$settingsStore
    .magneticBuilderSettings.allowMaterialDataExtrapolation)).toBe(false);

  await loadMasFile(page, path);
  await page.waitForURL('**/magnetic_tool**', { timeout: 60000 });
  await page.evaluate(() => {
    const app = document.querySelector('#app').__vue_app__.config.globalProperties;
    app.$stateStore.setCurrentToolSubsection('magneticBuilder');
    app.$pinia._s.get('magneticBuilderSettings').enableGraphs = true;
    Object.assign(app.$stateStore.graphParameters, { graph: 'impedanceOverFrequency', minimumFrequency: 1e6, maximumFrequency: 1e9 });
  });

  const notes = page.locator('[data-cy$="-Graph-DataLimits"]');
  await expect(notes).toHaveAttribute('aria-label', /No values from /, { timeout: 120000 });
  await expect(notes).toHaveAttribute('aria-label', /A103/);
  await expect(notes, 'nothing is estimated with extrapolation off').not.toHaveAttribute('aria-label', /Dashed, /);
});
