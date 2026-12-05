/**
 * The design flow's home (design-flow P15): one sentence, one main button and one simulated example, and a column
 * that follows the visitor.
 *
 * FHOME-1: the classic home is unchanged without the switch.
 * FHOME-2: a first visit: How it works, the mission and the examples; an example opens its converter in Specify.
 * FHOME-3: with a design kept in this browser, the home offers it under "Where you left off", and Continue opens it.
 */
import { test, expect } from './_coverage.js';
import { analyticalBtn } from './utils/index.js';

async function switchDesignFlow(page) {
    const egg = page.locator('[data-cy="Footer-design-flow-switch"]');
    for (let i = 0; i < 5; i++) await egg.click();
}

test.describe('Design flow home', () => {
    test.describe.configure({ timeout: 300000 });

    test('FHOME-1: without the switch the classic home is shown', async ({ page }) => {
        await page.goto('/');
        await expect(page.locator('[data-cy^="FlowHome-"]')).toHaveCount(0);
    });

    test('FHOME-2: a first visit gets how it works, the mission and examples; an example opens its converter', async ({ page }) => {
        await page.goto('/');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        await page.goto('/');
        await expect(page.locator('[data-cy="FlowHome-first"]')).toBeVisible();
        await expect(page.locator('[data-cy="FlowHome-how"]')).toBeVisible();
        await expect(page.locator('[data-cy="FlowHome-mission"]')).toBeVisible();
        await page.locator('[data-cy="FlowHome-example-Flyback"]').click();
        await expect(page).toHaveURL(/\/specify\?view=converter&wizard=Flyback$/, { timeout: 120000 });
        await expect(analyticalBtn(page)).toBeVisible({ timeout: 60000 });
        await expect(page.locator('.wizard-title').first()).toContainText(/flyback/i);
    });

    test('FHOME-3: a design kept in this browser is offered where you left off, and Continue opens it', async ({ page }) => {
        await page.goto('/');
        await switchDesignFlow(page);
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
        await page.locator('[data-cy="Header-New"]').click();
        await page.locator('[data-cy="Header-New-empty"]').click();
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('om.localDesigns') ?? '{"designs":[]}').designs.length), { timeout: 30000 }).toBeGreaterThan(0);

        await page.goto('/');
        await expect(page.locator('[data-cy="FlowHome-local"]')).toBeVisible();
        await expect(page.locator('[data-cy="FlowHome-how"]')).toHaveCount(0);
        await page.locator('[data-cy="FlowHome-resume"]').click();
        await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
    });
});
