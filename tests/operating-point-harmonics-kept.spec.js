/**
 * ABT #2716: selecting a wizard-generated operating point must not rewrite its harmonics, and those harmonics are
 * the Fourier series of the point's own waveform.
 *
 * Reported 2026-12-01: selecting point 2 of a Buck design moved its voltage harmonics from 0.058, 8.062, 2.627 to
 * 0.000, 9.343, 0.687. On 2026-12-09 (WF e340486a) selecting changes nothing, and the harmonics match an independent
 * Fourier transform of the waveform; the list is trimmed to the significant harmonics, so entries are compared by
 * frequency, not by index (index 2 is 300 kHz on one point and 200 kHz on another).
 *
 * OP-HARM-1: after Review Specs, selecting each point keeps every winding's voltage and current harmonics, and each
 * amplitude equals the waveform's Fourier coefficient at its frequency within 1 % of the fundamental.
 */
import { test, expect } from './_coverage.js';
import { openWizard, runAnalytical, tryWaitForURL } from './utils.js';

const OP_PFX = 'MagneticBuilder-OperatingPoints';

const readPoints = (page) => page.evaluate(() => {
    const mas = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas;
    return JSON.parse(JSON.stringify(mas.inputs.operatingPoints.map((op) => op.excitationsPerWinding.map((e) => ({
        frequency: e.frequency,
        voltage: { harmonics: e.voltage.harmonics, waveform: e.voltage.waveform },
        current: { harmonics: e.current.harmonics, waveform: e.current.waveform },
    })))));
});

/** Amplitude of the waveform's Fourier term at harmonic k over one period from its first time (test-side check). */
function fourierAmplitude(waveform, frequency, k) {
    const { time, data } = waveform;
    const period = 1 / frequency;
    const samples = 4096;
    let re = 0;
    let im = 0;
    let index = 0;
    for (let j = 0; j < samples; j++) {
        const t = time[0] + period * j / samples;
        while (index < time.length - 2 && time[index + 1] <= t) index++;
        const span = time[index + 1] - time[index];
        const value = span === 0 ? data[index + 1] : data[index] + (data[index + 1] - data[index]) * (t - time[index]) / span;
        re += value * Math.cos(2 * Math.PI * k * j / samples);
        im += value * Math.sin(2 * Math.PI * k * j / samples);
    }
    return Math.hypot(re, im) / samples * (k === 0 ? 1 : 2);
}

test('OP-HARM-1: selecting a Buck operating point keeps its harmonics, which are its waveform\'s Fourier series', async ({ page }) => {
    test.setTimeout(240000);
    await openWizard(page, 'Buck-link');
    await runAnalytical(page);
    await page.locator('button').filter({ hasText: 'Review Specs' }).first().click();
    await tryWaitForURL(page, '**/magnetic_tool**', 30000);
    const next = page.locator('[data-cy="magnetic-synthesis-next-tool-button"]');
    await expect(next).toBeEnabled({ timeout: 60000 });
    const handedOver = await readPoints(page);
    expect(handedOver.length, 'the Buck wizard hands over two operating points').toBeGreaterThan(1);

    for (const point of handedOver) {
        for (const excitation of point) {
            for (const signal of [excitation.voltage, excitation.current]) {
                const { amplitudes, frequencies } = signal.harmonics;
                const fundamental = amplitudes[frequencies.indexOf(excitation.frequency)];
                frequencies.slice(0, 6).forEach((f, i) => {
                    const k = Math.round(f / excitation.frequency);
                    expect(Math.abs(amplitudes[i] - fourierAmplitude(signal.waveform, excitation.frequency, k)),
                        `harmonic at ${f} Hz`).toBeLessThan(0.01 * fundamental);
                });
            }
        }
    }

    await next.click();
    await expect(page.locator(`[data-cy="${OP_PFX}-add-operating-point-button"]`)).toBeVisible({ timeout: 15000 });
    for (let index = handedOver.length - 1; index >= 0; index--) {
        const select = page.locator(`[data-cy="${OP_PFX}-select-operating-point-${index}-button"]`);
        // The selected card has no Select button.
        if (await select.count()) await select.click();
        // The rewrite ran 100 ms after a selection; wait for the selection, then compare.
        await expect(page.locator('.op-card').nth(index)).toHaveClass(/op-card-active/);
        await expect.poll(async () => JSON.stringify((await readPoints(page)).map((p) => p.map((e) => [e.voltage.harmonics, e.current.harmonics]))),
            { message: `selecting point ${index} keeps the handed-over harmonics`, timeout: 5000, intervals: [1000, 1000, 1000, 1000] })
            .toBe(JSON.stringify(handedOver.map((p) => p.map((e) => [e.voltage.harmonics, e.current.harmonics]))));
    }
});
