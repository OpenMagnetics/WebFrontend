/**
 * The SPICE netlist modal printed its netlist in var(--p-light), the theme's dark surface colour (#2a2a2a), on the modal's
 * dark background: the netlist was readable only when selected (reported 2026-12-01 on the LLC wizard). The text now uses
 * the theme's text colour. This checks the contrast of the netlist's text against the modal behind it (WCAG ratio >= 4.5,
 * the level for body text).
 */
import { test, expect } from './_coverage.js';
import { openWizard, runAnalytical } from './utils.js';

test('SPICE-READ-1: the SPICE netlist is readable on the modal background', async ({ page }) => {
  test.setTimeout(180000);
  await openWizard(page, 'Flyback-link');
  await runAnalytical(page);
  const spiceButton = page.locator('button.sim-btn.spice').first();
  await expect(spiceButton).toBeEnabled({ timeout: 60000 });
  await spiceButton.click();
  const code = page.locator('.modal.show pre code').first();
  await expect(code).toBeVisible({ timeout: 60000 });
  await expect(code).not.toHaveText('', { timeout: 60000 });

  const colours = await code.evaluate((element) => {
    const parse = (value) => {
      const match = value.match(/rgba?\(([^)]+)\)/);
      if (!match) throw new Error(`unparsed colour ${value}`);
      const [r, g, b, a = 1] = match[1].split(',').map((part) => Number(part.trim()));
      return { r, g, b, a };
    };
    // The modal's own opaque background: the first ancestor whose background is not transparent.
    let node = element.closest('.modal-content');
    let background = parse(getComputedStyle(node).backgroundColor);
    while (background.a === 0 && node.parentElement) {
      node = node.parentElement;
      background = parse(getComputedStyle(node).backgroundColor);
    }
    // The pre's translucent backdrop composited over it.
    const backdrop = parse(getComputedStyle(element.closest('pre')).backgroundColor);
    const mix = (channel) => backdrop[channel] * backdrop.a + background[channel] * (1 - backdrop.a);
    return { text: parse(getComputedStyle(element).color), behind: { r: mix('r'), g: mix('g'), b: mix('b') } };
  });
  const luminance = ({ r, g, b }) => {
    const linear = (value) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  };
  const [lighter, darker] = [luminance(colours.text), luminance(colours.behind)].sort((a, b) => b - a);
  const contrast = (lighter + 0.05) / (darker + 0.05);
  expect(contrast, `netlist text ${JSON.stringify(colours.text)} on ${JSON.stringify(colours.behind)}`).toBeGreaterThanOrEqual(4.5);
});
