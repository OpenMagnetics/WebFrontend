/**
 * Every engine file the browser fetches carries the engine cache token (?v=ENGINE_CACHE_VERSION).
 *
 * Production nginx serves /wasm/ and /assets/wasm/ as immutable for a year when the URL has ?v=, and as
 * no-cache without it (2026-12-03, after a user found the site slow to open). libMKF and libKirchhoff
 * were versioned; the 3D engine (mvbpp), the insulation coordinator and the cross-referencers were
 * fetched bare, so returning users revalidated about 20 MB on every visit, and a deploy that changed one
 * of them relied on revalidation alone to reach them.
 *
 * Guards: opening the insulation adviser, the core cross-referencer and the Magnetic Builder's 3D view
 * fetches each engine at run time, and every one of those fetches has a v= query parameter.
 */
import { test, expect } from './_coverage.js';
import { pause } from './utils.js';
import { goToBuilderWithCoil } from './utils/builder-helpers.js';

const ENGINE_FILE = /\/(mvbpp|libInsulationCoordinator|libCrossReferencers)[^/?]*\.(js|wasm|data)(\?|$)/;

function recordEngineRequests(page) {
  const seen = [];
  page.on('request', (request) => {
    const url = request.url();
    // The insulation and cross-referencer .wasm.js loaders are ES imports that Vite bundles into hashed
    // chunks; what the browser fetches at run time is the .wasm (and, for the 3D engine, mvbpp.js from /wasm/).
    const runtimeFetch = /\.(wasm|data)(\?|$)/.test(url) || new URL(url).pathname.includes('/wasm/');
    if (ENGINE_FILE.test(url) && runtimeFetch) seen.push(url);
  });
  return seen;
}

function engineOf(url) {
  return url.match(ENGINE_FILE)[1];
}

test('ENGINE-URL-1: the 3D, insulation and cross-referencer engines are fetched with the cache token', async ({ page }) => {
  test.setTimeout(300000);
  const seen = recordEngineRequests(page);

  await page.goto('/insulation_adviser');
  await expect.poll(() => seen.some((u) => engineOf(u) === 'libInsulationCoordinator'),
    { message: 'the insulation adviser loads its engine', timeout: 60000 }).toBe(true);

  await page.goto('/core_cross_referencer');
  await expect.poll(() => seen.some((u) => engineOf(u) === 'libCrossReferencers'),
    { message: 'the core cross-referencer loads its engine', timeout: 60000 }).toBe(true);

  await goToBuilderWithCoil(page);
  await expect.poll(() => seen.some((u) => engineOf(u) === 'mvbpp'),
    { message: 'the Magnetic Builder loads the 3D engine', timeout: 120000 }).toBe(true);
  await pause(page, 1000, 'mechanical: let the engine fetch its .wasm');

  const bare = seen.filter((u) => !new URL(u).searchParams.get('v'));
  expect(bare, 'engine files fetched without the cache token').toEqual([]);
});

// ENGINE-URL-2 (2026-12-08): every engine file the browser fetches is found. c8802859 gave the cross-referencers a
// locateFile that put their .wasm next to the importing JS chunk; a production build emits it to /assets/wasm/, so
// /assets/js/libCrossReferencers.wasm.wasm answered 404 and the cross-referencers (and the flow's Explore stage)
// never started on openmagnetics.com. The dev server serves the file next to its script, so this only fails
// against a production build (vite preview, or the live site with BASE_URL).
test('ENGINE-URL-2: the 3D, insulation and cross-referencer engine files are found', async ({ page }) => {
  test.setTimeout(300000);
  const responses = [];
  page.on('response', (response) => {
    const url = response.url();
    if (ENGINE_FILE.test(url) && /\.(wasm|data)(\?|$)/.test(url)) responses.push({ url, status: response.status() });
  });

  await page.goto('/insulation_adviser');
  await expect.poll(() => responses.some((r) => engineOf(r.url) === 'libInsulationCoordinator'),
    { message: 'the insulation adviser fetches its engine', timeout: 60000 }).toBe(true);

  await page.goto('/core_cross_referencer');
  await expect.poll(() => responses.some((r) => engineOf(r.url) === 'libCrossReferencers'),
    { message: 'the core cross-referencer fetches its engine', timeout: 60000 }).toBe(true);

  await goToBuilderWithCoil(page);
  await expect.poll(() => responses.some((r) => engineOf(r.url) === 'mvbpp'),
    { message: 'the Magnetic Builder fetches the 3D engine', timeout: 120000 }).toBe(true);

  const missing = responses.filter((r) => r.status >= 400);
  expect(missing, 'engine files the server did not find').toEqual([]);
});
