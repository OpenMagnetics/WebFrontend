/**
 * tests/tools-keep-the-open-design.spec.js
 *
 * Opening a page or a tool must not change the design the user has open.
 *   ABT #3858: the Operating Points page copied the point on screen over all the others on a common-mode choke.
 *   ABT #3859: the Insulation Coordinator wrote its default insulation, wiring technology and peak-to-peak voltage
 *              into the design; the Core Cross-Referencer wrote its own maximum dimensions.
 *   ABT #3868: any site could open the app with ?handoff=kirchhoff and replace the design.
 */
import fs from 'node:fs';
import { test, expect, installRouteFixtures } from './_coverage.js';
import { BASE_URL } from './utils/env.js';
import { loadMasFile, storylineOpPointsTab } from './utils/flowDriver.js';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url).pathname, 'utf8'));
const asFile = (mas) => ({ name: 'design.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mas)) });

const inputsOf = (page) => page.evaluate(() => JSON.parse(JSON.stringify(
  document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas.inputs)));
const currentsOf = (inputs) => inputs.operatingPoints.map((point) => point.excitationsPerWinding.map((excitation) => excitation.current.waveform.data));
const goTo = (page, name) => page.evaluate((route) => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push({ name: route }), name);

async function open(page, mas) {
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await loadMasFile(page, asFile(mas));
  await page.waitForURL('**/magnetic_tool**', { timeout: 60_000 });
}

test.describe.configure({ timeout: 240_000 });

test('KEEP-1: the Operating Points page keeps the other points of a common-mode choke (ABT #3858)', async ({ page }) => {
  const mas = fixture('toroidal_cmc_t2515.json');
  mas.inputs.designRequirements.topology = 'commonModeChoke';
  const light = JSON.parse(JSON.stringify(mas.inputs.operatingPoints[0]));
  light.name = 'Light load';
  for (const { current } of light.excitationsPerWinding) {
    current.waveform.data = current.waveform.data.map((value) => value / 4);
    for (const key of ['rms', 'peak', 'peakToPeak', 'offset']) if (current.processed?.[key] != null) current.processed[key] /= 4;
    if (current.harmonics) current.harmonics.amplitudes = current.harmonics.amplitudes.map((value) => value / 4);
  }
  mas.inputs.operatingPoints.push(light);
  await open(page, mas);
  const before = currentsOf(await inputsOf(page));
  expect(before[1]).not.toEqual(before[0]);

  await storylineOpPointsTab(page).click();
  await expect(page.locator('[data-cy="MagneticBuilder-OperatingPoints-add-operating-point-button"]')).toBeVisible({ timeout: 60_000 });
  expect(currentsOf(await inputsOf(page))).toEqual(before);

  // Choosing the second point shows it; it is not copied over the first.
  await page.locator('[data-cy="MagneticBuilder-OperatingPoints-select-operating-point-1-button"]').click();
  await expect(page.locator('[data-cy="MagneticBuilder-OperatingPoints-select-operating-point-0-button"]')).toBeVisible();
  expect(currentsOf(await inputsOf(page))).toEqual(before);
});

test('KEEP-2: the Insulation Coordinator leaves the design as it was (ABT #3859)', async ({ page }) => {
  const mas = fixture('default_two_winding_pq2715.json');
  delete mas.inputs.designRequirements.insulation;
  delete mas.inputs.designRequirements.wiringTechnology;
  await open(page, mas);
  const before = await inputsOf(page);
  expect(before.designRequirements.insulation ?? null).toBeNull();

  await goTo(page, 'InsulationAdviser');
  await expect(page.locator('[data-cy$="-Clearance-number-label"]').first(), 'the coordinator still calculates').toBeVisible({ timeout: 90_000 });
  expect(await inputsOf(page)).toEqual(before);
});

test('KEEP-3: the Core Cross-Referencer keeps the size limit of the design (ABT #3859)', async ({ page }) => {
  const mas = fixture('default_two_winding_pq2715.json');
  mas.inputs.designRequirements.maximumDimensions = { width: 0.031, height: 0.029, depth: 0.033 };
  await open(page, mas);
  const before = await inputsOf(page);

  await goTo(page, 'CoreCrossReferencer');
  await page.waitForFunction(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
    .get('crossReferencer')?.coreResults?.crossReferencedCores?.length > 0, undefined, { timeout: 150_000 });
  expect((await inputsOf(page)).designRequirements).toEqual(before.designRequirements);
});

test.describe('Kirchhoff handoff (ABT #3868)', () => {
  test.beforeEach(async ({ context }) => { await installRouteFixtures(context); });

  // The page that opens the app, with the window it opened in window.__om.
  async function openFrom(page, openerUrl) {
    await page.goto(openerUrl, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      window.__ready = false;
      window.addEventListener('message', (ev) => { if (ev.data?.type === 'ready') window.__ready = true; });
    });
    const [popup] = await Promise.all([
      page.context().waitForEvent('page'),
      page.evaluate((url) => { window.__om = window.open(url, '_blank'); }, `${BASE_URL}/?handoff=kirchhoff`),
    ]);
    await page.waitForFunction(() => window.__ready, undefined, { timeout: 60_000 });
    return popup;
  }
  const post = (page, inputs) => page.evaluate((sent) => window.__om.postMessage(
    { source: 'kirchhoff', type: 'mas-inputs', ref: 'T1', inputs: sent, mode: 'design' }, '*'), inputs);
  // Once a marker posted after the message has been dispatched, so has the message.
  async function settled(page, popup) {
    await popup.evaluate(() => {
      window.__marker = false;
      window.addEventListener('message', (ev) => { if (ev.data?.marker) window.__marker = true; });
    });
    await page.evaluate(() => window.__om.postMessage({ marker: true }, '*'));
    await popup.waitForFunction(() => window.__marker);
  }
  const nameOf = async (popup) => (await inputsOf(popup)).designRequirements.name;
  const inputsNamed = (name) => {
    const { inputs } = fixture('default_two_winding_pq2715.json');
    inputs.designRequirements.name = name;
    return inputs;
  };

  test('KEEP-4: a page that is not Kirchhoff cannot replace the design', async ({ page }) => {
    const popup = await openFrom(page, 'about:blank');
    const before = await inputsOf(popup);
    await post(page, inputsNamed('from a stranger'));
    await settled(page, popup);
    expect(await inputsOf(popup)).toEqual(before);
    expect(new URL(popup.url()).pathname).not.toContain('magnetic_tool');
  });

  test('KEEP-5: Kirchhoff\'s inputs open once; empty inputs and a second message are not taken', async ({ page }) => {
    const popup = await openFrom(page, `${BASE_URL}/legal_notice`);   // this machine's own origin stands in for Kirchhoff
    const before = await inputsOf(popup);
    await post(page, { designRequirements: { name: 'no operating points' }, operatingPoints: [] });
    await settled(page, popup);
    expect(await inputsOf(popup)).toEqual(before);

    await post(page, inputsNamed('from Kirchhoff'));
    await popup.waitForURL(/magnetic_tool|engine_loader/, { timeout: 120_000 });
    expect(await nameOf(popup)).toBe('from Kirchhoff');
    await post(page, inputsNamed('sent again'));
    await settled(page, popup);
    expect(await nameOf(popup)).toBe('from Kirchhoff');
  });
});
