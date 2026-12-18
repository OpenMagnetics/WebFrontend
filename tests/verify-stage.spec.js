/**
 * The Verify stage of the design-flow redesign (P13): the design checked whole, on the same switch as the bench.
 *
 * VER-1: without the switch, /verify opens the classic magnetic tool.
 * VER-2: a finished design: the results strip shows this design's simulation (made on the page, Verify opened
 *        straight after a reload), the whole spec sheet with MKF's verdicts, and "Go to" opens the part on the bench.
 * VER-4: "Can it be made" (ABT #3579) is one table in plain words: the rules that could not be checked are grouped by
 *        what is missing, the passes fold into one line, no text names a vendor or prints a %f number, and "Set it in
 *        Specify" opens the requirements, "Add pins" the pin screen (ABT #3611). On a phone each rule is a block that fits
 *        the screen.
 * VER-5: the report is read by MKF's enums: each thing that can be missing and each quantity has its words, the values
 *        are in a person's units, and an unknown enum throws. (Needs the dev server: it imports the source module.)
 */
import { test, expect } from './_coverage.js';
import { switchDesignFlow } from './utils/designFlow.js';
import { openWizard, runAnalytical, goToMagneticBuilder, runCoreAdviser } from './utils/index.js';
import { adviseAllWiresAndWait } from './utils/builder-helpers.js';

const store = (name) => `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('${name}')`;

test.describe('Verify stage', () => {
    test.describe.configure({ timeout: 300000 });

    test('VER-1: without the switch, /verify opens the classic magnetic tool', async ({ page }) => {
        await page.goto('/verify');
        await expect(page).toHaveURL(/\/(magnetic_tool|engine_loader)$/, { timeout: 120000 });
        await expect(page.locator('[data-cy="Verify"]')).toHaveCount(0);
    });

    test('VER-2: the strip and the whole sheet for the design as it is, and Go to opens the part on the bench', async ({ page }) => {
        await openWizard(page, 'Buck-link');
        await runAnalytical(page);
        await goToMagneticBuilder(page);
        await runCoreAdviser(page);
        await adviseAllWiresAndWait(page);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);

        // Straight to Verify in a fresh page load: nothing has simulated in it, so the page simulates the design itself.
        await page.goto('/verify');
        await expect(page).toHaveURL(/\/verify$/, { timeout: 120000 });
        const strip = page.locator('[data-cy="Verify-Bench-Results"]');
        await expect(strip).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
        const lm = await page.evaluate(`${store('mas')}.mas.outputs[0].inductance.magnetizingInductance.magnetizingInductance.nominal`);
        await expect(page.locator('[data-cy="Verify-Bench-Results-magnetizingInductance"]')).toHaveAttribute('data-value', String(lm));

        // The sheet is open in full, with MKF's verdict on the magnetizing inductance.
        await expect(page.locator('[data-cy="Verify-Bench-SpecSheet-body"]')).toBeVisible();
        const row = page.locator('[data-cy="Verify-Bench-SpecSheet-row-magnetizingInductance-0"]');
        await expect(row).toHaveAttribute('data-verdict', /^(pass|fail)$/, { timeout: 60000 });

        // A failing requirement's Go to opens its part on the bench.
        await page.evaluate(`${store('mas')}.mas.inputs.designRequirements.magnetizingInductance = { maximum: 1e-12 }`);
        await expect(row).toHaveAttribute('data-verdict', 'fail', { timeout: 30000 });
        await page.locator('[data-cy="Verify-Bench-SpecSheet-go-magnetizingInductance-0"]').click();
        await expect(page).toHaveURL(/\/build$/);
        await expect(page.locator('[data-cy="BuildBench-MagneticBuilder-Bench-node-core"]')).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });
    });

    test('VER-4: what cannot be checked is grouped by what is missing, and the passes fold', async ({ page }) => {
        await openWizard(page, 'Buck-link');
        await runAnalytical(page);
        await goToMagneticBuilder(page);
        await runCoreAdviser(page);
        await adviseAllWiresAndWait(page);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);
        await page.locator('[data-cy="DesignFlow-stage-verify"]').click();
        const report = page.locator('[data-cy="Verify-Manufacturability"]');
        await expect(report.locator('[data-cy="Verify-Manufacturability-counts"]')).toBeVisible({ timeout: 120000 });

        // A wizard states no terminal type, and the advised bobbin has no pins.
        const pins = report.locator('[data-cy="Verify-Manufacturability-missing-BOBBIN_PINS"]');
        await expect(pins).toContainText("rules need the bobbin's pins");
        await expect(pins).toContainText('the bobbin has none');
        // ABT #3611: its button opens the pin screen.
        await expect(pins.locator('button')).toHaveText('Add pins');
        const terminal = report.locator('[data-cy="Verify-Manufacturability-missing-TERMINAL_TYPE"]');
        await expect(terminal).toContainText('the terminal type');

        // The passes: one line, opened on request.
        const pass = report.locator('tr[data-status="PASS"]');
        expect(await pass.count()).toBeGreaterThan(0);
        await expect(pass.first()).toBeHidden();
        await report.locator('[data-cy="Verify-Manufacturability-passes-button"]').click();
        await expect(pass.first()).toBeVisible();

        const text = await report.innerText();
        expect(text).not.toMatch(/Wuerth|Würth/);
        expect(text, 'no %f number').not.toMatch(/\d\.\d{6}/);
        expect(text, 'no enum or field name').not.toMatch(/[A-Z]{3,}_[A-Z]+|designRequirements/);

        // On a phone each rule is a block: its text takes the width, and nothing of the report runs off the screen.
        const desktop = page.viewportSize();
        await page.setViewportSize({ width: 390, height: 844 });
        const phone = await report.evaluate((el) => ({
            rule: el.querySelector('tbody tr td:nth-child(2)').getBoundingClientRect().width,
            right: Math.max(...[...el.querySelectorAll('td, button')].map((cell) => cell.getBoundingClientRect().right)),
        }));
        expect(phone.rule).toBeGreaterThan(300);
        expect(phone.right).toBeLessThanOrEqual(390);
        await page.setViewportSize(desktop);

        await terminal.getByRole('button', { name: 'Set it in Specify' }).click();
        await expect(page).toHaveURL(/\/specify\?view=requirements$/);
        await expect(page.locator('[data-cy="Specify-requirements"]')).toBeVisible();

        // ABT #3611: "Add pins" opens the pin screen.
        await page.goBack();
        await expect(page).toHaveURL(/\/verify$/);
        await report.locator('[data-cy="Verify-Manufacturability-missing-BOBBIN_PINS"]').getByRole('button', { name: 'Add pins' }).click({ timeout: 120000 });
        await expect(page).toHaveURL(/\/build\/pins$/);
        await expect(page.locator('[data-cy="Pins"]')).toBeVisible();
    });

    test('VER-5: the report is read by MKF\'s enums, in a person\'s units, and an unknown one throws', async ({ page }) => {
        await page.goto('/');
        const read = await page.evaluate(async () => {
            const { readManufacturabilityReport } = await import('/src/assets/js/manufacturability.js');
            const finding = (ruleId, status, more = {}) => ({ ruleId, status, message: `About ${ruleId}.`, ...more });
            const attempt = (findings) => {
                try { readManufacturabilityReport({ findings }); return null; } catch (error) { return error.message; }
            };
            const missing = ['CORE', 'COIL', 'WOUND_COIL', 'BOBBIN_PINS', 'PIN_ASSIGNMENT', 'BOBBIN_MATERIAL', 'BOBBIN_WINDOW', 'BOBBIN_BASE', 'TERMINAL_TYPE', 'TOPOLOGY', 'INSULATION_REQUIREMENT', 'SIMULATION_RESULTS', 'WIRE_DIMENSIONS', 'UNSUPPORTED_LAYOUT', 'ANOTHER_CHECK'];
            const value = (quantity, measuredValue) => readManufacturabilityReport({ findings: [finding('R9', 'FAIL', { quantity, measuredValue })] }).problems[0].measured;
            const mixed = readManufacturabilityReport({ findings: [
                finding('R1', 'PASS'),
                finding('R10', 'NOT_EVALUATED', { missing: 'ANOTHER_CHECK' }),
                finding('R2', 'NOT_EVALUATED', { missing: 'BOBBIN_PINS' }),
                finding('R17', 'INFORMATIONAL'),
                finding('R13', 'WARNING'),
                finding('R4', 'NOT_EVALUATED', { missing: 'BOBBIN_PINS' }),
                finding('R19', 'FAIL'),
                finding('R16', 'NOT_APPLICABLE'),
            ] });
            return {
                unnamed: missing.filter((item) => attempt([finding('R2', 'NOT_EVALUATED', { missing: item })]) != null),
                values: [value('LENGTH', 0.000574), value('LENGTH', 2e-6), value('FRACTION', 0.1), value('LAYERS', 1), value('LAYERS', 3), value('COUNT', 1234)],
                problems: mixed.problems.map((row) => row.ruleId),
                unchecked: mixed.unchecked.map((group) => [group.missing, group.ruleIds, group.headline]),
                notApplicable: mixed.notApplicable,
                unknown: [
                    attempt([finding('R99', 'FAIL')]),
                    attempt([finding('R2', 'MAYBE')]),
                    attempt([finding('R2', 'NOT_EVALUATED', { missing: 'SOMETHING' })]),
                    attempt([finding('R2', 'NOT_EVALUATED')]),
                    attempt([finding('R9', 'FAIL', { quantity: 'PARSECS', measuredValue: 1 })]),
                ],
            };
        });
        expect(read.unnamed).toEqual([]);
        expect(read.values).toEqual(['0.574 mm', '2 µm', '10 %', '1 layer', '3 layers', '1234']);
        expect(read.problems).toEqual(['R19', 'R13']);
        expect(read.unchecked).toEqual([
            ['BOBBIN_PINS', ['R2', 'R4'], "2 rules need the bobbin's pins"],
            ['ANOTHER_CHECK', ['R10'], 'Creepage and clearance'],
        ]);
        expect(read.notApplicable).toBe(1);
        for (const message of read.unknown) expect(message).toMatch(/unknown/);
    });
});
