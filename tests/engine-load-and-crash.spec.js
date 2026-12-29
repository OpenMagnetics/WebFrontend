/**
 * ABT #3872: what happens to the callers when an engine worker cannot be loaded, gets stuck or crashes. In node, against
 * scripted fake workers: no browser, no engine. The runtimes are loaded with their time limits shortened and comlink
 * replaced by a stub; each substitution is checked, so a refactor fails here instead of testing something else.
 *
 * Before: one failed download of webKirchhoff left every wizard button spinning for good; a stuck component_waveforms or
 * choke simulation blocked the worker for ever; ending a worker left its other callers waiting; and after a crash webMKF
 * and webKirchhoff went on answering from a damaged instance.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect } from '@playwright/test';

const SHARED = pathToFileURL(new URL('../WebSharedComponents/assets/js/', import.meta.url).pathname);

async function load(testInfo, name, substitutions) {
  let source = fs.readFileSync(new URL(name, SHARED), 'utf8');
  const replace = (from, to) => {
    if (!source.includes(from)) throw new Error(`${name} no longer contains ${JSON.stringify(from)}; update this test`);
    source = source.replace(from, to);
  };
  replace("import * as Comlink from 'comlink';", 'const Comlink = { wrap: (worker) => worker.api };');
  for (const [from, to] of substitutions) replace(from, to);
  source = source.replace(/from '\.\/([\w]+\.js)'/g, (_, file) => `from '${new URL(file, SHARED).href}'`);
  const file = testInfo.outputPath(name.replace('.js', '.under-test.mjs'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, source);
  return import(pathToFileURL(file).href);
}

const kirchhoff = (testInfo) => load(testInfo, 'kirchhoffRuntime.js', [
  ['const KH_CALL_WATCHDOG_MS = 90_000;', 'const KH_CALL_WATCHDOG_MS = 300;'],
  ['const KH_INIT_WATCHDOG_MS = 180_000;', 'const KH_INIT_WATCHDOG_MS = 300;'],
]);

const trap = () => Object.assign(new Error('memory access out of bounds'), { name: 'EngineTrapError' });

/** Workers as the real ones: one call at a time, no answer once terminated. `init` scripts each one's start. */
function fakeWorkers(init = () => Promise.resolve(true)) {
  const workers = [];
  const answer = (worker, method, args) => new Promise((resolve, reject) => {
    const ifAlive = (settle) => (value) => { if (!worker.dead) settle(value); };
    const [name, ms] = method === 'callMethod' ? args : [method, args[0]];
    if (name === 'component_waveforms' && ms === 'hang') return;
    if (ms === 'trap') ifAlive(reject)(trap());
    else if (ms === 'refuse') ifAlive(reject)(new Error('the engine refused'));
    else if (name === 'get_settings') ifAlive(resolve)('{}');
    else setTimeout(ifAlive(resolve), typeof ms === 'number' ? ms : 0, `${name} by ${worker.id}`);
  });
  globalThis.Worker = class {
    constructor() {
      this.id = workers.length;
      this.dead = false;
      this.tail = Promise.resolve();
      workers.push(this);
      this.api = new Proxy({}, {
        get: (_, method) => method === 'then' ? undefined : (...args) => {
          if (method === 'init') return init(this.id);
          if (method === 'waitReady') return Promise.resolve(true);
          const done = this.tail.then(() => answer(this, method, args));
          this.tail = Promise.allSettled([done]);
          return done;
        },
      });
    }
    terminate() { this.dead = true; }
  };
  return workers;
}

/** How `promise` ended; 'pending' when it has not within a second. */
const outcome = (promise) => Promise.race([
  promise.then((value) => ({ value }), (error) => ({ error: error.message, kind: error.kind })),
  new Promise((resolve) => setTimeout(resolve, 1000, 'pending')),
]);

test.describe('webKirchhoff', () => {
  test('ENGINE-1: a failed load reaches whoever waits for the engine, and asking again loads it', async ({}, testInfo) => {
    const workers = fakeWorkers((id) => id === 0 ? Promise.reject(new Error('answered 404')) : Promise.resolve(true));
    const runtime = await kirchhoff(testInfo);
    const waiting = runtime.waitForKirchhoff();
    expect((await outcome(runtime.initKirchhoffWorker('/wasm/libKirchhoff.js'))).error).toContain('answered 404');
    expect((await outcome(waiting)).error).toContain('could not be loaded (answered 404)');
    expect(workers[0].dead).toBe(true);
    const engine = await runtime.waitForKirchhoff();
    expect(await engine.design_tas(0)).toBe('design_tas by 1');
    expect(workers).toHaveLength(2);
  });

  test('ENGINE-2: a load that never ends is given up, and two requests make one worker', async ({}, testInfo) => {
    const workers = fakeWorkers(() => new Promise(() => {}));
    const runtime = await kirchhoff(testInfo);
    const loads = [runtime.initKirchhoffWorker('/k.js'), runtime.initKirchhoffWorker('/k.js')].map(outcome);
    expect(workers).toHaveLength(1);
    for (const load of loads) expect((await load).error).toContain('did not finish loading');
  });

  test('ENGINE-3: any stuck call is ended, with the calls behind it, and the time starts when a call runs', async ({}, testInfo) => {
    const workers = fakeWorkers();
    const runtime = await kirchhoff(testInfo);
    const engine = await runtime.initKirchhoffWorker('/k.js');
    // 400 ms of calls under a 300 ms limit: none of them is stuck.
    expect(await Promise.all([engine.design_tas(200), engine.design_tas(200)])).toEqual(['design_tas by 0', 'design_tas by 0']);
    const [stuck, behind] = await Promise.all([engine.component_waveforms('hang'), engine.design_tas(0)].map(outcome));
    expect(stuck.kind).toBe('timeout');
    expect(behind.kind).toBe('restarted');
    expect((await outcome(engine.design_tas(0))).kind).toBe('restarted');
    expect(await (await runtime.waitForKirchhoff()).design_tas(0)).toBe('design_tas by 1');
    expect(workers.map((worker) => worker.dead)).toEqual([true, false]);
  });

  test('ENGINE-4: a crashed engine is replaced, one that refused is not', async ({}, testInfo) => {
    const workers = fakeWorkers();
    const runtime = await kirchhoff(testInfo);
    const engine = await runtime.initKirchhoffWorker('/k.js');
    expect((await outcome(engine.design_tas('refuse'))).error).toBe('the engine refused');
    expect(workers).toHaveLength(1);
    expect((await outcome(engine.design_tas('trap'))).error).toBe('memory access out of bounds');
    expect(await (await runtime.waitForKirchhoff()).design_tas(0)).toBe('design_tas by 1');
  });
});

test('ENGINE-5: a crash in MVB++ ends the calls that were waiting on that worker', async ({}, testInfo) => {
  const workers = fakeWorkers();
  const runtime = await load(testInfo, 'mvbRuntime.js', [["await import('./mvbWorker.js?worker')", '{ default: globalThis.Worker }']]);
  await runtime.initMvbWorker();
  const [crashed, waiting] = await Promise.all([runtime.buildCoreSTL('trap'), runtime.buildMagneticSTEP(0)].map(outcome));
  expect(crashed.error).toBe('memory access out of bounds');
  expect(waiting.kind).toBe('restarted');
  expect(await runtime.buildCoreSTL(0)).toBe('buildCoreSTL by 1');
  const shutDown = outcome(runtime.buildCoreSTL(200));
  await new Promise((resolve) => setTimeout(resolve, 50));
  runtime.terminateWorker();
  expect((await shutDown).kind).toBe('restarted');
  expect(workers).toHaveLength(2);
});

test('ENGINE-6: webMKF is replaced after a crash, with its data loaded again, and not after a refusal', async ({}, testInfo) => {
  const workers = fakeWorkers();
  const runtime = await load(testInfo, 'mkfRuntime.js', []);
  const restored = [];
  runtime.setEngineRestoreHandler(async (mkf) => { restored.push(await mkf.load_data(0)); });
  const engine = await runtime.initWorker('/wasm/libMKF.wasm.js');
  expect((await outcome(engine.simulate('refuse'))).error).toBe('the engine refused');
  expect(workers).toHaveLength(1);
  const [crashed, waiting] = await Promise.all([engine.simulate('trap'), engine.simulate(0)].map(outcome));
  expect(crashed.error).toBe('memory access out of bounds');
  expect(waiting.kind).toBe('restarted');
  expect(await (await runtime.waitForMkf()).simulate(0)).toBe('simulate by 1');
  expect(restored).toEqual(['load_data by 1']);
});

test('ENGINE-7: the workers tell a crash from a refusal, and a failed download from a script', async () => {
  const { engineError, fetchEngineScript } = await import(new URL('engineTrap.js', SHARED).href);
  const { isEngineTrap } = await import(new URL('engineCalls.js', SHARED).href);
  expect(isEngineTrap(engineError(new WebAssembly.RuntimeError('unreachable'), 'x'))).toBe(true);
  expect(isEngineTrap(engineError(new RangeError('Maximum call stack size exceeded'), 'x'))).toBe(true);
  expect(isEngineTrap(engineError(new Error('unreachable code path in the design'), 'x'))).toBe(false);
  expect(engineError(12345, 'decoded').message).toBe('decoded');
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('<html>Not found</html>', { status: 404 });
    await expect(fetchEngineScript('/wasm/libKirchhoff.js')).rejects.toThrow('/wasm/libKirchhoff.js answered 404');
  } finally {
    globalThis.fetch = real;
  }
});
