/**
 * ABT #3862: an edit of the windings made while the winding is being switched, or while the engine is still answering
 * an earlier question about them, was lost.
 *
 * EDITKEPT-1  turns typed, then another winding opened straight away: the old turns stayed and the coil was left unwound.
 * EDITKEPT-2  printed coil, turns changed while it is being wound: the finished wind put the old turns back.
 * EDITKEPT-3  printed coil, turns changed while the wire adviser runs: the advised coil put the old turns back.
 * EDITKEPT-4  the same for a wound coil.
 * EDITKEPT-5  a section drawn in the studio, turns changed before the engine answers: the answer put the old turns back.
 *
 * The engine's answers are kept back, so the edit is always made in between.
 */
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/env.js';
import { loadMasFile } from './utils/flowDriver.js';
import { holdEngineReplies, releaseEngineReplies, stubEngineCalls, stubbedEngineCalls } from './utils/engineStub.js';

const WOUND = new URL('./fixtures/default_two_winding_pq2715.json', import.meta.url).pathname;
const PRINTED = new URL('./fixtures/planar_one_turn_copper_thickness_off_standard.json', import.meta.url).pathname;

const turnsInput = (page) => page.locator('[data-cy$="-NumberTurns-container"] input').first();
const held = (page, method, count = 1) => page.waitForFunction(({ method, count }) =>
  window.__heldEngineReplies[method].length === count, { method, count }, { timeout: 60_000 });

const coil = (page) => page.evaluate(() => {
  const { functionalDescription, turnsDescription } = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
    .get('mas').mas.magnetic.coil;
  return {
    turns: functionalDescription.map((winding) => winding.numberTurns),
    wires: functionalDescription.map(({ wire }) => (typeof wire === 'string' ? wire : wire.name)),
    needed: functionalDescription.reduce((sum, winding) => sum + winding.numberTurns * winding.numberParallels, 0),
    wound: turnsDescription?.length ?? 0,
  };
});

async function openBuilder(page, fixture, replies) {
  if (replies != null) await stubEngineCalls(page, replies);
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await loadMasFile(page, fixture);
  await page.waitForURL('**/magnetic_tool**', { timeout: 60_000 });
  await expect(turnsInput(page)).toBeEnabled({ timeout: 90_000 });
  await expect.poll(async () => { const now = await coil(page); return now.wound === now.needed; }, { timeout: 90_000 }).toBe(true);
}

async function typeTurns(page, turns) {
  await turnsInput(page).fill(String(turns));
  await turnsInput(page).press('Enter');
  await expect.poll(async () => (await coil(page)).turns[0], { timeout: 10_000 }).toBe(turns);
}

test.describe.configure({ timeout: 240_000 });

test('EDITKEPT-1: turns typed just before opening another winding are kept, and wound', async ({ page }) => {
  await openBuilder(page, WOUND);
  const before = await coil(page);
  const turns = before.turns[0] - 1;
  await turnsInput(page).fill(String(turns));
  await page.locator('.winding-pill').nth(1).click();
  await expect.poll(async () => (await coil(page)).turns, { timeout: 10_000 }).toEqual([turns, before.turns[1]]);
  await expect.poll(async () => { const now = await coil(page); return now.wound === now.needed; }, { timeout: 60_000 }).toBe(true);
  expect((await coil(page)).turns).toEqual([turns, before.turns[1]]);
});

test('EDITKEPT-2: turns changed while a printed coil is being wound are kept, and wound', async ({ page }) => {
  // The coil it was given, with one turn per turn: enough to see for which turns it was wound.
  await openBuilder(page, PRINTED, { wind_planar: (coilString) => {
    const coil = JSON.parse(coilString);
    coil.turnsDescription = coil.functionalDescription.flatMap((winding) => Array(winding.numberTurns * winding.numberParallels)
      .fill(null).map((_, index) => ({ name: `${winding.name} ${index}`, winding: winding.name, layer: 'one', coordinates: [0, 0], dimensions: [0.001, 0.0001] })));
    coil.layersDescription = [{ name: 'one', type: 'conduction', coordinates: [0, 0], dimensions: [0.001, 0.0001], partialWindings: [{ winding: coil.functionalDescription[0].name }] }];
    return JSON.stringify(coil);
  }, delimit_and_compact: (coilString) => coilString });
  await holdEngineReplies(page, 'wind_planar');
  await typeTurns(page, 2);
  await held(page, 'wind_planar');
  await typeTurns(page, 3);
  await releaseEngineReplies(page, 'wind_planar');
  await expect.poll(async () => (await coil(page)).wound, { timeout: 60_000 }).toBe(3);
  expect((await coil(page)).turns).toEqual([3]);
  const asked = (await stubbedEngineCalls(page)).filter(({ method }) => method === 'wind_planar')
    .map(({ args }) => JSON.parse(args[0]).functionalDescription[0].numberTurns);
  expect(asked.slice(-2)).toEqual([2, 3]);
});

test('EDITKEPT-3: turns changed while the wire adviser runs on a printed coil are kept with the advised wire', async ({ page }) => {
  await openBuilder(page, PRINTED, { calculate_advised_coil: (masString) => {
    const mas = JSON.parse(masString);
    mas.magnetic.coil.functionalDescription[0].wire.name = 'Advised track';
    return JSON.stringify(mas);
  } });
  const advise = page.locator('[data-cy$="Wire-Advise-button"]').first();
  await expect(advise).toBeEnabled({ timeout: 90_000 });
  await holdEngineReplies(page, 'calculate_advised_coil');
  await advise.click();
  await held(page, 'calculate_advised_coil');
  await page.evaluate(() => { document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas.magnetic.coil.functionalDescription[0].numberTurns = 2; });
  await releaseEngineReplies(page, 'calculate_advised_coil');
  await expect.poll(async () => (await coil(page)).wires, { timeout: 60_000 }).toEqual(['Advised track']);
  expect((await coil(page)).turns).toEqual([2]);
});

test('EDITKEPT-4: turns changed while the wire adviser runs on a wound coil are kept with the advised wire', async ({ page }) => {
  await openBuilder(page, WOUND, { calculate_advised_coil: (masString) => {
    const mas = JSON.parse(masString);
    mas.magnetic.coil.functionalDescription[0].wire = 'Round 0.80 - Grade 1';
    return JSON.stringify(mas);
  } });
  const before = await coil(page);
  expect(before.wires[0]).not.toBe('Round 0.80 - Grade 1');
  const advise = page.locator('[data-cy$="Wire-Advise-button"]').first();
  await expect(advise).toBeEnabled({ timeout: 90_000 });
  await holdEngineReplies(page, 'calculate_advised_coil');
  await advise.click();
  await held(page, 'calculate_advised_coil');
  await page.evaluate((turns) => { document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas.magnetic.coil.functionalDescription[0].numberTurns = turns; }, before.turns[0] - 1);
  await releaseEngineReplies(page, 'calculate_advised_coil');
  await expect.poll(async () => (await coil(page)).wires[0], { timeout: 60_000 }).toBe('Round 0.80 - Grade 1');
  await expect.poll(async () => { const now = await coil(page); return now.wound === now.needed; }, { timeout: 60_000 }).toBe(true);
  expect((await coil(page)).turns).toEqual([before.turns[0] - 1, before.turns[1]]);
});

test('EDITKEPT-5: turns changed while a section drawn in the studio is re-flowed are kept, and wound', async ({ page }) => {
  await openBuilder(page, WOUND, { wind_layers_and_turns_with_columns: (coilString) => coilString });
  const before = await coil(page);
  await holdEngineReplies(page, 'wind_layers_and_turns_with_columns');
  // The studio's own gesture ends in this event of the coil panel; the section keeps its rectangle.
  await page.evaluate(() => {
    const app = document.querySelector('#app').__vue_app__;
    const find = (vnode) => {
      if (vnode == null) return null;
      if (vnode.component?.proxy?.resizeSectionRectFromStudio) return vnode.component.proxy;
      for (const child of [vnode.component?.subTree, ...(Array.isArray(vnode.children) ? vnode.children : [])]) {
        const found = typeof child === 'object' ? find(child) : null;
        if (found) return found;
      }
      return null;
    };
    const panel = find(app._instance.subTree);
    if (panel == null) throw new Error('the coil panel is not on screen');
    const section = panel.masStore.mas.magnetic.coil.sectionsDescription.find((each) => each.type === 'conduction');
    panel.resizeSectionRectFromStudio({ sectionName: section.name, coordinates: section.coordinates, dimensions: section.dimensions });
  });
  await held(page, 'wind_layers_and_turns_with_columns');
  await page.evaluate((turns) => { document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas.magnetic.coil.functionalDescription[0].numberTurns = turns; }, before.turns[0] - 1);
  await releaseEngineReplies(page, 'wind_layers_and_turns_with_columns');
  await expect.poll(async () => { const now = await coil(page); return now.wound === now.needed; }, { timeout: 60_000 }).toBe(true);
  expect((await coil(page)).turns).toEqual([before.turns[0] - 1, before.turns[1]]);
});
