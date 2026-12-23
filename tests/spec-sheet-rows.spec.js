/**
 * The spec sheet's rows (design-flow review 2026-12-22, ABT #3920), run in node, no browser and no engine.
 */
import { test, expect } from '@playwright/test';
import { findingRows, conditionRows, engineCheckRows, marginToLimit, EngineCheck, Verdict } from '../MagneticBuilder/src/components/MagneticBuilder/layouts/specSheet.js';

const twoPoints = { inputs: { operatingPoints: [{ name: 'Low line' }, { name: 'High line' }] } };
const finding = (code, operatingPointIndex, message = `${code} at ${operatingPointIndex}`) => ({ code, operatingPointIndex, message });
const output = (peak, temperature) => ({ coreLosses: { magneticFluxDensity: { processed: { peak } } }, temperature: { maximumTemperature: temperature } });
const simulated = { ...twoPoints, outputs: [output(0.2, 60), output(-0.31, 75)] };

test('SHEET-ROWS-1 a core saturating at two points is one failing row with both points, and its results outside the model are not said again', () => {
    const rows = conditionRows(findingRows([
        finding('CORE_SATURATES', 0), finding('OUTSIDE_MODEL_VALIDITY', 0), finding('CORE_SATURATES', 1), finding('OUTSIDE_MODEL_VALIDITY', 1),
    ], twoPoints));
    expect(rows).toHaveLength(1);
    expect(rows[0].verdict).toBe(Verdict.Fail);
    expect(rows[0].statements.map((s) => s.operatingPointName)).toEqual(['Low line', 'High line']);
});

test('SHEET-ROWS-2 a result outside the model at a point that does not saturate keeps its own row', () => {
    const rows = conditionRows(findingRows([finding('CORE_SATURATES', 0), finding('OUTSIDE_MODEL_VALIDITY', 1)], twoPoints));
    expect(rows.map((r) => r.code)).toEqual(['CORE_SATURATES', 'OUTSIDE_MODEL_VALIDITY']);
});

test('SHEET-ROWS-3 flux density, fit and temperature are listed when MKF finds nothing, with the worst operating point', () => {
    const rows = Object.fromEntries(engineCheckRows(simulated, []).map((r) => [r.key, r]));
    expect(rows[EngineCheck.Saturation]).toMatchObject({ verdict: Verdict.Pass, value: 0.31 });
    expect(rows[EngineCheck.Temperature]).toMatchObject({ verdict: Verdict.Pass, value: 75 });
    expect(rows[EngineCheck.Fit].verdict).toBe(Verdict.Pass);
});

test('SHEET-ROWS-4 no answer from MKF is not a pass, and neither is a point without the number', () => {
    expect(engineCheckRows(simulated, null).map((r) => r.verdict)).toEqual([Verdict.None, Verdict.None, Verdict.None]);
    const rows = Object.fromEntries(engineCheckRows({ ...twoPoints, outputs: [output(0.2, 60), {}] }, []).map((r) => [r.key, r]));
    expect(rows[EngineCheck.Saturation]).toMatchObject({ verdict: Verdict.None, value: null });
    expect(rows[EngineCheck.Temperature]).toMatchObject({ verdict: Verdict.None, value: null });
});

test('SHEET-ROWS-5 a check that found something, or could not be made, is not also listed as passed', () => {
    const keys = (code) => engineCheckRows(simulated, [finding(code, 0)]).map((r) => r.key);
    expect(keys('CORE_SATURATES')).not.toContain(EngineCheck.Saturation);
    expect(keys('TURNS_OUTSIDE_WINDOW')).not.toContain(EngineCheck.Fit);
    expect(keys('TURN_OUTLINES_NOT_EVALUABLE')).not.toContain(EngineCheck.Fit);
    expect(keys('WINDING_TEMPERATURE_LIMIT_NOT_STATED')).not.toContain(EngineCheck.Temperature);
});

test('SHEET-ROWS-6 the margin is to the nearest limit, negative past it, and absent without limits', () => {
    expect(marginToLimit({ minimum: 100, maximum: 200 }, 110)).toMatchObject({ side: 'minimum' });
    expect(marginToLimit({ minimum: 100, maximum: 200 }, 110).share).toBeCloseTo(0.1);
    expect(marginToLimit({ maximum: 200 }, 220).share).toBeCloseTo(-0.1);
    expect(marginToLimit({ nominal: 5 }, 5)).toBeNull();
});

test('SHEET-ROWS-7 turns pushed into the core by the turns under them fail, and the fit is not also listed as passed', () => {
    const rows = findingRows([finding('TURN_RIDE_MEETS_CORE', null)], twoPoints);
    expect(rows).toHaveLength(1);
    expect(rows[0].verdict).toBe(Verdict.Fail);
    expect(rows[0].title).toBe('Turns pushed into the core');
    expect(engineCheckRows(simulated, [finding('TURN_RIDE_MEETS_CORE', null)]).map((r) => r.key)).not.toContain(EngineCheck.Fit);
});
