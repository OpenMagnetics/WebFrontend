/** ABT #3869: Share, on an organisation's inventory, published the user's personal parts. */
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/env.js';

const ORG = { id: '6d1f0c7e-0000-4000-8000-000000003869', slug: 'parts', name: 'Parts Org', my_role: 'admin' };

// the Share button needs something to share
const PART = { id: 'part-1', part_type: 'core', source: 'catalog', name: 'Org Core', catalog_ref: 'Org Core', mas: null, lifecycle: 'approved', stock_qty: null, order_code: null, schema_errors: [] };

test('ORGSHARE-1: Share asks for the inventory on screen, and shows why it was refused', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript((id) => {
    localStorage.setItem('om_has_session', '1');
    localStorage.setItem('orgContext', JSON.stringify({ selectedOrgId: id }));
  }, ORG.id);
  await page.route('**/auth/me', (route) => route.fulfill({ json: { id: 'inventory-user', email: 'inventory@example.com', display_name: 'Inventory', email_verified: true, created_at: '2026-01-01T00:00:00Z' } }));
  await page.route('**/me/settings', (route) => route.fulfill({ json: { settings: {} } }));
  await page.route('**/me/settings/sections/*', (route) => route.fulfill({ json: {} }));
  await page.route('**/inventory/context.json', (route) => route.fulfill({ json: { context: {}, catalogRefs: {} } }));
  await page.route(/\/orgs$/, (route) => route.fulfill({ json: { orgs: [ORG] } }));
  await page.route(/\/inventory(\?.*)?$/, (route) => (route.request().resourceType() === 'document' ? route.continue() : route.fulfill({ json: { parts: [PART] } })));
  const asked = [];
  let refused = false;
  await page.route(/\/inventory\/share(\?.*)?$/, (route) => {
    asked.push(new URL(route.request().url()).searchParams.get('org'));
    return refused
      ? route.fulfill({ status: 403, json: { detail: "This action needs the 'admin' role or higher" } })
      : route.fulfill({ json: { token: 'token-3869' } });
  });
  const links = [];
  page.on('dialog', (dialog) => { links.push(dialog.defaultValue()); return dialog.accept(); });

  await page.goto(`${BASE_URL}/inventory`, { waitUntil: 'domcontentloaded' });
  const share = page.locator('[data-cy="MyInventory-share-button"]');
  await share.click({ timeout: 60_000 });
  await expect.poll(() => links).toEqual([expect.stringContaining('/share/i/token-3869')]);
  refused = true;
  await share.click();
  await expect(page.getByText("This action needs the 'admin' role or higher")).toBeVisible();
  expect(asked).toEqual([ORG.id, ORG.id]);
});
