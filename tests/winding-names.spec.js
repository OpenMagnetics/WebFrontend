/**
 * One name per winding, on every screen (ABT #3580).
 *
 * NAMES-1: a flyback with one output calls its windings Primary and Secondary in the converter page's graphs and
 *          diagnostics table, in the design, in the bench's structure and on its winding tabs; the output fields'
 *          labels are written in full and fit.
 * NAMES-2: with two outputs they are Primary, Secondary 1 and Secondary 2, in the same places.
 * NAMES-3: a centre-tapped asymmetric half bridge still groups its two secondary halves (their names reach the
 *          grouping renamed too).
 * NAMES-4: the rule itself (imports the source module, so it needs the dev server).
 */
import { test, expect } from './_coverage.js';
import { openWizardInSpecify, designMagneticToBench, adviseOnBench } from './utils/designFlow.js';
import { getWizard, runAnalytical } from './utils/index.js';
import { pickOption } from './utils/builder-helpers.js';
import { benchLayout, benchNode } from './utils/flowDriver.js';

const coil = (page) => page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia
    ._s.get('mas').mas.magnetic.coil.functionalDescription.map(({ name, woundWith }) => ({ name, woundWith })));

/** The legend/series names the converter page's graphs draw. */
const graphNames = (page) => page.evaluate(() => {
    const found = new Set();
    const visit = (vnode) => {
        const instance = vnode?.component;
        const data = instance?.data;
        if (Array.isArray(data?.magneticWaveforms)) {
            for (const point of data.magneticWaveforms) for (const wave of point.waveforms) found.add(wave.label.replace(/ (Voltage|Current)$/, ''));
        }
        if (instance?.subTree) visit(instance.subTree);
        if (Array.isArray(vnode?.children)) vnode.children.forEach((child) => typeof child === 'object' && visit(child));
        if (vnode?.suspense?.activeBranch) visit(vnode.suspense.activeBranch);
    };
    visit(document.querySelector('#app').__vue_app__._container._vnode);
    return [...found];
});

async function namesOnEveryScreen(page, prefix, names) {
    expect(await graphNames(page), 'the graphs').toEqual(names);
    await expect(page.locator(`[data-cy="${prefix}-KhDiagnostics-windings"]`).first().locator('thead th'), 'the diagnostics table')
        .toHaveText(['Quantity', 'Unit', ...names]);
    await designMagneticToBench(page);
    await expect(benchLayout(page)).toBeVisible();
    expect((await coil(page)).map((winding) => winding.name), 'the design').toEqual(names);
    for (const name of names) await expect(benchNode(page, 'windings'), 'the bench structure').toContainText(name);
    await expect(benchNode(page, 'windings')).not.toContainText('Secondary 0');
    // The tabs are there once the core and the wires are.
    await adviseOnBench(page);
    if (await benchNode(page, 'windings').getAttribute('aria-expanded') !== 'true') await benchNode(page, 'windings').click();
    await expect(page.locator('.winding-selector:visible').first().locator('button'), 'the winding tabs').toHaveText(names, { timeout: 60000 });
    await page.screenshot({ path: `test-results/names-${names.length}.png` });
}

test.describe('Winding names', () => {
    test.describe.configure({ timeout: 300000 });

    test('NAMES-1: one output is Secondary on every screen', async ({ page }) => {
        const wizard = getWizard('flyback');
        await page.setViewportSize({ width: 1500, height: 900 });
        await openWizardInSpecify(page, wizard);
        await runAnalytical(page);
        await page.screenshot({ path: 'test-results/names-wizard.png' });
        // Each label on one line: not cut with an ellipsis, not broken inside the word.
        const labels = await page.evaluate(() => [...document.querySelectorAll('.wizard-container label')]
            .filter((node) => ['Voltage', 'Current', 'Number of outputs'].includes(node.textContent.trim()) && node.offsetParent != null)
            .map((node) => {
                const text = document.createRange();
                text.selectNodeContents(node);
                return { text: node.textContent.trim(), lines: new Set([...text.getClientRects()].map((line) => Math.round(line.top))).size,
                    cut: node.scrollWidth > node.clientWidth + 1 };
            }));
        expect(labels).toEqual(['Number of outputs', 'Voltage', 'Current'].map((text) => ({ text, lines: 1, cut: false })));
        await namesOnEveryScreen(page, wizard.wizardPrefix, ['Primary', 'Secondary']);
    });

    test('NAMES-2: two outputs are Secondary 1 and Secondary 2', async ({ page }) => {
        const wizard = getWizard('flyback');
        await openWizardInSpecify(page, wizard);
        await pickOption(page, 'FlybackWizard-NumberOutputs', '2');
        await runAnalytical(page);
        await namesOnEveryScreen(page, wizard.wizardPrefix, ['Primary', 'Secondary 1', 'Secondary 2']);
    });

    test('NAMES-3: the halves of a centre-tapped secondary stay grouped', async ({ page }) => {
        const wizard = getWizard('ahb');
        await openWizardInSpecify(page, wizard);
        await runAnalytical(page);
        await designMagneticToBench(page);
        await expect(benchLayout(page)).toBeVisible();
        expect(await coil(page)).toEqual([{ name: 'Primary', woundWith: undefined },
            { name: 'Secondary Half 1', woundWith: ['Secondary Half 2'] }, { name: 'Secondary Half 2', woundWith: ['Secondary Half 1'] }]);
    });

    test('NAMES-4: the rule', async ({ page }) => {
        await page.goto('/');
        const renamed = await page.evaluate(async () => {
            const { windingNamesFromEngine: rule } = await import('/WebSharedComponents/assets/js/windingNames.js');
            return [['Primary'], ['Primary', 'Secondary'], ['Line', 'Neutral'], ['Primary', 'Secondary 0'], ['Primary', 'Secondary 0', 'Secondary 1'],
                ['Primary', 'Demagnetization winding', 'Secondary 0'], ['Primary', 'Secondary 0a', 'Secondary 0b'],
                ['Primary Half 1', 'Primary Half 2', 'Secondary 0 Half 1', 'Secondary 0 Half 2', 'Secondary 1 Half 1', 'Secondary 1 Half 2'],
                ['Primary', 'Secondary 1', 'Secondary 2']].map(rule);
        });
        expect(renamed).toEqual([['Primary'], ['Primary', 'Secondary'], ['Line', 'Neutral'], ['Primary', 'Secondary'], ['Primary', 'Secondary 1', 'Secondary 2'],
            ['Primary', 'Demagnetization winding', 'Secondary'], ['Primary', 'Secondary Half 1', 'Secondary Half 2'],
            ['Primary Half 1', 'Primary Half 2', 'Secondary 1 Half 1', 'Secondary 1 Half 2', 'Secondary 2 Half 1', 'Secondary 2 Half 2'],
            ['Primary', 'Secondary 1', 'Secondary 2']]);
    });
});
