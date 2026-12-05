/**
 * Turns the design flow on (or off) with the footer's easter egg: five clicks on the logo within 2.5 s.
 *
 * The five clicks are fired inside the page in one go, through the real button and its handler. Clicked one by
 * one from Playwright they took 2.4 s on a loaded machine after a full design, the oldest click fell out of the
 * window and the switch did not fire (BENCH-6/7/8 on 2026-12-05).
 */
export async function switchDesignFlow(page) {
    const egg = page.locator('[data-cy="Footer-design-flow-switch"]');
    await egg.waitFor({ state: 'visible' });
    await egg.evaluate((button) => {
        for (let i = 0; i < 5; i++) button.click();
    });
}
