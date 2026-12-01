/**
 * Single-Switch Forward, "I know the design I want": a typed Np/Ns whose duty the 1:1 demagnetizing winding cannot
 * reset (D > Np/Nd / (1 + Np/Nd) = 0.5) is refused by Kirchhoff with the coded error FORWARD_DUTY_ABOVE_RESET_LIMIT.
 * The wizard must show the engine's message as text (never the raw error envelope) and, from the code and its
 * numbers, offer the largest Np/Ns that resets; applying it gives a design that runs.
 */
import { test, expect } from './_coverage.js';
import { openWizard, runAnalytical } from './utils.js';
import { switchToIKnowMode } from './utils/forms.js';
import { pause } from './utils/wait.js';

// Np/Ns 2 at the default 36 V minimum input: D = 2 x 12.7 V / 36 V = 0.71, above the 0.5 reset limit.
const INFEASIBLE_RATIO = 2;

test('FWD-RESET-1: a typed Np/Ns above the reset limit is refused in words, with the largest workable Np/Ns offered', async ({ page }) => {
  test.setTimeout(240000);
  await openWizard(page, 'SingleSwitchForward-link');
  await switchToIKnowMode(page);
  const ratio = page.locator('[data-cy$="-OutputsParameters turnsRatio-number-input"] input').first();
  await expect(ratio).toBeVisible({ timeout: 30000 });
  await ratio.click({ clickCount: 3 });
  await ratio.fill(String(INFEASIBLE_RATIO));
  await ratio.press('Tab');
  await expect(ratio).toHaveValue(String(INFEASIBLE_RATIO));
  await pause(page, 1000, 'mechanical: settle');
  await runAnalytical(page);

  const error = page.locator('.error-text').first();
  await expect(error).toBeVisible({ timeout: 60000 });
  const errorText = await error.textContent();
  expect(errorText, 'the engine message is shown as text, not as its JSON envelope').not.toContain('{"error"');
  expect(errorText).not.toContain('codeNumber');

  const offer = page.locator('[data-cy$="-ResetLimitOffer"]');
  await expect(offer).toBeVisible({ timeout: 30000 });
  const apply = page.locator('[data-cy$="-ResetLimitOffer-apply"]');
  const offered = Number((await apply.textContent()).match(/([0-9.]+)\s*$/)[1]);
  expect(offered, 'the offered Np/Ns is below the refused one').toBeLessThan(INFEASIBLE_RATIO);
  expect(offered).toBeGreaterThan(0);
  await apply.click();
  await expect(ratio).toHaveValue(String(offered));
  await expect(offer).toBeHidden();

  await runAnalytical(page);
  await expect(page.locator('.error-text')).toHaveCount(0);
  const waveformError = await page.evaluate(() => window.__omFindComponent('ForwardWizard').waveformError);
  expect(waveformError, 'error after applying the offered Np/Ns').toBe('');
});
