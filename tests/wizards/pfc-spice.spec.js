/**
 * ABT #3853: the PFC wizard's SPICE button produced the netlist of a DC-DC boost. The PFC's own has the mains (a sine
 * source) and the line rectifier.
 */
import { test, expect } from '../_coverage.js';
import { openWizard, runAnalytical } from '../utils/index.js';
import { getWizard } from '../utils/catalog.js';

test('PFC-SPICE-1: the netlist is a PFC fed from the mains', async ({ page }) => {
  test.setTimeout(180_000);
  await openWizard(page, getWizard('pfc').linkCy);
  await runAnalytical(page);
  const button = page.locator('.sim-btn.spice').first();
  await expect(button).toBeEnabled({ timeout: 60_000 });
  await button.click();
  const netlist = page.locator('.modal.fade.show pre code').first();
  await expect(netlist).toBeVisible({ timeout: 90_000 });
  const text = await netlist.innerText();
  expect(text, 'a sine source at the line frequency').toMatch(/^V\S*\s+\S+\s+\S+.*SIN\s*\(\s*\S+\s+\S+\s+(50|60)(\.0+)?\b/im);
});
