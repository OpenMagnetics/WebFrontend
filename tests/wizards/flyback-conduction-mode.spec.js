/**
 * tests/wizards/flyback-conduction-mode.spec.js
 *
 * The Flyback wizard's conduction modes (ABT #3881) and the optional minimum switching frequency of the two modes
 * whose frequency follows the input voltage (ABT #3882). One transformer is run at every input voltage of the
 * default 120-375 V range; the chosen mode must hold at each of them, calculated and simulated.
 */
import { test, expect } from '../_coverage.js';
import { openWizard, runAnalytical, runSimulated, analyticalBtn } from '../utils/index.js';
import { pickOption } from '../utils/builder-helpers.js';

const CY = (name) => `[data-cy="FlybackWizard-${name}"]`;

const chooseMode = (page, label) => pickOption(page, 'FlybackWizard-ConductionMode', label);

/** Per input voltage of the last run: frequency [Hz] and the primary current's lowest and highest value [A]. */
const lastRun = (page) => page.evaluate(() => {
  const wizard = window.__omFindComponent('FlybackWizard');
  return {
    source: wizard.waveformSource,
    error: wizard.waveformError || wizard.errorMessage || '',
    inductance: wizard.designRequirements.magnetizingInductance.nominal,
    points: wizard.simulatedOperatingPoints.map((point) => {
      const primary = point.excitationsPerWinding[0];
      const data = primary.current.waveform.data;
      return { frequency: primary.frequency, lowest: Math.min(...data), peak: Math.max(...data) };
    }),
  };
});

const setTo = (page, patch) => page.evaluate((values) => {
  Object.assign(window.__omFindComponent('FlybackWizard').localData, values);
}, patch);

test.describe('Flyback conduction modes @scenario', () => {
  test.describe.configure({ timeout: 300_000 });

  test('the default stays continuous, at one frequency', async ({ page }) => {
    await openWizard(page, 'Flyback-link');
    await expect(page.locator(CY('ConductionMode-select'))).toContainText('Continuous (CCM)');
    await expect(page.locator(CY('MinimumSwitchingFrequency-container'))).toHaveCount(0);
    await runAnalytical(page, 120_000);
    const run = await lastRun(page);
    expect(run.error).toBe('');
    for (const point of run.points) expect(point.frequency).toBeCloseTo(100e3, 0);
    expect(Math.max(...run.points.map((point) => point.lowest))).toBeGreaterThanOrEqual(0);
    await expect(page.locator(CY('LowestSolvedFrequency-container'))).toHaveCount(0);
  });

  for (const { label, variable } of [
    { label: 'Discontinuous (DCM)', variable: false },
    { label: 'Boundary (BCM)', variable: true },
    { label: 'Quasi-Resonant (QRM)', variable: true },
  ]) {
    test(`${label}: the mode holds at every input voltage, calculated and simulated`, async ({ page }) => {
      await openWizard(page, 'Flyback-link');
      await chooseMode(page, label);
      await runAnalytical(page, 120_000);
      const calculated = await lastRun(page);
      expect(calculated.error).toBe('');
      expect(calculated.points).toHaveLength(2);
      const [low, high] = [...calculated.points].sort((a, b) => a.frequency - b.frequency);
      if (variable) {
        expect(low.frequency).toBeLessThan(100e3);
        expect(high.frequency).toBeGreaterThan(100e3);
        await expect(page.locator(CY('LowestSolvedFrequency-container'))).toBeVisible();
      } else {
        expect(high.frequency).toBeCloseTo(100e3, 0);
      }

      await runSimulated(page, { timeoutMs: 240_000 });
      const simulated = await lastRun(page);
      expect(simulated.error).toBe('');
      expect(simulated.source).toBe('simulation');
      // Leaving the mode shows as a current that no longer returns to zero, and builds up: before the engine kept
      // the mode, the boundary design peaked at almost four times the calculated current at 120 V. In the mode the
      // peak goes with 1/L, so the peak may be off by what the transformer's 10 % inductance tolerance allows anyway.
      simulated.points.forEach((point, index) => {
        const start = calculated.points[index];
        expect(point.frequency / start.frequency).toBeCloseTo(1, 3);
        expect(Math.abs(point.peak - start.peak), `peak at point ${index}`).toBeLessThan(0.1 * start.peak);
      });
    });
  }

  test('the minimum frequency is kept at the lowest input voltage; it is optional', async ({ page }) => {
    await openWizard(page, 'Flyback-link');
    await chooseMode(page, 'Boundary (BCM)');
    await runAnalytical(page, 120_000);
    const free = await lastRun(page);
    expect(Math.min(...free.points.map((point) => point.frequency))).toBeLessThan(80e3);

    await setTo(page, { minimumSwitchingFrequency: 80e3 });
    await runAnalytical(page, 120_000);
    const held = await lastRun(page);
    expect(held.error).toBe('');
    expect(Math.min(...held.points.map((point) => point.frequency)) / 80e3).toBeCloseTo(1, 4);
    expect(held.inductance).toBeLessThan(free.inductance);

    // The limit belongs to the two modes that have one: it is not sent, and not shown, in the others.
    await chooseMode(page, 'Discontinuous (DCM)');
    await expect(page.locator(CY('MinimumSwitchingFrequency-container'))).toHaveCount(0);
    await runAnalytical(page, 120_000);
    expect((await lastRun(page)).error).toBe('');
  });

  test('"I know the design I want": the inductance sets the frequency, and the duty is not a choice', async ({ page }) => {
    await openWizard(page, 'Flyback-link');
    await setTo(page, { designLevel: 'I know the design I want', dutyCycle: { minimum: 0.4, nominal: null, maximum: 0.2 } });
    await expect(page.locator(CY('DutyCycle-title'))).toBeVisible();
    await expect(page.locator(CY('SwitchingFrequency-container'))).toBeVisible();
    await chooseMode(page, 'Boundary (BCM)');
    await expect(page.locator(CY('DutyCycle-title'))).toHaveCount(0);
    await expect(page.locator(CY('SwitchingFrequency-container'))).toHaveCount(0);

    await runAnalytical(page, 120_000);
    const run = await lastRun(page);
    expect(run.error).toBe('');
    await setTo(page, { inductance: 100e-6 });   // half the default: twice the frequency
    await runAnalytical(page, 120_000);
    const half = await lastRun(page);
    half.points.forEach((point, index) => expect(point.frequency / run.points[index].frequency).toBeCloseTo(2, 4));
  });

  test('an inductance too large for the discontinuous mode is refused with its limit', async ({ page }) => {
    await openWizard(page, 'Flyback-link');
    await setTo(page, { designLevel: 'I know the design I want', inductance: 5e-3 });
    await chooseMode(page, 'Discontinuous (DCM)');
    await analyticalBtn(page).click();
    await expect.poll(async () => page.evaluate(() => {
      const wizard = window.__omFindComponent('FlybackWizard');
      return wizard.waveformError || wizard.errorMessage || '';
    }), { timeout: 60_000 }).toMatch(/discontinuous conduction/i);
  });
});
