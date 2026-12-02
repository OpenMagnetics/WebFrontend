/**
 * A single winding split into sections (ABT #2740, user request 2026-11-27: progressive / bank winding on a
 * toroid to lower the self-capacitance). MKF winds an interleaving pattern that repeats winding 0 as that
 * many sections in series; the builder hid the Interleaving Order input unless the coil had two windings.
 *
 * Guards: with one winding the input is shown, and typing "111" winds the coil in three sections of that
 * winding whose turns add up to the winding's turns.
 */
import { test, expect } from './_coverage.js';
import { pause } from './utils.js';
import { goToBuilderWithCoil } from './utils/builder-helpers.js';

const coilOf = (page) => page.evaluate(() => {
  const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
  return JSON.parse(JSON.stringify(pinia._s.get('mas').mas.magnetic.coil));
});

test('MB-SECT-1: one winding can be split into sections with the Interleaving Order', async ({ page }) => {
  test.setTimeout(240000);
  await goToBuilderWithCoil(page);
  const initial = await coilOf(page);
  expect(initial.functionalDescription.length, 'the buck wizard gives a one-winding inductor').toBe(1);
  const numberTurns = initial.functionalDescription[0].numberTurns;

  const input = page.locator('[data-cy$="-SectionsInterleaving-text-input"]').first();
  await expect(input, 'Interleaving Order is offered for a single winding').toBeVisible({ timeout: 30000 });
  await input.click({ clickCount: 3 });
  await input.fill('111');
  await input.press('Enter');
  await pause(page, 500, 'mechanical: settle');

  await expect.poll(async () => {
    const coil = await coilOf(page);
    return (coil.sectionsDescription ?? []).filter((section) => section.type === 'conduction').length;
  }, { message: 'the coil is wound in three conduction sections', timeout: 120000 }).toBe(3);

  const wound = await coilOf(page);
  const conduction = wound.sectionsDescription.filter((section) => section.type === 'conduction');
  for (const section of conduction) {
    expect(section.partialWindings.map((partial) => partial.winding)).toEqual([initial.functionalDescription[0].name]);
  }
  const turnsInSections = (wound.turnsDescription ?? []).filter((turn) => turn.winding === initial.functionalDescription[0].name).length;
  expect(turnsInSections, 'every turn of the winding is placed').toBeGreaterThanOrEqual(numberTurns);
});
