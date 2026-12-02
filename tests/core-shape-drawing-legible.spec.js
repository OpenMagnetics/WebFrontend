/**
 * Core shape customizer, technical drawing of a PQ core (user report 2026-12-02: "the technical drawing is
 * unreadable, also when zooming in ... only at the PQ cores").
 *
 * MVB++ draws its dimension labels in pixels of the width it is given. The customizer capped each view at
 * 30vh, so a tall drawing (a PQ front view, 5 stacked dimension tiers) was shown at about 45 % of the width
 * it was drawn for and its 12 px labels came out 4-5 px high. The enlarged drawing zoomed with a CSS scale
 * under `will-change: transform`, which makes Chrome and Edge stretch a bitmap of the 100 % drawing, so
 * zooming in only blurred those labels.
 *
 * Guards: the inline labels render at least 10 px high, and the zoom wrapper is not promoted to a
 * fixed-resolution layer.
 */
import { test, expect } from './_coverage.js';
import { pause } from './utils.js';
import { goToBuilderStep, adviseCoreAndWait, pickOption } from './utils/builder-helpers.js';

const MIN_LABEL_PX = 10;

async function smallestLabelPx(container) {
  return container.evaluate((el) => {
    const heights = [...el.querySelectorAll('svg text')].map((t) => t.getBoundingClientRect())
      // Vertical labels are rotated: their glyph height is the box's width.
      .map((r) => Math.min(r.width, r.height));
    return heights.length ? Math.min(...heights) : 0;
  });
}

test('CORE-DRAW-1: a PQ core\'s technical drawing is legible inline and stays sharp when zoomed', async ({ page }) => {
  test.setTimeout(240000);
  await goToBuilderStep(page);
  await adviseCoreAndWait(page);
  await pickOption(page, '-AdvancedCoreInfo-ShapeFamilies', 'PQ');
  await pause(page, 800, 'mechanical: settle');
  await page.locator('[data-cy$="-Core-Customize-button"]').first().click();
  await pause(page, 800, 'mechanical: settle');

  const inline = page.locator('.tech-drawing-clickable .Core2DVisualizer').first();
  await expect(inline.locator('svg').first()).toBeVisible({ timeout: 60000 });
  await expect.poll(() => smallestLabelPx(inline), {
    message: 'every dimension label of the inline drawing is at least 10 px high',
    timeout: 30000,
  }).toBeGreaterThanOrEqual(MIN_LABEL_PX);

  await inline.click();
  const zoomInner = page.locator('.tech-drawing-zoom-inner').first();
  await expect(zoomInner.locator('svg').first()).toBeVisible({ timeout: 60000 });
  expect(await zoomInner.evaluate((el) => getComputedStyle(el).willChange),
    'the zoom wrapper must not be rasterized once and stretched').not.toContain('transform');
});
