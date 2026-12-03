/**
 * ABT #1652: core losses outside a material's fitted Steinmetz span. Extrapolation is ON by
 * default for manual work (decided with the maintainer) and persisted: the builder calculates
 * and the engine log reports every extrapolation as a warning. Switched off, the engine refuses
 * and the builder says why.
 *
 * ABT #1708: the switch changes what the engine computes, not the design, so with auto-simulation
 * on nothing re-ran it and the builder kept the previous run's results and log.
 *
 * Fixture: PQ 27/15 in material 95 (Steinmetz fitted 100-500 kHz) at 1 MHz.
 */
import { loadMasFile } from './utils/flowDriver.js';
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/env.js';
import { engineLogRecords, BUILDER_SOURCES } from './utils/index.js';

const FIXTURE = new URL('./fixtures/pq2715_95_1mhz_outside_steinmetz_span.json', import.meta.url).pathname;

async function openApp(page) {
    await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForFunction(() => !window.location.pathname.includes('engine_loader'), null, { timeout: 60000 });
}

async function loadFixtureIntoBuilder(page) {
    await loadMasFile(page, FIXTURE);
    await page.waitForURL('**/magnetic_tool**', { timeout: 60000 });
    await page.evaluate(() => {
        document.querySelector('#app').__vue_app__.config.globalProperties.$stateStore.setCurrentToolSubsection('magneticBuilder');
    });
    await expect(page.locator('[data-cy$="-Core-Advise-button"]').first()).toBeVisible({ timeout: 30000 });
}

const persistedChoice = (page) => page.evaluate(() =>
    document.querySelector('#app').__vue_app__.config.globalProperties.$settingsStore.magneticBuilderSettings.allowMaterialDataExtrapolation);

test.describe('Material data extrapolation (ABT #1652)', () => {
    test.describe.configure({ timeout: 180000 });

    test('EXTRAP-1: on by default, the builder calculates and the engine log names the extrapolated data', async ({ page }) => {
        await openApp(page);
        expect(await persistedChoice(page)).toBe(true);
        await loadFixtureIntoBuilder(page);
        // The log is reachable while extrapolation is allowed, even with the panel itself off,
        // and fills in as the engine reports (other warnings, e.g. catalogue aliases, may come first).
        await page.locator('[data-cy="EngineLogPanel-toggle"]').click({ timeout: 60000 });
        await expect(page.locator('[data-cy="EngineLogPanel-extrapolating"]')).toBeVisible();
        const record = page.locator('[data-cy="EngineLogPanel-record"]').filter({ hasText: 'Material 95' }).first();
        await expect(record).toBeVisible({ timeout: 120000 });
        await expect(record).toContainText('extrapolated');
        // One row per message, however many times the builder asks; the value asked is the part MKF
        // keeps apart (the record's detail), shown in the row's tooltip as of its latest repeat.
        await expect(record).toContainText('100 kHz to 500 kHz');
        await expect(record.locator('[data-cy="EngineLogPanel-record-detail"]')).toHaveAttribute('aria-label', /^latest: asked at 1 MHz, above that span/);
        const extrapolations = (await engineLogRecords(page, { level: 'WARNING' })).filter((r) => r.message.startsWith('Material 95: its Steinmetz loss coefficients'));
        expect(extrapolations, 'one record for the material, counting its repeats').toHaveLength(1);
        expect(extrapolations[0].latestDetail).toBe('asked at 1 MHz, above that span');
        // The engine's error code is the record's code (the message is the readable part).
        expect((await engineLogRecords(page, { source: BUILDER_SOURCES, level: 'ERROR' })).filter((r) => r.code === 'MATERIAL_FREQUENCY_OUT_OF_SPAN')).toEqual([]);
    });

    test('EXTRAP-2: switched off (and kept off across a reload), the engine refuses and the builder says why', async ({ page }) => {
        await openApp(page);
        await page.evaluate(() => {
            document.querySelector('#app').__vue_app__.config.globalProperties.$settingsStore.magneticBuilderSettings.allowMaterialDataExtrapolation = false;
        });
        await openApp(page);
        expect(await persistedChoice(page)).toBe(false);
        await loadFixtureIntoBuilder(page);
        // ... in the Engine log (Alf, 2026-10-22: not a banner over the cards).
        await expect.poll(async () => (await engineLogRecords(page, { source: BUILDER_SOURCES, level: 'ERROR' })).some((r) => r.code === 'MATERIAL_FREQUENCY_OUT_OF_SPAN'),
            { timeout: 120000 }).toBe(true);
    });
    test('EXTRAP-3: switching it off with auto-simulation on runs the builder again, which the engine now refuses', async ({ page }) => {
        await openApp(page);
        expect(await persistedChoice(page)).toBe(true);
        await loadFixtureIntoBuilder(page);
        // The first run, extrapolated: its warning is in the log and no refusal is.
        await expect.poll(async () => (await engineLogRecords(page, { level: 'WARNING' })).some((r) => r.message.startsWith('Material 95: its Steinmetz loss coefficients')),
            { timeout: 120000 }).toBe(true);
        expect((await engineLogRecords(page, { source: BUILDER_SOURCES, level: 'ERROR' })).filter((r) => r.code === 'MATERIAL_FREQUENCY_OUT_OF_SPAN')).toEqual([]);
        expect(await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('magneticBuilderSettings').enableAutoSimulation)).toBe(true);
        // Count the builder's calculations started from here on (counted when called: with
        // extrapolation off the engine refuses, so they reject and an after() hook never runs).
        await page.evaluate(() => {
            const taskQueue = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('magneticBuilderTaskQueue');
            window.__extrap3Runs = 0;
            taskQueue.$onAction(({ name }) => {
                if (name === 'simulate' || name === 'calculateCoreLosses') window.__extrap3Runs += 1;
            });
        });
        await page.locator('[data-cy$="settings-modal-button"]').first().click();
        const toggle = page.locator('[data-cy="Settings-Modal-allow-material-data-extrapolation-switch"]');
        await expect(toggle).toBeVisible({ timeout: 10000 });
        await toggle.click();
        await expect.poll(() => persistedChoice(page), { timeout: 10000 }).toBe(false);
        // Nothing else changed, so these runs come from the switch alone.
        await expect.poll(() => page.evaluate(() => window.__extrap3Runs), { timeout: 60000 }).toBeGreaterThan(0);
        await expect.poll(async () => (await engineLogRecords(page, { source: BUILDER_SOURCES, level: 'ERROR' })).some((r) => r.code === 'MATERIAL_FREQUENCY_OUT_OF_SPAN'),
            { timeout: 120000 }).toBe(true);
    });
});
