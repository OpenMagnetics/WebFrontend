/**
 * Forward wizards, "I know the design I want": the typed Np/Ns must reach the engine (user report 2026-12-01, "the demag
 * circuit is not right in the forward wizard"). The Single-Switch Forward sent [1.0 (demag), ...typed] and the runtime,
 * which itself puts the 1:1 demagnetization winding ahead of the outputs for this topology, kept only the first entry:
 * the secondary got the demag's 1.0, so it was 1:1 with the primary whatever was typed. The netlist shows it through the
 * winding inductances: L_pri / L_sec = (Np/Ns)^2, and the demag winding stays 1:1 (L_demag = L_pri).
 */
import { test, expect } from './_coverage.js';
import { openWizard, runAnalytical } from './utils.js';
import { switchToIKnowMode } from './utils/forms.js';
import { pause } from './utils/wait.js';

// Np/Ns 1.25: D = 1.25 x 12.7 V / 36 V = 0.44 at the minimum input, inside the 1:1 reset limit of 0.5.
const TYPED_RATIO = 1.25;

test('FWD-IKNOW-1: a typed Np/Ns reaches the Single-Switch Forward netlist; the demag winding stays 1:1', async ({ page }) => {
  test.setTimeout(240000);
  await openWizard(page, 'SingleSwitchForward-link');
  await switchToIKnowMode(page);
  const ratio = page.locator('[data-cy$="-OutputsParameters turnsRatio-number-input"] input').first();
  await expect(ratio).toBeVisible({ timeout: 30000 });
  await ratio.click({ clickCount: 3 });
  await ratio.fill(String(TYPED_RATIO));
  await ratio.press('Tab');
  await expect(ratio).toHaveValue(String(TYPED_RATIO));
  await pause(page, 1000, 'mechanical: settle');
  await runAnalytical(page);
  const spiceButton = page.locator('button.sim-btn.spice').first();
  await expect(spiceButton).toBeEnabled({ timeout: 60000 });
  await spiceButton.click();
  const code = page.locator('.modal.show pre code').first();
  await expect(code).toBeVisible({ timeout: 60000 });
  await expect(code).not.toHaveText('', { timeout: 60000 });
  const netlist = await code.textContent();

  const inductance = (name) => {
    const match = netlist.match(new RegExp(`^L${name}\\s+\\S+\\s+\\S+\\s+([-+0-9.eE]+)`, 'm'));
    if (!match) throw new Error(`no L${name} in the netlist:\n${netlist}`);
    return Number(match[1]);
  };
  const primary = inductance('T1_pri');
  const demag = inductance('T1_sec1');
  const secondary = inductance('T1_sec2');
  expect(demag / primary, 'the demagnetization winding is 1:1 with the primary').toBeCloseTo(1, 6);
  expect(Math.sqrt(primary / secondary), 'Np/Ns of the secondary is the typed one').toBeCloseTo(TYPED_RATIO, 3);
});
