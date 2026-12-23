/**
 * Explore's search for candidates runs on an engine of its own (ABT #3924).
 *
 * SEARCH-1: while it runs, the page says for how long, and the app's engine still answers the bench; Explore shows the same
 *           search on return, and Cancel ends it without an error, ready to search again.
 */
import { test, expect } from './_coverage.js';
import { openWizardInSpecify, designMagneticToBench } from './utils/designFlow.js';
import { getWizard } from './utils/index.js';

const ADVISER = 'MagneticBuilder-MagneticAdviser';
const store = (name) => `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('${name}')`;

test('SEARCH-1: the bench works while Explore searches, and the search can be cancelled', async ({ page }) => {
    test.setTimeout(300000);
    await page.addInitScript(() => {
        const post = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function (message, ...rest) {
            if (JSON.stringify(message).includes('calculate_advised_magnetics')) window.__searching = true;
            return post.call(this, message, ...rest);
        };
    });
    // The flyback search takes minutes: it is still running when the bench has answered.
    await openWizardInSpecify(page, getWizard('flyback'));
    await designMagneticToBench(page);
    await page.locator('[data-cy="DesignFlow-stage-explore"]').click();
    const find = page.locator(`[data-cy="${ADVISER}-calculate-mas-advises-button"]`);
    await find.click();
    const wait = page.locator('[data-cy="magneticAdviser-loading"]');
    await expect(wait).toContainText(/Looking for candidates: [1-9]\d* s\./);
    // The search itself is running, not only its engine starting.
    await page.waitForFunction(() => window.__searching === true, null, { timeout: 60000 });

    await page.locator('[data-cy="DesignFlow-stage-build"]').click();
    await expect(page.locator('[data-cy="DesignFlow-searching"]')).toBeVisible();
    // The app's engine answers at once: one queued behind the search would answer minutes later.
    const answered = await page.evaluate(`Promise.race([
        ${store('taskQueue')}.getSettings().then((settings) => settings != null),
        new Promise((resolve) => setTimeout(() => resolve('no answer in 15 s'), 15000)),
    ])`);
    expect(answered, 'the bench works while the search runs').toBe(true);
    expect(await page.evaluate(`${store('candidateSearch')}.loading`), 'the search is still running').toBe(true);

    await page.locator('[data-cy="DesignFlow-stage-explore"]').click();
    await expect(wait).toBeVisible();
    await page.locator(`[data-cy="${ADVISER}-cancel-button"]`).click();
    await expect(wait).toHaveCount(0);
    await expect(page.locator('[data-cy="DesignFlow-searching"]')).toHaveCount(0);
    await expect(page.locator(`[data-cy="${ADVISER}-adviser-error"]`)).toHaveCount(0);
    await expect(find).toBeEnabled();
});
