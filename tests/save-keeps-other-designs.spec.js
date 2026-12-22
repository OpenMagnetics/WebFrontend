/**
 * tests/save-keeps-other-designs.spec.js
 *
 * ABT #3857. A design must never be saved over another one.
 *
 * SAVE-1: open an account design, then make another one with a wizard: Save must not write the new design over
 *         the account design (the link used to survive every way of starting a design).
 * SAVE-2: an account design that cannot be opened does not take the link from the design still open.
 * SAVE-3: an account design that opens is linked to its entry, so Save updates it.
 * KEEP-1: (design flow) edits made in Specify just before New are in the kept design.
 * KEEP-2: (design flow) a kept design that cannot be opened again is not saved over by the design still open.
 * KEEP-3: (design flow) saving the open design keeps the designs another tab added.
 */
import { readFileSync } from 'node:fs';
import { test, expect } from './_coverage.js';
import { BASE_URL } from './utils/env.js';
import { openWizard, runAnalytical, clickDesignMagnetic } from './utils/index.js';
import { switchDesignFlow } from './utils/designFlow.js';

const USER = { id: '00000000-0000-0000-0000-000000000001', email: 'engineer@example.com', display_name: 'engineer', email_verified: false, created_at: '2026-07-12T00:00:00+00:00' };
const row = (id, name) => ({ id, name, version: 1, revisions: 1, schema_valid: true, created_at: '2026-07-12T00:00:00+00:00', updated_at: '2026-07-12T00:00:00+00:00' });
const GOOD_MAS = JSON.parse(readFileSync(new URL('./fixtures/default_two_winding_pq2715.json', import.meta.url), 'utf8'));
const NOT_A_MAS = { hello: 'this is not a design' };

async function mockAccount(page, masById, puts, posts = []) {
    const designs = Object.keys(masById).map((id) => row(id, id));
    const json = { '**/auth/me': USER, '**/me/settings': { settings: null, updated_at: null }, '**/orgs': { orgs: [] } };
    for (const [url, body] of Object.entries(json)) await page.route(url, (route) => route.fulfill({ json: body }));
    await page.route('**/me/settings/sections/*', (route) => route.fulfill(
        { json: { section: { values: route.request().postDataJSON().values, updatedAt: '2026-11-02T10:00:00+00:00' } } }));
    await page.route('**/designs', (route) => {
        if (route.request().resourceType() === 'document') return route.fallback();
        if (route.request().method() === 'POST') {
            posts.push(route.request().postDataJSON());
            return route.fulfill({ json: { ...row('created', 'created'), schema_errors: [] } });
        }
        return route.fulfill({ json: { designs } });
    });
    await page.route('**/designs/*', (route) => {
        if (route.request().resourceType() === 'document') return route.fallback();
        const id = new URL(route.request().url()).pathname.split('/').pop();
        if (route.request().method() === 'PUT') {
            puts.push(id);
            return route.fulfill({ json: { ...row(id, id), version: 2, schema_errors: [] } });
        }
        return route.fulfill({ json: { ...row(id, id), mas: masById[id] } });
    });
    await page.addInitScript(() => localStorage.setItem('om_has_session', '1'));
}

const linkAtStart = (page, id) => page.addInitScript((designId) => {
    if (sessionStorage.getItem('linkedOnce')) return;
    sessionStorage.setItem('linkedOnce', '1');
    localStorage.setItem('cloudDesign', JSON.stringify({ designId, version: 1, name: designId }));
}, id);
const linkedId = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('cloudDesign') ?? '{}').designId ?? null);
const inStore = (page, name, fn, arg) => page.evaluate(([store, src, value]) => {
    const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
    return new Function('store', 'value', `return (${src})(store, value)`)(pinia._s.get(store), value);
}, [name, fn.toString(), arg]);

test.describe('Saving keeps the other designs (ABT #3857)', () => {
    test.describe.configure({ timeout: 300_000 });

    test('SAVE-1: a wizard design made after opening an account design is not saved over it', async ({ page }) => {
        const puts = [];
        await mockAccount(page, { X: GOOD_MAS }, puts);
        await linkAtStart(page, 'X');
        await openWizard(page, 'Flyback-link');
        // Only looking at a wizard leaves the open design, and its link, alone.
        expect(await linkedId(page)).toBe('X');
        await runAnalytical(page, 120_000);
        await clickDesignMagnetic(page);
        expect(await linkedId(page)).toBeNull();
        await expect.poll(() => inStore(page, 'cloudDesign', (s) => s.isLinked)).toBe(false);
        expect(puts).toEqual([]);
    });

    test('SAVE-2: an account design that cannot be opened does not take the link', async ({ page }) => {
        await mockAccount(page, { X: GOOD_MAS, Broken: NOT_A_MAS }, []);
        await linkAtStart(page, 'X');
        await page.goto(`${BASE_URL}/designs`, { waitUntil: 'domcontentloaded' });
        await page.locator('[data-cy="MyDesigns-open-Broken"]').click();
        await expect(page.locator('[data-cy="MyDesigns-error"]')).toContainText('Could not open the design', { timeout: 60_000 });
        expect(await linkedId(page)).toBe('X');
    });

    test('SAVE-3: an account design that opens is linked to its entry', async ({ page }) => {
        await mockAccount(page, { X: GOOD_MAS, Y: GOOD_MAS }, []);
        await linkAtStart(page, 'X');
        await page.goto(`${BASE_URL}/designs`, { waitUntil: 'domcontentloaded' });
        await page.locator('[data-cy="MyDesigns-open-Y"]').click();
        await page.waitForURL('**/magnetic_tool**', { timeout: 200_000 });
        await expect.poll(() => linkedId(page)).toBe('Y');
    });

    const kept = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('om.localDesigns') ?? '{"designs":[],"currentId":null}'));
    async function emptyBenchKept(page) {
        await page.goto('/');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120_000 });
        await page.locator('[data-cy="Header-New"]').click();
        await page.locator('[data-cy="Header-New-empty"]').click();
        await expect.poll(async () => (await kept(page)).currentId, { timeout: 30_000 }).not.toBeNull();
    }
    const setName = (page, name) => inStore(page, 'mas', (s, value) => { s.mas.inputs.designRequirements.name = value; }, name);
    const nameKept = async (page, id) => (await kept(page)).designs.find((d) => d.id === id)?.mas.inputs.designRequirements.name;

    test('KEEP-1: requirement edits made just before New stay in the kept design', async ({ page }) => {
        await emptyBenchKept(page);
        const { currentId } = await kept(page);
        await setName(page, 'edited just before New');
        await page.locator('[data-cy="Header-New"]').click();
        await page.locator('[data-cy="Header-New-empty"]').click();
        await expect.poll(async () => (await kept(page)).designs.length, { timeout: 30_000 }).toBe(2);
        expect(await nameKept(page, currentId)).toBe('edited just before New');
    });

    test('KEEP-2: a kept design that cannot be opened is not saved over by the open one', async ({ page }) => {
        await emptyBenchKept(page);
        const { currentId } = await kept(page);
        // A kept design whose document the app refuses.
        await page.evaluate(() => {
            const all = JSON.parse(localStorage.getItem('om.localDesigns'));
            all.designs.push({ id: 'broken', name: 'Broken design', stage: 'Build', savedAt: 1, mas: { hello: 1 } });
            localStorage.setItem('om.localDesigns', JSON.stringify(all));
        });
        await page.reload();
        await page.locator('[data-cy="Header-Continue"]').click({ timeout: 120_000 });
        await page.locator('[data-cy="Header-Continue-design"]').filter({ hasText: 'Broken design' }).click();
        await setName(page, 'the open design');
        await expect.poll(() => nameKept(page, currentId), { timeout: 30_000 }).toBe('the open design');
        const after = await kept(page);
        expect(after.currentId).toBe(currentId);
        expect(after.designs.find((d) => d.id === 'broken').mas).toEqual({ hello: 1 });
        expect(await inStore(page, 'localDesigns', (s) => s.pendingStage)).toBeNull();
    });

    test('KEEP-3: saving the open design keeps the designs another tab added', async ({ page }) => {
        await emptyBenchKept(page);
        const { currentId } = await kept(page);
        await page.evaluate(() => {
            const all = JSON.parse(localStorage.getItem('om.localDesigns'));
            all.designs.push({ ...all.designs[0], id: 'other-tab' });
            localStorage.setItem('om.localDesigns', JSON.stringify(all));
        });
        await setName(page, 'saved after the other tab');
        await expect.poll(() => nameKept(page, currentId), { timeout: 30_000 }).toBe('saved after the other tab');
        expect((await kept(page)).designs.map((d) => d.id).sort()).toEqual([currentId, 'other-tab'].sort());
    });
});
