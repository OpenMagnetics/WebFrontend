/**
 * tests/utils/flowDriver.js
 *
 * The ONE module through which specs reach the app's navigation surfaces
 * (load a MAS, the header "New magnetic" menu, "Continue design", the
 * storyline, the wizard page's hand-off buttons). Specs must not carry these
 * selectors inline: when the design flow changes these surfaces, only this
 * file changes.
 *
 * Every function is a pure locator factory (or a one-line action on one) with
 * exactly the selector the specs used before. Options such as `.first()`,
 * timeouts or waits stay at the call site.
 */

// --- Load MAS ---------------------------------------------------------------
/** The Header's hidden "Load MAS file" <input type=file>. */
export const masFileInput = (page) => page.locator('[data-cy="Header-Load-MAS-file-button"]');
/** Load a MAS: a path, a path array, or a {name, mimeType, buffer} payload. */
export const loadMasFile = (page, fileOrPayload) => masFileInput(page).setInputFiles(fileOrPayload);
/** The Header's "loading MAS" progress notice. */
export const masLoadProgress = (page) => page.locator('[data-cy="Header-Load-MAS-progress"]');

// --- Header: New magnetic menu, Continue design -----------------------------
export const newMagneticToggle = (page) => page.locator('[data-cy="Header-new-magnetic-toggle"]');
export const newMagneticLink = (page) => page.locator('[data-cy="Header-new-magnetic-link"]');
/** The Header's "Continue design" button (its data-cy is Header-donate-link). */
export const continueDesignLink = (page) => page.locator('[data-cy="Header-donate-link"]');
/** "Continue design" button located by class and text. */
export const continueDesignButton = (page) =>
  page.locator('button.om-continue-btn').filter({ hasText: 'Continue design' });
/** The note on "Continue design" saying a wizard has newer results. */
export const continueDesignUnappliedRuns = (page) =>
  page.locator('[data-cy="Header-continue-design-unapplied-runs"]');

// --- Storyline (magnetic tool) ----------------------------------------------
/** The Next / Fix Errors button at the bottom of the magnetic tool. */
export const nextToolButton = (page) => page.locator('[data-cy="magnetic-synthesis-next-tool-button"]');
export const storylineDesignReqTab = (page) => page.locator('[data-cy="storyline-DesignReq.-button"]');
export const storylineOpPointsTab = (page) => page.locator('[data-cy="storyline-Op.Points-button"]');
export const storylineMagneticBuilderTab = (page) => page.locator('[data-cy="storyline-MagneticBuilder-button"]');
export const storylineSummaryTab = (page) => page.locator('[data-cy="storyline-Summary-button"]');
/** Every storyline step (text-addressed by the specs that need it). */
export const storylineSteps = (page) => page.locator('.storyline-step');

// --- Wizard page hand-off buttons (by text) ----------------------------------
export const designMagneticBtn = (page) =>
  page.locator('button').filter({ hasText: 'Design Magnetic' }).first();
export const reviewSpecsBtn = (page) =>
  page.locator('button').filter({ hasText: 'Review Specs' }).first();
