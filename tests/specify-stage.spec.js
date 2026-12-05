/**
 * The Specify stage of the design-flow redesign (P11): what the magnetic must do, entered from a converter, from
 * requirements and operating points, or from a file, on the same switch as the Build bench (the footer's easter
 * egg). The wizards, the requirement editors and the file loader are today's.
 *
 * SPEC-1: without the switch, /specify opens the classic converter list.
 * SPEC-2: with the switch, Specify lists the converters; a chosen converter's wizard opens in the page, and its
 *         "Design Magnetic" goes to the bench, not to the classic tool.
 * SPEC-3: "Review Specs" comes back to Specify's requirements, with today's requirement and operating-point
 *         editors, and "Skip to Build" opens the bench.
 * SPEC-4: a file that is not a MAS design is refused in the page, saying why.
 */
import { test, expect } from './_coverage.js';
import { runAnalytical, designMagneticBtn, reviewSpecsBtn, analyticalBtn } from './utils/index.js';

async function switchDesignFlow(page) {
    const egg = page.locator('[data-cy="Footer-design-flow-switch"]');
    for (let i = 0; i < 5; i++) await egg.click();
}

/** Turns the flow on from the home page, then opens Specify. */
async function openSpecify(page) {
    await page.goto('/');
    await switchDesignFlow(page);
    await expect(page).toHaveURL(/\/build$/, { timeout: 120000 });
    await page.locator('[data-cy="DesignFlow-stage-specify"]').click();
    await expect(page).toHaveURL(/\/specify/);
}

async function buckInSpecify(page) {
    await openSpecify(page);
    await page.locator('[data-cy="Specify-way-converter"]').click();
    await page.locator('[data-cy="Specify-converter-Buck"]').click();
    await expect(analyticalBtn(page)).toBeVisible({ timeout: 30000 });
    await runAnalytical(page);
}

test.describe('Specify stage', () => {
    test.describe.configure({ timeout: 240000 });

    test('SPEC-1: without the switch, /specify opens the classic converter list', async ({ page }) => {
        await page.goto('/specify');
        await expect(page).toHaveURL(/\/wizards_landing$/, { timeout: 120000 });
        await expect(page.locator('[data-cy="Specify-ways"]')).toHaveCount(0);
    });

    test('SPEC-2: a converter chosen in Specify opens its wizard there, and Design Magnetic goes to the bench', async ({ page }) => {
        await openSpecify(page);
        await page.locator('[data-cy="Specify-way-converter"]').click();
        await expect(page.locator('[data-cy="Specify-converter-list"]')).toBeVisible();
        // Every catalogue converter is offered.
        expect(await page.locator('[data-cy="Specify-converter-list"] button').count()).toBeGreaterThan(20);
        await page.locator('[data-cy="Specify-converter-Buck"]').click();
        await expect(analyticalBtn(page)).toBeVisible({ timeout: 30000 });
        await expect(page.locator('[data-cy="DesignFlow-stage-specify"]')).toHaveAttribute('aria-current', 'step');
        await runAnalytical(page);
        await designMagneticBtn(page).click();
        await expect(page).toHaveURL(/\/build$/, { timeout: 60000 });
        await expect(page.locator('[data-cy="BuildBench-MagneticBuilder-LayoutBench"]')).toBeVisible({ timeout: 60000 });
    });

    test('SPEC-3: Review Specs comes back to the requirements in Specify, and Skip to Build opens the bench', async ({ page }) => {
        await buckInSpecify(page);
        await reviewSpecsBtn(page).click();
        await expect(page).toHaveURL(/\/specify\?view=requirements$/, { timeout: 60000 });
        await expect(page.locator('[data-cy="Specify-way-requirements"]')).toHaveAttribute('aria-current', 'page');
        await expect(page.locator('[data-cy^="Specify-DesignRequirements"]').first()).toBeVisible({ timeout: 30000 });
        await expect(page.locator('[data-cy^="Specify-OperatingPoints"]').first()).toBeVisible();
        await page.locator('[data-cy="Specify-next-build"]').click();
        await expect(page).toHaveURL(/\/build$/);
    });

    test('SPEC-4: a file that is not a MAS design is refused in the page, saying why', async ({ page }) => {
        await openSpecify(page);
        await page.locator('[data-cy="Specify-way-file"]').click();
        await page.locator('[data-cy="Specify-file-input"]').setInputFiles({
            name: 'not-a-design.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ hello: 'world' })),
        });
        await expect(page.locator('[data-cy="Specify-file-error"]')).toContainText('not a MAS design');
        await expect(page).toHaveURL(/\/specify/);
    });
});
