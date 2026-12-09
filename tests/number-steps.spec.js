/**
 * The +/- buttons of number fields step by the value's size on the web (Hotjar 2026-12-09: users clicked them 10 to
 * 16 times in a row, PrimeVue's step was 1 whatever the value, so 100 kHz became 101 kHz). The rule lives in
 * WebSharedComponents/assets/js/numberSteps.js; WebFrontend switches it on (main.js), embedding apps keep step 1.
 *
 * STEP-1: the rule: the second significant digit, never below the last shown decimal, whole numbers at least 1.
 * STEP-2: on a wizard, + on a 100 kHz switching frequency gives 110 kHz, and - takes it back.
 */
import { test, expect } from './_coverage.js';
import { openWizard } from './utils/index.js';
import { adaptiveNumberStep } from '../WebSharedComponents/assets/js/numberSteps.js';

test('STEP-1: the step moves the second significant digit', () => {
    expect(adaptiveNumberStep(100, 6)).toBe(10);
    expect(adaptiveNumberStep(25, 6)).toBe(1);
    expect(adaptiveNumberStep(0.857, 6)).toBe(0.01);
    expect(adaptiveNumberStep(250, 0)).toBe(10);
    expect(adaptiveNumberStep(-48, 6)).toBe(1);
    // Never below the last decimal the field shows; a whole-number field steps by 1 at least.
    expect(adaptiveNumberStep(5, 0)).toBe(1);
    expect(adaptiveNumberStep(0.857, 1)).toBe(0.1);
    // Nothing to scale from: the step of 1.
    expect(adaptiveNumberStep(0, 6)).toBe(1);
    expect(adaptiveNumberStep(null, 6)).toBe(1);
    expect(() => adaptiveNumberStep(10, undefined)).toThrow(/numberDecimals/);
});

test('STEP-2: + on a 100 kHz switching frequency gives 110 kHz, - takes it back', async ({ page }) => {
    await openWizard(page, 'Buck-link');
    // The test id is on PrimeVue's wrapper, which holds the <input> and its +/- buttons.
    const field = page.locator('[data-cy="BuckWizard-switchingFrequency-number-input"]');
    const input = field.locator('input');
    await expect(input).toHaveValue('100');
    await field.locator('.p-inputnumber-increment-button').click();
    await expect(input).toHaveValue('110');
    await expect.poll(() => page.evaluate(() => window.__omFindComponent('BuckBoostWizard').localData.switchingFrequency)).toBe(110000);
    await field.locator('.p-inputnumber-decrement-button').click();
    await expect(input).toHaveValue('100');
});
