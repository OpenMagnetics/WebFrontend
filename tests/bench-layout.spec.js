/**
 * The Build bench fits (design-flow plan 1, P17): the overflow audit mb-layouts ran on the five classic builder
 * layouts (ABT #1121), run on the bench, the one layout of the new flow, at the same widths (1500 and 1280 px,
 * 950 px high). Alf, 2026-12-06: mb-layouts retires at P17, after a bench overflow audit.
 *
 * BENCH-16: on a finished design (made in the flow: Specify, Design Magnetic, core and wires advised on the
 *           bench), in each state a user puts the bench in (as opened, each part's editor open, the spec sheet
 *           open, each dock tab open) nothing is drawn outside its region, no two regions overlap, the three
 *           columns start at one height, and the page never scrolls sideways. The bench's columns scroll, so a
 *           part below a column's fold is scrolled to, not drawn outside (auditGeometry's `scrollable`).
 *           And the numbers a user reads on the bench are shown whole: every value of the results strip and the
 *           next-step line with its button are neither cut with "..." nor clipped, in every state at both
 *           widths (Alf, 2026-12-08: at 1280 px they were ellipsised).
 *           So are the labels of the structure column, folded and open ("Arrangement" was cut folded at 1280 px).
 */
import { test, expect } from './_coverage.js';
import { getWizard, runAnalytical, collectConsoleErrors, expectNoConsoleErrors } from './utils/index.js';
import { openWizardInSpecify, designMagneticToBench, adviseOnBench, expectSaneResults } from './utils/designFlow.js';
import { BENCH, benchNode, benchLayout } from './utils/flowDriver.js';
import { auditGeometry, BENCH_REGIONS } from './utils/layouts.js';
import { waitForStableLayout } from './utils/activity.js';

const STRUCTURE_FOLD = `[data-cy="${BENCH}-Bench-Structure-fold"]`;
const SHEET_FOLD = `[data-cy="${BENCH}-Bench-SpecSheet-fold"]`;
const DOCK_TABS = ['numbers', 'graphs', 'loop', 'thermal'];

async function setFold(page, selector, open) {
    const fold = page.locator(selector);
    if ((await fold.getAttribute('aria-expanded')) !== String(open)) await fold.click();
    await expect(fold).toHaveAttribute('aria-expanded', String(open));
}

/** The strip's values and the next-step line with its button, each with the part of it that is not shown (in px). */
const clippedText = (bench) => {
    const selectors = [
        `[data-cy^="${bench}-Bench-Results-"][data-cy$="-value"]`,
        `[data-cy="${bench}-Bench-Next"]`,
        `[data-cy="${bench}-Bench-Next-button"]`,
    ];
    const clipped = [];
    for (const element of document.querySelectorAll(selectors.join(', '))) {
        const box = element.getBoundingClientRect();
        if (box.width < 1 || box.height < 1) {
            clipped.push({ dataCy: element.dataset.cy, text: element.textContent.trim(), hidden: true });
            continue;
        }
        const wide = element.scrollWidth - element.clientWidth;
        const tall = element.scrollHeight - element.clientHeight;
        if (wide > 1 || tall > 1) clipped.push({ dataCy: element.dataset.cy, text: element.textContent.trim(), wide, tall });
    }
    // The structure column, folded or open: every label of it is shown whole, none pushed past its node or the column.
    const structure = document.querySelector(`[data-cy="${bench}-Bench-Structure"]`);
    if (structure != null) {
        const columnRight = structure.getBoundingClientRect().right;
        const labels = structure.querySelectorAll('.bench-bar, .bench-kind, .bench-node, .bench-node-title, .bench-node-line');
        for (const element of labels) {
            const box = element.getBoundingClientRect();
            if (box.width < 1 || box.height < 1) continue;
            const wide = element.scrollWidth - element.clientWidth;
            const beyond = box.right - columnRight;
            if (wide > 1 || beyond > 1) clipped.push({ dataCy: element.closest('[data-cy]')?.dataset.cy, text: element.textContent.trim(), wide, beyond });
        }
        const wide = structure.scrollWidth - structure.clientWidth;
        if (wide > 1) clipped.push({ dataCy: structure.dataset.cy, text: 'the structure column', wide });
    }
    return clipped;
};

/** The states a user puts the bench in, each set from the one before; returns their names in order. */
function benchStates(page) {
    return [
        ['structure and sheet folded', async () => {
            await setFold(page, STRUCTURE_FOLD, false);
            await setFold(page, SHEET_FOLD, false);
        }],
        ...['core', 'windings', 'arrangement'].map((part) => [`${part} editor open`, async () => {
            await benchNode(page, part).click();
            await expect(benchNode(page, part)).toHaveAttribute('aria-expanded', 'true');
        }]),
        ['spec sheet open', async () => {
            await setFold(page, STRUCTURE_FOLD, true);
            await setFold(page, SHEET_FOLD, true);
        }],
        ...DOCK_TABS.map((tab) => [`dock: ${tab}`, async () => {
            await setFold(page, SHEET_FOLD, false);
            await page.locator(`[data-cy="${BENCH}-Bench-Dock-tab-${tab}"]`).click();
            await expect(page.locator(`[data-cy="${BENCH}-Bench-Dock-${tab}"]`)).toBeVisible({ timeout: 60000 });
        }]),
    ];
}

test.describe('Build bench layout', () => {
    test.describe.configure({ timeout: 600000 });

    test('BENCH-16: nothing overflows, overlaps, sits out of line or is cut short on the bench at 1500 and 1280 px', async ({ page }) => {
        const errors = collectConsoleErrors(page);
        await page.setViewportSize({ width: 1500, height: 950 });
        await openWizardInSpecify(page, getWizard('buck'));
        await runAnalytical(page);
        await designMagneticToBench(page);
        await adviseOnBench(page);
        await expectSaneResults(page);

        const found = [];
        for (const width of [1500, 1280]) {
            await page.setViewportSize({ width, height: 950 });
            for (const [state, enter] of benchStates(page)) {
                await enter();
                await expect(benchLayout(page)).toBeVisible();
                await waitForStableLayout(page, BENCH_REGIONS);
                const audit = await page.evaluate(auditGeometry, { cards: BENCH_REGIONS, scrollable: true });
                const where = `${state} at ${width}px`;
                if (audit.pageOverflow != null) found.push({ where, pageOverflow: audit.pageOverflow });
                for (const kind of ['escaping', 'overlaps', 'misaligned']) {
                    for (const finding of audit[kind]) found.push({ where, kind, ...finding });
                }
                for (const finding of await page.evaluate(clippedText, BENCH)) found.push({ where, kind: 'clipped text', ...finding });
            }
        }
        expect(found, `the bench must fit:\n${found.map((f) => JSON.stringify(f)).join('\n')}`).toEqual([]);
        expectNoConsoleErrors(errors);
    });
});
