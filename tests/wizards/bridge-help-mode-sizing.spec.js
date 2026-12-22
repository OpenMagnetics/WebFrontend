/**
 * tests/wizards/bridge-help-mode-sizing.spec.js
 *
 * ABT #3846. In "Help me with the design" the AHB and PSFB wizards sent Vin/Vout as desiredTurnsRatios
 * and the PSHB wizard sent Vin/(4·Vout). The runtime passes a sent ratio on as a fixed design value, so
 * the engine never sized the transformer: at 400 V in, AHB averaged 5.0 V for a 12 V output and PSFB
 * 33.6 V for 48 V. All three, and DAB, also sent the magnetizing inductance of a field that is hidden in
 * this mode, so a value typed in "I know the design I want" kept driving the design after switching back.
 *
 * What an LC output filter delivers is the mean of the rectified secondary voltage, so that mean must
 * reach the output voltage.
 */
import { test, expect } from '../_coverage.js';
import { openWizard, runAnalytical } from '../utils/index.js';

const HELP_ME = 'Help me with the design';
const I_KNOW = 'I know the design I want';

const setMode = (page, component, mode) => page.evaluate(([name, value]) => {
  window.__omFindComponent(name).localData.designMode = value;
}, [component, mode]);

const params = (page, component) => page.evaluate((name) =>
  JSON.parse(JSON.stringify(window.__omFindComponent(name).buildParams('analytical'))), component);

for (const { key, link, component } of [
  { key: 'AHB', link: 'Ahb-link', component: 'AhbWizard' },
  { key: 'PSFB', link: 'Psfb-link', component: 'PsfbWizard' },
  { key: 'PSHB', link: 'Pshb-link', component: 'PshbWizard' },
]) {
  test(`${key}: "Help me with the design" gets a transformer that reaches the output voltage (ABT #3846) @scenario`,
    async ({ page }) => {
      test.setTimeout(300_000);
      await openWizard(page, link);
      await setMode(page, component, HELP_ME);
      const sent = await params(page, component);
      expect(sent.desiredTurnsRatios).toBeUndefined();
      const outputVoltage = sent.operatingPoints[0].outputVoltages[0];
      expect(outputVoltage).toBeGreaterThan(0);

      await runAnalytical(page, 120_000);
      const got = await page.evaluate((name) => {
        const wizard = window.__omFindComponent(name);
        const points = JSON.parse(JSON.stringify(wizard.simulatedOperatingPoints));
        return { points, error: wizard.waveformError || '' };
      }, component);
      expect(got.error).toBe('');
      expect(got.points.length).toBeGreaterThan(0);
      for (const point of got.points) {
        const { time, data } = point.excitationsPerWinding[1].voltage.waveform;
        let area = 0;
        for (let i = 1; i < time.length; i++) area += (time[i] - time[i - 1]) * (Math.abs(data[i]) + Math.abs(data[i - 1])) / 2;
        const meanRectified = area / (time[time.length - 1] - time[0]);
        expect(meanRectified, `mean rectified secondary voltage, ${key}`).toBeGreaterThanOrEqual(outputVoltage);
      }
    });
}

for (const { key, link, component } of [
  { key: 'AHB', link: 'Ahb-link', component: 'AhbWizard' },
  { key: 'PSFB', link: 'Psfb-link', component: 'PsfbWizard' },
  { key: 'PSHB', link: 'Pshb-link', component: 'PshbWizard' },
  { key: 'DAB', link: 'Dab-link', component: 'DabWizard' },
]) {
  test(`${key}: an inductance typed in "I know the design I want" is sent there and not in "Help me" (ABT #3846) @scenario`,
    async ({ page }) => {
      test.setTimeout(300_000);
      await openWizard(page, link);
      await setMode(page, component, I_KNOW);
      await page.evaluate((name) => { window.__omFindComponent(name).localData.magnetizingInductance = 50e-6; }, component);
      const known = await params(page, component);
      expect(known.desiredMagnetizingInductance).toBe(50e-6);
      expect(known.desiredTurnsRatios).toHaveLength(1);

      await setMode(page, component, HELP_ME);
      expect((await params(page, component)).desiredMagnetizingInductance).toBeUndefined();
    });
}
