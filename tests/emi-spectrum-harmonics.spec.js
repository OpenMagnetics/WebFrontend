/**
 * ABT #3848: the EMI verdict of the choke wizards. The harmonics of the DMC's triangular ripple were 4.8 dB low at half
 * duty, its duty cycle never reached the calculation (the wizard passed a prop the view does not have), the CMC's levels
 * were peak values and not RMS, and the Class A limit sloped to 73 dBuV where the standard keeps 79.
 */
import { test, expect } from './_coverage.js';
import { openWizard } from './utils/index.js';
import { cisprLimitDbuV, computeDmcEmiSpectrum, computeEmiSpectrum } from '../src/composables/useCmcEmiSpectrum.js';

/** RMS of harmonic n of one period of `wave(t)`, t from 0 to 1, by numerical integration. */
function harmonicRms(wave, n, points = 200000) {
  let re = 0, im = 0;
  for (let i = 0; i < points; i++) {
    const t = (i + 0.5) / points;
    re += wave(t) * Math.cos(2 * Math.PI * n * t);
    im += wave(t) * Math.sin(2 * Math.PI * n * t);
  }
  return Math.SQRT2 * Math.hypot(re, im) / points;
}
const dbuV = (volts) => 20 * Math.log10(volts / 1e-6);
const triangle = (pp, d) => (t) => t < d ? pp * (t / d - 0.5) : pp * (0.5 - (t - d) / (1 - d));

test('EMI-1: the DMC margin is that of the worst harmonic of the triangle', () => {
  const [f, L, C, Z, pp] = [100e3, 100e-6, 1e-6, 50, 0.3];
  for (const d of [0.5, 0.3, 0.1]) {
    let worst = Infinity;
    for (let n = 2; n <= 30; n++) {
      const w = 2 * Math.PI * n * f;
      const level = dbuV(Math.max(harmonicRms(triangle(pp, d), n), 1e-15) * Z / Math.hypot(1 - w * w * L * C, w * L / Z));
      worst = Math.min(worst, cisprLimitDbuV('CISPR 32 Class B', n * f) - level);
    }
    const spectrum = computeDmcEmiSpectrum({ switchingFrequency: f, ripplePeakToPeak: pp, dutyCycle: d, inductance: L, capacitance: C, lineImpedance: Z });
    expect(spectrum.worstMarginDb, `duty ${d}`).toBeCloseTo(worst, 1);
    expect(spectrum.passing).toBe(worst >= 0);
  }
});

test('EMI-2: the CMC margin is that of the worst harmonic of the trapezoid, in RMS', () => {
  const [f, V, Cp, slope, L] = [200e3, 325, 100, 5, 1e-3];
  const rise = V / (slope * 1e9) * f;
  const trapezoid = (t) => t < rise ? V * t / rise : t < 0.5 ? V : t < 0.5 + rise ? V * (1 - (t - 0.5) / rise) : 0;
  let worst = Infinity;
  for (let n = 1; n <= 60; n++) {
    const w = 2 * Math.PI * n * f;
    const level = dbuV(Math.max(harmonicRms(trapezoid, n), 1e-15) * w * Cp * 1e-12 * 25 / Math.hypot(1, w * L / 25));
    worst = Math.min(worst, cisprLimitDbuV('CISPR 32 Class B', n * f) - level);
  }
  const spectrum = computeEmiSpectrum({ switchingFrequency: f, voltageSwing: V, parasiticCap_pF: Cp, dvdt_V_ns: slope, inductance: L });
  expect(spectrum.worstMarginDb).toBeCloseTo(worst, 1);
});

test('EMI-3: the limits are those of the standards, the lower one at a boundary', () => {
  for (const standard of ['CISPR 32 Class A', 'FCC Part 15 Class A']) {
    expect([150e3, 300e3, 499e3, 500e3, 30e6].map((f) => cisprLimitDbuV(standard, f))).toEqual([79, 79, 79, 73, 73]);
  }
  expect(cisprLimitDbuV('CISPR 32 Class B', 5e6)).toBe(56);
  expect(cisprLimitDbuV('CISPR 32 Class B', 5.1e6)).toBe(60);
  expect(() => cisprLimitDbuV('CISPR 99', 1e6)).toThrow(/CISPR 99/);
});

test('EMI-4: the DMC wizard uses the duty cycle that is typed', async ({ page }) => {
  test.setTimeout(120_000);
  await openWizard(page, 'Dmc-link');
  const view = page.locator('.emi-spectrum-view');
  await expect(view).toBeVisible({ timeout: 60_000 });
  const shown = () => page.evaluate(() => {
    const { dutyRatio, spectrum } = window.__omFindComponent('EmiSpectrumView');
    return { dutyRatio, margin: spectrum.worstMarginDb };
  });
  const half = await shown();
  expect(half.dutyRatio).toBe(0.5);
  const input = page.locator('[data-cy$="DmcWizard-DutyCycleEmi-number-input"] input').first();
  await input.click();
  await input.press('Control+a');
  await input.pressSequentially('0.2');
  await input.press('Enter');
  await expect.poll(async () => (await shown()).dutyRatio).toBe(0.2);
  expect(Math.abs((await shown()).margin - half.margin)).toBeGreaterThan(0.5);
  await expect(view).toContainText('rising for 20 % of the period');
});
