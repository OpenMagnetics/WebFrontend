/**
 * Exporter Content Validation Tests
 *
 * Companion to tests/exporters.spec.js. Saves the downloaded bytes to disk
 * and validates structural markers:
 *   - MAS JSON: valid JSON with magnetic/inputs/outputs keys
 *   - LTspice: .cir with .SUBCKT, or .asy with Version + SYMATTR/PIN
 *   - NgSpice netlist: requested from MKF in the NgSpice dialect, contains .subckt
 *   - SIMBA payload: >100 bytes
 *
 * Reach strategy:
 *   1. Navigate to /magnetic_tool.
 *   2. Inject the wound MAS fixture into the Pinia masStore.
 *   3. Install a self-healing $subscribe listener — on initial mount,
 *      DesignRequirements briefly fires a watcher that calls
 *      masStore.resetMagnetic(), which strips coil.turnsDescription. The
 *      subscription detects the strip and re-injects magnetic from the
 *      fixture snapshot, so isMagneticComplete stays true and the export
 *      dropdown renders.
 *   4. Open the dropdown, click a modal trigger, click a download.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { test, expect } from './_coverage.js';
import { BASE_URL, screenshot, pause } from './utils.js';

const MAS_FIXTURE = '/home/alf/OpenMagnetics/WebFrontend/MagneticBuilder/src/public/test_wound_coil.json';
const ss = (page, name) => screenshot(page, 'exporters-content', name);

async function goToRoute(page, routePath, { timeout = 45000 } = {}) {
  await page.goto(`${BASE_URL}${routePath}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  // A data route first renders, then redirects through /engine_loader, then
  // returns; "not on the loader" is already true before that round trip, and a
  // MAS injected then is wiped when the route remounts. Wait for the engine.
  await page.waitForFunction(
    () => window.__omEngineReady === true && !window.location.pathname.includes('engine_loader'),
    null,
    { timeout },
  );
  await pause(page, 800, 'mechanical: settle');
}

async function setupCompleteMagnetic(page) {
  const parsed = JSON.parse(fs.readFileSync(MAS_FIXTURE, 'utf-8'));

  await goToRoute(page, '/magnetic_tool');
  await pause(page, 1000, 'mechanical: settle');

  await page.evaluate((parsedMas) => {
    const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
    const mas = pinia._s.get('mas');
    const state = pinia._s.get('state');

    // Self-heal: the initial mount of DesignRequirements fires a watcher
    // that calls resetMagnetic() and also wipes operatingPoints. Whenever
    // either gets stripped, restore from the fixture snapshot. A guard
    // flag prevents recursion from the subscription itself triggering.
    let healing = false;
    mas.$subscribe(() => {
      if (healing) return;
      const tdStripped = mas.mas?.magnetic?.coil?.turnsDescription == null && mas.mas?.magnetic?.coil;
      const opsStripped = (mas.mas?.inputs?.operatingPoints?.length ?? 0) === 0
        && parsedMas.inputs?.operatingPoints?.length > 0;
      if (tdStripped || opsStripped) {
        healing = true;
        if (tdStripped) mas.mas.magnetic = JSON.parse(JSON.stringify(parsedMas.magnetic));
        if (opsStripped) mas.mas.inputs = JSON.parse(JSON.stringify(parsedMas.inputs));
        healing = false;
      }
    });
    mas.setMas(parsedMas);

    state.selectWorkflow?.('design');
    state.selectTool?.('magneticBuilder');
    state.setCurrentToolSubsection('magneticBuilder');
    state.setCurrentToolSubsectionStatus('designRequirements', true);
    state.setCurrentToolSubsectionStatus('operatingPoints', true);
  }, parsed);

  await pause(page, 2500, 'mechanical: settle');

  const dropdown = page.locator('.cp-btn-all').first();
  await expect(dropdown).toBeVisible({ timeout: 5000 });
  await dropdown.click();
  await pause(page, 400, 'mechanical: settle');
  return true;
}

async function openModal(page, triggerCy) {
  const btn = page.locator(`[data-cy="${triggerCy}"]`);
  await expect(btn).toBeVisible({ timeout: 5000 });
  await btn.click();
  await pause(page, 700, 'mechanical: settle');
  await expect(page.locator('.p-dialog').first()).toBeVisible({ timeout: 3000 });
}

async function downloadToString(page, clickable, timeoutMs = 20000) {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: timeoutMs }),
    clickable.click(),
  ]);
  const tmpPath = path.join(os.tmpdir(), `om-dl-${Date.now()}-${download.suggestedFilename()}`);
  await download.saveAs(tmpPath);
  const body = fs.readFileSync(tmpPath, 'utf-8');
  return { filename: download.suggestedFilename(), body, path: tmpPath };
}

// The circuit-simulator exports fit the AC-resistance ladder over 40 frequencies with the width-cell
// winding-loss model (MKF ce494f39, an accepted accuracy cost): about 17-21 s per export in node on
// 2026-11-29, past the 15 s these tests used to wait. The button shows a spinner meanwhile (EC-BUSY1).
// Alf, 2026-11-29: wait 60 s.
const EXPORT_DOWNLOAD_TIMEOUT_MS = 60000;

// ── MAS JSON content ──────────────────────────────────────────────────────

test.describe('Exporter content — MAS JSON', () => {
  test.describe.configure({ timeout: 120000 });

  test('EC-MAS1: MAS download is parseable JSON with magnetic/coil/core keys', async ({ page }) => {
    await setupCompleteMagnetic(page);
    await openModal(page, 'MAS-exports-modal-button');

    const btn = page.locator('.p-dialog [data-cy$="-download-button"]').first();
    const dl = await downloadToString(page, btn, 10000);

    expect(dl.filename).toMatch(/\.json$/i);
    const parsed = JSON.parse(dl.body);
    // The first entry is "only with magnetic": a MAS Magnetic document, the magnetic
    // alone ({core, coil, ...}, ABT #1388); the others are full MAS files.
    const magnetic = 'magnetic' in parsed ? parsed.magnetic : parsed;
    expect(magnetic.core, 'the download carries the core').toBeTruthy();
    expect(magnetic.coil, 'the download carries the coil').toBeTruthy();
    await ss(page, 'MAS1-json-valid');
  });
});

// ── LTspice subcircuit content ────────────────────────────────────────────

test.describe('Exporter content — LTspice', () => {
  test.describe.configure({ timeout: 120000 });

  async function findLtSpiceButton(page) {
    // LtSpiceExporter button label: "Download magnetic subcircuit for LtSpice"
    // (or "symbol for LtSpice"). Prefer subcircuit over symbol.
    const subcircuit = page.locator('.p-dialog button').filter({ hasText: /LtSpice/i }).filter({ hasText: /subcircuit/i });
    if (await subcircuit.count() > 0) return subcircuit.first();
    const any = page.locator('.p-dialog button').filter({ hasText: /LtSpice/i });
    return (await any.count() > 0) ? any.first() : null;
  }

  test('EC-LT1: LtSpice download body has a subcircuit or symbol header', async ({ page }) => {
    await setupCompleteMagnetic(page);
    await openModal(page, 'Circuit-Simulators-exports-modal-button');

    const btn = await findLtSpiceButton(page);
    expect(btn).not.toBeNull();
    const dl = await downloadToString(page, btn, EXPORT_DOWNLOAD_TIMEOUT_MS);

    if (/\.cir$/i.test(dl.filename)) {
      expect(dl.body).toMatch(/\.SUBCKT/i);
      expect(dl.body.length).toBeGreaterThan(100);
    } else if (/\.asy$/i.test(dl.filename)) {
      expect(dl.body).toMatch(/Version\s+\d/i);
      expect(dl.body).toMatch(/SYMATTR|PIN/i);
    } else {
      throw new Error(`Unexpected LtSpice filename: ${dl.filename}`);
    }
    await ss(page, 'LT1-downloaded');
  });
});

// ── NgSpice netlist content ───────────────────────────────────────────────

test.describe('Exporter content — NgSpice', () => {
  test.describe.configure({ timeout: 120000 });

  async function findNgSpiceButton(page) {
    const ng = page.locator('.p-dialog button').filter({ hasText: /NgSpice/i });
    return (await ng.count() > 0) ? ng.first() : null;
  }

  test('EC-NG1: NgSpice netlist contains .subckt or model definition', async ({ page }) => {
    await setupCompleteMagnetic(page);
    await openModal(page, 'Circuit-Simulators-exports-modal-button');

    // Record which simulator dialect the exporter asks MKF for. Both dialects
    // contain a .subckt, so the body markers alone cannot tell an LTspice
    // model offered as an ngspice file from the real thing (ABT #1226).
    await page.evaluate(() => {
      const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
      window.__subcircuitExports = [];
      pinia._s.get('taskQueue').$onAction(({ name, args, after }) => {
        if (name !== 'exportMagneticAsSubcircuit') return;
        after((result) => window.__subcircuitExports.push({ simulator: args[2], result }));
      });
    });

    const btn = await findNgSpiceButton(page);
    expect(btn).not.toBeNull();
    const dl = await downloadToString(page, btn, EXPORT_DOWNLOAD_TIMEOUT_MS);

    const exports = await page.evaluate(() => window.__subcircuitExports);
    expect(exports.map(e => e.simulator)).toEqual(['NgSpice']);
    expect(dl.body).toBe(exports[0].result);
    expect(dl.body).not.toMatch(/^Exception/);
    expect(dl.body).toMatch(/\.subckt/i);
    await ss(page, 'NG1-downloaded');
  });
});

// ── SIMBA content ─────────────────────────────────────────────────────────

test.describe('Exporter content — SIMBA', () => {
  test.describe.configure({ timeout: 120000 });

  async function findSimbaButton(page) {
    // Prefer the standalone (not "attach") SIMBA button.
    const standalone = page.locator('.p-dialog button').filter({ hasText: /SIMBA/i }).filter({ hasNotText: /attach/i });
    if (await standalone.count() > 0) return standalone.first();
    const any = page.locator('.p-dialog button').filter({ hasText: /SIMBA/i });
    return (await any.count() > 0) ? any.first() : null;
  }

  test('EC-SB1: SIMBA download has non-trivial body', async ({ page }) => {
    await setupCompleteMagnetic(page);
    await openModal(page, 'Circuit-Simulators-exports-modal-button');

    const btn = await findSimbaButton(page);
    expect(btn).not.toBeNull();
    const dl = await downloadToString(page, btn, EXPORT_DOWNLOAD_TIMEOUT_MS);

    const bytes = fs.statSync(dl.path).size;
    expect(bytes).toBeGreaterThan(100);
    await ss(page, 'SB1-downloaded');
  });
});

// ── Busy state while an export runs (ABT #2582) ───────────────────────────

test.describe('Exporter busy state — circuit simulators', () => {
  test.describe.configure({ timeout: 120000 });

  // A subcircuit export can take many seconds. The button must stay disabled, with a
  // spinner, until the file is produced, and only then come back. The export is held
  // open by the test, so the check does not depend on how long MKF takes.
  test('EC-BUSY1: NgSpice button stays disabled with a spinner until its download is produced', async ({ page }) => {
    await setupCompleteMagnetic(page);
    await openModal(page, 'Circuit-Simulators-exports-modal-button');

    await page.evaluate(() => {
      const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
      const taskQueue = pinia._s.get('taskQueue');
      const original = taskQueue.exportMagneticAsSubcircuit;
      let release;
      window.__exportHeld = new Promise((resolve) => { release = resolve; });
      window.__releaseExport = release;
      window.__exportCalls = 0;
      taskQueue.exportMagneticAsSubcircuit = async (...args) => {
        window.__exportCalls += 1;
        await window.__exportHeld;
        return original(...args);
      };
    });

    const btn = page.locator('.p-dialog button').filter({ hasText: /NgSpice/i }).first();
    await expect(btn).toBeEnabled();
    const downloadPromise = page.waitForEvent('download', { timeout: 60000 });
    await btn.click();

    await page.waitForFunction(() => window.__exportCalls === 1, null, { timeout: 5000 });
    await expect(btn).toBeDisabled();
    await expect(btn.locator('.pi-spinner')).toBeVisible();
    // The old button re-enabled itself after 2 s whatever the export was doing.
    await pause(page, 3000, 'mechanical: past the old 2 s re-enable');
    await expect(btn, 'still disabled while the export is running').toBeDisabled();

    await page.evaluate(() => window.__releaseExport());
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.cir$/i);
    await expect(btn).toBeEnabled({ timeout: 10000 });
    await expect(btn.locator('.pi-spinner')).toHaveCount(0);
    expect(await page.evaluate(() => window.__exportCalls)).toBe(1);
  });
});

// ── An export the engine refuses (ABT #3257) ──────────────────────────────

test.describe('Exporter refusal — circuit simulators', () => {
  test.describe.configure({ timeout: 120000 });

  // The engine answers a refusal as the text "Exception: [CODE] ...". It used to be saved as the model: a .cir holding
  // an error message, and nothing on the page. A material the engine does not know is refused by every simulator.
  test('EC-REF1: a refused circuit export downloads nothing and says why, in every exporter', async ({ page }) => {
    await setupCompleteMagnetic(page);
    await openModal(page, 'Circuit-Simulators-exports-modal-button');
    await page.evaluate(() => {
      const mas = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas');
      mas.mas.magnetic.core.functionalDescription.material = 'No such material';
    });
    const downloads = [];
    page.on('download', (download) => downloads.push(download.suggestedFilename()));

    for (const simulator of ['Simba', 'LtSpice', 'NgSpice', 'NL5', 'PLECS']) {
      const button = page.getByRole('button', { name: `Download magnetic subcircuit for ${simulator}` });
      await button.click();
      const failure = button.locator('..').locator('[data-cy$="-export-error"]');
      await expect(failure, simulator).toContainText(/The file was not downloaded: .*No such material/, { timeout: EXPORT_DOWNLOAD_TIMEOUT_MS });
      await expect(failure, 'the words, without the engine\'s wrapping').not.toContainText('Exception');
      await expect(button).toBeEnabled();
    }
    expect(downloads).toEqual([]);
    await ss(page, 'REF1-refused');
  });

  // A design changed away from its catalogue part has no manufacturerInfo (user report #186): the export threw on the
  // null and the click did nothing.
  test('EC-REF2: a design without a part reference is exported under its core\'s name', async ({ page }) => {
    await setupCompleteMagnetic(page);
    const core = await page.evaluate(() => {
      const mas = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mas');
      mas.mas.magnetic.manufacturerInfo = null;
      return mas.mas.magnetic.core.name;
    });
    await openModal(page, 'Circuit-Simulators-exports-modal-button');
    const button = page.locator('.p-dialog button').filter({ hasText: /subcircuit for NgSpice/i }).first();
    const dl = await downloadToString(page, button, EXPORT_DOWNLOAD_TIMEOUT_MS);
    expect(dl.filename.replace(/\.cir$/, '').replace(/[^a-z0-9]/gi, '')).toBe(core.replace(/[^a-z0-9]/gi, ''));
    expect(dl.body).toMatch(/\.subckt/i);
  });
});
