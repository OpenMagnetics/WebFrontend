/**
 * The cross-referencer engine and the operating point it scores at.
 *
 * XREF-ENGINE-1 (ABT #3478): a first visit to /core_cross_referencer downloads libCrossReferencers.wasm.wasm ONCE
 *   (it was six times, one module instance per cross-referencer component) and shows alternatives.
 * XREF-ENGINE-2 (ABT #3478): Explore with the flow on and no design open does not download it at all (it was three
 *   times, at import of the components, before anything was asked of them).
 * XREF-OP-1 (ABT #3479): a first visit, whose design has no operating point, gets the default point (waveforms and
 *   processed values that agree) and alternatives, with no "There are no operating points" and no console error.
 */
import { test, expect } from './_coverage.js';
import { BASE_URL, isBenign } from './utils.js';
import { switchDesignFlow } from './utils/designFlow.js';

const ENGINE_WASM = 'libCrossReferencers.wasm.wasm';

function watch(page) {
    const seen = { engineRequests: 0, errors: [] };
    page.on('request', (r) => { if (r.url().includes(ENGINE_WASM)) seen.engineRequests += 1; });
    page.on('console', (m) => { if (m.type() === 'error' && !isBenign(m.text())) seen.errors.push(m.text()); });
    page.on('pageerror', (e) => seen.errors.push(e.message));
    return seen;
}

const resultRows = (page) => page.locator('[data-cy="CrossReferencer-results-panel"] tr');

test.describe('Cross-referencer engine', () => {
    test.describe.configure({ timeout: 180000 });

    test('XREF-ENGINE-1: a first visit to the core cross-referencer downloads its engine once', async ({ page }) => {
        const seen = watch(page);
        await page.goto(`${BASE_URL}/core_cross_referencer`);
        await expect(resultRows(page).first(), 'alternatives are shown').toBeVisible({ timeout: 150000 });
        await page.waitForLoadState('networkidle');
        expect(seen.engineRequests, `${ENGINE_WASM} requests`).toBe(1);
        expect(seen.errors).toEqual([]);
    });

    test('XREF-ENGINE-2: Explore with no design open does not download the cross-referencer engine', async ({ page }) => {
        const seen = watch(page);
        await page.goto(`${BASE_URL}/`);
        await switchDesignFlow(page);
        await page.goto(`${BASE_URL}/explore`);
        await expect(page.locator('[data-cy="Explore-no-design"]')).toBeVisible({ timeout: 60000 });
        await page.waitForLoadState('networkidle');
        expect(seen.engineRequests, `${ENGINE_WASM} requests`).toBe(0);
        expect(seen.errors).toEqual([]);
    });

    test('XREF-OP-1: a design with no operating point is cross-referenced at the default point', async ({ page }) => {
        const seen = watch(page);
        await page.goto(`${BASE_URL}/core_cross_referencer`);
        await expect(resultRows(page).first(), 'alternatives are shown').toBeVisible({ timeout: 150000 });
        const op = await page.evaluate(() => {
            const ops = window.__omFindComponent('CoreCrossReferencer').masStore.mas.inputs.operatingPoints;
            const e = ops[0].excitationsPerWinding[0];
            return { count: ops.length, frequency: e.frequency, current: e.current.processed, voltage: e.voltage.processed,
                     currentData: e.current.waveform.data, voltageData: e.voltage.waveform.data };
        });
        expect(op.count).toBe(1);
        expect(op.frequency).toBe(100000);
        // The waveforms and the processed values describe the same signals.
        expect(op.current.peakToPeak).toBeCloseTo(Math.max(...op.currentData) - Math.min(...op.currentData), 9);
        expect(op.voltage.peakToPeak).toBeCloseTo(Math.max(...op.voltageData) - Math.min(...op.voltageData), 9);
        const messages = (await page.locator('[data-cy$="-ErrorMessage"]').allTextContents()).join(' ');
        expect(messages).not.toContain('no operating points');
        expect(seen.errors).toEqual([]);
    });
});
