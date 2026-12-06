/**
 * The physics views of the design flow (design-flow P10, with P9's engine bindings) and the manufacturability
 * report in Verify (P13). Every picture and judgement is MKF's; these check that the web shows the engine's own
 * answer for the design open, and keeps what the engine draws.
 *
 * BENCH-12: the bench draws the flux density in the core (peak), the core loss density and the wire losses, each
 *           MKF's drawing with its colour bar.
 * BENCH-13: the dock's "Time and B-H loop" shows MKF's loop and waveforms over the period, still animated
 *           (their SMIL <animate> survives sanitizing), and "Thermal circuit" MKF's thermal network.
 * SVGANIM-1: the animation-keeping sanitizer keeps an <animate> that moves geometry, and drops one that animates
 *           an href to javascript:, a <script>, and a colour animated to a url().
 * VER-3: Verify's "Can it be made" shows MKF's manufacturability report of the design: the same counts, every rule
 *        that applies in its row with MKF's status, failures first.
 * BENCH-14: a design whose copper does not fit (PQ 65, stacked sections, real winding: MKF test design abt1533): the
 *        dock's fit problems are MKF's own (calculate_fit_problems), one line each; and a request for the arrangement
 *        with the fit view (what a fit finding's "Go to" sends, from the sheet or from Verify) opens them on the
 *        geometry. (MKF's analyze_results does not raise TURNS_OUTSIDE_WINDOW for this design: it judges the stored
 *        coil, the drawing the display wind; filed for MKF, so the sheet's own row cannot start this test.)
 * BENCH-15: the bench draws the whole cross-section (MKF painterWholeSection, P8): every turn also at the far side of
 *        the core, while the classic builder keeps its half section.
 */
import { test, expect } from './_coverage.js';
import { openWizard, runAnalytical, goToMagneticBuilder, runCoreAdviser } from './utils/index.js';
import { adviseAllWiresAndWait } from './utils/builder-helpers.js';
import { switchDesignFlow } from './utils/designFlow.js';
import fs from 'node:fs';

const MB = 'BuildBench-MagneticBuilder';
const masOf = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas`;

async function buckOnBench(page) {
    await openWizard(page, 'Buck-link');
    await runAnalytical(page);
    await goToMagneticBuilder(page);
    await runCoreAdviser(page);
    await adviseAllWiresAndWait(page);
    await switchDesignFlow(page);
    await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
}

async function chooseView(page, mode) {
    const popover = page.locator(`[data-cy="${MB}-Bench-View-popover"]`);
    if (!(await popover.isVisible())) await page.locator(`[data-cy="${MB}-Bench-View-button"]`).click();
    await page.locator(`[data-cy="${MB}-Bench-lens-${mode}"]`).click();
    await page.locator(`[data-cy="${MB}-Bench-View-button"]`).click();
    await expect(popover).toBeHidden();
}

test.describe('Physics views and manufacturability', () => {
    test.describe.configure({ timeout: 300000 });

    test('BENCH-12: the bench draws B in the core, the core loss density and the wire losses with MKF', async ({ page }) => {
        await buckOnBench(page);
        // The colour bar's unit says which map MKF drew.
        for (const [mode, label, unit] of [['core_flux_density', 'B in core', /mT/], ['core_loss_density', 'Core loss density', /W\/m3/], ['wires_losses', 'Wire losses', null]]) {
            await chooseView(page, mode);
            const drawing = page.locator(`[data-cy="${MB}-Bench-drawing-${mode}"]`);
            await expect(drawing.locator('svg').first()).toBeVisible({ timeout: 120000 });
            if (unit != null) await expect(drawing).toContainText(unit);
            await expect(page.locator(`[data-cy="${MB}-Bench-View-summary"]`)).toHaveText(`Section, ${label}`);
        }
    });

    test('BENCH-13: the B-H loop over the period stays animated, and the thermal circuit is MKF\'s', async ({ page }) => {
        await buckOnBench(page);
        await page.locator(`[data-cy="${MB}-Bench-Dock-tab-loop"]`).click();
        for (const key of ['bhLoopAnimation', 'bhWaveformAnimation']) {
            const item = page.locator(`[data-cy="${MB}-Bench-Drawings-${key}"]`);
            await expect(item).toHaveAttribute('data-state', 'drawn', { timeout: 120000 });
            expect(await item.locator('svg animate').count(), `${key} keeps its animation`).toBeGreaterThan(0);
        }
        await expect(page.locator(`[data-cy="${MB}-Bench-Drawings-bhLoopAnimation"]`)).toContainText('H (A/m)');

        await page.locator(`[data-cy="${MB}-Bench-Dock-tab-thermal"]`).click();
        const thermal = page.locator(`[data-cy="${MB}-Bench-Drawings-thermalCircuit"]`);
        await expect(thermal).toHaveAttribute('data-state', 'drawn', { timeout: 120000 });
        await expect(thermal).toContainText('K/W');
    });

    test('SVGANIM-1: the animation-keeping sanitizer keeps motion and drops what could run code', async ({ page }) => {
        await page.goto('/');
        const kept = await page.evaluate(async () => {
            const { sanitizeAnimatedSvg } = await import('/WebSharedComponents/assets/js/sanitize.js');
            const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">'
                + '<circle cx="1" cy="1" r="1"><animate attributeName="cx" dur="2s" values="1;2;3" repeatCount="indefinite"/></circle>'
                + '<a href="#x"><text>t</text><animate attributeName="href" values="javascript:alert(1)"/></a>'
                + '<rect><animate attributeName="fill" values="url(javascript:alert(2))"/></rect>'
                + '<script>alert(3)</script></svg>';
            const out = document.createElement('div');
            out.innerHTML = sanitizeAnimatedSvg(svg);
            return {
                animates: [...out.querySelectorAll('animate')].map((a) => a.getAttribute('attributeName')),
                values: out.querySelector('animate')?.getAttribute('values'),
                scripts: out.querySelectorAll('script').length,
                javascript: /javascript:/i.test(out.innerHTML),
            };
        });
        expect(kept).toEqual({ animates: ['cx'], values: '1;2;3', scripts: 0, javascript: false });
    });

    test('VER-3: Verify shows MKF\'s manufacturability report of the design, failures first', async ({ page }) => {
        await buckOnBench(page);
        await page.locator('[data-cy="DesignFlow-stage-verify"]').click();
        await expect(page).toHaveURL(/\/verify$/);
        const counts = page.locator('[data-cy="Verify-Manufacturability-counts"]');
        await expect(counts).toBeVisible({ timeout: 120000 });

        // The engine's own report for the MAS as Verify has it now.
        const report = await page.evaluate(async (masExpression) => {
            const { waitForMkf } = await import('/WebSharedComponents/assets/js/mkfRuntime.js');
            const mkf = await waitForMkf();
            return JSON.parse(await mkf.calculate_manufacturability_report(JSON.stringify(eval(masExpression))));
        }, masOf);
        await expect(counts).toContainText(`${report.numberFails} fail, ${report.numberWarnings} to look at, ${report.numberPass} pass`);
        const applying = report.findings.filter((finding) => finding.status !== 'NOT_APPLICABLE');
        const rows = page.locator('[data-cy^="Verify-Manufacturability-rule-"]');
        await expect(rows).toHaveCount(applying.length);
        const shown = await rows.evaluateAll((els) => els.map((el) => [el.dataset.cy.replace('Verify-Manufacturability-rule-', ''), el.dataset.status]));
        expect(new Map(shown)).toEqual(new Map(applying.map((finding) => [finding.ruleId, finding.status])));
        const order = ['FAIL', 'WARNING', 'INFORMATIONAL', 'PASS', 'NOT_EVALUATED'];
        const ranks = shown.map(([, status]) => order.indexOf(status));
        expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    });

    test('BENCH-14: a finding about copper that does not fit opens the fit problems, MKF\'s own', async ({ page }) => {
        await page.goto('/');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        // The design is unfit with real winding on, as MKF's own test sets it up.
        await page.evaluate(`document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('settings').magneticBuilderSettings.useRealWindingGeometry = true`);
        await page.locator('[data-cy="Header-New"]').click();
        await page.locator('[data-cy="Header-New-file"]').click();
        await page.locator('[data-cy="Specify-file-input"]').setInputFiles({
            name: 'pq65_unfit.json', mimeType: 'application/json',
            buffer: fs.readFileSync(new URL('./fixtures/pq65_stacked_sections_real_winding_unfit.json', import.meta.url)),
        });
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });

        // What a fit finding's "Go to" sends (SpecSheet emits the part and its view; Verify stores the same request).
        await page.evaluate(`document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('magneticBuilderTaskQueue').benchPartRequested('arrangement', 'fitProblems')`);
        await page.locator('[data-cy="DesignFlow-stage-verify"]').click();
        await expect(page).toHaveURL(/\/verify$/);
        await page.locator('[data-cy="DesignFlow-stage-build"]').click();
        await expect(page).toHaveURL(/\/build$/);
        await expect(page.locator(`[data-cy="${MB}-Bench-Dock-fit"]`)).toBeVisible({ timeout: 60000 });

        const summary = page.locator(`[data-cy="${MB}-Bench-Fit-summary"]`);
        await expect(summary).toBeVisible({ timeout: 120000 });
        const engine = await page.evaluate(async (masExpression) => {
            const { waitForMkf } = await import('/WebSharedComponents/assets/js/mkfRuntime.js');
            const mkf = await waitForMkf();
            return JSON.parse(await mkf.calculate_fit_problems(JSON.stringify(eval(masExpression).magnetic)));
        }, masOf);
        expect(engine.turnsOutsideWindow.length).toBeGreaterThan(0);
        await expect(summary).toHaveAttribute('data-count', String(engine.copperOverlaps.length + engine.turnsOutsideWindow.length));
        await expect(summary).toHaveAttribute('data-fits', String(engine.windingFits));
        await expect(page.locator(`[data-cy^="${MB}-Bench-Fit-outside-"]`)).toHaveCount(engine.turnsOutsideWindow.length);
        await expect(page.locator(`[data-cy="${MB}-Bench-View-summary"]`)).toHaveText('Section, Geometry');
    });

    test('BENCH-15: the bench draws the whole section, the classic builder the half', async ({ page }) => {
        await openWizard(page, 'Buck-link');
        await runAnalytical(page);
        await goToMagneticBuilder(page);
        await runCoreAdviser(page);
        await adviseAllWiresAndWait(page);
        const farSide = (root) => root.evaluate((el) => [...el.querySelectorAll('svg title')].filter((t) => /\(far side\)/.test(t.textContent)).length);
        // The classic builder's drawing (every 2D drawing's plot area carries this data-cy).
        const classic = page.locator('[data-cy="MagneticAdvise-core-field-plot-image"]').first();
        await expect(classic.locator('svg title').first()).toBeAttached({ timeout: 60000 });
        expect(await farSide(classic), 'the classic drawing is a half section').toBe(0);

        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        const drawing = page.locator(`[data-cy="${MB}-Bench-drawing-basic"]`);
        await expect(drawing.locator('svg').first()).toBeVisible({ timeout: 60000 });
        // Every turn of the coil is drawn at the far side too (MKF names it '<turn> (far side)').
        const turns = await page.evaluate(`${masOf}.magnetic.coil.turnsDescription.map((t) => t.name)`);
        const farSideNames = () => drawing.evaluate((el) => [...new Set([...el.querySelectorAll('svg title')]
            .map((t) => t.textContent.match(/^(.*) \(far side\)$/)?.[1]).filter(Boolean))].sort());
        await expect.poll(farSideNames, { timeout: 60000 }).toEqual([...turns].sort());
    });
});
