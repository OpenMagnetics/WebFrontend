/**
 * The bench's 3D view as pieces (ABT #3925; mock-up approved by Alf on 2026-12-22).
 *
 * PIECES-1: a buck comes as two core halves, a bobbin and one piece per turn; pressing a piece names it and its button opens
 *           its part; Escape lets go; pulled apart, no two groups overlap; losses are MKF's, per turn.
 * PIECES-2: turns that do not fit are red, as in the section.
 * PIECES-3: a toroidal choke is one core and one piece per turn, and its winding lifts off the core.
 */
import { test, expect } from './_coverage.js';
import { openWizardInSpecify, designMagneticToBench, adviseOnBench } from './utils/designFlow.js';
import { openDesignFlow } from './utils/designFlow.js';
import { loadMasFile } from './utils/flowDriver.js';
import { getWizard, collectConsoleErrors, expectNoConsoleErrors } from './utils/index.js';

const MB = 'BuildBench-MagneticBuilder';
const V = `${MB}-Bench-Magnetic3DVisualizer`;
const cy = (page, name) => page.locator(`[data-cy="${name}"]`);

/** What the canvas draws: { key: { shift, color, opacity, box: [lowest, highest] } }. */
const drawn = (page) => page.evaluate((css) => {
    const element = document.querySelector(css);
    const view = window.__omFindComponent((instance) => instance.proxy?.$refs?.scene?.scene && instance.proxy.$el === element);
    const meshes = {};
    view.$refs.scene.scene.traverse((object) => {
        if (!object.isMesh) return;
        const { min, max } = object.geometry.boundingBox;
        meshes[object.userData.key] = {
            shift: object.position.y, color: object.material.color.getHexString(), opacity: object.material.opacity,
            box: [min.y + object.position.y, max.y + object.position.y],
        };
    });
    return meshes;
}, `[data-cy="${V}"]`);

async function buckIn3D(page) {
    await openWizardInSpecify(page, getWizard('buck'));
    await designMagneticToBench(page);
    await adviseOnBench(page);
    await showIn3D(page);
}

async function showIn3D(page) {
    await cy(page, `${MB}-Bench-View-button`).click();
    await cy(page, `${MB}-Bench-look-solid`).click();
    await cy(page, `${MB}-Bench-View-button`).click();
    await expect(cy(page, V)).toHaveAttribute('data-pieces', /[1-9]/, { timeout: 90000 });
    await expect(cy(page, `${V}-loading`)).toHaveCount(0, { timeout: 60000 });
}

test.describe('Bench 3D pieces', () => {
    test.describe.configure({ timeout: 200000 });

    test('PIECES-1: the part comes apart into halves, bobbin and turns, and a pressed piece says what it is', async ({ page }) => {
        const errors = collectConsoleErrors(page);
        // A stored buck on an E 16/8/5: a pot core, which the adviser may choose, hides its turns.
        await openDesignFlow(page);
        await loadMasFile(page, 'tests/fixtures/buck_e16_95_13_turns.json');
        await showIn3D(page);
        const turns = await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas.magnetic.coil.turnsDescription.length);
        const together = await drawn(page);
        expect(Object.keys(together).sort()).toEqual(['core-top', 'core-bottom', 'bobbin', ...Array.from({ length: turns }, (_, i) => `turn-${i}`)].sort());

        // A press on the middle of the front view meets the outer turns.
        await cy(page, `${V}-view-front`).click();
        const canvas = await cy(page, `${V}-canvas`).boundingBox();
        await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
        await expect(cy(page, `${V}-piece`)).toContainText(/turn \d+/);
        await expect(cy(page, `${V}-piece`)).toContainText(/Layer \d+ of \d+/);
        await cy(page, `${V}-piece-edit`).click();
        await expect(cy(page, `${MB}-Bench-node-windings`)).toHaveAttribute('aria-expanded', 'true');
        await cy(page, `${V}-canvas`).focus();
        await page.keyboard.press('Escape');
        await expect(cy(page, `${V}-piece`)).toHaveCount(0);

        await cy(page, `${V}-apart`).fill('100');
        await expect.poll(async () => (await drawn(page))['core-top'].shift).toBeGreaterThan(0);
        const apart = await drawn(page);
        const span = (keys) => [Math.min(...keys.map((k) => apart[k].box[0])), Math.max(...keys.map((k) => apart[k].box[1]))];
        const order = [['core-bottom'], ['bobbin'], Object.keys(apart).filter((k) => k.startsWith('turn-')), ['core-top']].map(span);
        for (let i = 1; i < order.length; i++) expect(order[i][0]).toBeGreaterThan(order[i - 1][1]);

        await expect(cy(page, `${V}-colour-losses`)).toBeEnabled({ timeout: 60000 });
        await cy(page, `${V}-colour-losses`).click();
        await expect(cy(page, `${V}-scale`)).toContainText(/W/);
        const colours = new Set(Object.entries(await drawn(page)).filter(([k]) => k.startsWith('turn-')).map(([, m]) => m.color));
        expect(colours.size).toBeGreaterThan(1);
        expectNoConsoleErrors(errors);
    });

    test('PIECES-2: turns that do not fit are red', async ({ page }) => {
        await buckIn3D(page);
        const before = await drawn(page);
        await page.evaluate(() => {
            const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
            pinia._s.get('mas').mas.magnetic.coil.functionalDescription[0].numberTurns = 60;
            pinia._s.get('magneticBuilderTaskQueue').numberTurnsUpdated(true, 60);
        });
        await expect(cy(page, V)).toHaveAttribute('data-pieces', '63', { timeout: 90000 });
        await expect(cy(page, `${V}-loading`)).toHaveCount(0, { timeout: 60000 });
        const after = await drawn(page);
        const fitting = before['turn-0'].color;
        const red = Object.entries(after).filter(([key, mesh]) => key.startsWith('turn-') && mesh.color === 'ff0000');
        expect(fitting).not.toBe('ff0000');
        const problems = await page.evaluate((css) => document.querySelector(css)?.dataset.count ?? null, `[data-cy="${MB}-Bench-Fit-summary"]`);
        expect(red.length, `outside the window (fit tab says ${problems})`).toBeGreaterThan(20);
        expect(red.length).toBeLessThan(60);
    });

    test('PIECES-3: a toroidal choke is one core and one piece per turn', async ({ page }) => {
        await openDesignFlow(page);
        await loadMasFile(page, 'tests/fixtures/toroidal_cmc_t2515.json');
        await cy(page, `${MB}-Bench-View-button`).click({ timeout: 60000 });
        await cy(page, `${MB}-Bench-look-solid`).click();
        await expect(cy(page, V)).toHaveAttribute('data-pieces', '61', { timeout: 90000 });
        const pieces = await drawn(page);
        expect(pieces).toHaveProperty('core');
        expect(Object.keys(pieces).filter((key) => key.startsWith('turn-'))).toHaveLength(60);
        await cy(page, `${V}-apart`).fill('100');
        await expect.poll(async () => { const now = await drawn(page); return now['turn-0'].box[0] > now.core.box[1]; }).toBe(true);
    });
});
