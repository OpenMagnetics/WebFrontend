/**
 * The summary's Schematic section: the coil drawn by WebSharedComponents' drawCoilSchematic, next to
 * the Winding Termination section, on screen and in the printed datasheet.
 *
 * - The pins of each winding are labelled with the names the MAS states.
 * - What the drawing assumed is said under it: when no connection states its `end`, the first one is
 *   drawn as the start (dot) (Alf, 2026-12-13).
 * - A coil that cannot be drawn truthfully shows the reason, and the rest of the summary stays.
 * - Names from the MAS are text, never markup.
 *
 * The design is tests/fixtures/default_two_winding_pq2715.json, which states no connections: each test
 * states its own in memory. It drives the real engine committed with the web.
 */
import fs from 'node:fs';
import { loadMasFile } from './utils/flowDriver.js';
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/index.js';

const FIXTURE = new URL('./fixtures/default_two_winding_pq2715.json', import.meta.url);
const pins = (...names) => names.map((pinName) => ({ type: 'pin', pinName }));

async function openSummary(page, primaryConnections, secondaryConnections) {
  const consoleErrors = [];
  page.on('console', (message) => { if (message.type() == 'error') consoleErrors.push(message.text()); });
  const alerts = [];
  page.on('dialog', async (dialog) => { alerts.push(dialog.message()); await dialog.accept(); });

  const mas = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const [primary, secondary] = mas.magnetic.coil.functionalDescription;
  primary.connections = primaryConnections;
  secondary.connections = secondaryConnections;

  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__ != null);
  await loadMasFile(page, { name: 'design.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mas)) });
  await page.waitForURL('**/magnetic_tool**', { timeout: 120000 });
  await expect(page.locator('[data-cy$="-TotalLosses-number-label"]').first(), 'the design is simulated').toBeVisible({ timeout: 120000 });
  await page.evaluate(() => {
    const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
    pinia._s.get('state').getCurrentToolState().subsection = 'magneticSummary';
  });
  await expect(page.locator('.datasheet-container'), 'the summary renders').toBeVisible({ timeout: 30000 });
  return { consoleErrors, alerts, section: page.locator('[data-cy$="-MagneticSummary-Schematic"]'),
           terminations: page.locator('[data-cy$="-MagneticSummary-WindingTermination"] .step-description') };
}
const labels = (section) => section.locator('svg text').allTextContents();

test.describe('Schematic in the magnetic summary', () => {
  test.describe.configure({ timeout: 300000 });

  test('SUMMARY-SCHEMATIC: pins and windings are labelled, the assumed ends are said, and it prints in dark ink', async ({ page }) => {
    const { section, alerts, consoleErrors } = await openSummary(page, pins('1', '2'), pins('7', '9'));
    await expect(section, 'the section is shown').toBeVisible();
    await expect(section.locator('svg')).toBeVisible();
    expect((await labels(section)).sort()).toEqual(['1', '2', '7', '9', 'Primary, 13 T', 'Secondary, 13 T']);
    const notes = section.locator('[data-cy$="-Schematic-note-polarityFromOrder"]');
    await expect(notes, 'one note for all the windings whose ends are assumed').toHaveCount(1);
    await expect(notes).toContainText('"Primary" and "Secondary"');
    await expect(section.locator('[data-cy$="-Schematic-error"]')).toHaveCount(0);

    // Print / Save PDF prints this page: the drawing turns to dark ink on the white sheet.
    const ink = () => section.locator('svg .sch-wire').first().evaluate((wire) => getComputedStyle(wire).stroke);
    const onScreen = await ink();
    await page.emulateMedia({ media: 'print' });
    await expect(section.locator('svg')).toBeVisible();
    expect(await ink()).toBe('rgb(33, 37, 41)');
    await expect(page.locator('#header_wrapper'), 'the fixed page header does not cover the printed pages').toBeHidden();
    expect(onScreen, 'light ink on the dark screen').not.toBe('rgb(33, 37, 41)');
    expect(alerts).toEqual([]);
    expect(consoleErrors.filter((text) => /\[MagneticSummary\]|TypeError/.test(text))).toEqual([]);
  });

  test('SUMMARY-TERMINATION-ENDS: the stated end wins over the order, and a tap is called a tap', async ({ page }) => {
    const { section, terminations } = await openSummary(page,
      [{ type: 'pin', pinName: '1', end: 'finish' }, { type: 'pin', pinName: '2', end: 'start' }],
      [{ type: 'pin', pinName: '3', end: 'start' }, { type: 'pin', pinName: '4', end: 'tap' }, { type: 'pin', pinName: '5', end: 'finish' }]);
    await expect(terminations).toHaveText(['End of Primary to Pin 1', 'Start of Primary to Pin 2',
                                           'Start of Secondary to Pin 3', 'Tap of Secondary to Pin 4', 'End of Secondary to Pin 5']);
    await expect(section.locator('svg')).toBeVisible();
  });

  test('SUMMARY-SCHEMATIC-NO-PINS: windings that state no connections share one note', async ({ page }) => {
    const { section, terminations } = await openSummary(page, undefined, undefined);
    await expect(section.locator('.schematic-note')).toHaveCount(1);
    await expect(section.locator('.schematic-note')).toContainText('No connections are stated for "Primary" and "Secondary"');
    await expect(terminations).toHaveCount(0);
  });

  test('SUMMARY-SCHEMATIC-REFUSED: a coil that cannot be drawn shows the reason and leaves the summary working', async ({ page }) => {
    // Three connections without `end`: which one is the tap cannot be known.
    const { section, terminations, consoleErrors } = await openSummary(page, pins('1', '2'), pins('3', '4', '5'));
    await expect(terminations.nth(2), 'no end is invented').toHaveText('Unstated end of Secondary to Pin 3');
    const reason = section.locator('[data-cy$="-Schematic-error"]');
    await expect(reason).toBeVisible();
    await expect(reason).toContainText('"Secondary" has 3 connections');
    await expect(section.locator('svg'), 'no drawing').toHaveCount(0);
    await expect(page.locator('.document-footer'), 'the rest of the summary is there').toBeVisible();
    expect(consoleErrors.some((text) => text.includes('[MagneticSummary]')), 'the error reaches the console').toBe(true);
  });

  test('SUMMARY-SCHEMATIC-ESCAPED: a pin name with markup is drawn as text', async ({ page }) => {
    const name = '<img src=x onerror=alert(1)>';
    const { section, alerts } = await openSummary(page, pins(name, '2'), pins('3', '4'));
    expect(await labels(section)).toContain(name);
    await expect(section.locator('img')).toHaveCount(0);
    expect(alerts).toEqual([]);
  });
});
