/**
 * ABT #3850: "Only my inventory" searched the public catalogue when the inventory had nothing the engine could use, and
 * the builder's core Advise always did. One part the engine cannot read left the whole inventory out, with a line in the
 * console.
 *
 * INVSCOPE-1  nothing usable in the inventory: every adviser refuses, with the reason.
 * INVSCOPE-2  the builder's core Advise offers only the inventory's cores.
 * INVSCOPE-3  a part the engine refuses stays out alone, and My inventory names it.
 * INVSCOPE-4  a catalogue core cannot be added by name: the engine could not look it up.
 *
 * The engine is the real one; the server's answers are fixed.
 */
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/env.js';
import { loadMasFile } from './utils/flowDriver.js';

const FIXTURE = new URL('./fixtures/default_two_winding_pq2715.json', import.meta.url).pathname;

test.describe.configure({ timeout: 300_000 });

let served;

test.beforeEach(async ({ page }) => {
  served = { context: {}, catalogRefs: {} };
  await page.addInitScript(() => localStorage.setItem('om_has_session', '1'));
  await page.route('**/auth/me', (route) => route.fulfill({ json: { id: 'inventory-user', email: 'inventory@example.com', display_name: 'Inventory', email_verified: true, created_at: '2026-01-01T00:00:00Z' } }));
  await page.route('**/me/settings', (route) => route.fulfill({ json: { settings: {} } }));
  await page.route('**/me/settings/sections/*', (route) => route.fulfill({ json: {} }));
  await page.route('**/inventory/context.json', (route) => route.fulfill({ json: served }));
  await page.route(/\/inventory(\?.*)?$/, (route) => (route.request().resourceType() === 'document' ? route.continue() : route.fulfill({ json: { parts: [] } })));
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await loadMasFile(page, FIXTURE);
  await page.waitForURL('**/magnetic_tool**', { timeout: 90_000 });
});

/** The scope applied to the running engine, as a page load does it: the message of its failure, or null. */
const applyScope = (page, scope) => page.evaluate(async (scope) => {
  const app = document.querySelector('#app').__vue_app__.config.globalProperties;
  const inventory = app.$pinia._s.get('inventory');
  inventory.scope = scope;
  inventory.context = null;
  return inventory.applyScope(app.$mkf).then(() => null, (error) => error.message);
}, scope);

/** Runs an adviser of the app on the open design: the names of the shapes it offers, or why it refused. */
const WEIGHTS = { EFFICIENCY: 1, DIMENSIONS: 1, COST: 1 };
const advise = (page, adviser) => page.evaluate(async ([adviser, weights]) => {
  const app = document.querySelector('#app').__vue_app__.config.globalProperties;
  const { mas } = app.$pinia._s.get('mas');
  const { adviserSettings } = app.$settingsStore;
  const settings = { ...adviserSettings, coreAdviseMode: 'standard cores' };
  const builder = app.$pinia._s.get('magneticBuilderTaskQueue');
  const run = {
    builderCore: () => builder.adviseCoreCandidates(mas.inputs, weights, settings, 3),
    builderWire: () => builder.adviseAllWires(JSON.parse(JSON.stringify(mas))),
    core: () => app.$pinia._s.get('taskQueue').calculateAdvisedCores(mas.inputs, weights, 3, 'standard cores').then(({ data }) => data),
    magnetic: () => app.$pinia._s.get('taskQueue').calculateAdvisedMagnetics(mas.inputs, { COST: 1, LOSSES: 1, DIMENSIONS: 1 }, 1, 'standard cores').then(({ data }) => data),
  }[adviser];
  try {
    const found = await run();
    return { shapes: Array.isArray(found) ? found.map(({ mas }) => mas.magnetic.core.functionalDescription.shape.name) : [] };
  } catch (error) {
    return { refused: error.message };
  }
}, [adviser, WEIGHTS]);

const ofCatalogue = (page, getter, name) => page.evaluate(async ([getter, name]) => {
  const found = await document.querySelector('#app').__vue_app__.config.globalProperties.$mkf[getter](name);
  if (typeof found === 'string' && found.startsWith('Exception')) throw new Error(found);
  return typeof found === 'string' ? JSON.parse(found) : found;
}, [getter, name]);

test('INVSCOPE-1: with nothing usable in the inventory no adviser searches the public catalogue', async ({ page }) => {
  served = { context: {}, catalogRefs: { cores: ['A stocked core'] } };
  expect(await applyScope(page, 'only')).toMatch(/no part the advisers can use/);
  for (const adviser of ['builderCore', 'builderWire', 'core', 'magnetic']) {
    const { refused } = await advise(page, adviser);
    expect(refused, adviser).toMatch(/only your inventory.*no part the advisers can use/);
  }
});

test('INVSCOPE-2: the builder\'s core Advise offers only the cores of the inventory', async ({ page }) => {
  const names = ['ETD 34/17/11', 'ETD 39/20/13'];
  served = { context: { coreShapes: [] }, catalogRefs: { coreShapes: names, coreMaterials: ['3C95'] } };
  expect(await applyScope(page, 'only')).toBeNull();
  const { shapes, refused } = await advise(page, 'builderCore');
  expect(refused).toBeUndefined();
  expect(shapes.length).toBeGreaterThan(0);
  expect(shapes.filter((name) => !names.includes(name))).toEqual([]);
});

test('INVSCOPE-3: a part the engine refuses stays out alone, and My inventory names it', async ({ page }) => {
  const wire = { ...(await ofCatalogue(page, 'get_wire_data_by_name', 'Round 0.80 - Grade 1')), name: 'My stocked wire' };
  served = { context: { wires: [{ name: 'My broken wire' }, wire] }, catalogRefs: {} };
  for (const scope of ['merge', 'only']) {
    expect(await applyScope(page, scope), scope).toBeNull();
    expect((await ofCatalogue(page, 'get_wire_data_by_name', 'My stocked wire')).name).toBe('My stocked wire');
    const problems = await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('inventory').problems
      .map(({ kind, partType, name }) => ({ kind, partType, name })));
    expect(problems, scope).toEqual([{ kind: 'refusedByEngine', partType: 'wires', name: 'My broken wire' }]);
  }
  await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/inventory'));
  await expect(page.locator('[data-cy="MyInventory-problems"]')).toContainText('My broken wire', { timeout: 30_000 });
});

test('INVSCOPE-4: a catalogue core cannot be added by name', async ({ page }) => {
  await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/inventory'));
  await page.locator('[data-cy="MyInventory-ref-name"]').fill('A stocked core');
  await page.locator('[data-cy="MyInventory-ref-add"]').click();
  await expect(page.locator('[data-cy="MyInventory-error"]')).toContainText('cannot be added by name');
});
