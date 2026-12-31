/**
 * The Build bench's arrangement editor: the Winding Studio on the bench's canvas, with its settings in the structure.
 *
 * ARR-1: opening the arrangement makes the canvas the place to edit it; a section selected on either side is the one
 *        selected on the other; leaving the part brings the engine's geometry back.
 * ARR-2: the order set by name, by dragging a section and by moving it one place is the order the coil is wound in.
 * ARR-3: a section's turns, number of layers and margins, and the coil's layout, reach the wound coil.
 * ARR-4: a section resized on the drawing stays where it was put, and is given back to the engine.
 * ARR-5: a core with several wound legs shows each one, and a winding is moved to another leg.
 * ARR-6: a toroid is edited around its ring.
 * ARR-7: the shares of the window add up to all of it, and the temperature is shown beside the arrangement.
 * ARR-9: a drum's coil is described around its post, and split into sections.
 * ARR-8: on a phone the arrangement is edited without anything running off the page.
 */
import { test, expect } from './_coverage.js';
import { loadMasFile } from './utils/flowDriver.js';
import { switchDesignFlow } from './utils/designFlow.js';
import { collectConsoleErrors, expectNoConsoleErrors } from './utils/index.js';

const MB = 'BuildBench-MagneticBuilder';
const cy = (page, name) => page.locator(`[data-cy="${MB}-${name}"]`);
const store = (name) => `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('${name}')`;
const coil = (page) => page.evaluate(`JSON.parse(JSON.stringify(${store('mas')}.mas.magnetic.coil))`);
const conduction = (wound) => wound.sectionsDescription.filter((section) => section.type === 'conduction');
/** The windings in the order their sections are wound, as '121'. */
const orderOf = (wound) => conduction(wound).map((section) => 1 + wound.functionalDescription.findIndex((winding) => winding.name === section.partialWindings[0].winding)).join('');
const wound = (page, read, message) => expect.poll(async () => {
    const now = await coil(page);
    return now.turnsDescription == null || now.sectionsDescription == null ? null : read(now);
}, { timeout: 60000, message });

async function openArrangement(page, fixture) {
    await page.goto('/');
    await loadMasFile(page, new URL(`./fixtures/${fixture}.json`, import.meta.url).pathname);
    await page.waitForURL('**/magnetic_tool**', { timeout: 120000 });
    await page.waitForFunction(`${store('state')}.loadingDesign === false && ${store('mas')}.mas.magnetic.coil.turnsDescription != null`, null, { timeout: 60000 });
    await switchDesignFlow(page);
    await expect(cy(page, 'LayoutBench')).toBeVisible({ timeout: 120000 });
    await expect(cy(page, 'Bench-Results')).toHaveAttribute('data-outputs', 'current', { timeout: 120000 });
    await cy(page, 'Bench-node-arrangement').click();
    await expect(cy(page, 'WindingStudio').locator('svg').first()).toBeVisible({ timeout: 30000 });
}

test.describe('Build bench, the arrangement', () => {
    test.describe.configure({ timeout: 240000 });

    test('ARR-1: the canvas is where the arrangement is edited, with one selection for the drawing and the settings', async ({ page }) => {
        const errors = collectConsoleErrors(page);
        await openArrangement(page, '04_forward_xfmr_e3216_n87');
        await expect(cy(page, 'Bench-drawing-arrangement').locator(`[data-cy="${MB}-WindingStudio"]`)).toBeVisible();
        await expect(cy(page, 'Bench-drawing-basic')).toHaveCount(0);
        await expect(cy(page, 'Arrange-scope')).toHaveText('Whole coil');

        const [, second, third] = conduction(await coil(page)).map((section) => section.name);
        const outline = (name) => cy(page, 'WindingStudio-section-' + name);
        await cy(page, 'Arrange-block-1').click();
        await expect(outline(second)).toHaveAttribute('stroke-dasharray', 'none');
        await expect(cy(page, 'Arrange-scope')).toHaveText('Secondary 12V');
        await expect(cy(page, 'WindingStudio-transform-move')).toBeVisible();
        // On the drawing: the third section, by one of its turns.
        await page.locator(`[data-cy="${MB}-WindingStudio"] .winding-studio-turn:not(.winding-studio-shadow)[data-studio-winding="Secondary 3.3V"]`).first().click();
        await expect(outline(third)).toHaveAttribute('stroke-dasharray', 'none');
        await expect(cy(page, 'Arrange-scope')).toHaveText('Secondary 3.3V');
        await expect(cy(page, 'Arrange-block-2')).toHaveAttribute('aria-pressed', 'true');
        await cy(page, 'Arrange-whole').click();
        await expect(cy(page, 'Arrange-scope')).toHaveText('Whole coil');

        await cy(page, 'Bench-node-core').click();
        await expect(cy(page, 'WindingStudio')).toHaveCount(0);
        await expect(cy(page, 'Bench-drawing-basic').locator('svg').first()).toBeVisible({ timeout: 60000 });
        expectNoConsoleErrors(errors);
    });

    test('ARR-2: the order chosen, dragged or moved is the order wound', async ({ page }) => {
        const errors = collectConsoleErrors(page);
        await openArrangement(page, '04_forward_xfmr_e3216_n87');
        await wound(page, orderOf, 'as loaded').toBe('123');
        await cy(page, 'Arrange-interleaving-1231').click();
        await wound(page, orderOf, 'a sandwich').toBe('1231');
        await expect(page.locator(`[data-cy^="${MB}-Arrange-block-"]`)).toHaveCount(4);
        await expect(cy(page, 'Arrange-block-3')).toContainText('layer');
        await cy(page, 'Arrange-block-3').dragTo(cy(page, 'Arrange-block-1'));
        await wound(page, orderOf, 'the last section dragged to the second place').toBe('1123');
        await expect(cy(page, 'Arrange-block-3')).toContainText('layer');
        await cy(page, 'Arrange-block-3').click();
        await cy(page, 'Arrange-earlier').click();
        await wound(page, orderOf, 'the last section one place earlier').toBe('1132');
        await page.locator('[data-cy$="-History-undo"]').first().click();
        await wound(page, orderOf, 'undone').toBe('1123');
        expectNoConsoleErrors(errors);
    });

    test('ARR-3: the settings of a section and of the coil reach the wound coil', async ({ page }) => {
        const errors = collectConsoleErrors(page);
        await openArrangement(page, '04_forward_xfmr_e3216_n87');
        const layersOf = (now, index) => now.layersDescription.filter((layer) => layer.type === 'conduction' && layer.section === conduction(now)[index].name);
        await cy(page, 'Arrange-block-0').click();
        await cy(page, 'Arrange-turns-alignment-innerOrTop').click();
        await wound(page, (now) => layersOf(now, 0)[0].turnsAlignment, 'turns at the top').toBe('innerOrTop');
        const layers = cy(page, 'Arrange-number-layers');
        await layers.fill('2');
        await layers.press('Tab');
        await wound(page, (now) => layersOf(now, 0).length, 'two layers').toBe(2);
        await expect(cy(page, 'Arrange-block-0')).toContainText('2 layers');
        await layers.fill('');
        await layers.press('Tab');
        await wound(page, (now) => layersOf(now, 0).length, 'the engine chooses again').toBe(1);

        const margin = cy(page, 'TopOrLeftMargin-number-input').locator('input');
        await expect(cy(page, 'TopOrLeftMargin-title')).toHaveText('Top margin');
        await margin.fill('1');
        await margin.press('Tab');
        await wound(page, (now) => [conduction(now)[0].margin].flat()[0], 'a millimetre at the top').toBeCloseTo(0.001, 6);

        await cy(page, 'Arrange-whole').click();
        await expect(cy(page, 'InterlayerThickness-container')).toBeVisible();
        await expect(cy(page, 'TopOrLeftMargin-container')).toBeHidden();
        await expect(cy(page, 'Arrange-winding-order-U')).toHaveText('U, back and forth');
        await expect(cy(page, 'Arrange-winding-order-Z')).toHaveText('Z, back to the start');
        await page.screenshot({ path: test.info().outputPath('uz.png') });
        await cy(page, 'Arrange-winding-order-U').click();
        await wound(page, (now) => now.bobbin.processedDescription.windingWindows[0].windingOrder, 'back and forth').toBe('U');
        await cy(page, 'Arrange-winding-order-Z').click();
        await wound(page, (now) => now.bobbin.processedDescription.windingWindows[0].windingOrder, 'back to the start').toBe('Z');
        await cy(page, 'Arrange-orientation-contiguous').click();
        await wound(page, (now) => new Set(conduction(now).map((section) => section.coordinates[1].toFixed(5))).size, 'one above another along the leg').toBe(3);
        await cy(page, 'Arrange-block-0').click();
        await expect(cy(page, 'TopOrLeftMargin-title')).toHaveText('Left margin');
        expectNoConsoleErrors(errors);
    });

    test('ARR-4: a section resized on the drawing stays, until it is given back to the engine', async ({ page }) => {
        const errors = collectConsoleErrors(page);
        await openArrangement(page, '04_forward_xfmr_e3216_n87');
        const height = (now) => conduction(now)[0].dimensions[1] * 1000;
        const before = height(await coil(page));
        await cy(page, 'Arrange-block-0').click();
        // Given back before the wind the drag asks for has started: the settings are again the ones the design was
        // loaded with, and the coil has to be wound all the same.
        await page.evaluate(`${store('settings')}.waitingTimeAfterChange = 4000`);
        const edge = await cy(page, 'WindingStudio-transform-s').boundingBox();
        await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
        await page.mouse.down();
        await page.mouse.move(edge.x + edge.width / 2, edge.y - 60, { steps: 6 });
        await page.mouse.up();
        await wound(page, height, 'shorter').toBeLessThan(before - 1);
        await cy(page, 'Arrange-whole').click();
        await expect(cy(page, 'Arrange-place-automatically')).toBeVisible();
        await cy(page, 'Arrange-place-automatically').click();
        await wound(page, height, 'as before').toBeCloseTo(before, 1);
        await expect(cy(page, 'Arrange-place-automatically')).toHaveCount(0);
        expectNoConsoleErrors(errors);
    });

    test('ARR-5: a winding on an outer leg is shown there and moved to another one', async ({ page }) => {
        const errors = collectConsoleErrors(page);
        await openArrangement(page, 'multicolumn_e42_transformer');
        await cy(page, 'Arrange-block-1').click();
        await expect(cy(page, 'Arrange-scope')).toHaveText('Secondary');
        const pressed = cy(page, 'Arrange-leg').locator('[aria-pressed="true"]');
        await expect(pressed).toHaveText('Left leg');
        await expect(page.locator(`[data-cy^="${MB}-Arrange-order-"]`)).toHaveCount(2);
        await cy(page, 'Arrange-leg').locator('button', { hasText: 'Centre leg' }).click();
        await wound(page, (now) => now.sectionsDescription.filter((section) => section.type === 'conduction').map((section) => section.windingWindow ?? 0).join(), 'both on the centre leg').toBe('0,0');
        await expect(page.locator(`[data-cy^="${MB}-Arrange-order-"]`)).toHaveCount(1);
        expectNoConsoleErrors(errors);
    });

    test('ARR-6: a toroid is edited around its ring', async ({ page }) => {
        const errors = collectConsoleErrors(page);
        await openArrangement(page, 'toroidal_cmc_t2515');
        await expect(cy(page, 'Arrange-order-0').locator('..')).toContainText('Around the ring');
        await expect(cy(page, 'BobbinWallThickness-container')).toHaveCount(0);
        await cy(page, 'Arrange-block-1').dragTo(cy(page, 'Arrange-block-0'));
        await wound(page, orderOf, 'the second winding first').toBe('21');
        await expect(cy(page, 'Arrange-block-0')).toContainText('1 layer');
        await cy(page, 'Arrange-block-0').click();
        await expect(cy(page, 'WindingStudio-sector-rotate')).toBeVisible();
        await expect(cy(page, 'Arrange-scope')).toHaveText('Winding 2');
        await cy(page, 'Arrange-turns-alignment-innerOrTop').click();
        await wound(page, (now) => now.layersDescription.find((layer) => layer.section === conduction(now)[0].name).turnsAlignment, 'turns from the start of the sector').toBe('innerOrTop');
        expectNoConsoleErrors(errors);
    });

    test('ARR-7: the shares fill the window, and the temperature sits beside the arrangement', async ({ page }) => {
        const errors = collectConsoleErrors(page);
        await openArrangement(page, '04_forward_xfmr_e3216_n87');
        const share = (index) => cy(page, 'Arrange-share-' + index);
        const winds = await page.evaluate(`(() => { window.__arr7 = []; ${store('magneticBuilderTaskQueue')}.$onAction(({ name, args }) => { if (name === 'wind') window.__arr7.push([...args[2]]); }); return window.__arr7.length; })()`);
        expect(winds).toBe(0);
        await share(0).fill('60');
        // A panel drawn again meanwhile (here: another view setting) leaves what is being typed.
        await page.evaluate(`${store('windingStudio')}.compactEnabled = false`);
        await expect(cy(page, 'Arrange-compact-false')).toHaveAttribute('aria-pressed', 'true');
        await expect(share(0)).toHaveValue('60');
        await share(0).press('Tab');
        await expect.poll(() => page.evaluate(() => window.__arr7.at(-1)?.[0]), { timeout: 30000 }).toBe(0.6);
        const total = await page.evaluate(() => window.__arr7.at(-1).reduce((sum, value) => sum + value, 0));
        expect(total).toBeCloseTo(1, 6);
        await cy(page, 'Coil-ToggleTemperaturePlot-button').click();
        await expect(cy(page, 'Bench-drawing-temperature_field').locator('svg').first()).toBeVisible({ timeout: 60000 });
        await expect(cy(page, 'WindingStudio')).toBeVisible();
        await cy(page, 'Coil-ToggleTemperaturePlot-button').click();
        await expect(cy(page, 'Bench-drawing-temperature_field')).toHaveCount(0);
        expectNoConsoleErrors(errors);
    });

    test('ARR-9: a drum is edited around its post', async ({ page }) => {
        const errors = collectConsoleErrors(page);
        await openArrangement(page, 'drum_dr2p8_a043_rectangular_100khz');
        await expect(cy(page, 'Arrange-order-0').locator('..')).toContainText('From the post outwards');
        await expect(cy(page, 'Arrange-orientation-contiguous')).toHaveText('Along the post');
        await cy(page, 'Arrange-interleaving-11').click();
        await wound(page, orderOf, 'two sections').toBe('11');
        expectNoConsoleErrors(errors);
    });

    test('ARR-8: on a phone nothing runs off the page', async ({ page }) => {
        await openArrangement(page, '04_forward_xfmr_e3216_n87');
        await page.setViewportSize({ width: 390, height: 844 });
        await cy(page, 'Arrange-block-1').click();
        await expect(cy(page, 'Arrange-scope')).toHaveText('Secondary 12V');
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
        const drawing = await cy(page, 'WindingStudio').locator('svg').first().boundingBox();
        expect(drawing.height).toBeGreaterThan(150);
        await page.screenshot({ path: test.info().outputPath('phone.png'), fullPage: true });
    });
});
