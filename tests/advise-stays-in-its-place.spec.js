/**
 * tests/advise-stays-in-its-place.spec.js
 *
 *   ABT #3849: a core advise for a common-mode choke switched the two-piece cores off in the engine, whose settings
 *              last until the page is reloaded: every later design was offered toroids only.
 *   ABT #3861: "Advise" on one winding, with the other winding opened while it ran, put the advised wire on both.
 */
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/env.js';
import { loadMasFile } from './utils/flowDriver.js';
import { holdEngineReplies, releaseEngineReplies, stubEngineCalls } from './utils/engineStub.js';

const FIXTURE = new URL('./fixtures/default_two_winding_pq2715.json', import.meta.url).pathname;

async function openBuilder(page, replies) {
  await stubEngineCalls(page, replies);
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await loadMasFile(page, FIXTURE);
  await page.waitForURL('**/magnetic_tool**', { timeout: 60_000 });
}

const wires = (page) => page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
  .get('mas').mas.magnetic.coil.functionalDescription.map(({ wire }) => (typeof wire === 'string' ? wire : wire.name)));

test.describe.configure({ timeout: 240_000 });

test('ADVPLACE-1: a core advise for a common-mode choke leaves the two-piece cores available (ABT #3849)', async ({ page }) => {
  await openBuilder(page, { calculate_advised_cores: JSON.stringify({ data: [], log: '' }) });
  await expect(page.locator('[data-cy$="-Core-Advise-button"]').first()).toBeEnabled({ timeout: 90_000 });
  const settings = await page.evaluate(async () => {
    const app = document.querySelector('#app').__vue_app__.config.globalProperties;
    const queue = app.$pinia._s.get('magneticBuilderTaskQueue');
    const { adviserSettings, coreAdviserSettings } = app.$settingsStore;
    const seen = {};
    for (const topology of ['commonModeChoke', 'buckConverter']) {
      const inputs = JSON.parse(JSON.stringify(app.$pinia._s.get('mas').mas.inputs));
      inputs.designRequirements.topology = topology;
      let noCandidate = false;
      await queue.adviseCoreCandidates(inputs, coreAdviserSettings.weights, adviserSettings, 1)
        .catch((error) => { if (!error.noCandidate) throw error; noCandidate = true; });
      if (!noCandidate) throw new Error('the stubbed adviser returned a candidate');
      seen[topology] = (await queue.getSettings()).useConcentricCores;
    }
    return seen;
  });
  expect(settings).toEqual({ commonModeChoke: true, buckConverter: true });
});

for (const [id, when] of [['ADVPLACE-2', 'after'], ['ADVPLACE-3', 'during']]) test(`${id}: the advised wire goes to the winding it was asked for when it arrives ${when} a switch to the other (ABT #3861)`, async ({ page }) => {
  // The engine's own answer with a wire of its own on every winding, so a wire in the wrong place shows.
  await openBuilder(page, { calculate_advised_coil: (masString) => {
    const mas = JSON.parse(masString);
    mas.magnetic.coil.functionalDescription[0].wire = 'Round 0.8 - Grade 1';
    return JSON.stringify(mas);
  } });
  const advise = page.locator('[data-cy$="Wire-Advise-button"]').first();
  await expect(advise).toBeEnabled({ timeout: 90_000 });
  const before = await wires(page);
  expect(before[1]).not.toBe('Round 0.8 - Grade 1');

  await holdEngineReplies(page, 'calculate_advised_coil');
  await advise.click();
  await page.waitForFunction(() => window.__heldEngineReplies.calculate_advised_coil.length === 1, undefined, { timeout: 60_000 });
  await page.locator('.winding-pill').nth(1).click();
  const block = (value) => page.waitForFunction((wanted) => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
    .get('magneticBuilderTaskQueue').windingIndexChangeBlock === wanted, value, { timeout: 30_000 });
  await block(when === 'during');
  expect(await releaseEngineReplies(page, 'calculate_advised_coil')).toBe(1);

  await expect.poll(() => wires(page).then((names) => names[0]), { timeout: 60_000 }).toBe('Round 0.8 - Grade 1');
  expect(await wires(page)).toEqual(['Round 0.8 - Grade 1', before[1]]);
});
