/**
 * The wizard's Windings table shows only true statistics of each winding's current (ABT #3501).
 *
 * A Qarlos run showed "Average current" above the RMS current on every winding of a forward converter: the row was
 * the envelope's current_offset, the waveform's offset parameter (its ramp's midpoint), not its mean. At 36 V the
 * primary read 1.965 A "average" against 1.942 A RMS; the mean of the waveform is 1.298 A.
 *
 * KHDIAG-AVG-1: no row may show a waveform parameter as a current statistic: no average above the RMS in any column,
 * and (until Kirchhoff sends the mean) no 'Average current' row at all.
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
    expect(average, 'no Average current row until the envelope carries the mean (ABT #3501)').toEqual([]);
    average.forEach((values, point) => values.forEach((value, winding) =>
        expect(Math.abs(value), `point ${point}, winding ${winding}: average <= RMS`).toBeLessThanOrEqual(rms[point][winding])));
});
