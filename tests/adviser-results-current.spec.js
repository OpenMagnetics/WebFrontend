/**
 * ABT #3860: the adviser pages keep their last results. They were shown as current after the inputs had been edited, and
 * choosing one then put the old inputs back. And a core or catalogue part, once opened, was the stored result itself:
 * editing the design edited the list.
 *
 * ADVCURRENT-1  magnetic adviser: a result can be loaded, and still after coming back; not after an input changed; again once it is back.
 * ADVCURRENT-2  the same for Explore's comparison, where a candidate can be opened too.
 * ADVCURRENT-3  core adviser: the cores of other inputs are marked and cannot be chosen; an opened one is a copy.
 * ADVCURRENT-4  catalogue: an opened part is a copy.
 *
 * The engine's answer is the design itself with the inputs it was given, as the engine gives them back: with what it derives.
 */
import { readFileSync } from 'node:fs';
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/env.js';
import { loadMasFile } from './utils/flowDriver.js';
import { stubEngineCalls } from './utils/engineStub.js';
import { switchDesignFlow } from './utils/designFlow.js';

const FIXTURE = new URL('./fixtures/default_two_winding_pq2715.json', import.meta.url).pathname;
const ADVISER = 'MagneticBuilder-MagneticAdviser';

const answer = (inputsString) => {
  const inputs = JSON.parse(inputsString);
  for (const point of inputs.operatingPoints) {
    for (const { current } of point.excitationsPerWinding) {
      if (current?.processed == null) continue;
      current.processed.peakToPeak *= 1 + 1e-12;
      current.processed.effectiveFrequency = 123456;
    }
  }
  const mas = { ...window.__advised, inputs };
  return JSON.stringify({ log: '', data: [1, 2].map((score) => ({ mas, scoring: score, weightedTotalScoring: score, scoringPerFilter: { Cost: 1, Losses: 1, Dimensions: 1 } })) });
};

const go = (page, subsection) => page.evaluate((name) => {
  document.querySelector('#app').__vue_app__.config.globalProperties.$stateStore.getCurrentToolState().subsection = name;
}, subsection);

const ambient = (page, value = null) => page.evaluate((wanted) => {
  const { conditions } = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas.inputs.operatingPoints[0];
  if (wanted != null) conditions.ambientTemperature = wanted;
  return conditions.ambientTemperature;
}, value);

const turns = (page, list) => page.evaluate((list) => {
  const store = (name) => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get(name);
  const design = store('mas').mas.magnetic.coil.functionalDescription[0];
  design.numberTurns += 1;
  const [name, field] = list;
  return { design: design.numberTurns, stored: store(name)[field][0].mas.magnetic.coil.functionalDescription[0].numberTurns };
}, list);

test.describe.configure({ timeout: 240_000 });

test.beforeEach(async ({ page }) => {
  await stubEngineCalls(page, { calculate_advised_magnetics: answer, calculate_advised_cores: answer,
    load_magnetic: '1', calculate_advised_magnetics_from_cache: answer });
  // The catalogue's own list, one entry: what the search answers is stubbed.
  await page.route('**/catalog/cmcs', (route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson',
    headers: { 'access-control-allow-origin': new URL(BASE_URL).origin, 'access-control-allow-credentials': 'true' },
    body: JSON.stringify(JSON.parse(readFileSync(FIXTURE, 'utf8')).magnetic) }));
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await loadMasFile(page, FIXTURE);
  await page.waitForURL('**/magnetic_tool**', { timeout: 60_000 });
  await page.evaluate(() => {
    window.__advised = JSON.parse(JSON.stringify(document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas));
    window.__advised.magnetic.manufacturerInfo = { name: 'Maker', reference: 'A catalogue part' };
  });
});

test('ADVCURRENT-1: a magnetic adviser result can be loaded only while it is for the inputs', async ({ page }) => {
  const load = page.locator(`[data-cy="${ADVISER}-load-and-go-to-builder-button"]`);
  await go(page, 'magneticAdviser');
  await page.locator(`[data-cy="${ADVISER}-calculate-mas-advises-button"]`).click({ timeout: 60_000 });
  await expect(load).toBeEnabled({ timeout: 60_000 });
  await load.click();
  await expect(load).toHaveCount(0);

  await go(page, 'magneticAdviser');
  await expect(load, 'the design is the result chosen: nothing was edited').toBeEnabled({ timeout: 30_000 });
  await go(page, 'magneticBuilder');
  const before = await ambient(page);
  await ambient(page, before + 40);
  await go(page, 'magneticAdviser');
  await expect(load, 'the results are for the temperature before').toBeDisabled({ timeout: 30_000 });
  expect(await ambient(page)).toBe(before + 40);
  await go(page, 'magneticBuilder');
  await ambient(page, before);
  await go(page, 'magneticAdviser');
  await expect(load).toBeEnabled({ timeout: 30_000 });
});

test('ADVCURRENT-2: a compared candidate can be opened only while it is for the inputs', async ({ page }) => {
  await switchDesignFlow(page);
  await expect(page).toHaveURL(/\/build$/, { timeout: 60_000 });
  await page.locator('[data-cy="DesignFlow-stage-explore"]').click();
  await page.locator(`[data-cy="${ADVISER}-calculate-mas-advises-button"]`).click({ timeout: 60_000 });
  await expect(page.locator(`[data-cy="${ADVISER}-advise-1-select-button"]`)).toBeEnabled({ timeout: 90_000 });
  await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/explore?view=compare'));
  const open = page.locator('[data-cy="Explore-compare-open-1"]');
  await expect(open).toBeEnabled({ timeout: 60_000 });
  await ambient(page, (await ambient(page)) + 40);
  await expect(open).toBeDisabled();
  await expect(page.locator('[data-cy="Explore-compare-outdated"]')).toBeVisible();
});

test('ADVCURRENT-3: the cores of other inputs are marked and cannot be chosen, and an opened one is a copy', async ({ page }) => {
  await go(page, 'magneticCoreAdviser');
  const select = page.locator('[data-cy$="-advise-1-select-button"]');
  const outdated = page.locator('[data-cy$="-outdated"]');
  await expect(select).toBeEnabled({ timeout: 90_000 });
  await expect(outdated).toHaveCount(0);
  const { design, stored } = await turns(page, ['adviseCache', 'currentCoreAdvises']);
  expect(stored, 'the stored core keeps its turns').toBe(design - 1);
  await ambient(page, (await ambient(page)) + 40);
  await expect(outdated).toBeVisible();
  await expect(select).toBeDisabled();
});

test('ADVCURRENT-4: a catalogue part, once opened, is a copy', async ({ page }) => {
  await go(page, 'catalogAdviser');
  await page.locator('[data-cy$="-advise-0-view-button"]').click({ timeout: 60_000 });
  const { design, stored } = await turns(page, ['catalog', 'advises']);
  expect(stored, 'the stored part keeps its turns').toBe(design - 1);
});
