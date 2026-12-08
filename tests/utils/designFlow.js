/**
 * The design flow (design-flow plan 1): the five stages behind the footer's easter egg. These are the verbs the
 * flow groups of the wizard battery (battery.js, P17) and the flow specs share; the selectors they use live in
 * flowDriver.js.
 */
import fs from 'node:fs';
import { expect } from '@playwright/test';
import { WIZARD_GROUPS } from '../../src/components/Wizards/wizardCatalog.js';
import { analyticalBtn } from './locators.js';
import {
    BENCH,
    flowStage,
    specifyWay,
    specifyConverter,
    benchLayout,
    benchNoDesign,
    benchNode,
    benchEditor,
    resultsStrip,
    resultsCell,
    specSheetBody,
    specSheetRows,
    designMagneticBtn,
} from './flowDriver.js';
import { runCoreAdviser } from './steps.js';
import { adviseAllWiresAndWait } from './builder-helpers.js';

/**
 * Turns the design flow on (or off) with the footer's easter egg: five clicks on the logo within 2.5 s.
 *
 * The five clicks are fired inside the page in one go, through the real button and its handler. Clicked one by
 * one from Playwright they took 2.4 s on a loaded machine after a full design, the oldest click fell out of the
 * window and the switch did not fire (BENCH-6/7/8 on 2026-12-05).
 */
export async function switchDesignFlow(page) {
    const egg = page.locator('[data-cy="Footer-design-flow-switch"]');
    await egg.waitFor({ state: 'visible' });
    await egg.evaluate((button) => {
        for (let i = 0; i < 5; i++) button.click();
    });
}

/** The key Specify lists a catalogue wizard under ($stateStore.Wizards), from the app's own wizard list. */
export function specifyConverterKey(wizard) {
    const item = WIZARD_GROUPS.flatMap((group) => group.items).find((entry) => entry.cy === wizard.linkCy);
    if (item == null) throw new Error(`The app's wizard list has no converter with the header link '${wizard.linkCy}' (${wizard.key})`);
    return item.store;
}

/**
 * The flow switched on from the home page. The switch lands on the bench page; it is read once that page has
 * mounted (a design open or not), because a stage clicked while it is still mounting can be lost.
 */
export async function openDesignFlow(page) {
    await page.goto('/');
    await switchDesignFlow(page);
    await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
    await expect(benchNoDesign(page).or(benchLayout(page))).toBeVisible({ timeout: 120000 });
}

/** One stage of the flow, from the stage bar. */
export async function goToStage(page, stage) {
    await flowStage(page, stage).click();
    await expect(page).toHaveURL(new RegExp(`/${stage}(\\?.*)?$`), { timeout: 60000 });
    await expect(flowStage(page, stage)).toHaveAttribute('aria-current', 'step');
}

/** The flow on, Specify, from a converter: the catalogue wizard's page, ready for Analytical. */
export async function openWizardInSpecify(page, wizard, precondition = null) {
    await openDesignFlow(page);
    await goToStage(page, 'specify');
    await specifyWay(page, 'converter').click();
    await specifyConverter(page, specifyConverterKey(wizard)).click();
    await expect(analyticalBtn(page)).toBeVisible({ timeout: 30000 });
    if (precondition) await precondition(page);
}

/** The wizard's "Design Magnetic", which in the flow hands the design to the bench. */
export async function designMagneticToBench(page) {
    const btn = designMagneticBtn(page);
    await expect(btn).toBeEnabled({ timeout: 30000 });
    await btn.click();
    await expect(page).toHaveURL(/\/build$/, { timeout: 60000 });
    await expect(benchLayout(page)).toBeVisible({ timeout: 60000 });
}

/** On the bench: the core advised from the core's editor, then every winding's wire from the windings' editor. */
export async function adviseOnBench(page) {
    await benchNode(page, 'core').click();
    await expect(benchEditor(page, 'core')).toBeVisible();
    await runCoreAdviser(page, { timeoutMs: 240000 });
    await benchNode(page, 'windings').click();
    await expect(benchEditor(page, 'windings')).toBeVisible();
    await adviseAllWiresAndWait(page, 300000);
    await expect(benchNode(page, 'arrangement')).not.toContainText('not wound yet', { timeout: 120000 });
}

/** The cells a results strip shows (data-value, as numbers), and the engine's outputs for the point it shows. */
export async function readResults(page, prefix = BENCH) {
    return page.evaluate((prefix) => {
        const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
        const mas = pinia._s.get('mas').mas;
        const op = pinia._s.get('state').currentOperatingPoint ?? 0;
        const head = `${prefix}-Bench-Results-`;
        const cells = Object.fromEntries([...document.querySelectorAll(`[data-cy^="${head}"][data-value]`)]
            .map((cell) => [cell.dataset.cy.slice(head.length), Number(cell.dataset.value)]));
        return {
            cells,
            outputs: JSON.parse(JSON.stringify(mas.outputs?.[op] ?? null)),
            ambient: mas.inputs.operatingPoints[op].conditions.ambientTemperature,
            windings: mas.magnetic.coil.functionalDescription.length,
        };
    }, prefix);
}

/**
 * A results strip shows the engine's simulation of the design as it is, and the numbers are sane: every cell is
 * the simulation's own number, finite, inductances and losses positive, the total the sum of its parts, the hottest
 * point not below the ambient, and with two or more windings a leakage inductance below the magnetizing one.
 */
export async function expectSaneResults(page, prefix = BENCH) {
    await expect(resultsStrip(page, prefix)).toHaveAttribute('data-outputs', 'current', { timeout: 240000 });
    for (const key of ['magnetizingInductance', 'coreLosses', 'windingLosses', 'totalLosses', 'lossDensity', 'hottestPoint']) {
        await expect(resultsCell(page, key, prefix)).toHaveAttribute('data-value', /\d/, { timeout: 120000 });
    }
    // The strip is read once it shows the last simulation (the bench simulates again when it opens).
    await expect.poll(async () => {
        const { cells, outputs } = await readResults(page, prefix);
        return cells.windingLosses === outputs?.windingLosses?.windingLosses && cells.hottestPoint === outputs?.temperature?.maximumTemperature;
    }, { timeout: 120000 }).toBe(true);

    const { cells, outputs, ambient, windings } = await readResults(page, prefix);
    for (const [key, value] of Object.entries(cells)) expect(Number.isFinite(value), `${key} is a finite number (${value})`).toBe(true);
    expect(cells.magnetizingInductance).toBe(outputs.inductance.magnetizingInductance.magnetizingInductance.nominal);
    expect(cells.magnetizingInductance, 'magnetizing inductance').toBeGreaterThan(0);
    expect(cells.coreLosses).toBe(outputs.coreLosses.coreLosses);
    expect(cells.coreLosses, 'core losses').toBeGreaterThanOrEqual(0);
    expect(cells.windingLosses, 'winding losses').toBeGreaterThan(0);
    expect(cells.totalLosses).toBeCloseTo(cells.coreLosses + cells.windingLosses, 12);
    expect(cells.lossDensity, 'loss density').toBeGreaterThan(0);
    expect(cells.hottestPoint, 'hottest point against the ambient').toBeGreaterThanOrEqual(ambient - 0.01);
    if (windings > 1) {
        expect(cells.leakageInductance, 'leakage inductance of the second winding').toBe(outputs.inductance.leakageInductance.leakageInductancePerWinding[1].nominal);
        expect(cells.leakageInductance).toBeGreaterThan(0);
        expect(cells.leakageInductance).toBeLessThan(cells.magnetizingInductance);
    } else {
        await expect(resultsCell(page, 'leakageInductance', prefix)).toHaveCount(0);
    }
    return cells;
}

/** Verify: the strip again for the design as it is, and the whole spec sheet with a verdict on every row. */
export async function expectVerifyJudgesTheDesign(page) {
    await goToStage(page, 'verify');
    const cells = await expectSaneResults(page, 'Verify');
    await expect(specSheetBody(page, 'Verify')).toBeVisible();
    const rows = specSheetRows(page, 'Verify');
    await expect.poll(() => rows.count(), { timeout: 60000 }).toBeGreaterThan(0);
    // Every row settles on one of the sheet's verdicts, and the engine has judged at least one.
    await expect.poll(async () => {
        const verdicts = await rows.evaluateAll((els) => els.map((el) => el.dataset.verdict));
        return verdicts.every((v) => ['pass', 'thin', 'fail', 'model', 'none'].includes(v)) && verdicts.some((v) => v !== 'none');
    }, { timeout: 120000 }).toBe(true);
    return cells;
}

/** Release: the MAS file of the design with its excitations, and a circuit model (ngspice) of the magnetic. */
export async function expectReleaseDownloads(page) {
    await goToStage(page, 'release');
    const shape = await page.evaluate(() => {
        const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas.magnetic.core.functionalDescription.shape;
        return typeof s === 'string' ? s : s.name;
    });
    const [mas] = await Promise.all([page.waitForEvent('download'), page.locator('[data-cy="Release-MAS-with-excitations"] button').first().click()]);
    const saved = JSON.parse(fs.readFileSync(await mas.path(), 'utf8'));
    const savedShape = saved.magnetic.core.functionalDescription.shape;
    expect(typeof savedShape === 'string' ? savedShape : savedShape.name).toBe(shape);
    expect(saved.inputs.operatingPoints.length).toBeGreaterThan(0);
    expect(saved.magnetic.coil.functionalDescription.every((winding) => winding.numberTurns > 0)).toBe(true);

    const [spice] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator('[data-cy="Release-ngspice"] button').first().click()]);
    expect(fs.readFileSync(await spice.path(), 'utf8')).toMatch(/\.subckt/i);
}
