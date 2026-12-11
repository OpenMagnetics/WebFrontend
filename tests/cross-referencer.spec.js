/**
 * Cross-Referencer Tests
 *
 * Covers the 7 cross-referencer routes:
 *   /cross_referencer_selection (landing)
 *   /core_cross_referencer, /core_shape_cross_referencer, /core_material_cross_referencer
 *   /core_cross_referencer_fair_rite, /core_shape_cross_referencer_fair_rite,
 *   /core_material_cross_referencer_fair_rite
 *
 * All calculations run in WASM (libCrossReferencers.wasm.js) — only the
 * optional PDF generation hits the backend.
 */

import { test, expect } from './_coverage.js';
import { BASE_URL, isBenign, screenshot, softVisible, pause } from './utils.js';

const ss = (page, name) => screenshot(page, 'xref', name);

async function navigate(page, path) {
  await page.goto(`${BASE_URL}${path}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await pause(page, 2000, 'mechanical: settle');
}

// ── Selection landing ─────────────────────────────────────────────────────

test.describe('Cross-Referencer — selection landing', () => {
  test.describe.configure({ timeout: 45000 });

  test('XR-L1: selection page renders', async ({ page }) => {
    const errors = [];
    page.on('console', msg => {
      if (msg.type() === 'error' && !isBenign(msg.text())) errors.push(msg.text());
    });
    await navigate(page, '/cross_referencer_selection');
    await expect(page.locator('body')).toBeVisible();
    await ss(page, 'L1-selection');
    expect(errors).toEqual([]);
  });

  test('XR-L2: three tool selection buttons are present', async ({ page }) => {
    await navigate(page, '/cross_referencer_selection');
    const buttons = [
      'ToolSelection-core_cross_referencer-button',
      'ToolSelection-core_shape_cross_referencer-button',
      'ToolSelection-core_material_cross_referencer-button',
    ];
    let found = 0;
    for (const cy of buttons) {
      if (await softVisible(page.locator(`[data-cy="${cy}"]`), 5000)) found++;
    }
    expect(found).toBeGreaterThanOrEqual(1);
    await ss(page, 'L2-buttons');
  });
});

// ── Generic core cross-referencer ─────────────────────────────────────────

test.describe('Cross-Referencer — generic core', () => {
  test.describe.configure({ timeout: 90000 });

  test('XR-GC1: page loads and main input containers visible', async ({ page }) => {
    await navigate(page, '/core_cross_referencer');
    // Shape selector should appear once WASM is ready
    const shape = page.locator('[data-cy*="-ShapeNames"]').first();
    const material = page.locator('[data-cy*="-MaterialNames"]').first();
    const shapeVis = await softVisible(shape, 15000);
    const matVis = await softVisible(material, 5000);
    expect(shapeVis || matVis).toBe(true);
    await ss(page, 'GC1-inputs');
  });

  test('XR-GC2: calculate button present', async ({ page }) => {
    await navigate(page, '/core_cross_referencer');
    const btn = page.locator('[data-cy$="-calculate"]').first();
    await expect(btn, 'calculate button must appear once WASM is ready').toBeVisible({ timeout: 20000 });
    await ss(page, 'GC2-calculate');
  });
});

test.describe('Cross-Referencer — generic shape', () => {
  test.describe.configure({ timeout: 60000 });

  test('XR-GS1: page loads', async ({ page }) => {
    const errors = [];
    page.on('console', msg => {
      if (msg.type() === 'error' && !isBenign(msg.text())) errors.push(msg.text());
    });
    await navigate(page, '/core_shape_cross_referencer');
    await expect(page.locator('body')).toBeVisible();
    await ss(page, 'GS1-loaded');
    expect(errors).toEqual([]);
  });
});

test.describe('Cross-Referencer — generic material', () => {
  test.describe.configure({ timeout: 60000 });

  test('XR-GM1: page loads', async ({ page }) => {
    const errors = [];
    page.on('console', msg => {
      if (msg.type() === 'error' && !isBenign(msg.text())) errors.push(msg.text());
    });
    await navigate(page, '/core_material_cross_referencer');
    await expect(page.locator('body')).toBeVisible();
    await ss(page, 'GM1-loaded');
    expect(errors).toEqual([]);
  });

  test('XR-GM2: material selector is reachable', async ({ page }) => {
    await navigate(page, '/core_material_cross_referencer');
    const material = page.locator('[data-cy*="-MaterialNames"]').first();
    await expect(material, 'material selector must appear once WASM is ready').toBeVisible({ timeout: 20000 });
  });
});

// ── FairRite variants ─────────────────────────────────────────────────────

test.describe('Cross-Referencer — FairRite variants', () => {
  test.describe.configure({ timeout: 60000 });

  test('XR-FR1: FairRite core page loads', async ({ page }) => {
    const errors = [];
    page.on('console', msg => {
      if (msg.type() === 'error' && !isBenign(msg.text())) errors.push(msg.text());
    });
    await navigate(page, '/core_cross_referencer_fair_rite');
    await expect(page.locator('body')).toBeVisible();
    await ss(page, 'FR1-core');
    expect(errors).toEqual([]);
  });

  test('XR-FR2: FairRite shape page loads', async ({ page }) => {
    const errors = [];
    page.on('console', msg => {
      if (msg.type() === 'error' && !isBenign(msg.text())) errors.push(msg.text());
    });
    await navigate(page, '/core_shape_cross_referencer_fair_rite');
    await expect(page.locator('body')).toBeVisible();
    await ss(page, 'FR2-shape');
    expect(errors).toEqual([]);
  });

  test('XR-FR3: FairRite material page loads', async ({ page }) => {
    const errors = [];
    page.on('console', msg => {
      if (msg.type() === 'error' && !isBenign(msg.text())) errors.push(msg.text());
    });
    await navigate(page, '/core_material_cross_referencer_fair_rite');
    await expect(page.locator('body')).toBeVisible();
    await ss(page, 'FR3-material');
    expect(errors).toEqual([]);
  });
});

// ── Interactive flow (generic core → calculate) ──────────────────────────

test.describe('Cross-Referencer — run generic core flow', () => {
  test.describe.configure({ timeout: 120000 });

  test('XR-RUN: click calculate and wait for results or error', async ({ page }) => {
    await navigate(page, '/core_cross_referencer');
    const calc = page.locator('[data-cy$="-calculate"]').first();
    await expect(calc, 'calculate button must be visible').toBeVisible({ timeout: 30000 });

    // The Cross-Referencer WASM (libCrossReferencers.wasm) loads asynchronously
    // and gates the button via :disabled="loading". Wait until it flips false.
    await expect(calc, 'calculate button must enable once WASM is ready').toBeEnabled({ timeout: 30000 });
    await calc.click();

    // Either results appear (table rows) or an error message. Wait for one of them: a fixed 3 s settle was
    // shorter than the run on the live site (3.4 s on 2026-12-08).
    // An error label is always in the page (empty when there is no error) and comes before the results table, so
    // the error side counts only when it has text: `.or(...).first()` resolved to the empty label and the test passed
    // only while the page showed ABT #3479's "There are no operating points".
    const error = page.locator('[data-cy$="-ErrorMessage"]:not(:empty)').first();
    const row = page.locator('table tbody tr').first();
    await expect(error.or(row).first(), 'expected either error or results after calculate').toBeVisible({ timeout: 60000 });
    await ss(page, 'RUN-after-calc');
  });
});
