/**
 * Catalog + Magnetic Viewer Tests
 *
 * Covers the /catalog table view and the /magnetic_viewer page reached from
 * clicking a catalog row.
 *
 * The common-mode choke catalogue is private (ABT #3492): the page fetches it
 * from the backend route GET /catalog/cmcs, which answers signed-in users only.
 * The _coverage.js fixture answers that route with a local private copy (as a
 * signed-in user would get it), so CAT1-CAT4 and the MV tests see real rows.
 * CAT5/CAT6 override the route to check the signed-out and failed states.
 */

import { test, expect } from './_coverage.js';
import { BASE_URL, screenshot, pause } from './utils.js';

const ss = (page, name) => screenshot(page, 'catalog-viewer', name);

async function goToRoute(page, routePath, { timeout = 45000 } = {}) {
  await page.goto(`${BASE_URL}${routePath}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForFunction(
    () => !window.location.pathname.includes('engine_loader'),
    null,
    { timeout },
  );
  await pause(page, 800, 'mechanical: settle');
}

/** Count real data rows, excluding DataTables' "no data available" placeholder. */
async function realRowCount(page) {
  return page.evaluate(() => {
    const rows = document.querySelectorAll('table tbody tr');
    let real = 0;
    rows.forEach((r) => {
      if (!r.querySelector('.dt-empty')) real++;
    });
    return real;
  });
}

// ── Catalog view ──────────────────────────────────────────────────────────

test.describe('Catalog — table view', () => {
  test.describe.configure({ timeout: 90000 });

  test('CAT1: /catalog loads and renders the table', async ({ page }) => {
    await goToRoute(page, '/catalog');
    await pause(page, 2000, 'mechanical: settle');
    await expect(page.locator('table').first()).toBeVisible({ timeout: 10000 });
    await ss(page, 'CAT1-table');
  });

  test('CAT2: DataTable initialises with at least the empty-state row', async ({ page }) => {
    await goToRoute(page, '/catalog');
    await pause(page, 2500, 'mechanical: settle');
    // DataTable renders a "No data available" row when data is missing; a
    // real data row otherwise. Either proves the component mounted.
    const rowCount = await page.locator('table tbody tr').count();
    expect(rowCount).toBeGreaterThan(0);
  });

  test('CAT3: column headers Reference and Core present', async ({ page }) => {
    await goToRoute(page, '/catalog');
    await pause(page, 2000, 'mechanical: settle');
    // DataTable can wrap/rename thead; search anywhere inside the first table.
    const tableText = await page.locator('table').first().textContent({ timeout: 10000 });
    expect(tableText).toMatch(/Reference/);
    expect(tableText).toMatch(/Core/);
  });

  test('CAT4: clicking first "View" button navigates to /magnetic_viewer', async ({ page }) => {
    await goToRoute(page, '/catalog');
    await pause(page, 2500, 'mechanical: settle');
    const rows = await realRowCount(page);
    expect(rows, 'catalog must have rows — check the _coverage.js mock for /catalog/cmcs').toBeGreaterThan(0);
    const viewBtn = page.locator('table tbody button').filter({ hasText: /^View$/ }).first();
    await viewBtn.waitFor({ timeout: 10000 });
    await viewBtn.click();
    await page.waitForURL('**/magnetic_viewer**', { timeout: 15000 });
    expect(page.url()).toContain('magnetic_viewer');
    await ss(page, 'CAT4-viewer');
  });
});

test.describe('Catalog — private catalogue access states', () => {
  test.describe.configure({ timeout: 90000 });

  test('CAT5: a signed-out visitor (401) sees the sign-in state, not an error or an empty table', async ({ page }) => {
    await page.route('**/catalog/cmcs', (route) => {
      const origin = route.request().headers()['origin'];
      route.fulfill({
        status: 401,
        headers: origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } : {},
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Not authenticated' }),
      });
    });
    await goToRoute(page, '/catalog');
    const signedOut = page.locator('[data-cy="Catalog-signed-out"]');
    await expect(signedOut).toBeVisible({ timeout: 15000 });
    await expect(page.locator('[data-cy="Catalog-sign-in-button"]')).toBeVisible();
    await expect(page.locator('[data-cy="Catalog-error"]')).toHaveCount(0);
    await expect(page.locator('table')).toHaveCount(0);
    await page.locator('[data-cy="Catalog-sign-in-button"]').click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 10000 });
    await ss(page, 'CAT5-signed-out');
  });

  test('CAT6: a failed catalogue fetch shows its error', async ({ page }) => {
    await page.route('**/catalog/cmcs', (route) => {
      const origin = route.request().headers()['origin'];
      route.fulfill({
        status: 500,
        headers: origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } : {},
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'catalogue not configured (test)' }),
      });
    });
    await goToRoute(page, '/catalog');
    const error = page.locator('[data-cy="Catalog-error"]');
    await expect(error).toBeVisible({ timeout: 15000 });
    await expect(error).toContainText('catalogue not configured (test)');
    await expect(page.locator('[data-cy="Catalog-signed-out"]')).toHaveCount(0);
  });
});

// ── Magnetic Viewer ───────────────────────────────────────────────────────

/**
 * Reach the viewer via the catalog. The only UI-surfaced path to
 * /magnetic_viewer is Catalog.vue::viewMagnetic(). The _coverage fixture
 * answers /catalog/cmcs from a private local copy, so rows are always present.
 */
async function reachViewerViaCatalog(page) {
  await goToRoute(page, '/catalog');
  await pause(page, 2500, 'mechanical: settle');
  const rows = await realRowCount(page);
  if (rows === 0) {
    throw new Error('catalog has zero real rows — _coverage.js NDJSON mock missing or broken');
  }
  const viewBtn = page.locator('table tbody button').filter({ hasText: /^View$/ }).first();
  await expect(viewBtn, 'first View button must be visible in catalog row').toBeVisible();
  await viewBtn.click();
  await page.waitForURL('**/magnetic_viewer**', { timeout: 15000 });
  await pause(page, 2500, 'mechanical: settle');
  if (!page.url().includes('magnetic_viewer')) {
    throw new Error(`magnetic_viewer route not reached; url=${page.url()}`);
  }
}

test.describe('Magnetic Viewer — interactive view', () => {
  test.describe.configure({ timeout: 90000 });

  test('MV1: viewer page loads after selecting a catalog entry', async ({ page }) => {
    await reachViewerViaCatalog(page);
    await expect(page.locator('body')).toBeVisible();
    await ss(page, 'MV1-loaded');
  });

  test('MV2: viewer exposes the magnetic panels', async ({ page }) => {
    await reachViewerViaCatalog(page);
    // The viewer subsection renders the read-only MagneticBuilder (GenericTool
    // mounts it for subsection == 'magneticViewer'). The old `.compact-card` /
    // h2 / h3 heuristic died in the Bootstrap -> PrimeVue refactor (headings
    // became styled generics); anchor on the builder's stable data-cy instead.
    const viewerPanel = page.locator('[data-cy$="-Core-Advise-button"]').first();
    await expect(viewerPanel).toBeVisible({ timeout: 10000 });
    await ss(page, 'MV2-summary');
  });

  test('MV3: viewer renders at least one canvas/svg visualization', async ({ page }) => {
    await reachViewerViaCatalog(page);
    await pause(page, 2000, 'mechanical: settle');
    const visuals = await page.locator('canvas, svg').count();
    expect(visuals).toBeGreaterThan(0);
  });

  test('MV4: viewer surfaces a download/export action', async ({ page }) => {
    await reachViewerViaCatalog(page);
    const anyAction = page.locator('button').filter({ hasText: /Download|Export|PDF|Datasheet|STP|STL/i });
    const count = await anyAction.count();
    expect(count).toBeGreaterThan(0);
    await ss(page, 'MV4-actions');
  });

  test('MV5: browser back returns to a valid route', async ({ page }) => {
    await reachViewerViaCatalog(page);
    await page.goBack({ waitUntil: 'domcontentloaded' });
    await pause(page, 1500, 'mechanical: settle');
    expect(page.url()).toMatch(/catalog|\/$/);
  });
});
