/**
 * The wizard's Windings table shows only true statistics of each winding's current (ABT #3501).
 *
 * A Qarlos run showed "Average current" above the RMS current on every winding of a forward converter: the row was
 * the envelope's current_offset, the waveform's offset parameter (its ramp's midpoint), not its mean. At 36 V the
 * primary read 1.965 A "average" against 1.942 A RMS; the mean of the waveform is 1.298 A.
 *
 * KHDIAG-AVG-1: the Average current row is the waveform's mean: never above the RMS in any column, and on the
 * secondary (the output inductor's current Io +- dI/2 during the on-time, nothing after) equal to D * Io.
 */
import { test, expect } from '../_coverage.js';
import { openWizard, runAnalytical } from '../utils/index.js';

test('KHDIAG-AVG-1: Single-switch forward: the Windings table shows no average above the RMS current @scenario', async ({ page }) => {
    test.setTimeout(180000);
    await openWizard(page, 'SingleSwitchForward-link');
    await runAnalytical(page, 120000);
    const tables = page.locator('[data-cy$="-KhDiagnostics-windings"]');
    await expect(tables.first()).toBeVisible({ timeout: 60000 });
    const read = (key) => page.locator(`[data-cy$="-KhDiagnostics-winding-${key}"]`).evaluateAll((rows) =>
        rows.map((row) => [...row.querySelectorAll('td')].map((td) => Number(td.textContent.trim())).filter(Number.isFinite)));
    const rms = await read('currentRms');
    expect(rms.length, 'one RMS row per input-voltage point').toBeGreaterThan(0);
    const average = await read('currentAverage');
    expect(average.length, 'an Average current row per input-voltage point').toBe(rms.length);
    // The single-switch forward's windings: primary, demagnetizing winding, secondary. The output current is the
    // wizard's (3 A by default) and the duty cycle the diagnostics' own, per point.
    const { duties, outputCurrent } = await page.evaluate(() => {
        const panel = window.__omFindComponent('KhDiagnosticsPanel');
        const wizard = window.__omFindComponent('ForwardWizard');
        return { duties: panel.points.map((p) => p.d.dutyCycle), outputCurrent: wizard.localData.outputsParameters[0].current };
    });
    average.forEach((values, point) => expect(values[2], `point ${point}: the secondary's mean is D * Io`)
        .toBeCloseTo(duties[point] * outputCurrent, 2));
    average.forEach((values, point) => values.forEach((value, winding) =>
        expect(Math.abs(value), `point ${point}, winding ${winding}: average <= RMS`).toBeLessThanOrEqual(rms[point][winding])));
});
