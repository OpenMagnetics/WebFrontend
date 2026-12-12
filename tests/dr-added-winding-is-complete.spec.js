/**
 * ABT #3020: a winding added by raising Number Windings in the design requirements is a complete MAS winding.
 *
 * It used to be created as {name} only (no numberTurns, numberParallels, isolationSide or wire), and worked only where
 * checkAndFixMas repaired it later. The same bare winding from MagneticBuilder's own Number Windings selector left the
 * wire panel without wire types ("No available options", ABT #3017).
 */
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/index.js';
import { pickOption } from './utils/builder-helpers.js';

const windings = (page) => page.evaluate(() => JSON.parse(JSON.stringify(
  document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas')
    .mas.magnetic.coil.functionalDescription)));

test('DR-WIND-1: a winding added with Number Windings has every field of a winding', async ({ page }) => {
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__ != null, null, { timeout: 60000 });
  await page.locator('[data-cy="Header-new-magnetic-toggle"]').click();
  await page.locator('[data-cy="Header-new-magnetic-link"]').click();
  await page.waitForURL('**/magnetic_tool**');
  await pickOption(page, 'DesignRequirements-NumberWindings', '3');

  const coil = await windings(page);
  expect(coil.length, 'three windings').toBe(3);
  expect(coil.map((winding) => winding.name)).toEqual(['Winding 1', 'Winding 2', 'Winding 3']);
  for (const winding of coil.slice(1)) {
    expect(Object.keys(winding).sort(), `${winding.name} is a complete winding`)
      .toEqual(['isolationSide', 'name', 'numberParallels', 'numberTurns', 'wire']);
  }
  expect(coil.slice(1).map((winding) => winding.isolationSide)).toEqual(['secondary', 'tertiary']);
});
