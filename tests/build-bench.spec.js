/**
 * The Build bench of the design-flow redesign (Alf, 2026-12-01): both designs are in production and
 * an easter egg switches between them; both have to work.
 *
 * BENCH-1: without the switch, /build opens the classic builder.
 * BENCH-2: five clicks on the footer logo switch this browser to the bench; the bench shows the open
 *          design's structure as the classic builder holds it, and the engine draws it.
 * BENCH-3: a change made on the bench is the design's: the classic builder shows it after switching back.
 * BENCH-4: the spec sheet (P3) is folded by default; its verdicts are MKF's check_requirement; Go to opens the part.
 * BENCH-5: the results strip (P4) shows the simulation's numbers under the drawing without opening anything, the loss
 *          density over MKF's box of the part, and a core MKF finds saturating in the danger colour.
 * BENCH-6: with two windings the strip shows MKF's leakage inductance of the second winding.
 * BENCH-7: the kind of magnetic (P5) follows the core; choosing another kind names the parts after it and narrows the
 *          core editor's families to the kind's, keeps the core until one of the kind is chosen, and leaves the
 *          classic builder unfiltered.
 * BENCH-28: the bench offers UI, UT, PQI, rod, h, molded and drumSemishielded, which the classic builder still hides
 *           (Alf, 2026-12-19, 2026-12-26 and 2026-12-27).
 * BENCH-8: one history (P6) of screens and changes: from another screen Undo returns to the bench, once more it
 *          reverts the last change, Redo puts it back; a kept screen is listed.
 * BENCH-9: focus aids (P7): a finished design opens with the structure folded and one line saying what is next; a
 *          missing core opens it on the core with one main button; finished parts are one line; Focus mode fades the
 *          parts not being worked on and stays on in this browser.
 * BENCH-20: Customize core and Advanced Parasitics show their own Apply/Cancel/Close on the bench (bug report 207).
 * BENCH-21: an empty design is not simulated without an operating point; the results strip says to add one (ABT #3511).
 * BENCH-22: Simulate by hand waits for a wind on its way, so the results are the wound coil's (ABT #3499).
 * BENCH-23: a design put back (Undo) while the bench checks the one it opened with is kept (ABT #3499).
 * BENCH-24: an Interleaving Order typed in the classic builder just before the switch is the one the bench winds (ABT #2998).
 * BENCH-25: opening the bench keeps the coil's insulation between windings (ABT #2998).
 * BENCH-26: a planar coil's insulation typed just before the switch is the one the bench winds (ABT #2998).
 * BENCH-27: in a design whose core is picked by hand before its wires, no wind stays pending, so Simulate by hand
 *          simulates (ABT #2998, #3499).
 * BENCH-29: the next step's button does the step when its editor is open already (suggests the core, then the wires); a
 *           design that passes lists what was checked; one that fails is not "set": the next step names what fails and
 *           opens it, and the failing part has no tick (ABT #3920).
 * BENCH-30: a coil the engine refuses to wind is a failing row and is said on the canvas, until it winds again (ABT #3920).
 * BENCH-31: a turns change made just as the bench opens is kept, not undone by the turns panel's own opening (ABT #4000).
 * BENCH-32: rod, h and molded cores are given by their dimensions: what is missing is named, then the core is drawn with
 *           its dimensions, wound and simulated (ABT #3679).
 * BENCH-33: dimensions the engine refuses stay as typed, with its reason; the design keeps its core (ABT #3679).
 * BENCH-34: a moulded core's post has its own powder or none; the body keeps its own (ABT #3679).
 * BENCH-35: on an empty design a rod is completed with its dimensions and its material (ABT #3679).
 * BENCH-36: a winding changed to foil, litz and round is wound, simulated and drawn each time, with the editor open
 *           (ABT #4192).
 * BENCH-37: an insulated coating offers AWG sizes with their millimetres; a wire without a size in that coating is asked
 *           for one, and the design keeps its wire until then (ABT #4192).
 * BENCH-38: the Numbers of the part being edited come first, Coil info gives the winding's current density, and the
 *           results row has the peak flux density, four digits at most and the ambient under the hottest point (ABT #4192).
 * BENCH-39: the structure opened by the user stays open when a slow wind completes the design again (ABT #4192).
 * BENCH-40: a moulded core whose post has its own powder shows its results, without the flux density the engine does not
 *           state for it; the results row of one winding has no empty cell (ABT #3680).
 * BENCH-17: "Look from" 3D builds the design's solid (a three.js scene with meshes that carry vertices) in place of
 *          the section, and Section draws the section again (P17: what mb-layouts checked on the classic builder's
 *          geometry view, moved to the bench).
 */
import { test, expect } from './_coverage.js';
import { loadMasFile } from './utils/flowDriver.js';
import { installActivityProbe, activityMark, waitForIdle } from './utils/activity.js';
import { switchDesignFlow, openWizardInSpecify, designMagneticToBench, adviseOnBench } from './utils/designFlow.js';
import { getWizard, collectConsoleErrors, expectNoConsoleErrors } from './utils/index.js';
import { openWizard, runAnalytical, clickDesignMagnetic, goToMagneticBuilder, runCoreAdviser } from './utils/index.js';
import { adviseAllWiresAndWait, numberInput, selectOptions, pickOption, pickFirstOption } from './utils/builder-helpers.js';

const MB = 'BuildBench-MagneticBuilder';
const store = (name) => `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('${name}')`;

async function designInBuilder(page, wizard) {
    await openWizard(page, wizard);
    await runAnalytical(page);
    await goToMagneticBuilder(page);
    await runCoreAdviser(page);
    await adviseAllWiresAndWait(page);
}

const buckDesignInBuilder = (page) => designInBuilder(page, 'Buck-link');

/** The classic builder shows its core lists once the engine has listed the cores; selectOptions itself waits 5 s only. */
const classicCoreListsShown = (page) => expect(page.locator('[data-cy$="-AdvancedCoreInfo-ShapeFamilies-select"]').first()).toBeVisible({ timeout: 60000 });

/** The structure folds on a finished design (P7): open it, once it has settled folded. */
async function openStructure(page) {
    const fold = page.locator(`[data-cy="${MB}-Bench-Structure-fold"]`);
    await expect(fold).toHaveAttribute('aria-expanded', 'false', { timeout: 30000 });
    await fold.click();
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
}

/** The strip's cell values as numbers (data-value), and the simulation's outputs for the point shown. */
async function stripAndOutputs(page) {
    return page.evaluate(() => {
        const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
        const mas = pinia._s.get('mas').mas;
        const op = pinia._s.get('state').currentOperatingPoint ?? 0;
        const cells = Object.fromEntries([...document.querySelectorAll('[data-cy^="BuildBench-MagneticBuilder-Bench-Results-"][data-value]')]
            .map((cell) => [cell.dataset.cy.replace('BuildBench-MagneticBuilder-Bench-Results-', ''), Number(cell.dataset.value)]));
        return { cells, outputs: JSON.parse(JSON.stringify(mas.outputs?.[op] ?? null)) };
    });
}

test.describe('Build bench', () => {
    test.describe.configure({ timeout: 240000 });

    test('BENCH-1: without the switch, /build opens the classic builder', async ({ page }) => {
        await page.goto('/build');
        // A first visit passes through the engine loader, which then sends the browser on: to the
        // classic builder, never to the bench.
        await expect(page).toHaveURL(/\/magnetic_tool$/, { timeout: 60000 });
        await expect(page.locator(`[data-cy="${MB}-LayoutBench"]`)).toHaveCount(0);
        await expect(page.locator('[data-cy="Header-build-bench-link"]')).toHaveCount(0);
    });

    test('BENCH-2: the easter egg opens the bench on the open design, drawn by the engine', async ({ page }) => {
        await buckDesignInBuilder(page);
        const mas = await page.evaluate(`JSON.parse(JSON.stringify(${store('mas')}.mas.magnetic))`);
        const shape = typeof mas.core.functionalDescription.shape === 'string' ? mas.core.functionalDescription.shape : mas.core.functionalDescription.shape.name;

        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);
        await expect(page.locator(`[data-cy="${MB}-LayoutBench"]`)).toBeVisible();

        // The structure states what the classic builder holds (folded on a finished design: opened to read it).
        await openStructure(page);
        await expect(page.locator(`[data-cy="${MB}-Bench-node-core"]`)).toContainText(shape);
        const turns = mas.coil.functionalDescription[0].numberTurns;
        await expect(page.locator(`[data-cy="${MB}-Bench-node-windings"]`)).toContainText(`${turns} turns`);
        await expect(page.locator(`[data-cy="${MB}-Bench-node-arrangement"]`)).not.toContainText('not wound yet');

        // The engine draws the section, and a second view can sit beside it.
        await expect(page.locator(`[data-cy="${MB}-Bench-drawing-basic"] svg`).first()).toBeVisible({ timeout: 60000 });
        await page.locator(`[data-cy="${MB}-Bench-View-button"]`).click();
        await page.locator(`[data-cy="${MB}-Bench-side-by-side"]`).click();
        await expect(page.locator(`[data-cy="${MB}-Bench-drawing-magnetic_field"] svg`).first()).toBeVisible({ timeout: 60000 });
        await expect(page.locator(`[data-cy="${MB}-Bench-View-summary"]`)).toHaveText('Section, Geometry and H field');

        // The numbers are in the dock, closed until asked for.
        await expect(page.locator(`[data-cy="${MB}-Bench-Dock-numbers"]`)).toBeHidden();
        await page.locator(`[data-cy="${MB}-Bench-Dock-tab-numbers"]`).click();
        await expect(page.locator(`[data-cy="${MB}-Bench-Dock-numbers"]`)).toBeVisible();
    });

    test('BENCH-3: a change made on the bench is the design\'s, and the classic builder shows it', async ({ page }) => {
        await buckDesignInBuilder(page);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);

        const turnsNow = () => page.evaluate(`${store('mas')}.mas.magnetic.coil.functionalDescription[0].numberTurns`);
        const turns = (await turnsNow()) + 3;
        await page.locator(`[data-cy="${MB}-Bench-node-windings"]`).click();
        const benchTurns = numberInput(page.locator(`[data-cy="${MB}-Bench-editor-windings"] [data-cy$="-NumberTurns-container"]`).first());
        await benchTurns.click({ clickCount: 3 });
        await benchTurns.fill(String(turns));
        await benchTurns.press('Tab');
        await expect.poll(turnsNow, { timeout: 30000 }).toBe(turns);
        await expect(page.locator(`[data-cy="${MB}-Bench-node-windings"]`)).toContainText(`${turns} turns`);

        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/magnetic_tool$/);
        await expect(page.locator('[data-cy="Header-build-bench-link"]')).toHaveCount(0);
        await expect(numberInput(page.locator('[data-cy$="-NumberTurns-container"]').first())).toHaveValue(String(turns), { timeout: 60000 });
    });

    test('BENCH-4: the spec sheet judges the requirements with MKF, folded by default, and Go to opens the part', async ({ page }) => {
        await buckDesignInBuilder(page);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);

        const sheet = (suffix) => page.locator(`[data-cy="${MB}-Bench-SpecSheet${suffix}"]`);
        // Folded by default: the counts show, the rows do not.
        await expect(sheet('')).toBeVisible();
        await expect(sheet('-counts')).toBeVisible();
        await expect(sheet('-body')).toHaveCount(0);
        await sheet('-fold').click();
        await expect(sheet('-body')).toBeVisible();

        // The magnetizing inductance row carries the simulated value and MKF's own verdict on it.
        const row = sheet('-row-magnetizingInductance-0');
        await expect(row).toHaveAttribute('data-verdict', /^(pass|fail)$/, { timeout: 90000 });
        const expected = await page.evaluate(async (s) => {
            const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
            const mas = pinia._s.get('mas').mas;
            const op = pinia._s.get('state').currentOperatingPoint ?? 0;
            const value = mas.outputs[op].inductance.magnetizingInductance.magnetizingInductance.nominal;
            return (await pinia._s.get('magneticBuilderTaskQueue').checkRequirement(mas.inputs.designRequirements.magnetizingInductance, value)) ? 'pass' : 'fail';
        });
        await expect(row).toHaveAttribute('data-verdict', expected);

        // A requirement the design cannot meet fails, and its Go to opens the core.
        await page.evaluate(() => {
            const mas = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas;
            mas.inputs.designRequirements.magnetizingInductance = { maximum: 1e-12 };
            mas.inputs.designRequirements.maximumDimensions = { width: 1, height: 1, depth: 1 };
        });
        await expect(row).toHaveAttribute('data-verdict', 'fail', { timeout: 30000 });
        await expect(sheet('-count-fail')).not.toContainText(/^\s*0/);
        // A 1 m box holds any part: MKF passes it, with the part's own three dimensions as the value.
        const box = sheet('-row-maximumDimensions-0');
        await expect(box).toHaveAttribute('data-verdict', 'pass', { timeout: 60000 });
        await expect(sheet('-value-maximumDimensions-0')).toContainText(' x ');

        await page.locator(`[data-cy="${MB}-Bench-node-windings"]`).click();
        await expect(page.locator(`[data-cy="${MB}-Bench-node-core"]`)).toHaveAttribute('aria-expanded', 'false');
        await sheet('-go-magnetizingInductance-0').click();
        await expect(page.locator(`[data-cy="${MB}-Bench-node-core"]`)).toHaveAttribute('aria-expanded', 'true');
    });

    test('BENCH-5: the results strip shows the simulation under the drawing, and a saturating core in the danger colour', async ({ page }) => {
        await buckDesignInBuilder(page);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);

        const cell = (key) => page.locator(`[data-cy="${MB}-Bench-Results-${key}"]`);
        // In view without opening the dock or the sheet.
        await expect(page.locator(`[data-cy="${MB}-Bench-Results"]`)).toBeVisible();
        await expect(page.locator(`[data-cy="${MB}-Bench-Dock-numbers"]`)).toBeHidden();
        // One winding: no leakage cell.
        await expect(cell('leakageInductance')).toHaveCount(0);
        for (const key of ['magnetizingInductance', 'coreLosses', 'windingLosses', 'totalLosses', 'lossDensity', 'hottestPoint']) {
            await expect(cell(key)).toHaveAttribute('data-value', /\d/, { timeout: 90000 });
        }

        // Every number is the simulation's own; the loss density is the total over MKF's box of the part. The
        // strip is read once it has drawn the last simulation (the bench simulates again when it opens).
        await expect.poll(async () => {
            const { cells, outputs } = await stripAndOutputs(page);
            return cells.windingLosses === outputs?.windingLosses?.windingLosses && cells.hottestPoint === outputs?.temperature?.maximumTemperature;
        }, { timeout: 60000 }).toBe(true);
        const { cells, outputs } = await stripAndOutputs(page);
        expect(cells.magnetizingInductance).toBe(outputs.inductance.magnetizingInductance.magnetizingInductance.nominal);
        expect(cells.coreLosses).toBe(outputs.coreLosses.coreLosses);
        expect(cells.windingLosses).toBe(outputs.windingLosses.windingLosses);
        expect(cells.totalLosses).toBeCloseTo(outputs.coreLosses.coreLosses + outputs.windingLosses.windingLosses, 12);
        expect(cells.hottestPoint).toBe(outputs.temperature.maximumTemperature);
        const box = await page.evaluate(async () => {
            const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
            const d = await pinia._s.get('magneticBuilderTaskQueue').getMaximumDimensions(pinia._s.get('mas').mas.magnetic);
            return d[0] * d[1] * d[2];
        });
        expect(cells.lossDensity).toBeCloseTo(cells.totalLosses / box / 1e6, 9);
        await expect(cell('lossDensity-value')).toContainText('W/cm³');
        await expect(cell('magnetizingInductance')).not.toHaveClass(/rstrip-danger/);

        // MKF's CORE_SATURATES finding on this point marks the inductance and the losses, with its message on hover,
        // and not the winding losses. The bench's own simulation may still replace the findings set here, so the
        // finding is set again until the strip shows it.
        const marks = () => page.evaluate(() => {
            const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
            const findings = pinia._s.get('simulationFindings');
            const masId = pinia._s.get('mas').$id;
            if (!findings.of(masId).some((f) => f.message === 'The core saturates (test finding).')) {
                const op = pinia._s.get('state').currentOperatingPoint ?? 0;
                findings.set(masId, [{ operatingPointIndex: op, code: 'CORE_SATURATES', message: 'The core saturates (test finding).' }]);
            }
            return ['magnetizingInductance', 'coreLosses', 'totalLosses', 'windingLosses'].map((key) => {
                const el = document.querySelector(`[data-cy="BuildBench-MagneticBuilder-Bench-Results-${key}"]`);
                return `${key}:${el.classList.contains('rstrip-danger')}:${(el.getAttribute('title') ?? '').includes('The core saturates (test finding).')}`;
            }).join(' ');
        });
        await expect.poll(marks, { timeout: 60000 }).toBe('magnetizingInductance:true:true coreLosses:true:true totalLosses:true:true windingLosses:false:false');
    });

    test('BENCH-6: with two windings the results strip shows the leakage inductance of the second', async ({ page }) => {
        await designInBuilder(page, 'Flyback-link');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);

        const leakage = page.locator(`[data-cy="${MB}-Bench-Results-leakageInductance"]`);
        await expect(leakage).toHaveAttribute('data-value', /\d/, { timeout: 90000 });
        await expect.poll(async () => {
            const { cells, outputs } = await stripAndOutputs(page);
            return cells.leakageInductance === outputs?.inductance?.leakageInductance?.leakageInductancePerWinding?.[1]?.nominal;
        }, { timeout: 60000 }).toBe(true);
        const { cells, outputs } = await stripAndOutputs(page);
        const perWinding = outputs.inductance.leakageInductance.leakageInductancePerWinding;
        // MKF lists one entry per winding, the primary's own (0) first.
        expect(cells.leakageInductance).toBe(perWinding[1].nominal);
        expect(cells.leakageInductance).toBeGreaterThan(0);
        await expect(leakage).toHaveAttribute('title', /referred to/);
    });

    test('BENCH-7: the kind of magnetic follows the core, and another kind names the parts and narrows the cores', async ({ page }) => {
        await buckDesignInBuilder(page);
        const family = await page.evaluate(`${store('mas')}.mas.magnetic.core.functionalDescription.shape.family`);
        expect(family, 'the buck design starts on a two-piece set').not.toMatch(/^(t|drum.*|molded|rod|planar.*)$/);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);

        await openStructure(page);
        const kindTitle = page.locator(`[data-cy="${MB}-Bench-Kind-title"]`);
        await expect(kindTitle).toHaveText('Two-piece set');
        const partTitle = (part) => page.locator(`[data-cy="${MB}-Bench-node-${part}"] .bench-node-title`);
        await expect(partTitle('core')).toHaveText('Core and gap');

        // The window lists the kinds with the cores each offers; a toroid offers the T family.
        await page.locator(`[data-cy="${MB}-Bench-Kind-change"]`).click();
        const toroid = page.locator(`[data-cy="${MB}-Bench-Kind-option-toroid"]`);
        await expect(toroid).toBeEnabled({ timeout: 60000 });
        await expect(toroid).toContainText('Cores: T');
        await toroid.click();
        await expect(page.locator(`[data-cy="${MB}-Bench-Kind-window"]`)).toHaveCount(0);

        // The parts are named for a toroid, the core stays until a toroid is chosen, and its editor is open.
        await expect(kindTitle).toHaveText('Toroid');
        await expect(partTitle('core')).toHaveText('Core');
        await expect(partTitle('arrangement')).toHaveText('Arrangement around the ring');
        // A toroid states no gap.
        await expect(page.locator(`[data-cy="${MB}-Bench-node-core"]`)).not.toContainText(/gap/i);
        await expect(page.locator(`[data-cy="${MB}-Bench-Kind-pending"]`)).toBeVisible();
        expect(await page.evaluate(`${store('mas')}.mas.magnetic.core.functionalDescription.shape.family`)).toBe(family);
        await expect(page.locator(`[data-cy="${MB}-Bench-node-core"]`)).toHaveAttribute('aria-expanded', 'true');

        // The core editor offers the toroid family, and the core's own family so the design stays readable.
        await expect.poll(async () => (await selectOptions(page, '-AdvancedCoreInfo-ShapeFamilies')).sort().join(','), { timeout: 60000 })
            .toBe(['T', family.toUpperCase()].sort().join(','));

        // Choosing a toroid makes the core's kind the design's.
        await pickOption(page, '-AdvancedCoreInfo-ShapeFamilies', 'T');
        await pickFirstOption(page, '-AdvancedCoreInfo-ShapeNames');
        await expect.poll(() => page.evaluate(`${store('mas')}.mas.magnetic.core.functionalDescription.shape.family`), { timeout: 60000 }).toBe('t');
        await expect(page.locator(`[data-cy="${MB}-Bench-Kind-pending"]`)).toHaveCount(0);
        await expect(kindTitle).toHaveText('Toroid');

        // The smallest toroid does not take this winding: the results of the earlier core are not shown as its.
        await expect(page.locator(`[data-cy="${MB}-Bench-node-arrangement"]`)).toContainText('not wound yet', { timeout: 60000 });
        await expect(page.locator(`[data-cy="${MB}-Bench-Results"]`)).toHaveAttribute('data-outputs', 'stale');
        await expect(page.locator(`[data-cy="${MB}-Bench-Results-magnetizingInductance-value"]`)).toHaveText('–');
        await expect(page.locator(`[data-cy="${MB}-Bench-Results-coreLosses"]`)).not.toHaveAttribute('data-value', /./);

        // The classic builder lists every family again.
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/magnetic_tool$/);
        await classicCoreListsShown(page);
        await expect.poll(async () => (await selectOptions(page, '-AdvancedCoreInfo-ShapeFamilies')).length, { timeout: 60000 }).toBeGreaterThan(5);
    });

    test('BENCH-28: the bench offers UI, UT, PQI, rod, H, moulded and semi-shielded drums, which the classic builder hides', async ({ page }) => {
        // Alf, 2026-12-19: UI, UT and PQI draw, wind and simulate on the bench and are offered there; the classic builder
        // keeps hiding them (ABT #359). rod, h and molded, given by their dimensions, are offered on the bench too since
        // ABT #3679 (Alf, 2026-12-26), and drumSemishielded, which asks for its shell, since ABT #3680 (Alf, 2026-12-27).
        const HIDDEN_IN_CLASSIC = ['Moulded', 'Rod', 'MOLDED', 'ROD', 'DRUMSEMISHIELDED', 'UI', 'UT', 'PQI', 'H'];
        await buckDesignInBuilder(page);
        const hiddenListedInClassic = async () => {
            const families = await selectOptions(page, '-AdvancedCoreInfo-ShapeFamilies');
            return families.length > 5 ? families.filter((f) => HIDDEN_IN_CLASSIC.includes(f)) : null;
        };
        await classicCoreListsShown(page);
        await expect.poll(hiddenListedInClassic, { timeout: 60000 }).toEqual([]);

        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);
        await openStructure(page);
        await page.locator(`[data-cy="${MB}-Bench-Kind-change"]`).click();
        const offered = async (kind) => {
            const line = await page.locator(`[data-cy="${MB}-Bench-Kind-option-${kind}"] .bench-kind-option-line`).first().textContent();
            return line.replace(/^Cores: /, '').split(', ');
        };
        await expect(page.locator(`[data-cy="${MB}-Bench-Kind-option-twoPieceSet"]`)).toBeEnabled({ timeout: 60000 });
        expect(await offered('twoPieceSet')).toEqual(expect.arrayContaining(['UI', 'UT', 'PQI']));
        const moulded = page.locator(`[data-cy="${MB}-Bench-Kind-option-moulded"]`);
        await expect(moulded).toBeEnabled();
        expect(await offered('moulded')).toEqual(['Moulded']);
        expect(await offered('drum')).toEqual(expect.arrayContaining(['Rod', 'H']));
        expect(await offered('drumAndRing')).toEqual(expect.arrayContaining(['DRUMSEMISHIELDED']));

        // Back in the classic builder the seven are hidden again.
        await page.locator(`[data-cy="${MB}-Bench-Kind-close"]`).click();
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/magnetic_tool$/);
        await classicCoreListsShown(page);
        await expect.poll(hiddenListedInClassic, { timeout: 60000 }).toEqual([]);
    });

    // ABT #3679: rod, h and molded have no catalogue shapes; on the bench their core is given by its dimensions.
    const CONFIGURED = {
        rod: {
            kind: 'drum', family: 'Rod', mm: { A: 8, B: 25 }, missing: 'Rod Diameter, Rod Length', type: 'openShape',
            dimensions: { A: 0.008, B: 0.025 }, lines: ['Rod Diameter 8 mm', 'Rod Length 25 mm'],
        },
        h: {
            kind: 'drum', family: 'H', engineFamily: 'drum', mm: { A: 14, C: 7, D: 2, E: 11, F: 2 }, type: 'openShape',
            missing: 'Flange Diameter, Post Diameter, Top Flange Thickness, Winding Height, Bottom Flange Thickness',
            dimensions: { A: 0.014, B: 0.015, C: 0.007, D: 0.002, E: 0.011, F: 0.002 },
            lines: ['Flange Diameter 14 mm', 'Post Diameter 7 mm', 'Top Flange Thickness 2 mm', 'Winding Height 11 mm', 'Bottom Flange Thickness 2 mm'],
        },
        molded: {
            kind: 'moulded', family: 'Moulded', mm: { A: 22, C: 22, B: 13, E: 17, F: 8, D: 9 }, type: 'closedShape',
            missing: 'Body Length, Body Width, Body Height, Coil Space Outer Diameter, Post Diameter, Coil Space Height, Body Material',
            dimensions: { A: 0.022, B: 0.013, C: 0.022, D: 0.009, E: 0.017, F: 0.008 },
            lines: ['Body Length 22 mm', 'Body Height 13 mm', 'Coil Space Outer Diameter 17 mm', 'Post Diameter 8 mm', 'Coil Space Height 9 mm'],
        },
    };
    const coreEditor = (page) => page.locator(`[data-cy="${MB}-Bench-editor-core"]`);
    const dimensionInput = (page, letter) => coreEditor(page).locator(`[data-cy$="-CoreDimension-${letter}-number-input"] input`);
    const coreNow = (page) => page.evaluate(`JSON.parse(JSON.stringify(${store('mas')}.mas.magnetic.core))`);

    async function typeDimension(page, letter, millimetres) {
        const input = dimensionInput(page, letter);
        await input.click();
        await input.fill(String(millimetres));
        await input.press('Tab');
    }

    async function openConfigurator(page, { kind, family }) {
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);
        await openStructure(page);
        await page.locator(`[data-cy="${MB}-Bench-Kind-change"]`).click();
        const option = page.locator(`[data-cy="${MB}-Bench-Kind-option-${kind}"]`);
        await expect(option).toBeEnabled({ timeout: 60000 });
        await option.click();
        // The list is the kind's once the engine has answered for it.
        await expect.poll(async () => (await selectOptions(page, '-AdvancedCoreInfo-ShapeFamilies')).includes('EE'), { timeout: 60000 }).toBe(false);
        await pickOption(page, '-AdvancedCoreInfo-ShapeFamilies', family);
    }

    for (const [family, design] of Object.entries(CONFIGURED)) {
        test(`BENCH-32: a ${family} core is given by its dimensions: named while missing, then drawn, wound and simulated (ABT #3679)`, async ({ page }) => {
            const errors = collectConsoleErrors(page);
            await installActivityProbe(page);
            await buckDesignInBuilder(page);
            const before = await coreNow(page);
            await openConfigurator(page, design);

            // Boxes start empty: what is missing is said, there is no drawing and no result, and the design keeps its core.
            const draft = page.locator(`[data-cy="${MB}-Bench-CoreDraft"]`);
            await expect(draft).toContainText(`Still missing: ${design.missing}.`, { timeout: 30000 });
            await expect(page.locator(`[data-cy="${MB}-Bench-Canvas"]`)).toBeHidden();
            await expect(page.locator(`[data-cy^="${MB}-Bench-Results-"]`).first()).toBeHidden();
            await expect(page.locator(`[data-cy="${MB}-Bench-node-core"]`)).toContainText(`${design.family}, not finished`);
            expect((await coreNow(page)).functionalDescription).toEqual(before.functionalDescription);
            // Neither a shape list, nor Customize, nor a gap to set.
            await expect(coreEditor(page).locator('[data-cy$="-ShapeNames-container"]')).toHaveCount(0);
            await expect(coreEditor(page).locator('[data-cy$="-Core-Customize-button"]')).toHaveCount(0);
            await expect(coreEditor(page).locator('[data-cy$="-Core-GapToInductance-button"]')).toHaveCount(0);
            await expect(coreEditor(page).locator('.core-config-gap-cell')).toHaveCount(0);

            for (const [letter, value] of Object.entries(design.mm)) {
                await expect(dimensionInput(page, letter)).toHaveValue('');
                await typeDimension(page, letter, value);
            }
            if (family === 'molded') {
                // A moulded body is pressed from powder: only powders are offered.
                await expect(draft).toContainText('Still missing: Body Material.');
                await pickOption(page, '-MaterialManufacturers', 'Magnetics');
                expect((await selectOptions(page, '-MaterialNames')).every((name) => !/^[A-Z]$/.test(name))).toBe(true);
                await pickOption(page, '-MaterialNames', 'Kool Mµ 60');
            }
            await expect(draft).toHaveCount(0, { timeout: 30000 });

            await expect.poll(async () => (await coreNow(page)).functionalDescription.shape.family, { timeout: 60000 }).toBe(design.engineFamily ?? family);
            const { functionalDescription } = await coreNow(page);
            expect(functionalDescription.type).toBe(design.type);
            // No gap of the user's: MKF records its own residual entry on the post of an open core.
            expect(functionalDescription.gapping.filter(({ type }) => type !== 'residual')).toEqual([]);
            expect(functionalDescription.shape.type).toBe('custom');
            const nominals = Object.fromEntries(Object.entries(functionalDescription.shape.dimensions).map(([letter, { nominal }]) => [letter, nominal]));
            expect(Object.keys(nominals).sort()).toEqual(Object.keys(design.dimensions).sort());
            for (const [letter, value] of Object.entries(design.dimensions)) expect(nominals[letter]).toBeCloseTo(value, 9);
            if (family === 'h') await expect(coreEditor(page).locator('[data-cy$="-CoreDimension-B"]')).toHaveText(/Total Height\s*15 mm/);

            // Drawn by the engine, every dimension named on it, the one being typed highlighted.
            const lines = page.locator(`[data-cy="${MB}-Bench-CoreDimensionLines"]`);
            for (const line of design.lines) await expect(lines).toContainText(line, { timeout: 60000 });
            await dimensionInput(page, 'A').focus();
            await expect(page.locator(`[data-cy="${MB}-Bench-CoreDimensionLine-A"]`)).toHaveClass('on');
            // No name is written over another, in a wide window or a narrow one.
            for (const width of [1440, 1280, 1000]) {
                await page.setViewportSize({ width, height: 720 });
                await expect.poll(() => lines.evaluate((svg) => {
                    const boxes = [...svg.querySelectorAll('g text')].map((text) => text.getBoundingClientRect());
                    const over = boxes.filter((a, i) => boxes.some((b, j) => j > i && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
                    return { named: boxes.length > 0, over: over.length };
                }), { timeout: 10000 }).toEqual({ named: true, over: 0 });
                await page.screenshot({ path: `test-results/configurator-${family}-${width}.png` });
            }
            await page.setViewportSize({ width: 1280, height: 720 });

            // Wound and simulated on the new core.
            await waitForIdle(page);
            await expect.poll(() => page.evaluate(`${store('mas')}.mas.magnetic.coil.turnsDescription?.length ?? 0`), { timeout: 60000 }).toBeGreaterThan(0);
            await expect.poll(async () => (await stripAndOutputs(page)).outputs?.coreLosses?.coreLosses ?? 0, { timeout: 60000 }).toBeGreaterThan(0);
            await page.screenshot({ path: `test-results/configurator-${family}.png` });
            // The page itself reports no failure: neither a shape table that has nothing to list, nor a read of every material.
            const failures = await page.evaluate(() => {
                const { records } = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('engineDiagnostics');
                return { errors: records.filter(({ level }) => level === 'ERROR').map(({ message }) => message), entries: records.length };
            });
            expect(failures.errors).toEqual([]);
            expect(failures.entries).toBeLessThan(40);

            // One dimension changed is the design's at once.
            await typeDimension(page, 'A', design.mm.A + 1);
            await expect.poll(async () => (await coreNow(page)).functionalDescription.shape.dimensions.A.nominal, { timeout: 60000 }).toBeCloseTo(design.dimensions.A + 0.001, 9);
            await expect(lines).toContainText(design.lines[0].replace(/\d+ mm/, `${design.mm.A + 1} mm`), { timeout: 60000 });
            expectNoConsoleErrors(errors);
        });
    }

    test('BENCH-33: dimensions the engine refuses stay as typed with its reason, and the design keeps its core (ABT #3679)', async ({ page }) => {
        await installActivityProbe(page);
        await buckDesignInBuilder(page);
        await openConfigurator(page, CONFIGURED.rod);
        for (const [letter, value] of Object.entries(CONFIGURED.rod.mm)) await typeDimension(page, letter, value);
        const coreFamily = async () => (await coreNow(page)).functionalDescription.shape.family;
        await expect.poll(coreFamily, { timeout: 60000 }).toBe('rod');
        await waitForIdle(page);

        // A bore wider than the rod.
        await typeDimension(page, 'H', 9);
        const draft = page.locator(`[data-cy="${MB}-Bench-CoreDraft"]`);
        await expect(draft).toContainText('The engine refused these dimensions.', { timeout: 60000 });
        await expect(draft).toContainText('is not smaller than the rod diameter');
        await expect(draft).not.toContainText('INVALID_CORE_DATA');
        await expect(dimensionInput(page, 'H')).toHaveValue('9');
        await expect(dimensionInput(page, 'A')).toHaveValue('8');
        await page.screenshot({ path: 'test-results/configurator-refused.png' });
        expect((await coreNow(page)).functionalDescription.shape.dimensions.H).toBeUndefined();

        await typeDimension(page, 'H', 3);
        await expect(draft).toHaveCount(0, { timeout: 60000 });
        await expect.poll(async () => (await coreNow(page)).functionalDescription.shape.dimensions.H?.nominal, { timeout: 60000 }).toBeCloseTo(0.003, 9);

        // Undo takes the bore back, from the design and from its box.
        await waitForIdle(page);
        await page.locator('[data-cy="Header-History-undo"]').click();
        await expect.poll(async () => (await coreNow(page)).functionalDescription.shape.dimensions.H, { timeout: 60000 }).toBeUndefined();
        await expect(dimensionInput(page, 'H')).toHaveValue('');
        await expect(dimensionInput(page, 'A')).toHaveValue('8');
    });

    test('BENCH-34: the post of a moulded core has its own powder, or none, and the body keeps its own (ABT #3679)', async ({ page }) => {
        await installActivityProbe(page);
        await buckDesignInBuilder(page);
        await openConfigurator(page, CONFIGURED.molded);
        for (const [letter, value] of Object.entries(CONFIGURED.molded.mm)) await typeDimension(page, letter, value);
        await pickOption(page, '-MaterialManufacturers', 'Magnetics');
        await pickOption(page, '-MaterialNames', 'Kool Mµ 60');
        const material = async () => {
            const { material: value } = (await coreNow(page)).functionalDescription;
            return (Array.isArray(value) ? value : [value]).map((each) => (typeof each === 'string' ? each : each.name));
        };
        await expect.poll(material, { timeout: 60000 }).toEqual(['Kool Mµ 60']);
        await waitForIdle(page);
        await pickOption(page, '-PostMaterialNames', 'No magnetic material');
        await expect.poll(material, { timeout: 60000 }).toEqual(['air', 'Kool Mµ 60']);
        await waitForIdle(page);
        await expect(page.locator(`[data-cy="${MB}-Bench-node-core"]`)).toContainText('Kool Mµ 60');
        await pickOption(page, '-MaterialNames', 'Kool Mµ 26');
        await expect.poll(material, { timeout: 60000 }).toEqual(['air', 'Kool Mµ 26']);
        await waitForIdle(page);
        await pickOption(page, '-PostMaterialNames', 'Same as the body');
        await expect.poll(material, { timeout: 60000 }).toEqual(['Kool Mµ 26']);
        await waitForIdle(page);

        // A powder of the user's own, in no catalogue list, stays when a dimension changes.
        await page.evaluate(() => {
            const mas = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas');
            const { functionalDescription } = mas.mas.magnetic.core;
            functionalDescription.material = { ...functionalDescription.material, name: 'My own powder' };
            mas.importedMas();
        });
        await waitForIdle(page);
        await typeDimension(page, 'B', 14);
        await expect.poll(async () => (await coreNow(page)).functionalDescription.shape.dimensions.B.nominal, { timeout: 60000 }).toBeCloseTo(0.014, 9);
        expect(await material()).toEqual(['My own powder']);
    });

    test('BENCH-40: a moulded core whose post has its own powder shows its results (ABT #3680)', async ({ page }) => {
        await installActivityProbe(page);
        await buckDesignInBuilder(page);
        await openConfigurator(page, CONFIGURED.molded);
        for (const [letter, value] of Object.entries(CONFIGURED.molded.mm)) await typeDimension(page, letter, value);
        await pickOption(page, '-MaterialManufacturers', 'Magnetics');
        await pickOption(page, '-MaterialNames', 'Kool Mµ 60');
        await waitForIdle(page);
        await pickOption(page, '-PostMaterialNames', 'Kool Mµ 26');
        await expect.poll(async () => (await coreNow(page)).functionalDescription.material.length, { timeout: 60000 }).toBe(2);
        const strip = page.locator(`[data-cy="${MB}-Bench-Results"]`);
        await expect(strip).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
        await expect.poll(async () => {
            const { cells, outputs } = await stripAndOutputs(page);
            return cells.coreLosses > 0 && cells.coreLosses === outputs?.coreLosses?.coreLosses && cells.magnetizingInductance === outputs?.inductance?.magnetizingInductance?.magnetizingInductance?.nominal;
        }, { timeout: 60000 }).toBe(true);
        await expect(page.locator(`[data-cy="${MB}-Bench-Results-peakFluxDensity-value"]`)).toHaveText(/^49(\.\d+)? mT$/);
        await expect(page.locator('[data-cy$="-CoreInfo-SimulationError"]')).toHaveCount(0);
        // The cells fill the row: the last one ends where the row ends.
        for (const width of [1440, 1000, 390]) {
            await page.setViewportSize({ width, height: 720 });
            await expect.poll(() => strip.evaluate((row) => {
                const cells = [...row.querySelectorAll('[data-value], .rstrip-cell')];
                return Math.abs(cells.at(-1).getBoundingClientRect().right - row.getBoundingClientRect().right) < 1;
            })).toBe(true);
        }
    });

    test('BENCH-35: on an empty design a rod is completed with its dimensions and its material (ABT #3679)', async ({ page }) => {
        const errors = collectConsoleErrors(page);
        await page.goto('/');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        await page.locator('[data-cy="Header-New"]').click();
        await page.locator('[data-cy="Header-New-empty"]').click();
        await pickOption(page, `${MB}-AdvancedCoreInfo-ShapeFamilies`, 'Rod');
        const draft = page.locator(`[data-cy="${MB}-Bench-CoreDraft"]`);
        await expect(draft).toContainText('Still missing: Rod Diameter, Rod Length, Material.', { timeout: 30000 });
        for (const [letter, value] of Object.entries(CONFIGURED.rod.mm)) await typeDimension(page, letter, value);
        await expect(draft).toContainText('Still missing: Material.');
        await pickFirstOption(page, `${MB}-MaterialManufacturers`);
        await pickFirstOption(page, `${MB}-MaterialNames`);
        await expect(draft).toHaveCount(0, { timeout: 30000 });
        await expect.poll(async () => (await coreNow(page)).functionalDescription.shape.family, { timeout: 60000 }).toBe('rod');
        await expect.poll(async () => (await coreNow(page)).processedDescription != null, { timeout: 60000 }).toBe(true);
        await expect(page.locator(`[data-cy="${MB}-Bench-node-core"]`)).toContainText('Rod 8 × 25 mm');
        expectNoConsoleErrors(errors);
    });

    test('BENCH-8: one history of screens and changes: Undo returns to the screen, then reverts the change', async ({ page }) => {
        await buckDesignInBuilder(page);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);
        const turnsNow = () => page.evaluate(`${store('mas')}.mas.magnetic.coil.functionalDescription[0].numberTurns`);
        const before = await turnsNow();

        // A change on the bench is a step, named by what changed.
        await page.locator(`[data-cy="${MB}-Bench-node-windings"]`).click();
        const benchTurns = numberInput(page.locator(`[data-cy="${MB}-Bench-editor-windings"] [data-cy$="-NumberTurns-container"]`).first());
        await benchTurns.click({ clickCount: 3 });
        await benchTurns.fill(String(before + 3));
        await benchTurns.press('Tab');
        await expect.poll(turnsNow, { timeout: 30000 }).toBe(before + 3);
        const undo = page.locator('[data-cy="Header-History-undo"]');
        await expect(undo).toHaveAttribute('title', new RegExp(`${before + 3} turns`), { timeout: 30000 });

        // Another screen is a step too.
        await page.locator('[data-cy="DesignFlow-stage-specify"]').click();
        await expect(page).toHaveURL(/\/specify/);
        await expect(undo).toHaveAttribute('title', /Undo: Specify/);

        // Undo returns to the bench, with the change still there...
        await undo.click();

        await expect(page).toHaveURL(/\/build$/);
        await expect(page.locator('[data-cy="Header-History-notice"]')).toContainText('Back to Build');
        expect(await turnsNow()).toBe(before + 3);

        // ...then reverts the change (as many steps as the change took), saying what it undid.
        await expect.poll(async () => {
            if (await turnsNow() === before) return true;
            const title = await undo.getAttribute('title');
            if (!/turns/.test(title ?? '')) return `next undo is not the turns change: ${title}`;
            await undo.click();
            return false;
        }, { timeout: 30000 }).toBe(true);
        await expect(page.locator('[data-cy="Header-History-notice"]')).toContainText('Undone: Windings');
        await openStructure(page);
        await expect(page.locator(`[data-cy="${MB}-Bench-node-windings"]`)).toContainText(`${before} turns`);

        // Redo puts it back.
        await expect.poll(async () => {
            if (await turnsNow() === before + 3) return true;
            await page.locator('[data-cy="Header-History-redo"]').click();
            return false;
        }, { timeout: 30000 }).toBe(true);

        // The list shows both kinds of step; the bench can be kept.
        await page.locator('[data-cy="Header-History-open"]').click();
        await expect(page.locator('[data-cy="Header-History-list"] [data-kind="edit"]').first()).toBeVisible();
        await expect(page.locator('[data-cy="Header-History-list"] [data-kind="screen"]').first()).toBeVisible();
        await page.locator('[data-cy="Header-History-keep"]').click();
        await expect(page.locator('[data-cy="Header-History-kept"]')).toContainText('Build');
    });

    /** A flyback with its core and wires advised, simulated, with the wires of its secondary in the editor. */
    async function flybackSecondary(page) {
        await openWizardInSpecify(page, getWizard('flyback'));
        await designMagneticToBench(page);
        await adviseOnBench(page);
        await expect(page.locator(`[data-cy="${MB}-Bench-Results"]`)).toHaveAttribute('data-outputs', 'current', { timeout: 60000 });
        await openSecondary(page);
    }
    async function openSecondary(page) {
        await openStructure(page);
        await page.locator(`[data-cy="${MB}-Bench-node-windings"]`).click();
        await page.locator(`[data-cy="${MB}-Bench-editor-windings"]`).getByText('Secondary', { exact: true }).first().click();
    }
    const secondaryWire = (page) => page.evaluate(`(() => {
        const { type, name, standardName, coating } = ${store('mas')}.mas.magnetic.coil.functionalDescription[1].wire;
        return { type, name: name ?? null, standardName: standardName ?? null, coating: coating?.type ?? null };
    })()`);
    const drawing = (page) => page.locator(`[data-cy="${MB}-Bench-drawing-basic"] svg`).first().evaluate((svg) => svg.outerHTML);

    test('BENCH-36: a winding changed to foil, litz and round is wound, simulated and drawn each time, with the editor open (ABT #4192)', async ({ page }) => {
        test.setTimeout(300000);
        // A stored flyback (EQ 26/19/7, 50 and 6 turns, 2 parallels of the secondary): foil fits its window.
        await page.goto('/');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        await loadMasFile(page, 'tests/fixtures/flyback_eq26_95_50_6_turns.json');
        await expect(page.locator(`[data-cy="${MB}-Bench-Results"]`)).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
        await openSecondary(page);
        const strip = page.locator(`[data-cy="${MB}-Bench-Results"]`);
        const fold = page.locator(`[data-cy="${MB}-Bench-Structure-fold"]`);
        const advised = (await secondaryWire(page)).name;
        for (const [label, type] of [['Foil', 'foil'], ['Litz', 'litz'], ['Round', 'round']]) {
            const before = await drawing(page);
            const losses = await strip.locator(`[data-cy="${MB}-Bench-Results-windingLosses"]`).getAttribute('data-value');
            await pickOption(page, '-WireType', label);
            await expect.poll(async () => (await secondaryWire(page)).type, { timeout: 20000 }).toBe(type);
            expect((await secondaryWire(page)).name, `${label}: the advised wire's name is gone`).not.toBe(advised);
            await expect.poll(async () => (await drawing(page)) !== before, { message: `${label}: drawn`, timeout: 40000 }).toBe(true);
            await expect.poll(async () => await strip.getAttribute('data-outputs') === 'current'
                && await strip.locator(`[data-cy="${MB}-Bench-Results-windingLosses"]`).getAttribute('data-value') !== losses,
            { message: `${label}: simulated`, timeout: 60000 }).toBe(true);
            await expect(fold, `${label}: the editor stays open`).toHaveAttribute('aria-expanded', 'true');
        }
    });

    test('BENCH-37: an insulated coating offers AWG sizes; a wire without one is asked for it (ABT #4192)', async ({ page }) => {
        test.setTimeout(300000);
        await flybackSecondary(page);
        const refusal = page.locator('[data-cy$="-WireEdit-refused"]');
        // The advised wire is an insulated one: its sizes are AWG, each with its diameter.
        expect((await secondaryWire(page)).coating).toBe('insulated');
        let sizes = [];
        await expect.poll(async () => (sizes = await selectOptions(page, '-WireConductingDiameter')).length, { timeout: 30000 }).toBeGreaterThan(10);
        for (const size of sizes) expect(size).toMatch(/^[\d.]+ AWG, [\d.]+ mm$/);
        await pickOption(page, '-WireConductingDiameter', sizes.find((size) => size.startsWith('26 AWG,')));
        await expect.poll(async () => (await secondaryWire(page)).standardName, { timeout: 20000 }).toBe('26 AWG');

        // Enamelled, it has the metric sizes; one of those does not exist insulated.
        await pickOption(page, '-WireCoating', 'Enamel grade 1');
        await expect.poll(async () => (await secondaryWire(page)).coating, { timeout: 20000 }).toBe('enamelled');
        await pickOption(page, '-WireConductingDiameter', '0.5 mm');
        await expect.poll(async () => (await secondaryWire(page)).standardName, { timeout: 20000 }).toBe('0.5 mm');
        await expect(refusal).toHaveCount(0);
        await pickOption(page, '-WireCoating', 'TIW, TR 155, BV 9.0 kV');
        await expect(refusal).toContainText('AWG sizes only', { timeout: 20000 });
        expect(await secondaryWire(page)).toMatchObject({ coating: 'enamelled', standardName: '0.5 mm' });
        await pickOption(page, '-WireConductingDiameter', sizes.find((size) => size.startsWith('24 AWG,')));
        await expect.poll(async () => await secondaryWire(page), { timeout: 20000 }).toMatchObject({ coating: 'insulated', standardName: '24 AWG' });
        await expect(refusal).toHaveCount(0);
    });

    test('BENCH-38: the numbers of the part being edited come first, with the current density (ABT #4192)', async ({ page }) => {
        test.setTimeout(300000);
        await flybackSecondary(page);
        const shown = (key) => page.locator(`[data-cy="${MB}-Bench-Results-${key}-value"]`);
        await expect(shown('peakFluxDensity')).toHaveText(/^[\d.]+ m?T$/);
        for (const text of await page.locator(`[data-cy^="${MB}-Bench-Results-"][data-cy$="-value"]`).allInnerTexts()) {
            expect(text.replace(/[^\d]/g, '').replace(/^0+/, '').length, text).toBeLessThanOrEqual(4);
        }
        await expect(page.locator(`[data-cy="${MB}-Bench-Results-hottestPoint-ambient"]`)).toHaveText(/^\+[\d.]+ over [\d.]+ °C ambient$/);

        await page.getByText('Numbers', { exact: true }).click();
        const top = async (panel) => (await page.locator(panel).first().boundingBox());
        const first = async () => {
            const [coil, core] = [await top('.coilinfo-panel'), await top('.coreinfo-panel')];
            return coil.y < core.y || (coil.y === core.y && coil.x < core.x) ? 'coil' : 'core';
        };
        await expect.poll(first).toBe('coil');
        const density = page.locator('[data-cy$="-EffectiveCurrentDensityPerWinding-container"]');
        await expect(density).toContainText('A/mm²', { timeout: 30000 });
        const expected = await page.evaluate(`(async () => {
            const mas = ${store('mas')}.mas;
            return ${store('magneticBuilderTaskQueue')}.calculateEffectiveCurrentDensity(mas.magnetic.coil.functionalDescription[1], mas.inputs.operatingPoints[0], 1);
        })()`);
        expect(expected).toBeGreaterThan(0);
        await expect(density).toContainText(String(Number(expected.toFixed(2))));
        // The strip and Core info state the same peak, the one the losses are computed with.
        const inTesla = async (locator) => { const [, value, unit] = (await locator.innerText()).replace(/\s+/g, ' ').match(/([\d.]+) (m?T)\b/); return value * (unit === 'mT' ? 1e-3 : 1); };
        const peak = page.locator('.coreinfo-panel [data-cy$="-MagneticFluxDensityPeak-container"]');
        expect(Math.abs(await inTesla(peak) - await inTesla(shown('peakFluxDensity')))).toBeLessThan(0.0006);
        await page.locator(`[data-cy="${MB}-Bench-node-core"]`).click();
        await expect.poll(first).toBe('core');
    });

    test('BENCH-39: the structure opened by the user stays open when a slow wind completes the design again (ABT #4192)', async ({ page }) => {
        test.setTimeout(300000);
        await flybackSecondary(page);
        const fold = page.locator(`[data-cy="${MB}-Bench-Structure-fold"]`);
        const arrangement = page.locator(`[data-cy="${MB}-Bench-node-arrangement"]`);
        await expect(arrangement).toHaveAttribute('data-set', 'true');
        // The coil as it is while a busy engine has not wound it yet, long enough for the part not to be set, then wound.
        await page.evaluate(`(() => {
            const coil = ${store('mas')}.mas.magnetic.coil;
            window.__turns = coil.turnsDescription;
            coil.turnsDescription = null;
        })()`);
        await expect(arrangement).toHaveAttribute('data-set', 'false', { timeout: 10000 });
        await page.waitForFunction((since) => performance.now() - since > 2500, await page.evaluate(() => performance.now()));
        await page.evaluate(`(() => { ${store('mas')}.mas.magnetic.coil.turnsDescription = window.__turns; })()`);
        await expect(arrangement).toHaveAttribute('data-set', 'true', { timeout: 10000 });
        await page.waitForFunction((since) => performance.now() - since > 2500, await page.evaluate(() => performance.now()));
        await expect(fold).toHaveAttribute('aria-expanded', 'true');
        await expect(page.locator(`[data-cy="${MB}-Bench-editor-windings"]`)).toBeVisible();
    });

    test('BENCH-9: focus aids: folding by completeness, the next step and its button, one-line parts, Focus mode', async ({ page }) => {
        await buckDesignInBuilder(page);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);

        // A finished design: the structure is folded and the next step is the spec sheet.
        const fold = page.locator(`[data-cy="${MB}-Bench-Structure-fold"]`);
        await expect(fold).toHaveAttribute('aria-expanded', 'false', { timeout: 30000 });
        const next = page.locator(`[data-cy="${MB}-Bench-Next"]`);
        await expect(next).toContainText('Every part is set');
        await page.locator(`[data-cy="${MB}-Bench-Next-button"]`).click();
        await expect(page.locator(`[data-cy="${MB}-Bench-SpecSheet-body"]`)).toBeVisible();

        // Opened, a finished part that is not selected says one line.
        await fold.click();
        await page.locator(`[data-cy="${MB}-Bench-node-core"]`).click();
        const windings = page.locator(`[data-cy="${MB}-Bench-node-windings"]`);
        await expect(windings).toHaveClass(/bench-node-done/);
        await expect(windings.locator('.bench-node-line')).toHaveCount(1);

        // A kind whose core is not chosen yet: the next step names it, and its button opens the core.
        await page.locator(`[data-cy="${MB}-Bench-Kind-change"]`).click();
        await page.locator(`[data-cy="${MB}-Bench-Kind-option-toroid"]`).click();
        await expect(next).toContainText('Next: choose a toroid core');
        await page.locator(`[data-cy="${MB}-Bench-node-windings"]`).click();
        await page.locator(`[data-cy="${MB}-Bench-Next-button"]`).click();
        await expect(page.locator(`[data-cy="${MB}-Bench-node-core"]`)).toHaveAttribute('aria-expanded', 'true');

        // Focus mode fades the parts not being worked on and is kept in this browser.
        await page.locator(`[data-cy="${MB}-Bench-View-button"]`).click();
        await page.locator(`[data-cy="${MB}-Bench-focus-mode"]`).click();
        await expect(page.locator(`[data-cy="${MB}-LayoutBench"]`)).toHaveClass(/bench-focus/);
        await expect.poll(() => page.locator(`[data-cy="${MB}-Bench-node-arrangement"]`).evaluate((el) => getComputedStyle(el).opacity)).toBe('0.5');
        expect(await page.evaluate(() => localStorage.getItem('om.focusMode'))).toBe('on');
    });

    test('BENCH-29: the next step does what it says, and names what fails instead of calling the design set', async ({ page }) => {
        await openWizardInSpecify(page, getWizard('buck'));
        await designMagneticToBench(page);
        const next = page.locator(`[data-cy="${MB}-Bench-Next"]`);
        const button = page.locator(`[data-cy="${MB}-Bench-Next-button"]`);
        const node = (part) => page.locator(`[data-cy="${MB}-Bench-node-${part}"]`);
        // The core's editor is open on arrival: the button suggests a core, it does not "open" what is on screen.
        await expect(node('core')).toHaveAttribute('aria-expanded', 'true', { timeout: 30000 });
        await expect(button).toHaveText('Suggest a core');
        await button.click();
        await expect(node('core')).toHaveAttribute('data-set', 'true', { timeout: 120000 });
        await expect(next).toContainText('choose a wire');
        if (await node('windings').getAttribute('aria-expanded') !== 'true') await button.click();
        await expect(button).toHaveText('Suggest the wires', { timeout: 60000 });
        await button.click();
        await expect(next).toContainText('Every part is set', { timeout: 120000 });

        // What the engine checked is listed although it passed, with its number.
        await button.click();
        const row = (id) => page.locator(`[data-cy="${MB}-Bench-SpecSheet-row-${id}"]`);
        for (const check of ['saturation', 'fit']) {
            await expect(row(`check-${check}`)).toHaveAttribute('data-verdict', 'pass', { timeout: 60000 });
        }
        // This wire states no temperature limit, so MKF did not check it: one row says so, and none says it passed.
        await expect(page.locator(`[data-cy="${MB}-Bench-SpecSheet-body"] [data-code="WINDING_TEMPERATURE_LIMIT_NOT_STATED"]`)).toHaveCount(1);
        await expect(row('check-temperature')).toHaveCount(0);
        await expect(row('check-saturation')).toContainText(/T/);

        // Turns that cannot fit: the bench says so, and its button opens the part.
        await openStructure(page);
        await node('windings').click();
        const turns = numberInput(page.locator(`[data-cy="${MB}-Bench-editor-windings"] [data-cy$="-NumberTurns-container"]`).first());
        await turns.click({ clickCount: 3 });
        await turns.fill('60');
        await turns.press('Tab');
        await expect(next).toContainText(/fail/i, { timeout: 90000 });
        await expect(next).not.toContainText('Every part is set');
        await expect(node('arrangement')).toHaveAttribute('data-fails', 'true');
        await expect(node('arrangement')).not.toHaveClass(/bench-node-done/);
        await expect(row('check-fit')).toHaveCount(0);
        await expect(button).toHaveText(/^Go to /);
        const part = (await button.textContent()).replace('Go to ', '').trim();
        await button.click();
        await expect(node(part)).toHaveAttribute('aria-expanded', 'true');
    });

    test('BENCH-30: a coil the engine refuses is a failing row and is said on the canvas, until it winds again', async ({ page }) => {
        await openWizardInSpecify(page, getWizard('buck'));
        await designMagneticToBench(page);
        await adviseOnBench(page);
        const next = page.locator(`[data-cy="${MB}-Bench-Next"]`);
        const refused = page.locator(`[data-cy="${MB}-Bench-refused"]`);
        await expect(next).toContainText('Every part is set', { timeout: 60000 });
        // The engine refuses to wind a wire its catalogue does not hold; the design's own wire winds again.
        const own = await page.evaluate(`JSON.stringify(${store('mas')}.mas.magnetic.coil.functionalDescription[0].wire)`);
        const useWire = (wire) => page.evaluate((wire) => {
            const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
            const winding = pinia._s.get('mas').mas.magnetic.coil.functionalDescription[0];
            winding.wire = wire;
            winding.numberTurns += 1;
            pinia._s.get('magneticBuilderTaskQueue').numberTurnsUpdated(true, winding.numberTurns);
        }, wire);
        await useWire('No such wire');
        await expect(refused).toContainText('No such wire', { timeout: 60000 });
        await expect(next).toContainText('The engine refused this coil');
        await expect(page.locator(`[data-cy="${MB}-Bench-node-arrangement"]`)).toHaveAttribute('data-fails', 'true');

        await useWire(JSON.parse(own));
        await expect(refused).toHaveCount(0, { timeout: 60000 });
        await expect(next).not.toContainText('refused');
    });

    // ABT #4322: a call that ran out of time was shown as "The engine refused this coil", and nothing was drawn again.
    // The next call of `method` is held back from the worker, so the real 120 s limit stops it and restarts the engine.
    const holdNextCall = async (page) => {
        await page.addInitScript(() => {
            window.__holdCall = null;
            window.__heldCalls = [];
            const post = Worker.prototype.postMessage;
            Worker.prototype.postMessage = function (message, ...rest) {
                const method = message?.path?.at(-1) === 'callMethod' ? message.argumentList[0].value : null;
                if (window.__holdCall != null && window.__holdCall.includes(method)) {
                    window.__heldCalls.push(method);
                    window.__holdCall = null;
                    return undefined;
                }
                return post.call(this, message, ...rest);
            };
        });
        await page.clock.install();
        await openWizardInSpecify(page, getWizard('buck'));
        await designMagneticToBench(page);
        await adviseOnBench(page);
        await expect(page.locator(`[data-cy="${MB}-Bench-Next"]`)).toContainText('Every part is set', { timeout: 60000 });
        return async (methods) => {
            await page.evaluate((held) => { window.__holdCall = held; }, methods);
            await page.evaluate(() => {
                const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
                const winding = pinia._s.get('mas').mas.magnetic.coil.functionalDescription[0];
                winding.numberTurns += 1;
                pinia._s.get('magneticBuilderTaskQueue').numberTurnsUpdated(true, winding.numberTurns);
            });
            await page.waitForFunction(() => window.__heldCalls.length === 1, null, { timeout: 60000 });
            await page.clock.fastForward('02:01');
        };
    };

    test('BENCH-41: a simulation the engine never finished is said as stopped, and the coil is drawn all the same', async ({ page }) => {
        test.setTimeout(400000);
        const hold = await holdNextCall(page);
        await hold(['simulate']);
        const next = page.locator(`[data-cy="${MB}-Bench-Next"]`);
        await expect(page.locator(`[data-cy="${MB}-Bench-Results-refused"]`)).toContainText('the simulation was stopped before it finished', { timeout: 60000 });
        await expect(next).toContainText('The simulation was stopped before it finished');
        await expect(page.locator(`[data-cy="${MB}-Bench-drawing-basic"] svg`).first()).toBeVisible({ timeout: 60000 });
        await expect(page.locator(`[data-cy="${MB}-Bench-refused"]`)).toHaveCount(0, { timeout: 60000 });
    });

    test('BENCH-42: a drawing the engine never finished is said as stopped, not as a coil it refused', async ({ page }) => {
        test.setTimeout(400000);
        const hold = await holdNextCall(page);
        await hold(['plot_turns', 'plot_magnetic']);
        const refused = page.locator(`[data-cy="${MB}-Bench-refused"]`);
        await expect(refused).toContainText('Drawing this coil was stopped after 120 s without finishing', { timeout: 60000 });
        await expect(refused).not.toContainText('refused');
        await expect(page.locator(`[data-cy="${MB}-Bench-Next"]`)).not.toContainText('refused');
    });

    test('BENCH-43: a wound design opened on the bench is drawn first, and each result is computed once', async ({ page }) => {
        // ABT #4339: the page asked for the same simulation up to three times as it opened, and drew the coil after them.
        // Simulations are held back 4 s here, so every reason to ask comes up before the first one has answered.
        test.setTimeout(240000);
        await page.addInitScript(() => {
            window.__engineCalls = [];
            const post = Worker.prototype.postMessage;
            Worker.prototype.postMessage = function (message, ...rest) {
                const method = message?.path?.at(-1) === 'callMethod' ? message.argumentList[0].value : null;
                if (method != null) window.__engineCalls.push({ method, args: JSON.stringify(message.argumentList.slice(1)) });
                if (method === 'simulate') setTimeout(() => post.call(this, message, ...rest), 4000);
                else post.call(this, message, ...rest);
            };
        });
        await buckDesignInBuilder(page);
        await page.waitForFunction(() => window.__engineCalls.some((call) => call.method === 'simulate'), null, { timeout: 60000 });
        await switchDesignFlow(page);
        const strip = page.locator(`[data-cy="${MB}-Bench-Results"]`);
        await expect(strip).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
        await page.evaluate(() => { window.__engineCalls = []; });
        await page.reload();
        await expect(strip).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
        await expect(page.locator(`[data-cy="${MB}-Bench-drawing-basic"] svg`).first()).toBeVisible({ timeout: 60000 });
        const calls = await page.evaluate(() => window.__engineCalls);
        const order = calls.map((call) => call.method).filter((method) => ['plot_turns', 'plot_magnetic', 'simulate'].includes(method));
        expect(order[0], order.join(', ')).not.toBe('simulate');
        const simulations = calls.filter((call) => call.method === 'simulate').map((call) => call.args);
        expect(simulations.length).toBeGreaterThan(0);
        expect(simulations.length, 'the same simulation asked for again').toBe(new Set(simulations).size);
    });

    test('BENCH-44: the numbers stay on the strip while a coil just wound waits for its simulation', async ({ page }) => {
        // ABT #4370: the wound coil is in the design before its simulation is asked for, and the strip was empty meanwhile;
        // the loss density was empty until the engine gave the new part's box, which it does late here.
        const before = await woundFlybackInBuilder(page);
        const [first, second] = before.filter((section) => typeof section === 'string');
        await switchDesignFlow(page);
        const strip = page.locator(`[data-cy="${MB}-Bench-Results"]`);
        await expect(strip).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
        await windsDone(page);
        await expect(strip).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
        const numbers = await strip.locator('[data-value]').evaluateAll((cells) => cells.map((cell) => cell.dataset.cy));
        expect(numbers).toContain(`${MB}-Bench-Results-lossDensity`);
        await page.evaluate(`(() => {
            window.__stripWhenWound = null;
            const queue = ${store('magneticBuilderTaskQueue')};
            const getMaximumDimensions = queue.getMaximumDimensions;
            queue.getMaximumDimensions = async (...args) => {
                await new Promise((resolve) => setTimeout(resolve, 1000));
                return getMaximumDimensions.apply(queue, args);
            };
            queue.$onAction(({ name, args }) => {
                if (name !== 'wound' || window.__stripWhenWound != null) return;
                const strip = document.querySelector('[data-cy="${MB}-Bench-Results"]');
                window.__stripWhenWound = { succeeded: args[0], outputs: strip.dataset.outputs, numbers: [...strip.querySelectorAll('[data-value]')].map((cell) => cell.dataset.cy) };
            }, true);
        })()`);
        // Another order of the same windings: only the wind changes the design, as when an adviser's candidate is opened.
        await page.locator(`[data-cy="${MB}-Bench-node-arrangement"]`).click();
        const order = page.locator('[data-cy$="-SectionsInterleaving-text-input"]:visible').first();
        await order.fill('2121');
        await order.blur();
        await page.waitForFunction(() => window.__stripWhenWound != null, null, { timeout: 60000 });
        const whenWound = await page.evaluate(() => window.__stripWhenWound);
        expect(whenWound.succeeded).toBe(true);
        expect(whenWound.outputs).toBe('simulating');
        expect(whenWound.numbers).toEqual(numbers);
        await expect(strip).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
        expect((await coilSections(page)).filter((section) => typeof section === 'string')).toEqual([second, first, second, first]);
    });

    test('BENCH-10: with no design open, the bench leads to the converters of Specify', async ({ page }) => {
        await page.goto('/');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        await expect(page.locator('[data-cy="BuildBench-no-design"]')).toBeVisible();
        await page.locator('[data-cy="BuildBench-start-converter"]').click();
        await expect(page).toHaveURL(/\/specify\?view=converter$/);
    });

    test('BENCH-18: on an empty bench the windings panel sets the number of windings, each new one with its own excitation', async ({ page }) => {
        test.setTimeout(300000);
        const errors = collectConsoleErrors(page);
        await page.goto('/');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        // A user report (2026-12-09): "Seems like I can only add one winding". The bench, with no requirements step
        // before it, had no way to add one: the selector was shown only in the standalone builder app.
        await page.locator('[data-cy="Header-New"]').click();
        await page.locator('[data-cy="Header-New-empty"]').click();
        await expect(page.locator(`[data-cy="${MB}-Bench-node-core"]`)).toContainText('not set', { timeout: 30000 });
        // No operating point is defined on an empty bench, so Advise has nothing to go on: the user picks the shape.
        await pickOption(page, `${MB}-AdvancedCoreInfo-ShapeFamilies`, 'E');
        await pickFirstOption(page, `${MB}-AdvancedCoreInfo-ShapeNames`);
        await expect.poll(() => page.evaluate(`${store('mas')}.mas.magnetic.core.functionalDescription.shape?.name ?? null`), { timeout: 60000 }).not.toBeNull();
        await page.locator(`[data-cy="${MB}-Bench-node-windings"]`).click();
        await expect(page.locator(`[data-cy="${MB}-NumberWindings-select"]`)).toBeVisible({ timeout: 30000 });
        await pickOption(page, `${MB}-NumberWindings`, '2');
        await expect.poll(() => page.evaluate(`${store('mas')}.mas.magnetic.coil.functionalDescription.map((w) => w.name).join(',')`), { timeout: 30000 }).toBe('Winding 1,Winding 2');
        const inputs = await page.evaluate(`JSON.parse(JSON.stringify(${store('mas')}.mas.inputs))`);
        expect(inputs.designRequirements.turnsRatios.length).toBe(1);
        for (const operatingPoint of inputs.operatingPoints) {
            expect(operatingPoint.excitationsPerWinding.length).toBe(2);
            // A null excitation crashed the operating points and made the saved file unloadable (user report #181); the
            // store seeds it after the windings change.
            expect(operatingPoint.excitationsPerWinding[1], 'the new winding has an excitation of its own').not.toBeNull();
        }
        await expect(page.locator(`[data-cy="${MB}-Bench-node-windings"]`)).toContainText('Winding 2');
        expectNoConsoleErrors(errors);
    });

    test('BENCH-20: Customize core and Advanced Parasitics have a way back to the bench (Cancel, Apply changes, Close)', async ({ page }) => {
        test.setTimeout(300000);
        const errors = collectConsoleErrors(page);
        // Bug report 207 ("no way to exit" Customize core): the custom core's Apply/Cancel lived only in the classic
        // tool menu, which the bench does not show, so the bench was gone until a reload.
        // A wizard's design, so the simulation that a wire starts has operating points (an empty design has none: #3511).
        await openWizardInSpecify(page, getWizard('buck'));
        await runAnalytical(page);
        await designMagneticToBench(page);
        await page.locator(`[data-cy="${MB}-Bench-node-core"]`).click();
        await pickOption(page, `${MB}-AdvancedCoreInfo-ShapeFamilies`, 'E');
        await pickFirstOption(page, `${MB}-AdvancedCoreInfo-ShapeNames`);
        await expect.poll(() => page.evaluate(`${store('mas')}.mas.magnetic.core.functionalDescription.shape?.name ?? null`), { timeout: 60000 }).not.toBeNull();
        // Customize needs a shape and a material.
        await pickFirstOption(page, `${MB}-MaterialManufacturers`);
        await pickFirstOption(page, `${MB}-MaterialNames`);
        await expect.poll(() => page.evaluate(`${store('mas')}.mas.magnetic.core.functionalDescription.material?.name ?? ${store('mas')}.mas.magnetic.core.functionalDescription.material ?? ''`), { timeout: 60000 }).not.toBe('');
        const shape = await page.evaluate(`${store('mas')}.mas.magnetic.core.functionalDescription.shape.name`);
        const bench = page.locator(`[data-cy="${MB}-Bench-node-core"]`);
        const customize = page.locator(`[data-cy$="-Core-Customize-button"]`).first();
        const actions = page.locator(`[data-cy="${MB}-AdvancedCore-actions"]`);

        await customize.click();
        await expect(actions).toBeVisible();
        await expect(bench).toHaveCount(0);
        await page.locator(`[data-cy="${MB}-AdvancedCore-EditGapping"]`).click();
        await expect.poll(() => page.evaluate(`${store('state')}.magneticBuilder.submode.core`)).toBe('Gapping');
        await page.locator(`[data-cy="${MB}-AdvancedCore-Cancel"]`).click();
        await expect(actions).toHaveCount(0);
        await expect(bench).toBeVisible();
        expect(await page.evaluate(`${store('mas')}.mas.magnetic.core.functionalDescription.shape.name`), 'Cancel keeps the core').toBe(shape);

        await bench.click();
        await customize.click();
        await expect(actions).toBeVisible();
        await page.locator(`[data-cy="${MB}-AdvancedCore-Apply"]`).click();
        await expect(actions).toHaveCount(0);
        await expect(bench).toBeVisible();
        await expect.poll(() => page.evaluate(`${store('mas')}.mas.magnetic.core.name`), { message: 'Apply puts the custom core in the design' }).toBe('Custom');

        // Advanced Parasitics (the coil's advanced view) had the same trap: its Close was in the classic tool menu.
        // It needs a wire on the winding: a round wire, the selector's first diameter.
        await page.locator(`[data-cy="${MB}-Bench-node-windings"]`).click();
        await pickOption(page, `-WireType`, 'Round');
        await pickFirstOption(page, `-WireConductingDiameter`);
        await expect.poll(() => page.evaluate(`${store('mas')}.mas.magnetic.coil.functionalDescription[0].wire?.name ?? ${store('mas')}.mas.magnetic.coil.functionalDescription[0].wire ?? ''`), { timeout: 60000 }).not.toBe('');
        await page.locator(`[data-cy="${MB}-Bench-node-arrangement"]`).click();
        await page.locator(`[data-cy$="-Coil-ShowParasiticsView-button"]`).first().click();
        const coilActions = page.locator(`[data-cy="${MB}-AdvancedCoil-actions"]`);
        await expect(coilActions).toBeVisible();
        await page.locator(`[data-cy="${MB}-AdvancedCoil-Close"]`).click();
        await expect(coilActions).toHaveCount(0);
        await expect(bench).toBeVisible();
        expectNoConsoleErrors(errors);
    });

    test('BENCH-21: an empty design with a wire is not simulated without an operating point, and the results strip says what to add', async ({ page }) => {
        test.setTimeout(300000);
        const errors = collectConsoleErrors(page);
        await page.goto('/');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        // ABT #3511: a wire on an empty design started a simulation with no operating point, which MAS refuses
        // ("operatingPoints must NOT have fewer than 1 items"), an error in the console and the coil panel.
        await page.locator('[data-cy="Header-New"]').click();
        await page.locator('[data-cy="Header-New-empty"]').click();
        await pickOption(page, `${MB}-AdvancedCoreInfo-ShapeFamilies`, 'E');
        await pickFirstOption(page, `${MB}-AdvancedCoreInfo-ShapeNames`);
        await pickFirstOption(page, `${MB}-MaterialManufacturers`);
        await pickFirstOption(page, `${MB}-MaterialNames`);
        await page.locator(`[data-cy="${MB}-Bench-node-windings"]`).click();
        await pickOption(page, `-WireType`, 'Round');
        await pickFirstOption(page, `-WireConductingDiameter`);
        await expect.poll(() => page.evaluate(`${store('mas')}.mas.magnetic.coil.turnsDescription?.length ?? 0`), { message: 'the coil is wound', timeout: 120000 }).toBeGreaterThan(0);
        expect(await page.evaluate(`${store('mas')}.mas.inputs.operatingPoints.length`)).toBe(0);
        await expect(page.locator(`[data-cy="${MB}-Bench-Results-no-operating-point"]`)).toBeVisible({ timeout: 30000 });
        await expect(page.locator(`[data-cy="${MB}-CoilInfo-SimulationError"]`)).toHaveCount(0);
        expectNoConsoleErrors(errors);
    });

    test('BENCH-19: with no design open, Start from requirements opens a new design in the requirements editor', async ({ page }) => {
        await page.goto('/');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        await expect(page.locator('[data-cy="BuildBench-no-design"]')).toBeVisible();
        await page.locator('[data-cy="BuildBench-start-requirements"]').click();
        await expect(page).toHaveURL(/\/specify\?view=requirements$/);
        await expect(page.locator('[data-cy="Specify-DesignRequirements-NumberWindings-select"]')).toBeVisible({ timeout: 30000 });
        await expect(page.locator('[data-cy="Specify-no-design"]')).toHaveCount(0);
    });

    test('BENCH-11: Settings opens from the header, and with automatic redraw and simulation off the bench offers them by hand', async ({ page }) => {
        await buckDesignInBuilder(page);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        const strip = page.locator(`[data-cy="${MB}-Bench-Results"]`);
        await expect(strip).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });

        await page.locator('[data-cy="Header-settings-button"]').click();
        await expect(page.locator('[data-cy="Header-SettingsModal"]')).toBeVisible();
        await page.keyboard.press('Escape');

        const redraw = page.locator(`[data-cy="${MB}-Bench-Redraw"]`);
        const simulate = page.locator(`[data-cy="${MB}-Bench-Resimulate"]`);
        await expect(redraw).toHaveCount(0);
        await expect(simulate).toHaveCount(0);
        await page.evaluate(`${store('settings')}.magneticBuilderSettings.autoRedraw = false; ${store('magneticBuilderSettings')}.enableAutoSimulation = false;`);
        await expect(redraw).toBeVisible();
        await expect(simulate).toBeVisible();

        // A change to the operating point leaves the results of the design before it: nothing simulates by itself.
        await page.evaluate(`${store('mas')}.mas.inputs.operatingPoints[0].conditions.ambientTemperature += 10`);
        await expect(strip).toHaveAttribute('data-outputs', 'stale');
        await simulate.click();
        await expect(strip).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
    });
    test('BENCH-22: Simulate by hand while the coil is being wound waits for the wind, so the results are the wound coil\'s', async ({ page }) => {
        await buckDesignInBuilder(page);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        const strip = page.locator(`[data-cy="${MB}-Bench-Results"]`);
        await expect(strip).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
        await page.evaluate(`${store('magneticBuilderSettings')}.enableAutoSimulation = false`);
        const simulate = page.locator(`[data-cy="${MB}-Bench-Resimulate"]`);
        await expect(simulate).toBeVisible();

        // The engine takes its time with the next wind, as on a busy machine: it answers when the test says so.
        await page.evaluate(`(() => {
            const taskQueue = ${store('magneticBuilderTaskQueue')};
            const windInEngine = taskQueue.windInEngine;
            const simulateInEngine = taskQueue.simulateInEngine;
            window.__bench22 = { windsStarted: 0, simulatedTurns: [] };
            const released = new Promise((resolve) => { window.__bench22.release = resolve; });
            taskQueue.windInEngine = async (...args) => {
                window.__bench22.windsStarted += 1;
                await released;
                return windInEngine.apply(taskQueue, args);
            };
            taskQueue.simulateInEngine = (mas, models) => {
                window.__bench22.simulatedTurns.push(mas.magnetic.coil.turnsDescription.length);
                return simulateInEngine.call(taskQueue, mas, models);
            };
        })()`);
        // One turn more, through the builder's own event: the coil is wound again.
        const turns = await page.evaluate(`(() => {
            const winding = ${store('mas')}.mas.magnetic.coil.functionalDescription[0];
            winding.numberTurns += 1;
            ${store('magneticBuilderTaskQueue')}.numberTurnsUpdated(true, winding.numberTurns);
            return winding.numberTurns * winding.numberParallels;
        })()`);
        await page.waitForFunction(() => window.__bench22.windsStarted > 0, null, { timeout: 60000 });
        await simulate.click();
        await page.evaluate(() => window.__bench22.release());

        await expect(strip).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
        expect(await page.evaluate(() => window.__bench22.simulatedTurns), 'one simulation, of the wound coil').toEqual([turns]);
    });
    test('BENCH-31: a turns change made as the turns panel opens is kept, and the panel shows it', async ({ page }) => {
        await installActivityProbe(page);
        await buckDesignInBuilder(page);
        // The change is made the moment the bench's turns field is in the page, before the panel's own delayed write.
        await page.evaluate(`(() => {
            const winding = () => ${store('mas')}.mas.magnetic.coil.functionalDescription[0];
            window.__bench31 = null;
            new MutationObserver((_, observer) => {
                if (document.querySelector('[data-cy^="${MB}-Bench-editor-"] [data-cy$="-NumberTurns-number-input"]') == null) return;
                observer.disconnect();
                const before = winding().numberTurns;
                winding().numberTurns = before + 1;
                ${store('magneticBuilderTaskQueue')}.numberTurnsUpdated(true, before + 1);
                window.__bench31 = { before };
            }).observe(document.body, { childList: true, subtree: true });
        })()`);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        await page.waitForFunction(() => window.__bench31 != null, null, { timeout: 60000 });
        const { before } = await page.evaluate(() => window.__bench31);
        await waitForIdle(page);
        const winding = await page.evaluate(`(() => {
            const coil = ${store('mas')}.mas.magnetic.coil;
            return { turns: coil.functionalDescription[0].numberTurns, wound: coil.turnsDescription.length / coil.functionalDescription[0].numberParallels };
        })()`);
        expect(winding, 'the design keeps the change, wound').toEqual({ turns: before + 1, wound: before + 1 });
        await expect(page.locator(`[data-cy^="${MB}-Bench-editor-"] [data-cy$="-NumberTurns-number-input"] input`).first()).toHaveValue(String(before + 1));
    });
    test('BENCH-23: a design put back while the bench checks the one it opened with is kept, not overwritten by the answer', async ({ page }) => {
        await buckDesignInBuilder(page);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        await expect(page.locator(`[data-cy="${MB}-Bench-Results"]`)).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
        await page.locator('[data-cy="DesignFlow-stage-specify"]').click();
        await expect(page).toHaveURL(/\/specify/);

        // Answers are announced 3 s late, as on a busy machine; the bench checks the design as it opens.
        await page.evaluate(`(() => {
            const taskQueue = ${store('magneticBuilderTaskQueue')};
            window.__bench23 = { checksAnnounced: 0 };
            taskQueue.$onAction(({ name, after }) => { if (name === 'masCheckedAndFixed') after(() => { window.__bench23.checksAnnounced += 1; }); }, true);
            window.__bench23.delay = taskQueue.task_standard_response_delay;
            taskQueue.task_standard_response_delay = 3000;
        })()`);
        await page.locator('[data-cy="DesignFlow-stage-build"]').click();
        await expect(page.locator(`[data-cy="${MB}-LayoutBench"]`)).toBeVisible({ timeout: 60000 });
        const turns = await page.evaluate(`(() => {
            const taskQueue = ${store('magneticBuilderTaskQueue')};
            if (window.__bench23.checksAnnounced !== 0) throw new Error('the check was announced before the design was put back');
            // As Undo does: another state of the design takes the place of the one held.
            const state = JSON.parse(JSON.stringify(${store('mas')}.mas));
            const winding = state.magnetic.coil.functionalDescription[0];
            winding.numberTurns += 3;
            ${store('mas')}.mas = state;
            ${store('history')}.historyPointerUpdated();
            taskQueue.task_standard_response_delay = window.__bench23.delay;
            return winding.numberTurns;
        })()`);
        await page.waitForFunction(() => window.__bench23.checksAnnounced > 0, null, { timeout: 120000 });
        expect(await page.evaluate(`${store('mas')}.mas.magnetic.coil.functionalDescription[0].numberTurns`)).toBe(turns);
    });
    /** A two-winding coil in the classic builder, with every wind it asked for done. */
    async function woundFlybackInBuilder(page) {
        await designInBuilder(page, 'Flyback-link');
        await windsDone(page);
        return coilSections(page);
    }
    const windsDone = (page) => expect.poll(() => page.evaluate(`!${store('pendingWinds')}.isPending('mas')
        && ${store('mas')}.mas.magnetic.coil.groupsDescription != null`), { timeout: 120000 }).toBe(true);
    /** The sections of the coil, in order: the winding of a conduction one, the thickness (um) of an insulation one. */
    const coilSections = (page) => page.evaluate(`${store('mas')}.mas.magnetic.coil.sectionsDescription.map((section) =>
        section.type === 'conduction' ? section.partialWindings[0].winding : Math.round(section.dimensions[0] * 1e6))`);

    test('BENCH-24: an Interleaving Order typed just before switching to the bench is the one the bench winds', async ({ page }) => {
        const before = await woundFlybackInBuilder(page);
        const [first, second] = before.filter((section) => typeof section === 'string');
        // The builder waits before it winds a change; the switch comes first.
        const wait = await page.evaluate(`(() => {
            const settings = ${store('settings')};
            const wait = settings.waitingTimeAfterChange;
            settings.waitingTimeAfterChange = 60000;
            return wait;
        })()`);
        const input = page.locator('[data-cy$="-SectionsInterleaving-text-input"]:visible').first();
        // Not the order the engine designs this flyback in (1212 since MKF 516b015d): typing that changes nothing.
        await input.fill('2121');
        await input.blur();
        await expect.poll(() => page.evaluate(`${store('pendingWinds')}.isPending('mas')`)).toBe(true);
        expect(await coilSections(page), 'the change is not wound yet').toEqual(before);
        await page.evaluate(`${store('settings')}.waitingTimeAfterChange = ${wait}`);
        await switchDesignFlow(page);
        await expect(page.locator(`[data-cy="${MB}-LayoutBench"]`)).toBeVisible({ timeout: 120000 });
        await expect(page.locator(`[data-cy="${MB}-Bench-Results"]`)).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
        await windsDone(page);
        expect((await coilSections(page)).filter((section) => typeof section === 'string')).toEqual([second, first, second, first]);
    });
    test('BENCH-25: opening the bench keeps the insulation between the windings', async ({ page }) => {
        const before = await woundFlybackInBuilder(page);
        expect(before.filter((section) => typeof section === 'number' && section > 0).length, 'the coil has insulation between its windings').toBeGreaterThan(0);
        // MKF answers the insulation reads late, as on a busy machine.
        await page.evaluate(`(() => {
            const taskQueue = ${store('magneticBuilderTaskQueue')};
            const getInsulationThickness = taskQueue.getInsulationThickness;
            taskQueue.getInsulationThickness = async (...args) => {
                await new Promise((resolve) => setTimeout(resolve, 2000));
                return getInsulationThickness.apply(taskQueue, args);
            };
            window.__bench25 = { winds: 0 };
            taskQueue.$onAction(({ name, after }) => { if (name === 'wind') after(() => { window.__bench25.winds += 1; }); }, true);
        })()`);
        await switchDesignFlow(page);
        await expect(page.locator(`[data-cy="${MB}-LayoutBench"]`)).toBeVisible({ timeout: 120000 });
        await page.waitForFunction(() => window.__bench25.winds > 0, null, { timeout: 120000 });
        await windsDone(page);
        expect(await coilSections(page)).toEqual(before);
    });
    test('BENCH-26: a planar coil\'s core-to-layer distance typed just before switching to the bench is the one the bench winds', async ({ page }) => {
        await installActivityProbe(page);
        await page.goto('/');
        await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__ != null);
        const beforeLoad = await activityMark(page);
        await loadMasFile(page, new URL('./fixtures/planar_one_turn_copper_thickness_off_standard.json', import.meta.url).pathname);
        await page.waitForURL('**/magnetic_tool**', { timeout: 120000 });
        await page.locator('[data-cy$="-Coil-ShowInsulationOptions-button"]:visible').click({ timeout: 60000 });
        await waitForIdle(page, { since: beforeLoad, quietMs: 3000, timeout: 180000, label: 'the loaded planar design' });
        await page.waitForFunction(`${store('state')}.loadingDesign === false`, null, { timeout: 15000 });
        const layerWidth = () => page.evaluate(`${store('mas')}.mas.magnetic.coil.layersDescription?.[0]?.dimensions[0] ?? null`);

        // The builder waits before it winds a change; the switch comes first.
        const wait = await page.evaluate(`(() => {
            const settings = ${store('settings')};
            const wait = settings.waitingTimeAfterChange;
            settings.waitingTimeAfterChange = 60000;
            return wait;
        })()`);
        const distance = numberInput(page.locator('[data-cy$="-CoreToLayerDistance-container"]:visible').first());
        await distance.fill('500');
        await distance.press('Tab');
        await expect.poll(layerWidth, 'the change is asked for and not wound yet').toBeNull();
        await page.evaluate(`${store('settings')}.waitingTimeAfterChange = ${wait}`);
        await switchDesignFlow(page);
        await expect(page.locator(`[data-cy="${MB}-LayoutBench"]`)).toBeVisible({ timeout: 120000 });
        await expect.poll(() => page.evaluate(`!${store('pendingWinds')}.isPending('mas')`), { timeout: 120000 }).toBe(true);
        const [layer, window] = await page.evaluate(`(() => {
            const coil = ${store('mas')}.mas.magnetic.coil;
            return [coil.layersDescription[0].dimensions[0], coil.bobbin.processedDescription.windingWindows[0].width];
        })()`);
        expect(layer).toBeCloseTo(window - 2 * 0.0005, 6);
    });
    test('BENCH-27: with the core picked by hand before the wires, the coil is wound and Simulate by hand simulates it', async ({ page }) => {
        await installActivityProbe(page);
        await openWizard(page, 'Buck-link');
        await runAnalytical(page);
        const opened = await activityMark(page);
        await clickDesignMagnetic(page);
        await waitForIdle(page, { since: opened, quietMs: 2000, timeout: 120000, label: 'the new design' });
        const pick = async (suffix, label) => {
            const mark = await activityMark(page);
            await page.locator(`[data-cy$="${suffix}-select"]`).first().click();
            await page.getByRole('option', { name: label, exact: true }).first().click();
            await waitForIdle(page, { since: mark, quietMs: 2000, timeout: 120000, label: suffix });
        };
        await pick('-ShapeFamilies', 'PQ');
        await pick('-ShapeNames', 'PQ 26/25');
        await pick('-MaterialManufacturers', 'TDK');
        await pick('-MaterialNames', 'PC44');
        await expect.poll(() => page.evaluate(`typeof ${store('mas')}.mas.magnetic.coil.bobbin`), 'the core has its bobbin').toBe('object');
        await adviseAllWiresAndWait(page);
        await expect.poll(() => page.evaluate(`(${store('mas')}.mas.magnetic.coil.turnsDescription ?? []).length`),
            { message: 'the coil is wound', timeout: 60000 }).toBeGreaterThan(0);
        // With automatic simulation off, a changed design is simulated only when asked.
        await waitForIdle(page, { since: await activityMark(page), quietMs: 2000, timeout: 120000, label: 'the wound design' });
        await page.evaluate(`(() => {
            ${store('magneticBuilderSettings')}.enableAutoSimulation = false;
            ${store('mas')}.mas.inputs.operatingPoints[0].conditions.ambientTemperature += 10;
            window.__bench27 = { simulations: 0 };
            ${store('magneticBuilderTaskQueue')}.$onAction(({ name }) => { if (name === 'simulate') window.__bench27.simulations += 1; }, true);
            ${store('state')}.resimulate();
        })()`);
        await expect.poll(() => page.evaluate(() => window.__bench27.simulations), { message: 'Simulate by hand simulates', timeout: 30000 }).toBe(1);
        expect(await page.evaluate(`${store('pendingWinds')}.isPending('mas')`), 'no wind stays pending').toBe(false);
    });
    test('BENCH-17: Look from 3D builds the solid of the design, and Section draws the section again', async ({ page }) => {
        test.setTimeout(600000);
        const errors = collectConsoleErrors(page);
        await openWizardInSpecify(page, getWizard('buck'));
        await runAnalytical(page);
        await designMagneticToBench(page);
        // The solid needs a wound coil: core and wires advised on the bench.
        await adviseOnBench(page);
        const section = page.locator(`[data-cy="${MB}-Bench-drawing-basic"] svg`).first();
        await expect(section).toBeVisible({ timeout: 60000 });

        await page.locator(`[data-cy="${MB}-Bench-View-button"]`).click();
        await page.locator(`[data-cy="${MB}-Bench-look-solid"]`).click();
        await expect(page.locator(`[data-cy="${MB}-Bench-drawing-solid"]`)).toBeVisible();
        await expect(page.locator(`[data-cy="${MB}-Bench-no-solid"]`)).toHaveCount(0);
        await expect(page.locator(`[data-cy="${MB}-Bench-drawing-basic"]`)).toHaveCount(0);
        await expect(page.locator(`[data-cy="${MB}-Bench-View-summary"]`)).toHaveText('3D model');
        // The solid is built: the three.js scene under the bench's drawing holds meshes with vertices.
        const solid = await page.waitForFunction((css) => {
            const element = document.querySelector(css);
            const view = element && window.__omFindComponent((instance) => instance.proxy?.$refs?.scene?.scene && instance.proxy.$el?.contains?.(element));
            const scene = view?.$refs?.scene?.scene;
            if (!scene || view.updating) return false;
            let meshes = 0;
            let vertices = 0;
            scene.traverse((object) => {
                if (object.isMesh && object.geometry?.attributes?.position) {
                    meshes += 1;
                    vertices += object.geometry.attributes.position.count;
                }
            });
            return meshes > 0 ? { meshes, vertices } : false;
        }, `[data-cy="${MB}-Bench-drawing-solid"] .magnetic-3d-visualizer-container`, { timeout: 120000 }).then((handle) => handle.jsonValue());
        expect(solid.vertices, 'the solid carries geometry').toBeGreaterThan(0);

        await page.locator(`[data-cy="${MB}-Bench-look-section"]`).click();
        await expect(section).toBeVisible({ timeout: 60000 });
        await expect(page.locator(`[data-cy="${MB}-Bench-drawing-solid"]`)).toHaveCount(0);
        expectNoConsoleErrors(errors);
    });
});
