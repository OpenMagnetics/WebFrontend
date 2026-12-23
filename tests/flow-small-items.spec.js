/**
 * The smaller items of the GUI review of 2026-12-22 (ABT #3920, #3926), on the design flow.
 *
 * FLOW-NEXT-1: the canvas says what will be drawn, then draws the core before a coil exists; Verify's line leads on
 *              to Release when nothing fails; Release says what still fails.
 * FLOW-MENU-1: Escape closes View, New and History; History names no address; the design has one name.
 * FLOW-SPEC-1: Requirements and Operating points in the flow are plain: no gradients, coloured bars or joined dots.
 * FLOW-SET-1:  Settings' headings and help can be read, without the classic builder's own choices.
 */
import { test, expect } from './_coverage.js';
import { openWizardInSpecify, designMagneticToBench, adviseOnBench } from './utils/designFlow.js';
import { getWizard } from './utils/index.js';

const MB = 'BuildBench-MagneticBuilder';
const cy = (page, name) => page.locator(`[data-cy="${name}"]`);
const store = (name) => `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('${name}')`;

test.beforeEach(async ({ page }) => {
    test.setTimeout(240000);
    await page.setViewportSize({ width: 1500, height: 950 });
    await openWizardInSpecify(page, getWizard('buck'));
    await designMagneticToBench(page);
});

test('FLOW-NEXT-1: from an empty canvas to Release, each page says what is next', async ({ page }) => {
    await expect(cy(page, `${MB}-Bench-no-core`)).toBeVisible();
    await page.evaluate(() => { document.querySelector('#app').__vue_app__.config.globalProperties.$settingsStore.magneticBuilderSettings.autoRedraw = true; });
    await cy(page, `${MB}-Core-Advise-button`).click();
    const drawing = cy(page, `${MB}-Bench-Canvas`).locator('.scaling-svg-container svg');
    await expect(drawing).toBeVisible({ timeout: 60000 });
    expect(await page.evaluate(`${store('mas')}.mas.magnetic.coil.turnsDescription == null`), 'the core is drawn before the coil exists').toBe(true);
    await expect(cy(page, `${MB}-Bench-no-core`)).toHaveCount(0);
    await cy(page, `${MB}-Bench-Canvas`).screenshot({ path: test.info().outputPath('core.png') });

    await adviseOnBench(page);
    await cy(page, 'DesignFlow-stage-verify').click();
    await expect(cy(page, 'Verify-Next')).toContainText('Nothing fails', { timeout: 90000 });
    await page.screenshot({ path: test.info().outputPath('verify.png') });
    await cy(page, 'Verify-Next-button').click();
    await expect(page).toHaveURL(/\/release$/);
    await expect(cy(page, 'Release-design')).toBeVisible();
    await expect(cy(page, 'Release-open-findings')).toHaveCount(0);

    // A design the engine finds something wrong with: an inductance no core and turns here give.
    await page.evaluate(`${store('mas')}.mas.inputs.designRequirements.magnetizingInductance = { minimum: 1 }`);
    await cy(page, 'DesignFlow-stage-verify').click();
    await expect(cy(page, 'Verify-Next')).toContainText(/Fails: |things fail, first: /, { timeout: 90000 });
    await cy(page, 'DesignFlow-stage-release').click();
    await expect(cy(page, 'Release-open-findings')).toContainText(/Fails: |things fail, first: /);
    await page.screenshot({ path: test.info().outputPath('release.png') });
});

test('FLOW-MENU-1: Escape closes the menus, and names are words', async ({ page }) => {
    for (const [button, panel] of [
        [`${MB}-Bench-View-button`, `${MB}-Bench-View-popover`],
        ['Header-New', 'Header-New-menu'],
        ['Header-History-open', 'Header-History-list'],
    ]) {
        await cy(page, button).click();
        await expect(cy(page, panel)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(cy(page, panel)).toHaveCount(0);
    }
    await expect(cy(page, 'DesignFlow-design-name')).toHaveText('Buck converter design');
    await cy(page, 'Header-History-open').click();
    const steps = await cy(page, 'Header-History-list').locator('.fh-step').allInnerTexts();
    expect(steps.length).toBeGreaterThan(1);
    expect(steps.filter((step) => step.includes('/build') || step.includes('engine_loader') || step.trim().startsWith('/'))).toEqual([]);
});

test('FLOW-SET-1: Settings can be read and offers what the bench has', async ({ page }) => {
    await cy(page, 'Header-settings-button').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Interactive graphs');
    await expect(cy(page, 'MagneticBuilderSettingsModal-layout-select')).toHaveCount(0);
    await expect(dialog).not.toContainText('Sidebar menu');
    const faint = await dialog.evaluate((root) => {
        const luminance = (rgb) => rgb.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const numbers = (color) => color.match(/[\d.]+/g).map(Number);
        const behind = (el) => { for (let e = el; e; e = e.parentElement) { const c = numbers(getComputedStyle(e).backgroundColor); if (c.length === 3 || c[3] === 1) return c.slice(0, 3); } return [255, 255, 255]; };
        return [...root.querySelectorAll('h6, small, span, label, .p-button')].filter((el) => el.getClientRects().length > 0 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== ''))
            .map((el) => { const a = luminance(numbers(getComputedStyle(el).color).slice(0, 3)); const b = luminance(behind(el)); return { text: el.textContent.trim().slice(0, 40), ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) }; })
            .filter(({ ratio }) => ratio < 4.5);
    });
    await dialog.screenshot({ path: test.info().outputPath('settings.png') });
    expect(faint).toEqual([]);
});

test('FLOW-SPEC-1: the requirements and operating points are plain pages', async ({ page }) => {
    // What the charts write on their canvases.
    await page.evaluate(() => {
        window.__canvasTexts = new Set();
        const fillText = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { window.__canvasTexts.add(String(text)); return fillText.call(this, text, ...rest); };
    });
    await cy(page, 'DesignFlow-stage-specify').click();
    await cy(page, 'Specify-way-requirements').click();
    const main = cy(page, 'Specify-requirements');
    for (const panel of ['.dr-list-panel', '.dr-detail-panel', '.op-panel', '.op-detail-panel']) {
        await expect(main.locator(panel).first()).toBeVisible({ timeout: 60000 });
    }
    await page.screenshot({ path: test.info().outputPath('requirements.png') });
    await main.locator('.op-panel').first().scrollIntoViewIfNeeded();
    await main.locator('.op-panel').first().evaluate((panel) => panel.scrollIntoView({ block: 'start' }));
    await page.screenshot({ path: test.info().outputPath('points.png') });
    // A required cell keeps its hairline (an inset shadow), so shadows are looked for on the panels only.
    expect(await main.evaluate((root) => {
        const found = [];
        for (const element of root.querySelectorAll('.dr-list-panel, .dr-detail-panel, .op-panel, .op-detail-panel, .dr-bus, .dr-cell-required, .op-cell, .wo-card')) {
            const own = getComputedStyle(element);
            const before = getComputedStyle(element, '::before');
            if (own.backgroundImage !== 'none') found.push(`${element.className}: gradient`);
            if (element.matches('[class*="-panel"]') && own.boxShadow !== 'none') found.push(`${element.className}: shadow`);
            if (own.borderTopColor !== own.borderBottomColor || own.borderTopWidth !== own.borderBottomWidth) found.push(`${element.className}: coloured edge`);
            if (element.matches('.dr-bus, .dr-cell-required, .op-cell') && before.content !== 'none' && before.display !== 'none') found.push(`${element.className}: mark`);
        }
        for (const name of root.querySelectorAll('.wo-card .dim-ro-label')) if (name.scrollWidth > name.clientWidth + 1 && getComputedStyle(name).overflow !== 'visible') found.push(`name cut: ${name.textContent.trim()}`);
        return found;
    })).toEqual([]);
    // The waveforms' time axis is in seconds with a prefix, never in powers of ten.
    // Read from a fresh draw: the chart's first one, before it has data, has an empty axis.
    await page.evaluate(() => window.__canvasTexts.clear());
    await page.setViewportSize({ width: 1440, height: 950 });
    await expect.poll(() => page.evaluate(() => window.__canvasTexts.has('Current') && [...window.__canvasTexts].some((text) => /s$/.test(text)))).toBe(true);
    const ticks = await page.evaluate(() => [...window.__canvasTexts].filter((text) => /^[-0-9.e]+ ?[mμµn]?s$/.test(text)));
    expect(ticks.length).toBeGreaterThan(2);
    expect(ticks.filter((label) => !/^(0|[0-9.]+ [mμµn]s)$/.test(label))).toEqual([]);
});
