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

// --- Design flow (the new flow behind the footer's easter egg) ---------------
/** The data-cy prefix of the Build bench's builder. */
export const BENCH = 'BuildBench-MagneticBuilder';
/** A stage of the flow's stage bar: specify | explore | build | verify | release. */
export const flowStage = (page, stage) => page.locator(`[data-cy="DesignFlow-stage-${stage}"]`);
/** Specify's ways in: converter | requirements | file. */
export const specifyWay = (page, way) => page.locator(`[data-cy="Specify-way-${way}"]`);
/** Specify's button for one converter, by its key in $stateStore.Wizards. */
export const specifyConverter = (page, storeKey) => page.locator(`[data-cy="Specify-converter-${storeKey}"]`);
/** The bench itself, mounted only with a design open. */
export const benchLayout = (page) => page.locator(`[data-cy="${BENCH}-LayoutBench"]`);
/** The bench page with no design open. */
export const benchNoDesign = (page) => page.locator('[data-cy="BuildBench-no-design"]');
/** A part of the bench's structure (core | windings | arrangement): its node, and the editor it opens. */
export const benchNode = (page, part) => page.locator(`[data-cy="${BENCH}-Bench-node-${part}"]`);
export const benchEditor = (page, part) => page.locator(`[data-cy="${BENCH}-Bench-editor-${part}"]`);
/** A results strip (the bench's, or Verify's with prefix 'Verify'), and one of its cells. */
export const resultsStrip = (page, prefix = BENCH) => page.locator(`[data-cy="${prefix}-Bench-Results"]`);
export const resultsCell = (page, key, prefix = BENCH) => page.locator(`[data-cy="${prefix}-Bench-Results-${key}"]`);
/** A spec sheet (the bench's, or Verify's with prefix 'Verify'): its body, and its rows. */
export const specSheetBody = (page, prefix = BENCH) => page.locator(`[data-cy="${prefix}-Bench-SpecSheet-body"]`);
export const specSheetRows = (page, prefix = BENCH) => page.locator(`[data-cy^="${prefix}-Bench-SpecSheet-row-"]`);
