/**
 * The spec sheet knows the engine's WINDING_TEMPERATURE_BEYOND_INSULATION_CLASSES finding (ABT #3528),
 * run in node, no browser and no engine. The sheet throws on a code it does not know, so an engine that
 * reports a winding hotter than every insulation class would otherwise leave the bench without its sheet.
 */
import { test, expect } from '@playwright/test';
import { findingRows, groupRows, SheetGroup, Verdict } from '../MagneticBuilder/src/components/MagneticBuilder/layouts/specSheet.js';
import { BenchPart } from '../MagneticBuilder/src/components/MagneticBuilder/layouts/benchStructure.js';

test('FINDING-HOT-1 a winding hotter than every insulation class is a failing row of the windings', () => {
    const mas = { inputs: { operatingPoints: [{ name: 'Nominal' }] } };
    const rows = findingRows([{
        code: 'WINDING_TEMPERATURE_BEYOND_INSULATION_CLASSES', operatingPointIndex: 0,
        message: 'the losses heat the hottest turn of the winding to 463 C',
    }], mas);
    expect(rows).toHaveLength(1);
    expect(rows[0].verdict).toBe(Verdict.Fail);
    expect(rows[0].part).toBe(BenchPart.Windings);
    expect(groupRows(rows).map((g) => g.group)).toEqual([SheetGroup.Fails]);
});
