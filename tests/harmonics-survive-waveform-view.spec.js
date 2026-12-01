/**
 * A user typed a harmonics list for the secondary, reflected it to the primary, looked at the primary, and found the
 * secondary's harmonics recalculated when they came back (reported 2026-12-01). The view mode is per operating point, so
 * looking at the primary in the Waveform view opens the secondary in it too, and that view treated re-reading a winding
 * as an edit:
 *   - WaveformFourier.runFFT replaced the harmonics with the FFT of the waveform built from them, on mount and on every
 *     winding click;
 *   - the inputs' forceUpdate echo reported the unchanged frequency as an edit, the waveform was rescaled (MKF puts the
 *     last sample at the period end, so it came back stretched by N/(N-1)) and harmonics with leakage were derived;
 *   - the same echo copied the current's duty cycle into the voltage, which was re-synthesised as a sine.
 * A typed list (current and voltage) must survive both paths.
 */
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/index.js';
import { pickOption } from './utils/builder-helpers.js';
import { pause } from './utils/wait.js';

const PANEL = 'MagneticBuilder-OperatingPoints';

const harmonicsOf = (page, windingIndex) => page.evaluate((index) => {
  const excitation = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas')
    .mas.inputs.operatingPoints[0].excitationsPerWinding[index];
  return JSON.parse(JSON.stringify({ current: excitation.current.harmonics, voltage: excitation.voltage.harmonics }));
}, windingIndex);

async function typeNumber(page, selector, value) {
  const input = page.locator(selector).first();
  await input.click({ force: true });
  await input.press('Control+a');
  await input.pressSequentially(value, { delay: 60 });
  await input.press('Tab');
  await pause(page, 1500, 'mechanical: settle');
}

// A two-winding magnetic in the harmonics view, with a list typed for the secondary's current: 3 A at 50 Hz and 1 A at
// 150 Hz. Returns the secondary's harmonics as typed.
async function typeSecondaryHarmonics(page) {
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__ != null, null, { timeout: 60000 });
  await page.locator('[data-cy="Header-new-magnetic-toggle"]').click();
  await page.locator('[data-cy="Header-new-magnetic-link"]').click();
  await page.waitForURL('**/magnetic_tool**');
  await pickOption(page, 'DesignRequirements-NumberWindings', '2');
  await page.locator('[data-cy="storyline-Op.Points-button"]').click();
  await page.click('text=I want to introduce a list of harmonics');
  await pause(page, 4000, 'mechanical: settle');
  await page.locator(`[data-cy="${PANEL}-operating-point-0-winding-1-select-button"]`).click();
  await pause(page, 3000, 'mechanical: settle');
  await typeNumber(page, '[data-cy$="-Harmonic-1-HarmonicAmplitude-1-number-input"] input', '3');
  await page.locator('[data-cy$="-Harmonic-1-add-point-below-button"]').first().click();
  await pause(page, 1500, 'mechanical: settle');
  await typeNumber(page, '[data-cy$="-Harmonic-2-HarmonicFrequency-2-number-input"] input', '150');
  await typeNumber(page, '[data-cy$="-Harmonic-2-HarmonicAmplitude-2-number-input"] input', '1');
  await pause(page, 3000, 'mechanical: settle');
  const typed = await harmonicsOf(page, 1);
  expect(typed.current, 'the list was typed').toEqual({ amplitudes: [0, 3, 1], frequencies: [0, 50, 150] });
  return typed;
}

test('HARM-WFV-1: a typed secondary list survives reflecting it and checking the primary in the Waveform view', async ({ page }) => {
  test.setTimeout(300000);
  const typed = await typeSecondaryHarmonics(page);
  await page.locator(`[data-cy="${PANEL}-operating-point-0-winding-0-reflect-button"]`).click();
  await pause(page, 2000, 'mechanical: settle');
  await page.locator(`[data-cy="${PANEL}-operating-point-0-winding-0-select-button"]`).click();
  await pause(page, 2000, 'mechanical: settle');
  await page.locator('[data-cy$="-switch-to-manual-button"]').first().click();
  await pause(page, 3000, 'mechanical: settle');
  await page.locator(`[data-cy="${PANEL}-operating-point-0-winding-1-select-button"]`).click();
  await pause(page, 4000, 'mechanical: settle');
  expect(await harmonicsOf(page, 1)).toEqual(typed);
});

test('HARM-WFV-2: a typed secondary list survives opening the secondary in the Waveform view', async ({ page }) => {
  test.setTimeout(300000);
  const typed = await typeSecondaryHarmonics(page);
  await page.locator('[data-cy$="-switch-to-manual-button"]').first().click();
  await pause(page, 4000, 'mechanical: settle');
  expect(await harmonicsOf(page, 1)).toEqual(typed);
});
