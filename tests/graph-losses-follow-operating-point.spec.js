/**
 * ABT #3851: the loss graphs were always drawn for operating point 1 (the graph panel did not hand the selected one
 * on), and the winding curve of Total Losses was computed at 25 C whatever the ambient temperature.
 *
 * Design: buck_e16_95_13_turns.json, two operating points. The test reads what each graph asks the engine for.
 */
import { readFileSync } from 'node:fs';
import { loadMasFile } from './utils/flowDriver.js';
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/env.js';
import { installActivityProbe } from './utils/activity.js';

const SOURCE = new URL('./fixtures/buck_e16_95_13_turns.json', import.meta.url).pathname;

test.describe('Loss graphs and the selected operating point (ABT #3851)', () => {
  test.describe.configure({ timeout: 240000 });

  for (const [graph, sweeps] of [
    ['coreLossesOverFrequency', ['sweepCoreLossesOverFrequency']],
    ['windingLossesOverFrequency', ['sweepWindingLossesOverFrequency']],
    ['lossesOverFrequency', ['sweepCoreLossesOverFrequency', 'sweepWindingLossesOverFrequency']],
  ]) {
    test(`GRAPH-OP-1 ${graph}: drawn for the selected operating point, at the ambient temperature`, async ({ page }) => {
      const names = JSON.parse(readFileSync(SOURCE, 'utf8')).inputs.operatingPoints.map((point) => point.name);
      expect(names.length).toBe(2);
      await installActivityProbe(page);
      await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForFunction(() => !window.location.pathname.includes('engine_loader'), null, { timeout: 60000 });
      await loadMasFile(page, SOURCE);
      await page.waitForURL('**/magnetic_tool**', { timeout: 60000 });
      await page.evaluate((graph) => {
        const app = document.querySelector('#app').__vue_app__.config.globalProperties;
        const points = app.$pinia._s.get('mas').mas.inputs.operatingPoints;
        points.forEach((point, index) => { point.name = `point ${index}`; point.conditions.ambientTemperature = 60; });
        window.__sweeps = [];
        app.$pinia._s.get('magneticBuilderTaskQueue').$onAction(({ name, args, after }) => {
          if (!name.startsWith('sweep')) return;
          const core = name === 'sweepCoreLossesOverFrequency';
          const sweep = { name, point: args[1]?.name, temperature: args[core ? 6 : 5], points: null };
          window.__sweeps.push(sweep);
          after((curve) => { sweep.points = curve.yPoints.length; });
        });
        app.$stateStore.currentOperatingPoint = 0;
        app.$stateStore.setCurrentToolSubsection('magneticBuilder');
        app.$pinia._s.get('magneticBuilderSettings').enableGraphs = true;
        app.$stateStore.graphParameters.graph = graph;
      }, graph);

      const drawnFor = (point) => page.evaluate(({ sweeps, point }) => sweeps.every((name) => window.__sweeps
        .some((sweep) => sweep.name === name && sweep.point === point && sweep.points > 0)), { sweeps, point });
      await expect.poll(() => drawnFor('point 0'), { timeout: 120000 }).toBe(true);
      await page.evaluate(() => { document.querySelector('#app').__vue_app__.config.globalProperties.$stateStore.currentOperatingPoint = 1; });
      await expect.poll(() => drawnFor('point 1'), { timeout: 60000 }).toBe(true);

      const temperatures = await page.evaluate((sweeps) => window.__sweeps
        .filter((sweep) => sweeps.includes(sweep.name)).map((sweep) => sweep.temperature), sweeps);
      expect([...new Set(temperatures)]).toEqual([60]);
    });
  }
});
