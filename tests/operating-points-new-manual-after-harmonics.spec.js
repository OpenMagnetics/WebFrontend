/**
 * User report 2026-12-04: "when I add a new operating point and want to define it manually, I cannot enter
 * the amplitudes; if I switch to harmonics and back to manual, it lets me".
 *
 * Adding a point while the current one was in the Harmonics view seeded the new point with the harmonics-only
 * default excitation (harmonics, no waveform, no processed data), chosen from the CURRENT point's mode before
 * the new point had a mode of its own. Defined manually, its Waveform dropdowns were empty and the peak-to-peak
 * and offset inputs never appeared; only opening the Harmonics view (which processes the harmonics) filled them.
 *
 * Guards: after a harmonics-view point, a new point defined manually shows a waveform shape and the
 * peak-to-peak input for its current.
 */
import { test, expect } from './_coverage.js';
import { BASE_URL, withPinia } from './utils/index.js';

test('OP-NEW-MANUAL-1: a point added after a Harmonics-view point can be defined manually', async ({ page }) => {
    test.setTimeout(180000);
    await page.goto(`${BASE_URL}/magnetic_tool`, { waitUntil: 'domcontentloaded' });
    await page.waitForURL('**/magnetic_tool', { timeout: 120000 });
    await page.click('button:has-text("Continue")');
    await page.click('text=I will define it manually');
    await page.click('text=Switch to Harmonics view');
    await expect(page.locator('text=Switch to Waveform view').first()).toBeVisible({ timeout: 20000 });

    await page.click('button:has-text("Add New OP")');
    await expect(page.locator('text=Where do you want to import')).toBeVisible({ timeout: 10000 });
    await page.click('text=I will define it manually');
    await expect(page.locator('text=Switch to Harmonics view')).toBeVisible({ timeout: 20000 });

    const labels = await withPinia(page, (pinia) => {
        const excitation = pinia._s.get('mas').mas.inputs.operatingPoints[1].excitationsPerWinding[0];
        return { current: excitation.current?.processed?.label ?? null, voltage: excitation.voltage?.processed?.label ?? null };
    });
    expect(labels.current, 'the new point\'s current has a waveform shape').not.toBeNull();
    expect(labels.voltage, 'the new point\'s voltage has a waveform shape').not.toBeNull();

    // The point's current was a listed shape, so its amplitudes are entered as peak-to-peak and offset.
    expect(labels.current).not.toBe('custom');
    await expect(page.locator('[data-cy$="-selected-current-PeakToPeak-number-input"]').first(),
        'the current\'s peak-to-peak can be entered').toBeVisible({ timeout: 15000 });
});
