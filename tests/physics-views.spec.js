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
 */
import { test, expect } from './_coverage.js';
import { openWizard, runAnalytical, goToMagneticBuilder, runCoreAdviser } from './utils/index.js';
import { adviseAllWiresAndWait } from './utils/builder-helpers.js';
import { switchDesignFlow } from './utils/designFlow.js';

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
});
