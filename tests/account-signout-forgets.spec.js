/**
 * tests/account-signout-forgets.spec.js
 *
 * ABT #3870. Signing out left the account's private parts in the store and in the running engine, and this browser's
 * settings stamps, newer than the next account's, made its settings overwrite theirs on the server.
 */
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/env.js';

const user = (letter) => ({
  id: `00000000-0000-0000-0000-00000000000${letter}`, email: `${letter}@example.com`, display_name: `user ${letter}`,
  email_verified: true, created_at: '2026-07-12T00:00:00+00:00',
});
const PRIVATE_MATERIAL = 'Private material of A';

test('SIGNOUT-1: the next account gets its own settings, and nothing of the previous one', async ({ page }) => {
  test.setTimeout(180_000);
  let current = 'a';
  const pushed = [];
  const sectionsOf = {
    a: { userPreferences: { unitSystem: 'imperial' } },
    b: { userPreferences: { unitSystem: 'si' } },
  };
  await page.route('**/auth/me', (route) => route.fulfill(current ? { json: user(current) } : { status: 401, json: { detail: 'Not authenticated' } }));
  await page.route('**/auth/logout', (route) => { current = null; return route.fulfill({ json: { status: 'logged_out' } }); });
  await page.route('**/me/settings', (route) => route.fulfill({ json: {
    settings: { version: 2, sections: { settings: { values: sectionsOf[current], updatedAt: '2026-01-01T00:00:00.000Z' } } },
  } }));
  await page.route('**/me/settings/sections/*', (route) => {
    const body = route.request().postDataJSON();
    pushed.push({ user: current, section: route.request().url().split('/').pop(), values: body.values });
    return route.fulfill({ json: { section: { values: body.values, updatedAt: body.updatedAt } } });
  });
  await page.route('**/inventory/context.json', (route) => route.fulfill({ json: { context: { wires: [] }, catalogRefs: { coreMaterials: [PRIVATE_MATERIAL] } } }));
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('om_has_session', '1');
  });
  const store = (id) => page.evaluate((name) => JSON.parse(JSON.stringify(
    document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get(name).$state)), id);
  // The app makes this store when it first loads the engine.
  const inventoryReady = () => page.waitForFunction(() => document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia._s.has('inventory'), undefined, { timeout: 60_000 });
  const unitSystem = async () => (await store('settings')).userPreferences.unitSystem;

  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-cy="Header-account-menu-button"]')).toContainText('user a', { timeout: 30_000 });
  await expect.poll(unitSystem).toBe('imperial');
  // A edits a setting here (a stamp newer than anything on the server) and uses the private inventory.
  await inventoryReady();
  await page.evaluate(async () => {
    const stores = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s;
    stores.get('settings').userPreferences.preferredCoreManufacturer = 'Maker of A';
    const inventory = stores.get('inventory');
    inventory.scope = 'merge';
    await inventory.fetchContext();
  });
  await expect.poll(() => pushed.filter((each) => each.user === 'a' && each.section === 'settings').length, { timeout: 15_000 }).toBeGreaterThan(0);

  // Parts that went into the engine cannot be taken out of it: the page starts again.
  await Promise.all([
    page.waitForEvent('load', { timeout: 60_000 }),
    page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('auth').logout()),
  ]);
  await expect(page.locator('[data-cy="Header-sign-in-button"]')).toBeVisible({ timeout: 30_000 });
  await inventoryReady();
  const inventory = await store('inventory');
  expect(inventory).toMatchObject({ scope: 'public', context: null, catalogRefs: null });

  pushed.length = 0;
  current = 'b';
  await page.evaluate((signedIn) => {
    localStorage.setItem('om_has_session', '1');
    document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('auth').user = signedIn;
  }, user('b'));
  await expect(page.locator('[data-cy="Header-account-menu-button"]')).toContainText('user b', { timeout: 30_000 });
  await expect.poll(unitSystem, { message: 'B\'s own setting, from the server' }).toBe('si');
  // Sections the server does not have are seeded from this browser; the one it has is B's and stays so.
  await expect.poll(() => pushed.map((each) => each.section).sort()).toEqual(['magneticBuilder', 'models', 'simulationModels']);
});
