/**
 * The builder's "Show Temperature" view and the engine's refusals (Alf, 2026-12-17).
 *
 * A design saved before 2026-10-24 carries the old Fair-Rite 95 record (remanence 0.8 T at 100 C,
 * above its saturation), which MKF refuses with MATERIAL_INVALID_PROPERTY. The info panels already
 * say the material must be updated and compute nothing with it; the temperature view still called
 * the engine, and its refusal reached only the console while the view kept the previous drawing.
 *
 * - TEMP-VIEW-1: while the design's material is refused, the temperature view computes nothing and
 *   shows the info panels' statement; once the material is updated it is no longer withheld.
 * - TEMP-VIEW-2: an engine refusal of the temperature plot is shown in the plot area (with MKF's
 *   error code on it) and in the Engine log, and the previous drawing is not left on screen.
 */
import { loadMasFile } from './utils/flowDriver.js';
import fs from 'node:fs';
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils.js';
import { engineLogRecords } from './utils/index.js';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url).pathname, 'utf8'));
const TEMPERATURE_BUTTON = '[data-cy$="-Coil-ToggleTemperaturePlot-button"]';
const WITHHELD = '[data-cy$="-TemperatureView-RefusedCoreMaterial"]';
const PLOT_ERROR = '[data-cy$="-TemperaturePlotError"]';

async function loadOldMaterialDesign(page) {
  const alerts = [];
  page.on('dialog', async (dialog) => { alerts.push(dialog.message()); await dialog.accept(); });
  const mas = fixture('pq2715_95_old_material_remanence_above_saturation.json');
  expect(mas.magnetic.core.functionalDescription.material.remanence.find((point) => point.temperature == 100).magneticFluxDensity,
    'the fixture carries the old material-95 record').toBe(0.8);
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await loadMasFile(page, { name: 'old_material_95.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mas)) });
  await page.waitForURL('**/magnetic_tool**', { timeout: 120000 });
  expect(alerts, 'the load is not refused').toEqual([]);
  await expect(page.locator('[data-cy$="-CoilInfo-RefusedCoreMaterial"]')).toBeVisible({ timeout: 120000 });
  await expect(page.locator(TEMPERATURE_BUTTON).first()).toBeVisible({ timeout: 60000 });
}

const temperaturePlotConsoleErrors = (errors) => errors.filter((text) => text.includes('[Temperature Plot]'));

test.describe('Show Temperature: what the engine refuses', () => {
  test('TEMP-VIEW-1: a refused core material withholds the temperature view with the info panels\' statement', async ({ page }) => {
    test.setTimeout(300000);
    const errors = [];
    page.on('console', (message) => { if (message.type() == 'error') errors.push(message.text()); });
    await loadOldMaterialDesign(page);
    const drawing = page.locator('[data-cy="MagneticAdvise-core-field-plot-image"] svg');
    await expect(drawing.first()).toBeVisible({ timeout: 60000 });

    await page.locator(TEMPERATURE_BUTTON).first().click();
    const withheld = page.locator(WITHHELD);
    await expect(withheld).toBeVisible({ timeout: 60000 });
    // The basic drawing leaves the plot area once the temperature plot has been attempted: at once
    // when it is withheld, and only after the engine's answer when the engine is asked.
    await expect(drawing).toHaveCount(0, { timeout: 60000 });
    expect(temperaturePlotConsoleErrors(errors), 'the temperature plot did not call the engine').toEqual([]);
    expect(await engineLogRecords(page, { source: 'Magnetic drawing' })).toEqual([]);
    // The same statement as Coil info's, not a second wording of it.
    await expect(withheld).toHaveText(await page.locator('[data-cy$="-CoilInfo-RefusedCoreMaterial"]').innerText());
    await expect(withheld).toContainText('The core material 95 must be updated');
    await expect(page.locator(PLOT_ERROR)).toHaveCount(0);

    // Updated to the library's copy, the view is no longer withheld and draws the temperature.
    await page.locator('[data-cy$="-OutdatedCoreMaterial-useLibrary"]').click();
    await expect(withheld).toHaveCount(0, { timeout: 60000 });
    await expect(page.locator('[data-cy$="-TemperatureWithheld"]')).toHaveCount(0);
    await expect(drawing.first()).toBeVisible({ timeout: 120000 });
    // The engine answers in order, so a temperature plot asked for while the material was refused
    // would have failed before this drawing arrived: nothing was computed with the refused copy.
    expect(temperaturePlotConsoleErrors(errors), 'the temperature plot did not call the engine with the refused copy').toEqual([]);
    expect((await engineLogRecords(page, { source: 'Magnetic drawing' })).filter((record) => record.code == 'MATERIAL_INVALID_PROPERTY')).toEqual([]);
  });

  test('TEMP-VIEW-2: an engine refusal of the temperature plot is shown in the plot area and in the Engine log', async ({ page }) => {
    test.setTimeout(300000);
    await loadOldMaterialDesign(page);
    // The basic drawing is on screen before the temperature is asked for.
    await expect(page.locator('[data-cy="MagneticAdvise-core-field-plot-image"] svg').first()).toBeVisible({ timeout: 60000 });
    // Forget the load's verdict: the temperature plot then reaches the engine, which refuses the copy.
    await page.evaluate(() => {
      const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
      pinia._s.get('refusedCoreMaterial').clear('mas');
    });

    await page.locator(TEMPERATURE_BUTTON).first().click();
    const plotError = page.locator(PLOT_ERROR);
    await expect(plotError).toBeVisible({ timeout: 60000 });
    await expect(plotError).toHaveAttribute('data-code', 'MATERIAL_INVALID_PROPERTY');
    // What the user reads is MKF's reason, without the transport around it.
    await expect(plotError).not.toContainText('Exception');
    await expect(plotError).not.toContainText('[MATERIAL_INVALID_PROPERTY]');
    // Readable: the reason is the view's current state, not dimmed like a stale drawing.
    await expect.poll(() => plotError.evaluate((element) => {
      let opacity = 1;
      for (let node = element; node != null; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
      return opacity;
    })).toBe(1);
    // The previous drawing is not left on screen as if it were the temperature.
    await expect(page.locator('[data-cy="MagneticAdvise-core-field-plot-image"] svg')).toHaveCount(0);

    const logged = await engineLogRecords(page, { source: 'Magnetic drawing', level: 'ERROR' });
    expect(logged.map((record) => record.code)).toEqual(['MATERIAL_INVALID_PROPERTY']);
    expect(logged[0].message).toBe(await plotError.innerText());
  });
});
