/**
 * ABT #3558 / GitHub MagneticBuilderApp #3: a junction end in the Wire panel's terminals editor.
 *
 * A junction (PEAS connectionType "junction") is a wire end spliced inside the part to every other end with the same
 * pinName: no terminal, no lead. So on a junction row the editor:
 * - takes the node's name as free text, offering the junction names already used in the coil (never the bobbin's pins);
 * - disables Length (a junction has no lead), unless one is stored, which it names as unused so it can be cleared;
 * - says what MKF refuses (Coil::validate_junctions): an unnamed junction, a node joining one end only, a node named
 *   like a bobbin pin or also carried by a connection that is not a junction.
 */
import { loadMasFile, masFileInput } from './utils/flowDriver.js';
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/index.js';
import { installActivityProbe, activityMark, waitForIdle } from './utils/activity.js';

const FIXTURE = new URL('./fixtures/flyback_e16_tdg_tp5_no_complex_permeability.json', import.meta.url).pathname;

// Sets the connections of every winding in the store, then lets the builder settle.
async function setConnections(page, perWinding) {
    const mark = await activityMark(page);
    await page.evaluate((connections) => {
        const mas = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas;
        mas.magnetic.coil.functionalDescription.forEach((winding, index) => {
            winding.connections = connections[index];
        });
    }, perWinding);
    await waitForIdle(page, { since: mark, quietMs: 3000, timeout: 200000, label: 'connections set' });
}

test('JUNC-1: a junction row takes a node name with suggestions, has no length, and says what MKF refuses', async ({ page }) => {
    test.setTimeout(400000);
    const alerts = [];
    page.on('dialog', async (dialog) => { alerts.push(dialog.message()); await dialog.accept(); });
    await installActivityProbe(page);
    await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__ != null);
    await page.waitForFunction(() => !window.location.pathname.includes('engine_loader'), null, { timeout: 60000 });
    await masFileInput(page).waitFor({ state: 'attached', timeout: 20000 });
    const loadMark = await activityMark(page);
    await loadMasFile(page, FIXTURE);
    await page.waitForURL('**/magnetic_tool**', { timeout: 120000 });
    expect(alerts, 'the load is not refused').toEqual([]);
    await waitForIdle(page, { since: loadMark, quietMs: 4000, timeout: 200000, label: 'the loaded design' });
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$stateStore.setCurrentToolSubsection('magneticBuilder'));

    // Primary and secondary in series: the primary's finish spliced to the secondary's start at node J1.
    await setConnections(page, [
        [{ end: 'start', type: 'pin', pinName: 'P1' }, { end: 'finish', type: 'junction', pinName: 'J1' }],
        [{ end: 'start', type: 'junction', pinName: 'J1' }, { end: 'finish', type: 'pin', pinName: 'P4' }],
    ]);

    const editor = page.locator('[data-cy$="-LabelPin-ToggleTerminals"]').first();
    await expect(editor, 'the terminals editor is shown').toBeVisible();
    await editor.click();
    const label = (await editor.getAttribute('data-cy')).replace(/-ToggleTerminals$/, '');
    const row = (index) => page.locator(`[data-cy="${label}-Connection-${index}"]`);
    const problems = page.locator(`[data-cy="${label}-ConnectionProblem"]`);

    // Which winding this editor shows, by its name field: the junction is the Primary's finish and the Secondary's start.
    const windingName = await page.locator(`[data-cy="${label}-WindingName"]`).inputValue();
    expect(['Primary', 'Secondary'], 'the editor shows one of the two windings').toContain(windingName);
    const shownWinding = windingName === 'Primary' ? 0 : 1;
    const junctionRow = shownWinding === 0 ? 1 : 0;
    const terminalRow = 1 - junctionRow;

    // A valid splice: no problem, Length disabled on the junction only, the junction's name a free text field.
    await expect(problems).toHaveCount(0);
    await expect(page.locator(`[data-cy="${label}-Connection-${junctionRow}-Length"]`)).toBeDisabled();
    await expect(page.locator(`[data-cy="${label}-Connection-${terminalRow}-Length"]`)).toBeEnabled();
    const junctionName = page.locator(`[data-cy="${label}-Connection-${junctionRow}-Pin"]`);
    await expect(junctionName).toHaveValue('J1');
    const listId = await junctionName.getAttribute('list');
    expect(listId, 'the junction name field offers suggestions').toBeTruthy();
    const suggestions = await page.locator(`datalist[id="${listId}"] option`).evaluateAll((options) => options.map((o) => o.value));
    expect(suggestions, 'the node names already used are suggested').toEqual(['J1']);

    // The other end turned into a pin: J1 now joins one end only, and is also a terminal's pin.
    await setConnections(page, [
        [{ end: 'start', type: 'pin', pinName: 'P1' }, { end: 'finish', type: 'junction', pinName: 'J1' }],
        [{ end: 'start', type: 'pin', pinName: 'J1' }, { end: 'finish', type: 'pin', pinName: 'P4' }],
    ]);
    if (shownWinding === 0) {
        await expect(problems.filter({ hasText: 'joins only this end' })).toHaveCount(1);
        await expect(problems.filter({ hasText: 'not a junction' })).toHaveCount(1);
    }
    else {
        // The Secondary has no junction left: nothing of J1 is its to report.
        await expect(problems).toHaveCount(0);
    }

    // Back to a valid splice, now with a length stored on a junction: the field is enabled to clear it, and named unused.
    const junctionWithLength = { end: 'finish', type: 'junction', pinName: 'J1', length: 0.01 };
    const secondJunctionWithLength = { end: 'start', type: 'junction', pinName: 'J1', length: 0.01 };
    await setConnections(page, [
        [{ end: 'start', type: 'pin', pinName: 'P1' }, junctionWithLength],
        [secondJunctionWithLength, { end: 'finish', type: 'pin', pinName: 'P4' }],
    ]);
    await expect(page.locator(`[data-cy="${label}-Connection-${junctionRow}-Length"]`)).toBeEnabled();
    await expect(problems.filter({ hasText: 'its length is not used' })).toHaveCount(1);

    // An unnamed junction.
    await setConnections(page, [
        [{ end: 'start', type: 'pin', pinName: 'P1' }, { end: 'finish', type: 'junction' }],
        [{ end: 'start', type: 'junction' }, { end: 'finish', type: 'pin', pinName: 'P4' }],
    ]);
    await expect(problems.filter({ hasText: 'junction without a name' })).toHaveCount(1);
});
