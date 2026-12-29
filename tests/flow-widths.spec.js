/**
 * The design flow at the widths people use (ABT #3922).
 *
 * WIDTH-1: Specify from a converter shows every number, name and winding column whole at 1280 and 390 px, and its
 *          "Design Magnetic" is in view without scrolling.
 * WIDTH-2: the home page is one page wide at any width, its picture never covers its words, and its sections follow one
 *          another.
 * WIDTH-3: on a phone the menu opens inside the screen, every entry in it.
 * WIDTH-5: the pin screen fits a phone, and its fields' names and units keep apart on a laptop too.
 * WIDTH-4: with no design open, no stage's text touches the edge of a phone's screen.
 */
import { test, expect } from './_coverage.js';
import { openDesignFlow, openWizardInSpecify, goToStage } from './utils/designFlow.js';
import { loadMasFile } from './utils/flowDriver.js';
import { getWizard } from './utils/index.js';

const LAPTOP = Object.freeze({ width: 1280, height: 800 });
const PHONE = Object.freeze({ width: 390, height: 844 });
const pageWidth = (page) => page.evaluate(() => document.documentElement.scrollWidth);

test.describe('The design flow at the widths people use', () => {
    test.describe.configure({ timeout: 240000 });

    for (const key of ['buck', 'flyback']) {
        test(`WIDTH-1: the ${key} form shows its numbers whole on a laptop and on a phone`, async ({ page }) => {
            await page.setViewportSize(LAPTOP);
            await openWizardInSpecify(page, getWizard(key));
            await page.locator('.sim-btn.analytical').click();
            await expect(page.locator('.kh-windings').first()).toBeVisible({ timeout: 120000 });
            for (const size of [LAPTOP, PHONE]) {
                await page.setViewportSize(size);
                await expect(page.locator('[data-cy="wizard-design-magnetic-button"]'), `Design Magnetic in view at ${size.width} px`).toBeInViewport({ ratio: 1 });
                const cut = () => page.locator('.wizard-container').evaluate((form) => {
                    const canvas = document.createElement('canvas').getContext('2d');
                    const seen = (el) => el.getClientRects().length > 0;
                    const found = [];
                    let numbers = 0;
                    for (const input of form.querySelectorAll('input.p-inputnumber-input')) {
                        if (!seen(input)) continue;
                        numbers++;
                        const style = getComputedStyle(input);
                        canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
                        const room = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
                        // Room for what it says, and for six digits.
                        if (room < canvas.measureText(input.value).width || room < canvas.measureText('000000').width) found.push(`number ${input.value}: ${room.toFixed(0)} px`);
                    }
                    for (const label of form.querySelectorAll('.dim-label')) {
                        if (seen(label) && (label.scrollHeight > label.clientHeight + 2 || label.scrollWidth > label.clientWidth + 1)) found.push(`name ${label.textContent.trim()}`);
                    }
                    for (const wrap of form.querySelectorAll('.kh-table-wrap')) if (wrap.scrollWidth > wrap.clientWidth + 1) found.push('windings table');
                    for (const button of form.querySelectorAll('.sim-btn')) {
                        const card = button.closest('.compact-card').getBoundingClientRect();
                        if (button.getBoundingClientRect().right > card.right) found.push(`button ${button.textContent.trim()}`);
                    }
                    return numbers > 3 ? found : [`only ${numbers} numbers`];
                });
                await expect.poll(cut, { message: `cut at ${size.width} px` }).toEqual([]);
                await expect.poll(() => pageWidth(page)).toBeLessThanOrEqual(size.width);
            }
        });
    }

    test('WIDTH-2: the home page is one page wide and nothing covers its words', async ({ page }) => {
        await openDesignFlow(page);
        await page.goto('/');
        await expect(page.locator('.fh-home')).toBeVisible({ timeout: 60000 });
        await expect(page.locator('[data-cy="FlowHome-how"]')).toBeVisible();
        for (const width of [1920, 1280, 1024, 800, 390]) {
            await page.setViewportSize({ width, height: 844 });
            const faults = () => page.evaluate(() => {
                const box = (selector) => document.querySelector(selector).getBoundingClientRect();
                const found = [];
                if (document.documentElement.scrollWidth > window.innerWidth) found.push(`page ${document.documentElement.scrollWidth} px wide`);
                const words = box('.fh-left'), picture = box('.fh-fig');
                if (words.right > picture.left && words.bottom > picture.top) found.push('the picture covers the words');
                const parts = ['.fh-hero', '.fh-how', '.fh-mission', '.fh-columns'].map(box);
                parts.forEach((part, i) => { if (i > 0 && part.top < parts[i - 1].bottom - 1) found.push(`section ${i} overlaps the one above`); });
                for (const el of document.querySelectorAll('.fh-home :is(h1, h2, p, b, span, button, blockquote)')) {
                    const { left, right, width: own } = el.getBoundingClientRect();
                    if (own > 0 && (right > window.innerWidth + 1 || left < 0)) found.push(`outside: ${el.textContent.trim().slice(0, 40)}`);
                }
                return found;
            });
            await expect.poll(faults, { message: `${width} px` }).toEqual([]);
        }
    });

    test('WIDTH-3: the menu of a phone opens inside the screen', async ({ page }) => {
        await openDesignFlow(page);
        await page.setViewportSize(PHONE);
        await page.goto('/');
        await page.locator('.om-toggler').click();
        const menu = page.locator('#navbarNavDropdown');
        await expect(menu).toBeVisible();
        const outside = () => menu.evaluate((el) => [...el.querySelectorAll('a, button')].filter((item) => {
            const { left, right, width } = item.getBoundingClientRect();
            return width > 0 && (left < 0 || right > window.innerWidth);
        }).map((item) => item.textContent.trim() || item.title));
        await expect.poll(outside).toEqual([]);
        expect(await menu.locator('a:visible, button:visible').count()).toBeGreaterThan(6);
        await expect.poll(() => pageWidth(page)).toBeLessThanOrEqual(PHONE.width);
    });

    test('WIDTH-4: with no design open, no text touches the edge of a phone', async ({ page }) => {
        await openDesignFlow(page);
        await page.setViewportSize(PHONE);
        for (const stage of ['explore', 'build', 'verify', 'release']) {
            await goToStage(page, stage);
            const touching = () => page.evaluate(() => [...document.querySelectorAll('main :is(h1, h2, p, a, button)')].filter((el) => {
                const { left, right, width } = el.getBoundingClientRect();
                return width > 0 && (left < 8 || right > window.innerWidth - 8);
            }).map((el) => el.textContent.trim().slice(0, 40)));
            await expect(page.locator('main p').first()).toBeVisible();
            await expect.poll(touching, { message: stage }).toEqual([]);
        }
    });

    test('WIDTH-5: the pin screen fits a phone, and its names and units keep apart', async ({ page }) => {
        await page.setViewportSize(LAPTOP);
        // A stored buck on an E 16/8/5: the adviser may choose a core whose family has no pins on record.
        await openDesignFlow(page);
        await page.evaluate(() => localStorage.setItem('om.preview.bobbinPins', 'on'));
        await loadMasFile(page, 'tests/fixtures/buck_e16_95_13_turns.json');
        await expect.poll(() => page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas').mas.magnetic.core.functionalDescription.shape.name), { timeout: 60000 }).toBe('E 16/8/5');
        await page.goto('/build/pins');
        await expect(page).toHaveURL(/\/(build\/pins|build|engine_loader)$/, { timeout: 60000 });
        await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/build/pins'));
        await expect(page.locator('[data-cy="Pins-catalogue"] tbody tr').first()).toBeVisible({ timeout: 120000 });
        for (const size of [LAPTOP, PHONE]) {
            await page.setViewportSize(size);
            await expect.poll(() => pageWidth(page), { message: `${size.width} px` }).toBeLessThanOrEqual(size.width);
            const colliding = await page.locator('[data-cy="Pins-own"]').evaluate((form) => {
                const boxes = [];
                const texts = document.createTreeWalker(form, NodeFilter.SHOW_TEXT);
                while (texts.nextNode()) {
                    if (texts.currentNode.textContent.trim() === '' || texts.currentNode.parentElement.closest('select')) continue;
                    const range = document.createRange();
                    range.selectNode(texts.currentNode);
                    boxes.push([texts.currentNode.textContent.trim(), range.getBoundingClientRect()]);
                }
                const near = [];
                boxes.forEach(([a, one], i) => boxes.slice(i + 1).forEach(([b, two]) => {
                    if (one.left < two.right + 4 && two.left < one.right + 4 && one.top < two.bottom && two.top < one.bottom) near.push(`${a} | ${b}`);
                }));
                return boxes.length > 8 ? near : ['fields missing'];
            });
            expect(colliding, `${size.width} px`).toEqual([]);
            await page.locator('[data-cy="Pins"]').screenshot({ path: test.info().outputPath(`pins-${size.width}.png`) });
        }
    });
});
