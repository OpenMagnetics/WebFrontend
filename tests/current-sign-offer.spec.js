/**
 * ABT #3527: MKF refuses an operating point whose current in a winding has the opposite sign to the MAS convention, with
 * the code OPERATING_POINT_CURRENT_SIGN_CONVENTION and the indices of the operating point and the windings. Coil Info and
 * the adviser pages offer to invert that current. The app decides on the code and the indices, never on the message: the
 * stubbed refusal words it unlike MKF does.
 *
 * Stubbed, until the engine has them: the refusal (while a wrong current is still the one of the file), invert_excitation_current
 * (the arithmetic is this test's) and assess_current_sign_convention. Once the currents are inverted, simulate is answered by
 * the real engine.
 */
import { readFileSync } from 'node:fs';
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils.js';
import { loadMasFile, storylineOpPointsTab } from './utils/flowDriver.js';
import { holdEngineReplies, releaseEngineReplies, stubEngineCalls, stubbedEngineCalls } from './utils/engineStub.js';
import { engineLogMessages } from './utils/index.js';
import { setBuilderLayout } from './utils/layouts.js';

const FIXTURE = new URL('./fixtures/default_two_winding_pq2715.json', import.meta.url).pathname;
const PLANAR_FIXTURE = new URL('./fixtures/planar_elp38_sections_without_margin.json', import.meta.url).pathname;
const COIL_OFFER = '[data-cy$="-CoilInfo-CurrentSignOffer"]';

// These run in the page: they can use nothing from around them.
const invertInEngine = (excitationString) => {
  const excitation = JSON.parse(excitationString);
  const current = excitation.current;
  current.waveform = { ...current.waveform, data: current.waveform.data.map((value) => -value), ancillaryLabel: 'custom' };
  current.processed = { ...current.processed, label: 'custom', offset: -current.processed.offset };
  return JSON.stringify(excitation);
};
const refuseGivenSign = (inputsString) => {
  const inputs = JSON.parse(inputsString.startsWith('{"inputs"') ? JSON.stringify(JSON.parse(inputsString).inputs) : inputsString);
  const data = JSON.stringify(inputs.operatingPoints[0].excitationsPerWinding[1].current.waveform.data);
  window.__refusedCurrent ??= data;
  if (data !== window.__refusedCurrent) return null;
  return `Exception: ${JSON.stringify({ error: { code: 'OPERATING_POINT_CURRENT_SIGN_CONVENTION', codeNumber: 506,
    message: '[OPERATING_POINT_CURRENT_SIGN_CONVENTION] Words the app does not read.', data: { operatingPointIndex: 0, windingIndices: [1] } } })}`;
};
// The same code from a call that was handed the operating point alone.
const refuseWithoutIndex = () => `Exception: ${JSON.stringify({ error: { code: 'OPERATING_POINT_CURRENT_SIGN_CONVENTION', codeNumber: 506,
  message: '[OPERATING_POINT_CURRENT_SIGN_CONVENTION] Words the app shows.', data: { operatingPointIndex: null, windingIndices: [1] } } })}`;
const refuseBoth = () => `Exception: ${JSON.stringify({ error: { code: 'OPERATING_POINT_CURRENT_SIGN_CONVENTION', codeNumber: 506,
  message: '[OPERATING_POINT_CURRENT_SIGN_CONVENTION] Words the app does not read.', data: { operatingPointIndex: 0, windingIndices: [0, 1] } } })}`;

async function openBuilder(page, replies, design = FIXTURE) {
  await stubEngineCalls(page, replies);
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await loadMasFile(page, design);
  await page.waitForURL('**/magnetic_tool**', { timeout: 60000 });
}

const excitations = (page) => page.evaluate(() => JSON.parse(JSON.stringify(
  document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas.inputs.operatingPoints[0].excitationsPerWinding)));
const outputsCount = (page) => page.evaluate(() =>
  document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas.outputs.length);

test('SIGN-1: Coil Info names the operating point and the winding, inverts that current only, and calculates again', async ({ page }) => {
  test.setTimeout(240000);
  await openBuilder(page, { simulate: refuseGivenSign, invert_excitation_current: invertInEngine });
  const offer = page.locator(COIL_OFFER);
  await expect(offer).toBeVisible({ timeout: 90000 });
  await expect(offer).toContainText('Op. Point No. 1: the current of Secondary has the wrong sign');
  // Said once: the offer stands in place of the error.
  await expect(page.locator('[data-cy$="-CoilInfo-SimulationError"]')).toHaveCount(0);
  const before = await excitations(page);
  expect(before[1].current.processed.label).toBe('triangular');

  await offer.locator('button').click();
  await expect(offer).toHaveCount(0, { timeout: 60000 });
  await expect.poll(() => outputsCount(page), { message: 'the engine simulates the inverted design', timeout: 90000 }).toBeGreaterThan(0);

  const after = await excitations(page);
  expect(after[1].current.waveform.data).toEqual(before[1].current.waveform.data.map((value) => -value));
  expect(after[1].voltage, 'the voltage keeps its sign').toEqual(before[1].voltage);
  expect(after[0], 'the other winding is not touched').toEqual(before[0]);
  const inversions = (await stubbedEngineCalls(page)).filter((call) => call.method === 'invert_excitation_current');
  expect(inversions, 'the engine inverts, once').toHaveLength(1);
});

test('SIGN-2: the inverted current is still inverted after the frequency and the duty cycle of its operating point are edited', async ({ page }) => {
  test.setTimeout(240000);
  await openBuilder(page, { simulate: refuseGivenSign, invert_excitation_current: invertInEngine });
  const offer = page.locator(COIL_OFFER);
  await expect(offer).toBeVisible({ timeout: 90000 });
  const before = await excitations(page);
  await offer.locator('button').click();
  await expect.poll(() => outputsCount(page), { timeout: 90000 }).toBeGreaterThan(0);
  const inverted = before[1].current.waveform.data.map((value) => -value);

  // Either edit makes the page rebuild the current's waveform from its processed values, unless it is a custom one.
  await page.evaluate(() => {
    window.__rebuilt = [];
    document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').$onAction(({ name, args }) => {
      if (name === 'updatedInputExcitationWaveformUpdatedFromProcessed') window.__rebuilt.push(args[0]);
    });
  });
  const rebuilds = () => page.evaluate(() => window.__rebuilt.filter((signal) => signal === 'current').length);

  await storylineOpPointsTab(page).click();
  await page.locator('[data-cy="MagneticBuilder-OperatingPoints-operating-point-0-winding-1-select-button"]').click({ timeout: 60000 });
  // A file opens in the harmonics view, which has neither field.
  await page.locator('[data-cy$="-switch-to-manual-button"]').first().click({ timeout: 60000 });
  const edit = async (field, value) => {
    const input = page.locator(`[data-cy$="-selected-${field}-number-input"] input`).first();
    await expect(input).toBeVisible({ timeout: 60000 });
    const rebuiltBefore = await rebuilds();
    await input.click();
    await input.press('Control+a');
    await input.pressSequentially(value);
    await input.press('Tab');
    await expect.poll(rebuilds, { message: `${field} rebuilds the current`, timeout: 30000 }).toBeGreaterThan(rebuiltBefore);
  };

  await edit('Frequency', '90');
  let after = await excitations(page);
  expect(after[1].current.waveform.time.at(-1), 'the waveform follows the frequency').toBeCloseTo(1 / 90000, 9);
  expect(after[1].current.waveform.data).toEqual(inverted);

  await edit('DutyCycle', '30');
  after = await excitations(page);
  expect(after[1].current.waveform.data, 'not redrawn in its old shape').toEqual(inverted);
});

test('SIGN-3: an inversion the engine refuses is said in the offer and changes nothing', async ({ page }) => {
  test.setTimeout(240000);
  await openBuilder(page, { simulate: refuseGivenSign, invert_excitation_current: 'Exception: [MISSING_DATA] Current is missing waveform' });
  const offer = page.locator(COIL_OFFER);
  await expect(offer).toBeVisible({ timeout: 90000 });
  const before = await excitations(page);
  await offer.locator('button').click();
  await expect(page.locator('[data-cy$="-CoilInfo-CurrentSignOffer-error"]')).toHaveText('The current could not be inverted: Current is missing waveform');
  await expect(offer.locator('button')).toBeEnabled();
  expect(await excitations(page)).toEqual(before);
});

test('SIGN-4: without the operating point index there is no offer, the engine message is shown', async ({ page }) => {
  test.setTimeout(240000);
  await openBuilder(page, { simulate: refuseWithoutIndex });
  await expect(page.locator('[data-cy$="-CoilInfo-SimulationError"]')).toHaveText('Words the app shows.', { timeout: 90000 });
  await expect(page.locator(COIL_OFFER)).toHaveCount(0);
  expect((await engineLogMessages(page, { source: 'Coil info', level: 'ERROR' })).some((m) => m.includes('Words the app shows.'))).toBe(true);
});

test('SIGN-5: two windings are named and inverted together', async ({ page }) => {
  test.setTimeout(240000);
  await openBuilder(page, { simulate: refuseBoth, invert_excitation_current: invertInEngine });
  const offer = page.locator(COIL_OFFER);
  await expect(offer).toBeVisible({ timeout: 90000 });
  await expect(offer).toContainText('the currents of Primary and Secondary have the wrong sign');
  const before = await excitations(page);
  await offer.getByRole('button', { name: 'Invert these currents' }).click();
  await expect.poll(async () => (await excitations(page)).map((excitation) => excitation.current.waveform.data))
    .toEqual(before.map((excitation) => excitation.current.waveform.data.map((value) => -value)));
});

test('SIGN-6: the Magnetic Adviser page offers it in place of its results, and advises again', async ({ page }) => {
  test.setTimeout(240000);
  // One refusal per page is enough here: what follows the inversion is an adviser run of minutes, so it is answered empty.
  const advise = (inputsString) => {
    const data = JSON.stringify(JSON.parse(inputsString).operatingPoints[0].excitationsPerWinding[1].current.waveform.data);
    window.__refusedAdvise ??= data;
    return data !== window.__refusedAdvise ? JSON.stringify({ data: [], log: '' }) : `Exception: ${JSON.stringify({ error: {
      code: 'OPERATING_POINT_CURRENT_SIGN_CONVENTION', codeNumber: 506, message: '[OPERATING_POINT_CURRENT_SIGN_CONVENTION] Words the app does not read.',
      data: { operatingPointIndex: 0, windingIndices: [1] } } })}`;
  };
  await openBuilder(page, { calculate_advised_magnetics: advise, invert_excitation_current: invertInEngine });
  await page.locator('[data-cy$="-magnetics-adviser-button"]').first().click({ timeout: 60000 });
  await page.locator('[data-cy="MagneticBuilder-MagneticAdviser-calculate-mas-advises-button"]').click({ timeout: 60000 });
  const offer = page.locator('[data-cy="MagneticBuilder-MagneticAdviser-CurrentSignOffer"]');
  await expect(offer).toBeVisible({ timeout: 60000 });
  await expect(offer).toContainText('the current of Secondary has the wrong sign');
  await expect(page.locator('[data-cy="MagneticBuilder-MagneticAdviser-adviser-error"]')).toHaveCount(0);
  await expect(page.getByText('No Results Yet')).toHaveCount(0);
  await offer.locator('button').click();
  await expect(offer).toHaveCount(0);
  await expect.poll(async () => (await stubbedEngineCalls(page)).filter((call) => call.method === 'calculate_advised_magnetics').length).toBe(2);
});

// --- Several operating points -------------------------------------------------

// The fixture's design with its operating point given four times, under these names.
const NAMES = ['Full load', 'Half load', 'Light load', 'Start-up'];
function fourOperatingPoints(fixture = FIXTURE) {
  const mas = JSON.parse(readFileSync(fixture, 'utf8'));
  mas.inputs.operatingPoints = NAMES.map((name) => ({ ...structuredClone(mas.inputs.operatingPoints[0]), name }));
  mas.outputs = [];
  return { name: 'four_operating_points.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mas)) };
}

// The stubs below find these currents wrong, each until it is inverted.
async function wrongCurrents(page, violations) {
  await page.addInitScript((given) => {
    const dataOf = (inputs, op, winding) => JSON.stringify(inputs.operatingPoints[op].excitationsPerWinding[winding].current.waveform.data);
    let asGiven = null;
    window.__wrongIn = (inputs) => {
      asGiven ??= given.map(({ operatingPointIndex, windingIndices }) => windingIndices.map((winding) => dataOf(inputs, operatingPointIndex, winding)));
      return given
        .map(({ operatingPointIndex, windingIndices }, i) => ({ operatingPointIndex,
          windingIndices: windingIndices.filter((winding, j) => dataOf(inputs, operatingPointIndex, winding) === asGiven[i][j]) }))
        .filter(({ windingIndices }) => windingIndices.length > 0);
    };
    window.__refusalOf = (inputs) => {
      const [first] = window.__wrongIn(inputs);
      return first == null ? null : `Exception: ${JSON.stringify({ error: { code: 'OPERATING_POINT_CURRENT_SIGN_CONVENTION', codeNumber: 506,
        message: '[OPERATING_POINT_CURRENT_SIGN_CONVENTION] Words the app does not read.', data: first } })}`;
    };
  }, violations);
}
const refuseWrong = (inputsString) => window.__refusalOf(JSON.parse(inputsString));
const assessInEngine = (inputsString) => JSON.stringify(window.__wrongIn(JSON.parse(inputsString)));
// An adviser: refuses while a current is wrong, then answers without a candidate (a real run takes minutes).
const refuseThenNoCandidate = (inputsString) => window.__refusalOf(JSON.parse(inputsString)) ?? JSON.stringify({ data: [], log: '' });
// The coil adviser: refuses while a current is wrong, then returns the design as it was given.
const refuseThenSameDesign = (masString) => window.__refusalOf(JSON.parse(masString).inputs) ?? masString;

const operatingPoints = (page) => page.evaluate(() => JSON.parse(JSON.stringify(
  document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas.inputs.operatingPoints)));
const callsOf = async (page, method) => (await stubbedEngineCalls(page)).filter((call) => call.method === method);
const currentsOf = (points) => points.map((point) => point.excitationsPerWinding.map((excitation) => excitation.current.waveform.data));
const withInverted = (points, violations) => currentsOf(points).map((windings, op) => windings.map((data, winding) =>
  violations.some((violation) => violation.operatingPointIndex === op && violation.windingIndices.includes(winding)) ? data.map((value) => -value) : data));

const SECONDARY_IN_THREE = [0, 2, 3].map((operatingPointIndex) => ({ operatingPointIndex, windingIndices: [1] }));
const threeNamed = (winding) => `The current of ${winding} has the wrong sign in Full load, Light load and Start-up, so nothing was calculated.`;
const THREE_NAMED = threeNamed('Secondary');

test('SIGN-7: every operating point with the wrong sign is named and inverted at once, the one that is fine is left alone', async ({ page }) => {
  test.setTimeout(240000);
  await wrongCurrents(page, SECONDARY_IN_THREE);
  await openBuilder(page, { simulate: refuseWrong, assess_current_sign_convention: assessInEngine, invert_excitation_current: invertInEngine }, fourOperatingPoints());
  const offer = page.locator(COIL_OFFER);
  await expect(offer).toContainText(THREE_NAMED, { timeout: 90000 });
  await expect(offer).toContainText('in these operating points only');
  const before = await operatingPoints(page);

  await offer.getByRole('button', { name: 'Invert these currents' }).click();
  await expect(offer).toHaveCount(0, { timeout: 60000 });
  await expect.poll(() => outputsCount(page), { message: 'the engine simulates the inverted design', timeout: 120000 }).toBe(4);
  const after = await operatingPoints(page);
  expect(currentsOf(after)).toEqual(withInverted(before, SECONDARY_IN_THREE));
  expect(after[1], 'the operating point that is fine').toEqual(before[1]);
  expect(await callsOf(page, 'invert_excitation_current')).toHaveLength(3);
  expect((await callsOf(page, 'assess_current_sign_convention')).map((call) => call.args[2])).toEqual(expect.arrayContaining(['SIMULATION']));
});

test('SIGN-8: different windings in different operating points are listed, and exactly those are inverted', async ({ page }) => {
  test.setTimeout(240000);
  const violations = [{ operatingPointIndex: 1, windingIndices: [1] }, { operatingPointIndex: 2, windingIndices: [0, 1] }, { operatingPointIndex: 3, windingIndices: [1] }];
  await wrongCurrents(page, violations);
  await openBuilder(page, { simulate: refuseWrong, assess_current_sign_convention: assessInEngine, invert_excitation_current: invertInEngine }, fourOperatingPoints());
  const offer = page.locator(COIL_OFFER);
  await expect(offer).toContainText('These currents have the wrong sign, so nothing was calculated:', { timeout: 90000 });
  await expect(offer.locator('li')).toHaveText(['Secondary: Half load and Start-up', 'Primary and Secondary: Light load']);
  const before = await operatingPoints(page);
  await offer.getByRole('button', { name: 'Invert these currents' }).click();
  await expect.poll(async () => currentsOf(await operatingPoints(page))).toEqual(withInverted(before, violations));
});

test('SIGN-9: when the engine cannot check the other operating points the offer says so and inverts the refused one only', async ({ page }) => {
  test.setTimeout(240000);
  await wrongCurrents(page, SECONDARY_IN_THREE);
  await openBuilder(page, { simulate: refuseWrong, assess_current_sign_convention: 'Exception: [MISSING_DATA] Words of the engine.',
    invert_excitation_current: invertInEngine }, fourOperatingPoints());
  const offer = page.locator(COIL_OFFER);
  await expect(offer).toContainText('Full load: the current of Secondary has the wrong sign', { timeout: 90000 });
  await expect(page.locator('[data-cy$="-CoilInfo-CurrentSignOffer-assess-error"]')).toHaveText('The other operating points could not be checked: Words of the engine.');
  const before = await operatingPoints(page);
  await offer.getByRole('button', { name: 'Invert the current of Secondary' }).click();
  await expect.poll(async () => currentsOf(await operatingPoints(page))).toEqual(withInverted(before, SECONDARY_IN_THREE.slice(0, 1)));
  // The next one is then refused, and offered in its turn.
  await expect(offer).toContainText('Light load: the current of Secondary has the wrong sign', { timeout: 60000 });
});

// --- The builder's own Advise buttons -----------------------------------------

// Coil Info refuses the same currents, so the panel's offer stands next to its own; inverting in one settles both.
async function adviseInBuilder(page, { button, panelOffer, method, reply, calculation, design = fourOperatingPoints(), named = THREE_NAMED }) {
  await wrongCurrents(page, SECONDARY_IN_THREE);
  await openBuilder(page, { simulate: refuseWrong, [method]: reply, assess_current_sign_convention: assessInEngine,
    invert_excitation_current: invertInEngine }, design);
  await expect(page.locator(COIL_OFFER)).toContainText(named, { timeout: 90000 });
  await page.locator(`[data-cy$="${button}"]`).first().click({ timeout: 60000 });
  const offer = page.locator(`[data-cy$="${panelOffer}"]`);
  await expect(offer).toContainText(named, { timeout: 60000 });
  await expect(page.getByText(/The (core|wire) adviser (failed|found no)/), 'said once in the panel').toHaveCount(0);
  const before = await operatingPoints(page);
  expect((await callsOf(page, 'assess_current_sign_convention')).map((call) => call.args[2])).toContain(calculation);

  await offer.getByRole('button', { name: 'Invert these currents' }).click();
  await expect(offer).toHaveCount(0);
  await expect(page.locator(COIL_OFFER)).toHaveCount(0, { timeout: 60000 });
  await expect.poll(async () => (await callsOf(page, method)).length, { message: 'it advises again', timeout: 60000 }).toBe(2);
  expect(currentsOf(await operatingPoints(page))).toEqual(withInverted(before, SECONDARY_IN_THREE));
  const advised = JSON.parse((await callsOf(page, method)).at(-1).args[0]);
  expect(currentsOf((advised.inputs ?? advised).operatingPoints), 'with the inverted currents').toEqual(withInverted(before, SECONDARY_IN_THREE));
  expect(await callsOf(page, 'invert_excitation_current')).toHaveLength(3);
}

test('SIGN-10: the Core panel offers it when its Advise is refused, and advises again', async ({ page }) => {
  test.setTimeout(240000);
  await adviseInBuilder(page, { button: '-Core-Advise-button', panelOffer: '-Core-CurrentSignOffer', method: 'calculate_advised_cores',
    reply: refuseThenNoCandidate, calculation: 'INPUTS_ADVISER' });
  expect((await engineLogMessages(page, { source: 'Core', level: 'ERROR' })).some((m) => m.includes('Words the app does not read.')), 'the engine\'s words are in the log').toBe(true);
});

for (const [id, button, what] of [['SIGN-11', 'Wire-Advise-button', 'Advise'], ['SIGN-12', 'Wire-Advise-All-button', 'Advise all']]) {
  test(`${id}: the Wire panel offers it when its ${what} is refused, and advises again`, async ({ page }) => {
    test.setTimeout(240000);
    await adviseInBuilder(page, { button, panelOffer: 'Wire-CurrentSignOffer', method: 'calculate_advised_coil',
      reply: refuseThenSameDesign, calculation: 'COIL_ADVISER' });
  });
}

test('SIGN-13: the planar Wire panel offers it when its Advise all is refused, and advises again', async ({ page }) => {
  test.setTimeout(240000);
  await adviseInBuilder(page, { button: 'Wire-Advise-All-button', panelOffer: 'Wire-CurrentSignOffer', method: 'calculate_advised_coil',
    reply: refuseThenSameDesign, calculation: 'COIL_ADVISER', design: fourOperatingPoints(PLANAR_FIXTURE), named: threeNamed('SECONDARY') });
});

test('SIGN-14: the Core Adviser page offers it in place of its results, and advises again', async ({ page }) => {
  test.setTimeout(240000);
  await wrongCurrents(page, SECONDARY_IN_THREE);
  await openBuilder(page, { calculate_advised_cores: refuseThenNoCandidate, assess_current_sign_convention: assessInEngine,
    invert_excitation_current: invertInEngine }, fourOperatingPoints());
  // Its button is on the tool selector, which the builder's storyline does not show.
  await page.evaluate(() => {
    document.querySelector('#app').__vue_app__.config.globalProperties.$stateStore.getCurrentToolState().subsection = 'toolSelector';
  });
  await page.locator('[data-cy$="-magnetic-core-adviser-button"]').first().click({ timeout: 60000 });
  const offer = page.locator('[data-cy="MagneticBuilder-MagneticmagneticCoreAdviser-CurrentSignOffer"]');
  if (await offer.count() === 0) await page.locator('[data-cy$="CoreAdviser-calculate-mas-advises-button"]').click({ timeout: 60000 });
  await expect(offer).toContainText(THREE_NAMED, { timeout: 60000 });
  const before = await operatingPoints(page);
  await offer.getByRole('button', { name: 'Invert these currents' }).click();
  await expect(offer).toHaveCount(0);
  await expect.poll(async () => currentsOf(await operatingPoints(page))).toEqual(withInverted(before, SECONDARY_IN_THREE));
  await expect.poll(async () => (await callsOf(page, 'calculate_advised_cores')).length).toBeGreaterThan(1);
});

test('SIGN-15: the alternative cores offer it when their search is refused, and search again', async ({ page }) => {
  test.setTimeout(240000);
  await wrongCurrents(page, SECONDARY_IN_THREE);
  await openBuilder(page, { simulate: refuseWrong, calculate_advised_cores: refuseThenNoCandidate, assess_current_sign_convention: assessInEngine,
    invert_excitation_current: invertInEngine }, fourOperatingPoints());
  await expect(page.locator(COIL_OFFER)).toContainText(THREE_NAMED, { timeout: 90000 });
  await setBuilderLayout(page, 'compare');
  await page.locator('[data-cy$="-Alternatives-find-button"]').click({ timeout: 60000 });
  const offer = page.locator('[data-cy$="-Alternatives-CurrentSignOffer"]');
  await expect(offer).toContainText(THREE_NAMED, { timeout: 60000 });
  await expect(page.locator('[data-cy$="-Alternatives-error"]'), 'said once in the panel').toHaveCount(0);
  const before = await operatingPoints(page);
  expect((await callsOf(page, 'assess_current_sign_convention')).map((call) => call.args[2])).toContain('INPUTS_ADVISER');

  await offer.getByRole('button', { name: 'Invert these currents' }).click();
  await expect(offer).toHaveCount(0);
  expect(currentsOf(await operatingPoints(page))).toEqual(withInverted(before, SECONDARY_IN_THREE));
  const searchedWith = async () => currentsOf(JSON.parse((await callsOf(page, 'calculate_advised_cores')).at(-1).args[0]).operatingPoints);
  await expect.poll(searchedWith, { message: 'it searches again with the inverted currents', timeout: 60000 }).toEqual(withInverted(before, SECONDARY_IN_THREE));
});

test('SIGN-16: the Catalog Adviser page offers it in place of its results, and searches again', async ({ page }) => {
  test.setTimeout(240000);
  await wrongCurrents(page, SECONDARY_IN_THREE);
  // One entry with the design's two windings is all this page needs of the catalogue: the search is stubbed.
  await page.route('**/catalog/cmcs', (route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson',
    headers: { 'access-control-allow-origin': new URL(BASE_URL).origin, 'access-control-allow-credentials': 'true' },
    body: JSON.stringify(JSON.parse(readFileSync(FIXTURE, 'utf8')).magnetic) }));
  await openBuilder(page, { load_magnetic: '1', calculate_advised_magnetics_from_cache: refuseThenNoCandidate,
    assess_current_sign_convention: assessInEngine, invert_excitation_current: invertInEngine }, fourOperatingPoints());
  await page.evaluate(() => {
    document.querySelector('#app').__vue_app__.config.globalProperties.$stateStore.getCurrentToolState().subsection = 'catalogAdviser';
  });
  const offer = page.locator('[data-cy="MagneticBuilder-CatalogAdviser-CurrentSignOffer"]');
  await expect(offer).toContainText(THREE_NAMED, { timeout: 60000 });
  await expect(page.locator('[data-cy="MagneticBuilder-CatalogAdviser-error"]')).toHaveCount(0);
  await expect(page.getByText('No choke available in the catalog')).toHaveCount(0);
  const before = await operatingPoints(page);
  expect((await callsOf(page, 'assess_current_sign_convention')).map((call) => call.args[2])).toContain('INPUTS_ADVISER');

  await offer.getByRole('button', { name: 'Invert these currents' }).click();
  await expect(offer).toHaveCount(0);
  expect(currentsOf(await operatingPoints(page))).toEqual(withInverted(before, SECONDARY_IN_THREE));
  const searchedWith = async () => currentsOf(JSON.parse((await callsOf(page, 'calculate_advised_magnetics_from_cache')).at(-1).args[0]).operatingPoints);
  await expect.poll(searchedWith, { message: 'it searches again with the inverted currents', timeout: 60000 }).toEqual(withInverted(before, SECONDARY_IN_THREE));
});

// Found with the real engine, in 3 of 12 runs: a simulation the page starts on its own while the engine is inverting hides
// the offer, so nobody hears that the inversion is done, and it is then refused for the currents the design had before.
test('SIGN-17: a simulation that started during the inversion and is refused for the old current does not bring the offer back', async ({ page }) => {
  test.setTimeout(240000);
  await openBuilder(page, { simulate: refuseGivenSign, invert_excitation_current: invertInEngine });
  // The page calculates again by itself once the engine has its model settings (modelSettings.syncToWASM). That is the
  // calculation that gets in the way of a real user; here it must be over, because it would also repair what is tested.
  await page.evaluate(() => {
    window.__resimulations = 0;
    document.querySelector('#app').__vue_app__.config.globalProperties.$stateStore.$onAction(({ name }) => {
      if (name === 'resimulate') window.__resimulations += 1;
    });
  });
  const offer = page.locator(COIL_OFFER);
  await expect(offer).toBeVisible({ timeout: 90000 });
  await expect.poll(() => page.evaluate(() => window.__resimulations), { message: 'the page calculates again by itself', timeout: 30000 }).toBe(1);
  await expect(offer).toBeVisible();
  const before = await excitations(page);

  await holdEngineReplies(page, 'invert_excitation_current');
  await holdEngineReplies(page, 'simulate');
  const callsOf = async (method) => (await stubbedEngineCalls(page)).filter((call) => call.method === method).length;
  const simulationsBefore = await callsOf('simulate');
  await offer.locator('button').click();
  await expect.poll(() => callsOf('invert_excitation_current'), { message: 'the inversion is under way' }).toBe(1);
  await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$stateStore.resimulate());
  await expect(offer, 'the simulation hides the offer').toHaveCount(0);
  expect(await releaseEngineReplies(page, 'invert_excitation_current')).toBe(1);
  await expect.poll(async () => (await excitations(page))[1].current.waveform.data, { message: 'the current is inverted' })
    .toEqual(before[1].current.waveform.data.map((value) => -value));
  // The engine answers one call at a time: the simulation waited for the inversion with the old current, and is refused now.
  await expect.poll(() => callsOf('simulate'), { message: 'the simulation with the old current' }).toBe(simulationsBefore + 1);
  expect(await releaseEngineReplies(page, 'simulate')).toBe(1);

  await expect.poll(() => outputsCount(page), { message: 'the engine simulates the inverted design', timeout: 90000 }).toBeGreaterThan(0);
  await expect(offer).toHaveCount(0);
  await expect(page.locator('[data-cy$="-CoilInfo-SimulationError"]')).toHaveCount(0);
  // Every panel is asked to calculate again, not only Coil Info: the page's own, this test's, and the one after the refusal.
  expect(await page.evaluate(() => window.__resimulations)).toBe(3);
});
