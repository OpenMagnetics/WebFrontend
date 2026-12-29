/**
 * ABT #3864: Design Magnetic and Review Specs threw the open design away before the engine had answered, so inputs the
 * engine refused cost the user the design they had. Three wizards also went on to the builder after the failure.
 *
 * KEEPDESIGN-1  the engine refuses: the open design is untouched, the wizard stays and says why.
 * KEEPDESIGN-2  the engine's answer cannot be made into a design: the same.
 */
import { test, expect } from '../_coverage.js';
import { openWizard } from '../utils/index.js';
import { loadMasFile } from '../utils/flowDriver.js';

const FIXTURE = new URL('../fixtures/default_two_winding_pq2715.json', import.meta.url).pathname;

const openDesign = (page) => page.evaluate(() => {
  const app = document.querySelector('#app').__vue_app__.config.globalProperties;
  return JSON.stringify({ mas: app.$pinia._s.get('mas').mas, tool: app.$stateStore.getCurrentToolState() });
});

const handOff = (page, component, button, answer) => page.evaluate(async ([component, button, answer]) => {
  const wizard = window.__omFindComponent(component);
  wizard.storedResultParamsKey = null;
  wizard.getCalculateFn = () => async () => {
    if (answer == null) throw new Error('The engine refused these inputs');
    return answer;
  };
  await wizard[button]();
  return wizard.errorMessage;
}, [component, button, answer]);

for (const [name, component = `${name}Wizard`] of [['Flyback'], ['SingleSwitchForward', 'ForwardWizard'], ['PushPull'], ['Llc'], ['Dmc'], ['Pfc']]) {
  test(`KEEPDESIGN-1: ${name} leaves the open design alone when the engine refuses`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await loadMasFile(page, FIXTURE);
    await page.waitForURL('**/magnetic_tool**', { timeout: 90_000 });
    await openWizard(page, `${name}-link`);
    const before = await openDesign(page);
    expect(JSON.parse(before).mas.magnetic.coil.functionalDescription[0].numberTurns).toBeGreaterThan(0);
    const url = page.url();
    for (const button of ['processAndReview', 'processAndAdvise']) {
      expect(await handOff(page, component, button, null), button).toContain('refused these inputs');
      expect(await openDesign(page), button).toBe(before);
      expect(page.url()).toBe(url);
    }
    // One operating point whose windings carry nothing: there is no design to make of it.
    expect(await handOff(page, component, 'processAndReview', { designRequirements: {}, operatingPoints: [{ excitationsPerWinding: [] }] }), 'KEEPDESIGN-2').not.toBe('');
    expect(await openDesign(page), 'KEEPDESIGN-2').toBe(before);
  });
}
