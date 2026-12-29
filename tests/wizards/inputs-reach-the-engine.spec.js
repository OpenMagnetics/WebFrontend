/**
 * ABT #3847 (and #2135): many wizard inputs never reached the engine. The hand-over (buildKhConverterSpec) copied the
 * names it knew and dropped the rest without a word, so a typed Vienna boost inductance, a Weinberg turns ratio or a
 * phase shift changed nothing.
 *
 * REACH-1  the hand-over refuses a name it does not read, and a value sent twice that is not the same both times.
 * REACH-2  every wizard, in both design modes, sends only names it reads.
 * REACH-3  what is typed changes the design the real engine gives back.
 */
import { test, expect } from '../_coverage.js';
import { openWizard, runAnalytical, switchToIKnowMode } from '../utils/index.js';
import { buildKhConverterSpec } from '../../WebSharedComponents/assets/js/kirchhoffRuntime.js';

const HELP_ME = 'Help me with the design';
const I_KNOW = 'I know the design I want';

const BASE = {
  inputVoltage: { nominal: 400 },
  switchingFrequency: 100000,
  operatingPoints: [{ outputVoltages: [12], outputCurrents: [10], switchingFrequency: 100000, ambientTemperature: 25 }],
};

test.describe('REACH-1: the hand-over', () => {
  test('refuses names it does not read, on the wizard and on its operating point', () => {
    expect(() => buildKhConverterSpec('buck', BASE)).not.toThrow();
    expect(() => buildKhConverterSpec('buck', { ...BASE, desiredBoostInductance: 1e-3 })).toThrow(/desiredBoostInductance/);
    expect(() => buildKhConverterSpec('buck', { ...BASE, operatingPoints: [{ ...BASE.operatingPoints[0], dutyCycle: 0.4 }] })).toThrow(/operatingPoints\.dutyCycle/);
    // An empty field asks for nothing.
    expect(() => buildKhConverterSpec('buck', { ...BASE, desiredBoostInductance: null })).not.toThrow();
  });

  test('refuses two values for the same thing', () => {
    expect(() => buildKhConverterSpec('buck', { ...BASE, switchingFrequency: 200000 })).toThrow(/switching frequency/);
    expect(() => buildKhConverterSpec('vienna', { ...BASE, outputDcVoltage: 13 })).toThrow(/output voltage/);
  });

  test('gives the engine its units: a phase shift as part of the half period, the power flow as its direction', () => {
    expect(buildKhConverterSpec('psfb', { ...BASE, phaseShift: 90, maximumPhaseShift: 144 }).config).toEqual({ commandedDuty: 0.5, maximumPhaseShift: 0.8 });
    expect(buildKhConverterSpec('cllc', { ...BASE, bidirectional: true, operatingPoints: [{ ...BASE.operatingPoints[0], powerFlow: 'reverse' }] }).config)
      .toEqual({ bidirectional: true, powerFlowDirection: 'reverse' });
    expect(() => buildKhConverterSpec('llc', { ...BASE, integratedResonantInductor: 'yes' })).toThrow(/true or false/);
  });
});

const WIZARDS = [
  ['Ahb', 'ahb'], ['Buck', 'buck', 'BuckBoostWizard'], ['Boost', 'boost', 'BuckBoostWizard'], ['Cllc', 'cllc'], ['Clllc', 'clllc'], ['Cuk', 'cuk'],
  ['Dab', 'dab'], ['Flyback', 'flyback'], ['SingleSwitchForward', 'forward', 'ForwardWizard'], ['TwoSwitchForward', 'two_switch_forward', 'ForwardWizard'],
  ['ActiveClampForward', 'acf', 'ForwardWizard'], ['FourSwitchBuckBoost', 'fsbb'], ['IsolatedBuck', 'isolated_buck', 'IsolatedBuckBoostWizard'],
  ['IsolatedBuckBoost', 'isolated_buck_boost'], ['Llc', 'llc'], ['Pfc', 'pfc'], ['Psfb', 'psfb'], ['Pshb', 'pshb'], ['PushPull', 'push_pull'],
  ['Sepic', 'sepic'], ['Src', 'src'], ['Vienna', 'vienna'], ['Weinberg', 'weinberg'], ['Zeta', 'zeta'],
];

for (const [name, topology, component = `${name}Wizard`] of WIZARDS) {
  test(`REACH-2: ${name} sends only what the hand-over reads`, async ({ page }) => {
    test.setTimeout(120_000);
    await openWizard(page, `${name}-link`);
    const sent = await page.evaluate(([component, modes]) => {
      const wizard = window.__omFindComponent(component);
      return modes.flatMap((mode) => {
        for (const field of ['designMode', 'designLevel']) if (field in wizard.localData) wizard.localData[field] = mode;
        return ['analytical', 'simulation', 'spice'].map((run) => ({ mode, run, params: JSON.parse(JSON.stringify(wizard.buildParams(run))) }));
      });
    }, [component, [HELP_ME, I_KNOW]]);
    expect(sent).toHaveLength(6);
    for (const { mode, run, params } of sent) {
      expect(() => buildKhConverterSpec(topology, params), `${mode}, ${run}`).not.toThrow();
    }
  });
}

/** The design of the real engine with `typed` in the wizard's fields, or its refusal. */
const designWith = (page, component, mode, typed) => page.evaluate(async ([component, mode, typed]) => {
  const wizard = window.__omFindComponent(component);
  wizard.__start ??= JSON.stringify(wizard.localData);
  Object.assign(wizard.localData, JSON.parse(wizard.__start), typed);
  for (const field of ['designMode', 'designLevel']) if (field in wizard.localData) wizard.localData[field] = mode;
  try {
    const { designRequirements, diagnostics } = await wizard.getCalculateFn()(wizard.buildParams('analytical'));
    const parts = [...(diagnostics.computed?.extraInductors ?? []).map(({ name, inductance }) => [name, inductance]),
      ...(diagnostics.capacitors ?? []).map(({ name, capacitance }) => [name, capacitance])];
    return {
      inductance: designRequirements.magnetizingInductance.nominal ?? designRequirements.magnetizingInductance.minimum,
      ratios: (designRequirements.turnsRatios ?? []).map(({ nominal, maximum }) => nominal ?? maximum),
      leakage: designRequirements.leakageInductance?.[0] ?? null,
      parts: Object.fromEntries(parts),
    };
  } catch (error) {
    return { refused: error.message };
  }
}, [component, mode, typed]);

const near = (value, expected, what) => {
  expect(value, what).toBeGreaterThan(expected * 0.999);
  expect(value, what).toBeLessThan(expected * 1.001);
};

test.describe('REACH-3: what is typed is what is designed', () => {
  test.describe.configure({ timeout: 240_000 });

  test('Vienna: the boost inductance, the power factor, and what the engine cannot build', async ({ page }) => {
    await openWizard(page, 'Vienna-link');
    const design = (mode, typed) => designWith(page, 'ViennaWizard', mode, typed);
    near((await design(I_KNOW, { desiredBoostInductance: 2e-3 })).inductance, 2e-3);
    const [unity, lagging] = [await design(HELP_ME, {}), await design(HELP_ME, { powerFactor: 0.8 })];
    expect(lagging.inductance).toBeLessThan(unity.inductance);
    expect((await design(HELP_ME, { viennaVariant: 'viennaII' })).refused).toContain('viennaII');
  });

  test('Weinberg: the turns ratio', async ({ page }) => {
    await openWizard(page, 'Weinberg-link');
    const typed = async (turnsRatio) => (await designWith(page, 'WeinbergWizard', I_KNOW, { turnsRatio })).ratios;
    expect(await typed(0.6)).toContain(0.6);
    expect(await typed(0.7)).toContain(0.7);
  });

  test('DAB: the series inductance, its place in the transformer, the modulation', async ({ page }) => {
    await openWizard(page, 'Dab-link');
    const design = (typed) => designWith(page, 'DabWizard', I_KNOW, typed);
    const start = await design({});
    near((await design({ seriesInductance: 50e-6 })).parts.Lr, 50e-6);
    const inTransformer = await design({ useLeakageInductance: true });
    expect(inTransformer.parts.Lr).toBeUndefined();
    near(inTransformer.leakage.nominal, start.parts.Lr);
    expect((await design({ modulationType: 'EPS' })).parts.Lr).not.toBeCloseTo(start.parts.Lr, 6);
  });

  for (const name of ['Psfb', 'Pshb']) {
    test(`${name}: the phase shift, the series inductance and its place in the transformer`, async ({ page }) => {
      await openWizard(page, `${name}-link`);
      const design = (mode, typed) => designWith(page, `${name}Wizard`, mode, typed);
      const [start, less] = [await design(HELP_ME, {}), await design(HELP_ME, { phaseShift: 90 })];
      expect(less.ratios[0], 'less phase shift needs fewer primary turns').toBeLessThan(start.ratios[0]);
      expect((await design(HELP_ME, { phaseShift: 120, maxPhaseShift: 100 })).refused).toContain('maximumPhaseShift');
      near((await design(I_KNOW, { seriesInductance: 5e-6 })).parts.Lr, 5e-6);
      expect((await design(I_KNOW, { useLeakageInductance: true })).parts.Lr).toBeUndefined();
    });
  }

  test('AHB: the duty cycle, the leakage and the filter parts', async ({ page }) => {
    await openWizard(page, 'Ahb-link');
    const design = (mode, typed) => designWith(page, 'AhbWizard', mode, typed);
    expect((await design(HELP_ME, { dutyCycle: 0.4 })).ratios[0]).not.toBeCloseTo((await design(HELP_ME, {})).ratios[0], 1);
    const typed = await design(I_KNOW, { outputInductance: 50e-6, dcBlockingCapacitance: 1e-6, outputCapacitance: 220e-6, leakageInductance: 2e-6 });
    near(typed.parts.Lout, 50e-6);
    near(typed.parts.Cb, 1e-6);
    near(typed.parts.Cout, 220e-6);
    near(typed.leakage.maximum, 2e-6);
    near((await design(I_KNOW, { leakageInductance: 2e-6, useLeakageInductance: true })).leakage.nominal, 2e-6);
  });

  test('SRC: the magnetizing inductance, and what the engine cannot build', async ({ page }) => {
    await openWizard(page, 'Src-link');
    near((await designWith(page, 'SrcWizard', I_KNOW, { magnetizingInductance: 2e-3 })).inductance, 2e-3);
    expect((await designWith(page, 'SrcWizard', HELP_ME, { useSynchronousRectifier: true })).refused).toContain('useSynchronousRectifier');
  });

  test('SEPIC: one coupled inductor in place of two', async ({ page }) => {
    await openWizard(page, 'Sepic-link');
    expect((await designWith(page, 'SepicWizard', HELP_ME, {})).parts.L2).toBeGreaterThan(0);
    const coupled = await designWith(page, 'SepicWizard', HELP_ME, { coupledInductor: true });
    expect(coupled.parts.L2).toBeUndefined();
    expect(coupled.ratios).toHaveLength(1);
  });

  test('CLLC and LLC: the tank ratios, and resonant inductors in the transformer', async ({ page }) => {
    await openWizard(page, 'Cllc-link');
    const cllc = (typed) => designWith(page, 'CllcWizard', HELP_ME, typed);
    const start = await cllc({});
    near((await cllc({ resonantInductorRatio: 1.2 })).parts.Lr2, 1.2 * start.parts.Lr2);
    expect((await cllc({ integratedResonantInductor1: true })).parts.Lr1).toBeUndefined();
    await openWizard(page, 'Llc-link');
    expect((await designWith(page, 'LlcWizard', HELP_ME, {})).parts.Lr).toBeGreaterThan(0);
    expect((await designWith(page, 'LlcWizard', HELP_ME, { integratedResonantInductor: true })).parts.Lr).toBeUndefined();
  });
});

test('REACH-4: the asymmetric half-bridge shows the duty cycle the engine worked out for a typed turns ratio', async ({ page }) => {
  test.setTimeout(180_000);
  await openWizard(page, 'Ahb-link');
  const typed = page.locator('[data-cy="AhbWizard-DutyCycle-number-input"]');
  const solved = page.locator('[data-cy="AhbWizard-DutyCycleSolved-number-label"]');
  await expect(typed).toBeVisible();
  await expect(solved).toHaveCount(0);
  await switchToIKnowMode(page);
  await expect(typed).toHaveCount(0);
  await runAnalytical(page, 90_000);
  // 8 turns to 1 where the wizard's own design has 11: a lower duty than the 0.3 of the settings
  const engine = await page.evaluate(() => window.__omFindComponent('AhbWizard').ahbDiagnostics.dutyCycle);
  expect(engine).toBeLessThan(0.29);
  expect(Number(await solved.innerText())).toBeCloseTo(engine, 2);
});
