/**
 * ABT #3527 against the REAL WebAssembly engine: nothing is stubbed. The refusal, the assessment and the inversion are the
 * engine's own; the designs are a customer's, read from the paths in these environment variables (never from the repository):
 *   OM_3527_INTO_DOT   a design whose Secondary current is written into the dot (refused with code 506)
 *   OM_3527_OUT_OF_DOT the same design with the Secondary current out of the dot (nothing is refused)
 *   OM_3527_REPORT     the customer's file with four operating points, the Secondary wrong in all of them
 * The stubbed counterpart is current-sign-offer.spec.js; this file does not replace any of its tests.
 */
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils.js';
import { loadMasFile } from './utils/flowDriver.js';

const COIL_OFFER = '[data-cy$="-CoilInfo-CurrentSignOffer"]';

const pathFrom = (name) => {
  const path = process.env[name];
  if (!path) throw new Error(`${name} is not set: it must be the path of the design file (kept outside the repository)`);
  return path;
};

async function open(page, file) {
  await page.addInitScript(() => { window.__engineCalls = []; });
  // Record the engine calls without answering them: the real worker answers.
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      const method = message?.type === 'APPLY' && message.path?.[0] === 'callMethod' ? message.argumentList?.[0]?.value : null;
      if (method != null) {
        window.__engineCalls.push(method);
        window.__engineLog ??= [];
        const entry = { id: message.id, method, sentAt: Math.round(performance.now()) };
        if (method === 'simulate') {
          // The sign of the first sample of the Secondary's current in each operating point, as the engine was handed it.
          const inputs = JSON.parse(message.argumentList[1].value);
          entry.signs = inputs.operatingPoints.map((op) => (op.excitationsPerWinding[1].current.waveform.data[0] >= 0 ? '+' : '-')).join('');
        }
        window.__engineLog.push(entry);
        const worker = this;
        worker.addEventListener('message', (event) => {
          if (event.data?.id !== message.id || entry.answeredAt != null) return;
          entry.answeredAt = Math.round(performance.now());
          const value = event.data?.value;
          entry.refused = typeof value === 'string' && value.startsWith('Exception');
        });
      }
      return post.call(this, message, ...rest);
    };
  });
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await loadMasFile(page, file);
  await page.waitForURL('**/magnetic_tool**', { timeout: 60000 });
}

const masState = (page, pick) => page.evaluate((source) => {
  const mas = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas;
  return JSON.parse(JSON.stringify(new Function('mas', `return (${source})(mas)`)(mas)));
}, pick.toString());
const currents = (page) => masState(page, (mas) => mas.inputs.operatingPoints.map((op) => op.excitationsPerWinding.map((e) => e.current.waveform.data)));
const labels = (page) => masState(page, (mas) => mas.inputs.operatingPoints.map((op) => op.excitationsPerWinding.map((e) => e.current.processed.label)));
const outputsCount = (page) => masState(page, (mas) => mas.outputs.length);
const callsOf = async (page, method) => (await page.evaluate(() => window.__engineCalls)).filter((name) => name === method).length;

// What the engine was asked and when it answered: printed for every test, it is what a failing run is read from.
test.afterEach(async ({ page }, testInfo) => {
  const log = await page.evaluate(() => (window.__engineLog ?? []).filter((entry) => ['simulate', 'assess_current_sign_convention', 'invert_excitation_current'].includes(entry.method)));
  console.log(`${testInfo.title.slice(0, 7)} ${testInfo.status}: ${log.map((entry) => `${entry.method}${entry.signs ? `[${entry.signs}]` : ''}@${entry.sentAt}-${entry.answeredAt ?? 'open'}${entry.refused ? '(refused)' : ''}`).join(' ')}`);
});

test('REAL-1: a current written into the dot is refused by the engine, offered, inverted by the engine, and the design is simulated', async ({ page }) => {
  test.setTimeout(420000);
  await open(page, pathFrom('OM_3527_INTO_DOT'));
  const offer = page.locator(COIL_OFFER);
  await expect(offer).toBeVisible({ timeout: 240000 });
  await expect(offer).toContainText('wrong sign');
  // Said once: the offer stands in place of the error.
  await expect(page.locator('[data-cy$="-CoilInfo-SimulationError"]')).toHaveCount(0);
  expect(await outputsCount(page)).toBe(0);
  const before = await currents(page);

  await offer.locator('button').click();
  await expect(offer).toHaveCount(0, { timeout: 120000 });
  await expect.poll(() => outputsCount(page), { message: 'the engine simulates the inverted design', timeout: 240000 }).toBeGreaterThan(0);

  const after = await currents(page);
  const changed = after.flatMap((windings, op) => windings.map((data, winding) => ({ op, winding, same: JSON.stringify(data) === JSON.stringify(before[op][winding]) })))
    .filter((cell) => !cell.same);
  expect(changed.length, 'something was inverted').toBeGreaterThan(0);
  for (const { op, winding } of changed) expect(after[op][winding], `op ${op} winding ${winding} is exactly inverted`).toEqual(before[op][winding].map((value) => -value));
  expect(await callsOf(page, 'invert_excitation_current'), 'the engine inverts, once per current').toBe(changed.length);
  expect(await callsOf(page, 'assess_current_sign_convention')).toBeGreaterThan(0);
  // MKF recalculates the inverted current's processed data and labels it custom.
  const afterLabels = await labels(page);
  for (const { op, winding } of changed) expect(afterLabels[op][winding]).toBe('custom');
});

test('REAL-2: a current written out of the dot is not refused: no offer, the design is simulated', async ({ page }) => {
  test.setTimeout(420000);
  await open(page, pathFrom('OM_3527_OUT_OF_DOT'));
  await expect.poll(() => outputsCount(page), { message: 'the engine simulates the design as it is', timeout: 240000 }).toBeGreaterThan(0);
  await expect(page.locator(COIL_OFFER)).toHaveCount(0);
  await expect(page.locator('[data-cy$="-CoilInfo-SimulationError"]')).toHaveCount(0);
  expect(await callsOf(page, 'invert_excitation_current')).toBe(0);
});

test('REAL-3: the customer file with four operating points lists all four, one click inverts them, and the results appear', async ({ page }) => {
  test.setTimeout(600000);
  await open(page, pathFrom('OM_3527_REPORT'));
  const offer = page.locator(COIL_OFFER);
  await expect(offer).toBeVisible({ timeout: 300000 });
  // One group of operating points: every one of the four is named.
  const operatingPoints = await masState(page, (mas) => mas.inputs.operatingPoints.map((op, i) => op.name ?? `Op. Point No. ${i + 1}`));
  expect(operatingPoints).toHaveLength(4);
  for (const name of operatingPoints) await expect(offer, `${name} is listed`).toContainText(name);
  const before = await currents(page);

  await offer.getByRole('button', { name: 'Invert these currents' }).click();
  await expect(offer).toHaveCount(0, { timeout: 120000 });
  await expect.poll(() => outputsCount(page), { message: 'the engine simulates the inverted design', timeout: 480000 }).toBe(4);

  const after = await currents(page);
  const changed = after.flatMap((windings, op) => windings.map((data, winding) => ({ op, winding, same: JSON.stringify(data) === JSON.stringify(before[op][winding]) })))
    .filter((cell) => !cell.same);
  expect(changed.map(({ op }) => op).sort(), 'one current in each of the four operating points').toEqual([0, 1, 2, 3]);
  expect(new Set(changed.map(({ winding }) => winding)).size).toBe(1);
  for (const { op, winding } of changed) expect(after[op][winding]).toEqual(before[op][winding].map((value) => -value));
  expect(await callsOf(page, 'invert_excitation_current')).toBe(4);

  // Native MKF at a fixed 55 C gives 0.7609 W + 2.5903 W = 3.3513 W winding losses at the second operating point. simulate()
  // iterates the temperature (winding 104.5 C there), so it is not that number: the same engine called natively gives 3.6832 W (3.78 W before
  // the field was solved again as the winding heats, ABT #3998).
  const losses = await masState(page, (mas) => mas.outputs.map((output) => ({ winding: output.windingLosses?.windingLosses, core: output.coreLosses?.coreLosses })));
  console.log('REAL-3 losses per operating point', JSON.stringify(losses));
  expect(losses[1].winding).toBeGreaterThan(3.6832 * 0.99);
  expect(losses[1].winding).toBeLessThan(3.6832 * 1.01);
});

// Screenshots of the offer before and after the click, for looking at (SCREENSHOT_DIR names the folder; outside the repository).
for (const width of [1920, 390]) {
  test(`REAL-4: the offer before and after the click at ${width} px, with the engine's own answers`, async ({ page }) => {
    test.setTimeout(420000);
    const dir = process.env.SCREENSHOT_DIR;
    if (!dir) throw new Error('SCREENSHOT_DIR is not set: the folder the screenshots are written to');
    await page.setViewportSize({ width, height: width > 600 ? 1080 : 844 });
    await open(page, pathFrom('OM_3527_INTO_DOT'));
    const offer = page.locator(COIL_OFFER);
    await expect(offer).toBeVisible({ timeout: 240000 });
    // The offer first says it is checking every operating point; the screenshot is of the finished offer.
    await expect(offer.locator('button')).toBeVisible({ timeout: 120000 });
    await offer.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `${dir}/real_offer_before_${width}.png` });
    await offer.locator('button').click();
    await expect(offer).toHaveCount(0, { timeout: 120000 });
    await expect.poll(() => outputsCount(page), { timeout: 240000 }).toBeGreaterThan(0);
    console.log(`REAL-4 ${width}: engine calls simulate x${await callsOf(page, 'simulate')}, invert x${await callsOf(page, 'invert_excitation_current')}, assess x${await callsOf(page, 'assess_current_sign_convention')}`);
    await page.screenshot({ path: `${dir}/real_offer_after_immediately_${width}.png` });
    // Core Info runs its own simulation: its refusal must go once the design is simulated.
    await expect(page.locator('[data-cy$="-CoreInfo-SimulationError"]')).toHaveCount(0, { timeout: 120000 });
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `${dir}/real_offer_after_${width}.png` });
  });
}
