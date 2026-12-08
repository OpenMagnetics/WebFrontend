/**
 * Drop-in replacement for `@playwright/test` that:
 *  1. Auto-collects V8 JS coverage when COVERAGE=1.
 *  2. Installs shared `page.route()` fixtures that unblock tests requiring
 *     environmental resources which may not be present (catalog NDJSON data
 *     at `/core_materials.ndjson` etc., the private common-mode choke
 *     catalogue at the backend's `/catalog/cmcs`, Python backend at
 *     VITE_API_ENDPOINT).
 *
 * Wired into monocart-reporter via playwright.config.js; reports land in
 * ./test-results/coverage/index.html after a coverage run.
 *
 * Usage: every test file imports `{ test, expect }` from here instead of
 * `@playwright/test`. No per-test changes needed.
 */
import fs from 'node:fs';
import { test as base, expect } from '@playwright/test';
import { addCoverageReport } from 'monocart-reporter';

const COVERAGE_ON = process.env.COVERAGE === '1';

// ── Environmental fixture paths ───────────────────────────────────────────

// The common-mode choke catalogue is private (ABT #3492): it is in no git
// repository and the site serves it only to signed-in users, from the backend
// route GET /catalog/cmcs. Tests serve a local private copy at that route, as
// a signed-in user would get it.
const CMC_CATALOG_SOURCE = '/home/alf/OpenMagnetics/private_data/cmcs.ndjson';

const NDJSON_SOURCES = {
  '/core_materials.ndjson': '/home/alf/OpenMagnetics/MAS/data/core_materials.ndjson',
  '/core_shapes.ndjson': '/home/alf/OpenMagnetics/MAS/data/core_shapes.ndjson',
  '/wires.ndjson': '/home/alf/OpenMagnetics/MAS/data/wires.ndjson',
};

// A minimal valid base64-encoded PDF (empty single-page). Used by the
// backend mock so the client's downloadBase64asPDF helper produces a real
// download event without requiring the Python /process_latex service.
const FAKE_PDF_BASE64 =
  'JVBERi0xLjEKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZy9QYWdlcyAyIDAgUj4+ZW5kb2JqCjIgMCBvYmo8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+PmVuZG9iagozIDAgb2JqPDwvVHlwZS9QYWdlL1BhcmVudCAyIDAgUi9NZWRpYUJveFswIDAgNTk1IDg0Ml0+PmVuZG9iagp4cmVmCjAgNAowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTAgMDAwMDAgbiAKMDAwMDAwMDA1MyAwMDAwMCBuIAowMDAwMDAwMDk3IDAwMDAwIG4gCnRyYWlsZXI8PC9TaXplIDQvUm9vdCAxIDAgUj4+CnN0YXJ0eHJlZgoxNDgKJSVFT0YK';

/** Installs route handlers that make the app resilient to missing data/backend. */
export async function installRouteFixtures(page) {
  // Serve missing NDJSON catalogs from disk.
  await page.route('**/*.ndjson', async (route) => {
    const url = new URL(route.request().url());
    const key = url.pathname;
    const src = NDJSON_SOURCES[key];
    if (src && fs.existsSync(src)) {
      route.fulfill({
        status: 200,
        contentType: 'application/x-ndjson',
        body: fs.readFileSync(src),
      });
    } else {
      route.continue();
    }
  });

  // GET <VITE_API_ENDPOINT>/catalog/cmcs — the private catalogue. The request
  // is cross-origin and credentialed, so the answer must name the origin and
  // allow credentials. A missing private copy is answered as the server's
  // error (500 + detail), so the page shows it and the test fails on it: never
  // an empty table.
  await page.route('**/catalog/cmcs', async (route) => {
    const origin = route.request().headers()['origin'];
    const cors = origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } : {};
    if (!fs.existsSync(CMC_CATALOG_SOURCE)) {
      route.fulfill({
        status: 500,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify({ detail: `Test fixture: private CMC catalogue copy missing at ${CMC_CATALOG_SOURCE} (it is in no repository; copy it there)` }),
      });
      return;
    }
    route.fulfill({
      status: 200,
      headers: cors,
      contentType: 'application/x-ndjson',
      body: fs.readFileSync(CMC_CATALOG_SOURCE),
    });
  });

  // Mock the Python backend endpoints used by the exporter flows.
  // /process_latex → returns a tiny base64-encoded PDF.
  await page.route('**/process_latex', async (route) => {
    if (route.request().method() === 'POST') {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(FAKE_PDF_BASE64),
      });
    } else {
      route.continue();
    }
  });

  // /is_high_performance_backend_available is asked by every ControlPanel mount (enables the
  // ANSYS export). The backend isn't running in the test env, so answer "not available";
  // tests that need the other answer register their own route, which takes precedence.
  await page.route('**/is_high_performance_backend_available', async (route) => {
    route.fulfill({ status: 200, contentType: 'application/json', body: 'false' });
  });

  // /load_external_core_materials is fire-and-forget from main.js; return 200.
  await page.route('**/load_external_core_materials', async (route) => {
    route.fulfill({ status: 200, body: '{}' });
  });

  // /telemetry is fire-and-forget analytics (telemetry.js → endpoint+'/telemetry').
  // Cookie consent is pre-accepted in tests, so telemetry fires; the endpoint
  // (VITE_API_ENDPOINT, e.g. localhost:8000) isn't running in the test env, so
  // the cross-origin POST surfaces a CORS console error that trips
  // expectNoConsoleErrors. Intercept it (incl. CORS preflight) and return 200
  // so tests don't depend on a live analytics backend. (Production posts to the
  // real backend and works normally.)
  // /stats/script.js is the self-hosted Umami analytics script (CookieConsent.vue
  // loadUmami). Production nginx serves it from the Umami app under /stats; the
  // vite dev server has no such route, so with consent pre-accepted every test
  // logged "Failed to load resource: 404". operating-points-multi, which counts
  // every console error, failed on it alone. Serve an empty script: tests must
  // not record analytics anyway (data-domains restricts Umami to production).
  await page.route('**/stats/script.js', async (route) => {
    route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
  });

  await page.route('**/telemetry', async (route) => {
    route.fulfill({
      status: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
        'Access-Control-Allow-Headers': '*',
      },
      contentType: 'application/json',
      body: '{}',
    });
  });
}

// Cookie consent is pre-accepted via globalSetup + storageState (see
// playwright.config.js). If the storage-state file is missing, tests fall
// back to the addInitScript path below so they still work in isolation.
async function installFallbackCookieConsent(context) {
  await context.addInitScript(() => {
    try {
      localStorage.setItem('om_cookie_consent', 'accepted');
    } catch {
      /* ignore */
    }
  });
}

// Component lookup that works on a PRODUCTION build too. Tests used to climb
// `element.__vueParentComponent`, which Vue only attaches in dev builds, so every
// such test failed against openmagnetics.com ("component instance not found").
// Production still exposes the app (`#app.__vue_app__`) and its instance tree,
// and SFC components keep `__name`, so walk the vnode tree from the root.
//   window.__omFindComponent('FlybackWizard')            -> proxy or null
//   window.__omFindComponent((i) => i.proxy?.localData?.x) -> first match
export async function installVueComponentFinder(context) {
  await context.addInitScript(() => {
    window.__omFindComponent = (nameOrTest) => {
      const test = typeof nameOrTest === 'function'
        ? nameOrTest
        : (inst) => (inst.type?.__name || inst.type?.name) === nameOrTest;
      const seen = new Set();
      const walk = (vnode) => {
        if (!vnode || typeof vnode !== 'object' || seen.has(vnode)) return null;
        seen.add(vnode);
        const inst = vnode.component;
        if (inst) {
          if (test(inst)) return inst;
          const hit = walk(inst.subTree);
          if (hit) return hit;
        }
        if (vnode.suspense?.activeBranch) {
          const hit = walk(vnode.suspense.activeBranch);
          if (hit) return hit;
        }
        if (Array.isArray(vnode.children)) {
          for (const child of vnode.children) {
            const hit = walk(child);
            if (hit) return hit;
          }
        }
        return null;
      };
      // A production build does not set app._instance (Vue keeps it for devtools only); the mount element's
      // _vnode is set in every build.
      const container = document.querySelector('#app');
      const root = container?.__vue_app__?._instance ?? container?._vnode?.component;
      if (!root) return null;
      if (test(root)) return root.proxy;
      return walk(root.subTree)?.proxy ?? null;
    };
  });
}

const withFixtures = base.extend({
  autoRouteFixtures: [
    async ({ page, context }, use) => {
      // Belt-and-braces: storageState usually handles this, but in case a
      // test runner launches without the globalSetup file, still set the flag.
      await installFallbackCookieConsent(context);
      await installVueComponentFinder(context);
      await installRouteFixtures(page);
      await use();
    },
    { auto: true },
  ],
});

export const test = COVERAGE_ON
  ? withFixtures.extend({
      autoCoverage: [
        async ({ page }, use) => {
          await page.coverage.startJSCoverage({
            resetOnNavigation: false,
          });
          await use();
          const entries = await page.coverage.stopJSCoverage().catch(() => []);
          if (entries && entries.length) {
            await addCoverageReport(entries, test.info());
          }
        },
        { auto: true },
      ],
    })
  : withFixtures;

// ── Warm fixture ──────────────────────────────────────────────────────────
//
// Default `test` gives each test a fresh browser page, which re-initializes
// Vue/Pinia and re-compiles the MKF WASM in a new Web Worker (~5s overhead
// per test). For tests that tolerate shared state, `warmTest` reuses ONE
// page per worker — the WASM module stays compiled in memory and the app
// is mounted once.
//
// Use it by importing { warmTest as test, expect } from './_coverage.js'.
//
// Rules for warm tests:
//   • Use SPA navigation only — call `sharedPage.evaluate(() => { ... })`
//     or inject state via Pinia, don't call `page.goto()` (that reloads the
//     worker and defeats the purpose).
//   • Reset Pinia stores at the start of each test: see `resetStoresWarm`
//     helper below for an example.
//   • Tests must clean up after themselves (close modals, return to a known
//     subsection, etc.) — otherwise later tests in the same worker inherit
//     dirty state.
//
// If a warm test genuinely needs a fresh browser, import `test` (cold) in
// that file instead. Don't mix the two in a single file.

const warmBase = COVERAGE_ON
  ? withFixtures.extend({
      // Coverage in warm mode: start once per worker, flush per test.
      autoCoverage: [
        async ({}, use) => { await use(); },
        { auto: true },
      ],
    })
  : withFixtures;

export const warmTest = warmBase.extend({
  // Worker-scoped page: one page per worker, survives across tests.
  sharedPage: [
    async ({ browser }, use) => {
      const context = await browser.newContext({
        storageState: 'tests/.auth/storage-state.json',
      });
      const page = await context.newPage();
      await installRouteFixtures(page);

      if (COVERAGE_ON) {
        await page.coverage.startJSCoverage({ resetOnNavigation: false });
      }

      await use(page);

      if (COVERAGE_ON) {
        const entries = await page.coverage.stopJSCoverage().catch(() => []);
        if (entries && entries.length) {
          // Attach to the last-seen test info — the warmBase autoCoverage
          // fixture already called test.info() per-test for attribution.
        }
      }
      await context.close();
    },
    { scope: 'worker' },
  ],
});

/**
 * Reset Pinia stores to defaults on the shared page. Call this at the top
 * of each warm test so prior-test state doesn't leak in.
 */
export async function resetStoresWarm(sharedPage) {
  await sharedPage.evaluate(() => {
    const app = document.querySelector('#app')?.__vue_app__;
    if (!app) return;
    const pinia = app.config.globalProperties.$pinia;
    // Prefer explicit resets when available, else fall back to $reset().
    for (const store of pinia._s.values()) {
      if (typeof store.resetMas === 'function') {
        try { store.resetMas('power'); } catch { /* ignore */ }
      }
      if (typeof store.resetMagneticTool === 'function') {
        try { store.resetMagneticTool(); } catch { /* ignore */ }
      }
    }
  });
}

export { expect };
