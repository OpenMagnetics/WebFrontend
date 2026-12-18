/**
 * A stored design whose windings have no wire yet (the placeholder "Dummy", what the builder writes
 * until a wire is picked). MKF completes such a winding with its stand-in, 10 um of copper, which
 * the builder used to show as the design's wire: Show Temperature then drew 30969 C from 2 kW of
 * loss in it. Alf, 2026-12-17: the design opens as the user left it, half done: the core
 * configuration filled, the wire not chosen.
 *
 * LOADMAS-UNCHOSEN-WIRE-1: the core is completed, every winding keeps the placeholder, the builder
 * asks for wires, no temperature view is offered and nothing errors; once wires are chosen the
 * temperature view draws.
 */
import { loadMasFile } from './utils/flowDriver.js';
import fs from 'node:fs';
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils.js';
import { engineLogRecords } from './utils/index.js';
import { adviseAllWiresAndWait } from './utils/builder-helpers.js';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url).pathname, 'utf8'));
const TEMPERATURE_BUTTON = '[data-cy$="-Coil-ToggleTemperaturePlot-button"]';

const storedMagnetic = (page) => page.evaluate(() => {
  const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
  return JSON.parse(JSON.stringify(pinia._s.get('mas').mas.magnetic));
});

test.describe('Load MAS: windings without a chosen wire', () => {
  test('LOADMAS-UNCHOSEN-WIRE-1: the design opens half done, with its core and without wires', async ({ page }) => {
    test.setTimeout(400000);
    const errors = [];
    page.on('console', (message) => { if (message.type() == 'error') errors.push(message.text()); });
    const alerts = [];
    page.on('dialog', async (dialog) => { alerts.push(dialog.message()); await dialog.accept(); });

    const mas = fixture('pq2715_wire_not_chosen.json');
    expect(mas.magnetic.coil.functionalDescription.map((winding) => winding.wire), 'the file has no wire chosen').toEqual(['Dummy', 'Dummy']);

    await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    await loadMasFile(page, { name: 'no_wire_chosen.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mas)) });
    await page.waitForURL('**/magnetic_tool**', { timeout: 120000 });
    expect(alerts, 'the load is not refused').toEqual([]);

    // The builder asks for wires, as for a new design left half done.
    await expect(page.getByText('Select wires', { exact: true })).toBeVisible({ timeout: 120000 });
    let magnetic = await storedMagnetic(page);
    expect(magnetic.coil.functionalDescription.map((winding) => winding.wire)).toEqual(['Dummy', 'Dummy']);
    expect(magnetic.coil.turnsDescription ?? null, 'no winding laid out with the stand-in wire').toBeNull();
    // The core configuration is completed.
    expect(typeof magnetic.core.functionalDescription.shape).toBe('object');
    expect(magnetic.core.processedDescription).toBeTruthy();
    // No temperature view of a winding without a wire.
    await expect(page.locator(TEMPERATURE_BUTTON)).toHaveCount(0);
    expect(errors, 'nothing errors in the console').toEqual([]);
    // The Engine log holds only what the builder asks of any design left without wires.
    expect((await engineLogRecords(page, { level: 'ERROR' })).map((record) => `${record.module}: ${record.message}`), 'nothing else errors in the Engine log').toEqual([
      'Design step: Magnetic Builder: Select a wire for winding 1 (Primary).',
      'Design step: Magnetic Builder: Select a wire for winding 2 (Secondary).',
    ]);

    // Wires chosen, the coil is wound and its temperature drawn.
    await adviseAllWiresAndWait(page, 240000);
    await expect(page.getByText('Select wires', { exact: true })).toHaveCount(0);
    magnetic = await storedMagnetic(page);
    for (const winding of magnetic.coil.functionalDescription) {
      expect(typeof winding.wire, 'every winding holds a chosen wire').toBe('object');
    }
    const button = page.locator(TEMPERATURE_BUTTON).first();
    await expect(button).toBeVisible({ timeout: 120000 });
    await button.click();
    // The temperature plot, not the drawing that was on screen: MKF names each thermal node with its temperature in C.
    const temperatureLabels = () => page.locator('[data-cy="MagneticAdvise-core-field-plot-image"] svg title')
      .evaluateAll((texts) => texts.map((text) => text.textContent).filter((text) => /-?\d+(\.\d+)? °C$/.test(text)));
    await expect.poll(async () => (await temperatureLabels()).length, { timeout: 120000, message: 'the temperature plot is drawn' }).toBeGreaterThan(0);
    await expect(page.locator('[data-cy$="-TemperaturePlotError"]')).toHaveCount(0);
    const temperatures = (await temperatureLabels()).map((text) => Number(text.match(/(-?\d+(?:\.\d+)?) °C$/)[1]));
    // Ambient 25 C, 2.9 A rms per winding in a PQ 27/15: tens of degrees, not the stand-in's 30969 C.
    expect(Math.min(...temperatures), 'no node below ambient').toBeGreaterThanOrEqual(25);
    expect(Math.max(...temperatures), 'a plausible hottest node').toBeLessThan(200);
    expect(errors, 'nothing errors in the console').toEqual([]);
  });
});
