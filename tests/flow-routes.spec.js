/**
 * The design flow's pages, as routes-smoke does for the classic ones (design-flow P16 review): with the flow on and
 * no design open, each page of the flow opens on its own URL, shows its own content (its empty state where it
 * needs a design) and logs no console error. Also the phone-width menu with the flow's header items (as NAV-1
 * does for the classic header).
 *
 * FROUTE-1: /, /specify, /explore, /build, /verify, /release, /library.
 * NAV-2: on a phone-width viewport the hamburger opens a menu with the flow's New, Continue, Library and Settings.
 */
import { test, expect } from './_coverage.js';
import { switchDesignFlow } from './utils/designFlow.js';
import { isBenign } from './utils.js';

const PAGES = [
    { path: '/', shows: '[data-cy="FlowHome-first"]' },
    { path: '/specify', shows: '[data-cy="Specify-ways"]' },
    { path: '/explore', shows: '[data-cy="Explore-no-design"]' },
    { path: '/build', shows: '[data-cy="BuildBench-no-design"]' },
    { path: '/verify', shows: '[data-cy="Verify-not-ready"]' },
    { path: '/release', shows: '[data-cy="Release-not-ready"]' },
    { path: '/library', shows: '[data-cy="Library-views"]' },
];

test.describe('Design flow pages', () => {
    test.describe.configure({ timeout: 300000 });

    test('FROUTE-1: every page of the flow opens on its URL with no design, and logs no error', async ({ page }) => {
        const errors = [];
        page.on('console', (msg) => {
            if (msg.type() === 'error' && !isBenign(msg.text())) errors.push(msg.text());
        });
        await page.goto('/');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        for (const { path, shows } of PAGES) {
            await page.goto(path);
            await expect(page, `${path} stays on its own page`).toHaveURL(new RegExp(`${path === '/' ? '/' : path}(\\?.*)?$`), { timeout: 60000 });
            await expect(page.locator(shows), `${path} shows ${shows}`).toBeVisible({ timeout: 60000 });
            await expect(page.locator('[data-cy="Footer-design-flow-switch"]')).toHaveAttribute('aria-pressed', 'true');
            // Let the page finish loading before the next: leaving while the engine's WASM still streams aborts its
            // compile, which emscripten logs as an error on any page, classic ones too.
            await page.waitForLoadState('networkidle');
        }
        expect(errors).toEqual([]);
    });

    test.describe('phone', () => {
        test.use({ viewport: { width: 390, height: 844 } });

        test('NAV-2: on a phone the hamburger opens the flow header: New, Continue, Library and Settings', async ({ page }) => {
            await page.goto('/');
            await switchDesignFlow(page);
            await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
            const toggler = page.locator('.navbar-toggler');
            await expect(toggler).toBeVisible({ timeout: 20000 });
            await toggler.click();
            await expect(page.locator('#navbarNavDropdown')).toHaveClass(/\bshow\b/);
            for (const id of ['Header-New', 'Header-Continue', 'Header-library-link', 'Header-settings-button']) {
                await expect(page.locator(`#navbarNavDropdown [data-cy="${id}"]`), id).toBeVisible();
            }
            await toggler.click();
            await expect(page.locator('#navbarNavDropdown')).not.toHaveClass(/\bshow\b/);
        });
    });
});
