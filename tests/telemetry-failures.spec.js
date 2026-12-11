/**
 * ABT #3504: telemetry records what failed, by a fixed code, and every adviser run's number of results.
 *
 * TEL-ADV-1: a core adviser run that proposes cores sends an 'adviser_result' event with result_count > 0.
 * TEL-ADV-2: a core adviser run that proposes nothing (a 1 mm maximum size) sends a 'failure' event with
 *   error_code ADVISER_NO_CANDIDATES and result_count 0.
 * TEL-WIZ-1: a wizard run that throws sends a 'failure' event with error_code WIZARD_RUN_FAILED, naming the wizard
 *   and the run, and the engine's text as error_message.
 * TEL-SIM-1: a Magnetic Builder simulation the engine rejects sends a 'failure' event with error_code
 *   BUILDER_SIMULATION_FAILED.
 * The /telemetry POSTs are read from the page's requests (the fixture answers them; nothing reaches a backend).
 */
import { test, expect } from './_coverage.js';
import { openWizard, runAnalytical, goToMagneticBuilder, runCoreAdviser } from './utils/index.js';
import { coreAdviseBtn } from './utils/locators.js';
import { storylineMagneticBuilderTab } from './utils/flowDriver.js';
import { adviseAllWiresAndWait } from './utils/builder-helpers.js';

const store = (name) => `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('${name}')`;

function telemetryEvents(page) {
    const events = [];
    page.on('request', (request) => {
        if (request.method() === 'POST' && request.url().endsWith('/telemetry')) {
            const body = request.postDataJSON();
            delete body.mas_data;
            events.push(body);
        }
    });
    return events;
}

test.describe('Telemetry of failures (ABT #3504)', () => {
    test.describe.configure({ timeout: 300000 });

    test('TEL-ADV-1: a core adviser run that proposes cores records its result count', async ({ page }) => {
        const events = telemetryEvents(page);
        await openWizard(page, 'Buck-link');
        await runAnalytical(page);
        await goToMagneticBuilder(page);
        await runCoreAdviser(page);
        await expect.poll(() => events.find((e) => e.event_type === 'adviser_result' && e.source === 'builder/core_adviser'),
            { timeout: 30000 }).toBeTruthy();
        const event = events.find((e) => e.event_type === 'adviser_result' && e.source === 'builder/core_adviser');
        expect(event.result_count).toBeGreaterThan(0);
        expect(event.error_code ?? null).toBeNull();
    });

    test('TEL-ADV-2: a core adviser run that proposes nothing records ADVISER_NO_CANDIDATES', async ({ page }) => {
        const events = telemetryEvents(page);
        await openWizard(page, 'Buck-link');
        await runAnalytical(page);
        await goToMagneticBuilder(page);
        await page.evaluate(`${store('mas')}.mas.inputs.designRequirements.maximumDimensions = { width: 0.001, height: 0.001, depth: 0.001 }`);
        await storylineMagneticBuilderTab(page).first().click();
        const advise = coreAdviseBtn(page);
        await expect(advise).toBeEnabled({ timeout: 60000 });
        await advise.click();
        await expect.poll(() => events.find((e) => e.event_type === 'failure' && e.source === 'builder/core_adviser'),
            { timeout: 180000 }).toBeTruthy();
        const event = events.find((e) => e.event_type === 'failure' && e.source === 'builder/core_adviser');
        expect(event.error_code).toBe('ADVISER_NO_CANDIDATES');
        expect(event.result_count).toBe(0);
    });

    test('TEL-WIZ-1: a wizard run that throws records WIZARD_RUN_FAILED', async ({ page }) => {
        const events = telemetryEvents(page);
        await openWizard(page, 'Buck-link');
        await runAnalytical(page);
        // The engine call of the next Analytical run throws (an engine refusal, as the wizards see one).
        await page.evaluate(() => {
            const wizard = window.__omFindComponent('BuckBoostWizard');
            wizard.getCalculateFn = () => () => Promise.reject(new Error('Exception: TEL-WIZ-1 refusal'));
        });
        await runAnalytical(page);
        await expect.poll(() => events.find((e) => e.event_type === 'failure' && e.error_code === 'WIZARD_RUN_FAILED'),
            { timeout: 30000 }).toBeTruthy();
        const event = events.find((e) => e.event_type === 'failure' && e.error_code === 'WIZARD_RUN_FAILED');
        expect(event.source).toMatch(/^wizard\/.+\/analytical$/);
        expect(event.error_message).toContain('TEL-WIZ-1 refusal');
    });

    test('TEL-SIM-1: a builder simulation the engine rejects records BUILDER_SIMULATION_FAILED', async ({ page }) => {
        const events = telemetryEvents(page);
        await openWizard(page, 'Buck-link');
        await runAnalytical(page);
        await goToMagneticBuilder(page);
        await runCoreAdviser(page);
        // A coil with turns: the builder simulates only a wound design.
        await adviseAllWiresAndWait(page);
        // The engine rejects the next simulation; the operating point changes so one runs.
        await page.evaluate(`(() => { const tq = ${store('magneticBuilderTaskQueue')};
            tq.simulateInEngine = () => Promise.reject(new Error('Exception: TEL-SIM-1 refusal'));
            ${store('mas')}.mas.inputs.operatingPoints[0].conditions.ambientTemperature += 5;
            ${store('state')}.resimulate(); })()`);
        await expect.poll(() => events.find((e) => e.event_type === 'failure' && e.error_code === 'BUILDER_SIMULATION_FAILED'),
            { timeout: 60000 }).toBeTruthy();
        const event = events.find((e) => e.event_type === 'failure' && e.error_code === 'BUILDER_SIMULATION_FAILED');
        expect(event.source).toBe('builder/simulate');
        expect(event.error_message).toContain('TEL-SIM-1 refusal');
    });
});
