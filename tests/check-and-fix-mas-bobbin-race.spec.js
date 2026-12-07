/**
 * checkAndFixMas gives a "Dummy" bobbin the engine's wall-less one (the core's bare winding window). Wire Info
 * calls it on mount with the live design, and the engine call takes a few milliseconds. When the core advice
 * installed the core's real bobbin (0.8 mm walls on an E 16/8/5) during that call, checkAndFixMas wrote its
 * wall-less bobbin over it. The wire advice then saw a different window depending on which finished first, and
 * advised a round NEMA wire or a synthesized litz for the same design (SETTINGSRACE-1 failing 5 of 7 on
 * 2026-12-04, once a faster engine made the overwrite the common order).
 *
 * Guards: a bobbin set while checkAndFixMas's engine call runs is kept; with nothing set meanwhile, the
 * "Dummy" bobbin still gets the engine's bobbin.
 */
import { test, expect } from './_coverage.js';
import { goToBuilderStep, adviseCoreAndWait } from './utils/builder-helpers.js';

async function runCheckAndFix(page, { interfere }) {
    return page.evaluate(async ({ interfere }) => {
        const { checkAndFixMas } = await import('/WebSharedComponents/assets/js/utils.js');
        const { waitForMkf } = await import('/WebSharedComponents/assets/js/mkfRuntime.js');
        const engine = await waitForMkf();
        await engine.ready;
        const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
        const taskQueue = pinia._s.get('magneticBuilderTaskQueue');
        const mas = JSON.parse(JSON.stringify(pinia._s.get('mas').mas));
        // The core's real bobbin, as the core advice installs it (applyAdvisedCore).
        const realBobbin = await taskQueue.generateBobbinFromCoreShape(mas.magnetic.core, 'Wound');
        mas.magnetic.coil.bobbin = 'Dummy';
        // The engine as checkAndFixMas sees it; the bobbin call lets another writer install the real
        // bobbin while it runs, as the core advice did.
        const wrapped = {
            ready: Promise.resolve(),
            getCoreTypeForShapeFamily: (...args) => taskQueue.getCoreTypeForShapeFamily(...args),
            calculate_core_data: (...args) => engine.calculate_core_data(...args),
            create_simple_bobbin_from_core_with_custom_thickness: async (...args) => {
                const answer = await engine.create_simple_bobbin_from_core_with_custom_thickness(...args);
                if (interfere) mas.magnetic.coil.bobbin = JSON.parse(JSON.stringify(realBobbin));
                return answer;
            },
        };
        await checkAndFixMas(mas, wrapped);
        const wall = (b) => (typeof b === 'string' ? b : b.processedDescription.wallThickness);
        return { realWall: wall(realBobbin), finalWall: wall(mas.magnetic.coil.bobbin) };
    }, { interfere });
}

test('CHECKFIX-BOBBIN-1: a bobbin installed while checkAndFixMas builds one is not overwritten', async ({ page }) => {
    test.setTimeout(240000);
    await goToBuilderStep(page);
    await adviseCoreAndWait(page);

    const quiet = await runCheckAndFix(page, { interfere: false });
    expect(quiet.realWall, 'the core\'s own bobbin has walls').toBeGreaterThan(0);
    expect(quiet.finalWall, 'a "Dummy" bobbin gets the engine\'s wall-less bobbin').toBe(0);

    const raced = await runCheckAndFix(page, { interfere: true });
    expect(raced.finalWall, 'the bobbin installed during the engine call is kept').toBe(raced.realWall);
});
