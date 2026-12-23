/**
 * The pins of the bobbin (ABT #3611), part of Build in the design-flow redesign.
 *
 * PINS-1: what the screen reads from a bobbin and writes to a winding, on the source module: the view the pins are
 *         drawn in comes from the axis they share, rows run along x, a winding end gets a pin (and its two ends when
 *         it had no connections), a winding ending per strand is refused, MKF's assignment is taken by winding name.
 * PINS-2: the engine lists the catalogue bobbins of ETD 39 with the pins MKF placed (the Norwe formers of MAS 3.1),
 *         and adds typed pins to a bobbin: the pins MKF placed, in two rows the typed distance apart.
 * PINS-3: the screen on a designed buck: without the design-flow switch it opens the classic tool; it is a preview
 *         off by default (no bench button, its address opens Build) until switched on in Settings; then Verify's
 *         "Add pins" and Arrangement on the bench open it, the design's own
 *         bobbin gets typed pins, they are drawn seen from the pins, "Assign in the usual order" puts every winding
 *         end on a pin, and pressing a pin moves the chosen end to it.
 */
import { test, expect } from './_coverage.js';
import { switchDesignFlow } from './utils/designFlow.js';
import { openWizard, runAnalytical, goToMagneticBuilder, runCoreAdviser } from './utils/index.js';
import { adviseAllWiresAndWait } from './utils/builder-helpers.js';

const store = (name) => `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('${name}')`;

test.describe('Pins of the bobbin', () => {
    test.describe.configure({ timeout: 300000 });

    test('PINS-1: the pins are read as MKF places them and a winding end is written to its pin', async ({ page }) => {
        await page.goto('/');
        const read = await page.evaluate(async () => {
            const m = await import('/src/assets/js/bobbinPins.js');
            const attempt = (f) => { try { f(); return null; } catch (error) { return error.message; } };
            const pin = (name, x, y, z) => ({ name, coordinates: [x, y, z], dimensions: [0.0008, 0.0008, 0.004] });
            // Upright: every pin at the same y, rows at -+ 10 mm in z.
            const upright = { name: 'B', functionalDescription: { pinout: { pitch: 0.005 } }, processedDescription: {
                windingWindows: [{}, {}],
                pins: [pin('1', -0.005, -0.02, -0.01), pin('2', 0.005, -0.02, -0.01), pin('3', 0.005, -0.02, 0.01), pin('4', -0.005, -0.02, 0.01)],
            } };
            const lying = { processedDescription: { pins: [pin('1', 0, -0.01, -0.02), pin('2', 0, 0.01, -0.02)] } };
            const crooked = { processedDescription: { pins: [pin('1', 0, -0.01, -0.02), pin('2', 0, 0.01, -0.03)] } };
            const row = m.catalogueRow(upright);
            const bare = { name: 'Primary' };
            m.setEndPin(bare, m.WindingEnd.Finish, '3');
            const stranded = { name: 'Secondary', connections: [{ end: 'start', parallel: 0 }, { end: 'finish', parallel: 0 }] };
            const windings = [{ name: 'Primary', connections: [{ end: 'start', pinName: '1' }, { end: 'finish', pinName: '2' }] }];
            m.takeAssignedConnections(windings, [{ name: 'Primary', connections: [{ end: 'start', pinName: '4', type: 'tht', length: null }, { end: 'finish', pinName: '3' }] }]);
            return {
                uprightView: m.pinView(m.placedPins(upright)),
                lyingView: m.pinView(m.placedPins(lying)),
                crooked: attempt(() => m.pinView(m.placedPins(crooked))),
                row: { numberPins: row.numberPins, pinsPerRow: row.pinsPerRow, pitches: row.pitches, rowDistance: Math.round(row.rowDistance * 1e6), chambers: row.chambers },
                bare: bare.connections,
                stranded: attempt(() => m.setEndPin(stranded, m.WindingEnd.Start, '1')),
                cleared: (() => { const w = [{ connections: [{ end: 'start', pinName: '1' }] }]; m.clearEndPins(w); return w[0].connections; })(),
                assigned: windings[0].connections,
                missing: attempt(() => m.takeAssignedConnections([{ name: 'Tertiary' }], [])),
                engineError: attempt(() => m.readEngineAnswer('Exception: no pins', 'x')),
            };
        });
        expect(read.uprightView).toEqual({ across: 'z', along: 'y' });
        expect(read.lyingView).toEqual({ across: 'y', along: 'z' });
        expect(read.crooked).toMatch(/do not stand in one plane/);
        expect(read.row).toEqual({ numberPins: 4, pinsPerRow: [2, 2], pitches: [0.005], rowDistance: 20000, chambers: 2 });
        expect(read.bare).toEqual([{ end: 'start' }, { end: 'finish', pinName: '3' }]);
        expect(read.stranded).toMatch(/ends per strand/);
        expect(read.cleared).toEqual([{ end: 'start' }]);
        expect(read.assigned).toEqual([{ end: 'start', pinName: '4', type: 'tht' }, { end: 'finish', pinName: '3' }]);
        expect(read.missing).toMatch(/no winding Tertiary/);
        expect(read.engineError).toBe('no pins');
    });

    test('PINS-2: the engine lists the catalogue bobbins of a core with their pins, and adds typed pins', async ({ page }) => {
        await page.goto('/');
        const read = await page.evaluate(async () => {
            const { waitForMkf } = await import('/WebSharedComponents/assets/js/mkfRuntime.js');
            const mkf = await waitForMkf();
            const listed = JSON.parse(await mkf.get_catalogue_bobbins_with_pins('ETD 39'));
            const magnetic = {
                core: { functionalDescription: { name: 'test', type: 'two-piece set', shape: 'ETD 39', material: 'N87', gapping: [], numberStacks: 1 } },
                coil: { bobbin: 'Basic', functionalDescription: [] },
            };
            const processedCore = JSON.parse(await mkf.calculate_core_data(JSON.stringify(magnetic.core), false));
            magnetic.core = processedCore;
            magnetic.coil.bobbin = JSON.parse(await mkf.create_simple_bobbin_from_core(JSON.stringify(processedCore)));
            const added = await mkf.add_pins_to_bobbin(JSON.stringify(magnetic), 2, 5, 0.005, 0.03, 0.0008, 0.004, 'vertical');
            const refused = await mkf.add_pins_to_bobbin(JSON.stringify(magnetic), 2, 5, 0.005, 0.03, 0.0008, 0.004, 'sideways');
            const bobbin = added.startsWith('Exception') ? null : JSON.parse(added);
            return {
                shape: listed.shape,
                count: listed.bobbins.length,
                everyOneHasPins: listed.bobbins.every((b) => b.processedDescription.pins.length > 0),
                refused: listed.bobbinsRefused,
                added: bobbin == null ? added : null,
                pins: bobbin?.processedDescription.pins.map((p) => p.coordinates) ?? [],
                orientationRefused: refused.startsWith('Exception'),
            };
        });
        expect(read.shape).toBe('ETD 39/20/13');
        expect(read.count).toBeGreaterThan(0);
        expect(read.everyOneHasPins).toBe(true);
        expect(read.refused).toEqual([]);
        expect(read.added).toBeNull();
        expect(read.pins).toHaveLength(10);
        const rows = [...new Set(read.pins.map((c) => Math.round(c[2] * 1e6)))].sort((a, b) => a - b);
        expect(rows).toEqual([-15000, 15000]);
        expect(new Set(read.pins.map((c) => Math.round(c[1] * 1e6))).size).toBe(1);
        expect(read.orientationRefused).toBe(true);
    });

    test('PINS-3: typed pins on a designed buck, drawn, assigned in the usual order, and moved by pressing a pin', async ({ page }) => {
        await page.goto('/build/pins');
        await expect(page).toHaveURL(/\/(magnetic_tool|engine_loader)$/, { timeout: 120000 });

        await openWizard(page, 'Buck-link');
        await runAnalytical(page);
        await goToMagneticBuilder(page);
        await runCoreAdviser(page);
        await adviseAllWiresAndWait(page);
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/);

        // The screen is a preview behind a switch in Settings, off by default: no button on the bench, and its
        // address opens Build.
        const arrangement = page.locator('[data-cy="BuildBench-MagneticBuilder-Bench-node-arrangement"]');
        const pinsButton = page.locator('[data-cy="BuildBench-MagneticBuilder-Bench-pins-button"]');
        const openArrangement = async () => {
            await expect(arrangement).toBeVisible({ timeout: 60000 });
            if (await arrangement.getAttribute('aria-expanded') !== 'true') await arrangement.click();
            await expect(arrangement).toHaveAttribute('aria-expanded', 'true');
        };
        await openArrangement();
        await expect(page.locator('[data-cy="BuildBench-MagneticBuilder-Bench-editor-arrangement"]')).toBeVisible({ timeout: 60000 });
        await expect(pinsButton).toHaveCount(0);
        await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/build/pins'));
        await expect(page).toHaveURL(/\/build$/);

        // Switched on in Settings.
        await page.locator('[data-cy="Header-settings-button"]').click();
        const pinsSwitch = page.locator('[data-cy="Header-Settings-Modal-pins-screen-switch"]');
        await expect(pinsSwitch).not.toBeChecked();
        await pinsSwitch.check();
        await page.keyboard.press('Escape');
        await expect(page.locator('[data-cy="Header-SettingsModal"]')).toHaveCount(0);
        expect(await page.evaluate(() => localStorage.getItem('om.preview.bobbinPins'))).toBe('on');

        // Verify's "Add pins" opens the screen.
        await page.locator('[data-cy="DesignFlow-stage-verify"]').click();
        const missingPins = page.locator('[data-cy="Verify-Manufacturability-missing-BOBBIN_PINS"]');
        await missingPins.getByRole('button', { name: 'Add pins' }).click({ timeout: 120000 });
        await expect(page).toHaveURL(/\/build\/pins$/);
        await expect(page.locator('[data-cy="Pins"]')).toBeVisible({ timeout: 120000 });

        // Arrangement on the bench opens it too.
        await page.locator('[data-cy="DesignFlow-stage-build"]').click();
        await expect(page).toHaveURL(/\/build$/);
        await openArrangement();
        await pinsButton.click({ timeout: 60000 });
        await expect(page).toHaveURL(/\/build\/pins$/);
        await expect(page.locator('[data-cy="Pins"]')).toBeVisible({ timeout: 120000 });
        await expect(page.locator('[data-cy="Pins-catalogue-count"]')).toBeVisible({ timeout: 60000 });
        await expect(page.locator('[data-cy="Pins-none"]')).toBeVisible();

        // Typed pins: two rows of four, upright. The design keeps its winding: only the bobbin gets pins.
        const turnsBefore = await page.evaluate(`${store('mas')}.mas.magnetic.coil.turnsDescription.length`);
        await page.locator('[data-cy="Pins-own-rows"]').fill('2');
        await page.locator('[data-cy="Pins-own-pins-per-row"]').fill('4');
        await page.locator('[data-cy="Pins-own-pitch"]').fill('5');
        const depth = await page.evaluate(`${store('mas')}.mas.magnetic.core.processedDescription.depth`);
        await page.locator('[data-cy="Pins-own-row-distance"]').fill(String(Math.ceil(depth * 1000) + 6));
        await page.locator('[data-cy="Pins-own-diameter"]').fill('0.8');
        await page.locator('[data-cy="Pins-own-length"]').fill('4');
        await page.locator('[data-cy="Pins-own-orientation"]').selectOption('vertical');
        await page.locator('[data-cy="Pins-own-add"]').click();
        await expect(page.locator('[data-cy="Pins-own-error"]')).toHaveCount(0);
        const drawing = page.locator('[data-cy="Pins-drawing"]');
        await expect(drawing).toBeVisible({ timeout: 60000 });
        await expect(drawing.locator('[data-cy^="Pins-pin-"]')).toHaveCount(8);
        // The two sizes to check against the board are drawn on the map, as typed.
        await expect(drawing.locator('[data-cy="Pins-size-pitch"]')).toHaveText(/^\s*5(\.0+)? mm between pins\s*$/);
        await expect(drawing.locator('[data-cy="Pins-size-rows"]')).toHaveText(new RegExp(`^\\s*${Math.ceil(depth * 1000) + 6}(\\.0+)? mm between rows\\s*$`));
        const box = await drawing.boundingBox();
        for (const size of ['pitch', 'rows']) {
            const label = await drawing.locator(`[data-cy="Pins-size-${size}"] text`).boundingBox();
            expect(label.x >= box.x && label.x + label.width <= box.x + box.width && label.y >= box.y && label.y + label.height <= box.y + box.height, `the ${size} label is inside the map`).toBe(true);
        }
        await page.locator('[data-cy="Pins"]').screenshot({ path: test.info().outputPath('pins.png') });
        expect(await page.evaluate(`${store('mas')}.mas.magnetic.coil.bobbin.processedDescription.pins.length`)).toBe(8);
        expect(await page.evaluate(`${store('mas')}.mas.magnetic.coil.turnsDescription.length`)).toBe(turnsBefore);

        // MKF puts every winding end on a pin.
        await page.locator('[data-cy="Pins-assign-usual"]').click();
        await expect(page.locator('[data-cy="Pins-assign-error"]')).toHaveCount(0);
        await expect(page.locator('[data-cy="Pins-winding-0-start"]')).not.toHaveValue('', { timeout: 60000 });
        await expect(page.locator('[data-cy="Pins-winding-0-finish"]')).not.toHaveValue('');
        const assigned = await page.evaluate(`${store('mas')}.mas.magnetic.coil.functionalDescription[0].connections.map((c) => c.pinName)`);
        expect(assigned.every((name) => typeof name === 'string' && name !== '')).toBe(true);

        // A chosen end moves to the pressed pin; the pin it left is free.
        const free = await page.evaluate(`(() => {
            const used = new Set(${store('mas')}.mas.magnetic.coil.functionalDescription.flatMap((w) => (w.connections ?? []).map((c) => c.pinName)));
            return ${store('mas')}.mas.magnetic.coil.bobbin.processedDescription.pins.map((p) => p.name).find((name) => !used.has(name));
        })()`);
        expect(free).toBeTruthy();
        await page.locator('[data-cy="Pins-winding-0-finish"]').focus();
        await page.locator(`[data-cy="Pins-pin-${free}"]`).click();
        await expect(page.locator('[data-cy="Pins-winding-0-finish"]')).toHaveValue(free);
        await expect(page.locator(`[data-cy="Pins-pin-${free}"]`)).toContainText(/end/);
    });
});
