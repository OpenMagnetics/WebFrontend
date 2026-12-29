/**
 * MKF engine-worker watchdog (WebSharedComponents/assets/js/mkfRuntime.js), run in node
 * against a scripted fake worker — no browser, no engine.
 *
 * A user importing a dense LTspice export was told "MKF call 'resolve_dimension_with_tolerance'
 * did not return within 120s". That call takes a millisecond. The worker runs one call at a
 * time, the watchdog's clock started when a call was POSTED, and the import in front of it was
 * the one taking minutes; when its own timer fired and the worker was replaced, the calls still
 * waiting on the dead worker each fired later and replaced the NEW worker too. The replacement
 * also came up with no catalogues and default settings.
 *
 * The runtime source is loaded with these substitutions, all asserted so a refactor that moves
 * them fails here instead of silently testing something else: the 120 s watchdog becomes 300 ms,
 * the 600 s adviser budget becomes 1500 ms, comlink becomes a stub that hands back the fake
 * worker's API, and the imports of engineErrorEnvelope.js and engineCalls.js name the real files.
 *
 * The Magnetic Adviser F1 runs of DAB, PSFB, flyback, push-pull and single-switch forward came
 * back with zero magnetics because a legitimate adviser search (110-160 s on a fast desktop) ran
 * into the 120 s stuck-detector, which killed it and restarted the engine.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect } from '@playwright/test';

const RUNTIME = new URL('../WebSharedComponents/assets/js/mkfRuntime.js', import.meta.url).pathname;

function substitute(source, from, to) {
    if (!source.includes(from)) {
        throw new Error(`mkfRuntime.js no longer contains ${JSON.stringify(from)}; update this test`);
    }
    return source.replace(from, to);
}

// A worker the way the real one behaves: one call at a time, and a terminated worker never
// answers again. 'hang' never returns; 'take' returns after args[0] ms.
function installFakeWorker(workers) {
    globalThis.Worker = class {
        constructor() {
            const worker = this;
            this.dead = false;
            this.id = workers.length;
            this.settings = null;
            this.loaded = false;
            this.tail = Promise.resolve();
            workers.push(this);
            this.api = {
                init: async () => true,
                waitReady: async () => true,
                callMethod: (name, ...args) => (worker.tail = worker.tail.then(() => new Promise((resolve, reject) => {
                    const answer = (value) => { if (!worker.dead) resolve(value); };
                    if (name === 'hang') return;
                    if (name === 'take') { setTimeout(() => answer(`took ${args[0]} ms`), args[0]); return; }
                    if (name === 'set_settings') { worker.settings = args[0]; answer(undefined); return; }
                    // As the engine: its current settings as JSON (mkfRuntime reads them at start-up to apply
                    // the web's own, ABT #2301).
                    if (name === 'get_settings') { answer(worker.settings ?? '{}'); return; }
                    if (name === 'load_data') { worker.loaded = true; answer(true); return; }
                    if (name === 'get_state') { answer({ worker: worker.id, settings: worker.settings, loaded: worker.loaded }); return; }
                    if (name === 'fail') { reject(new Error('restore failed on purpose')); return; }
                    // Adviser searches: args[0] is how long this one takes, Infinity = never returns.
                    if (name.startsWith('calculate_advised')) {
                        if (args[0] !== Infinity) setTimeout(() => answer(`${name} answered after ${args[0]} ms`), args[0]);
                        return;
                    }
                    answer(`${name} answered`);
                }))),
            };
        }
        terminate() { this.dead = true; }
    };
}

async function loadRuntime(testInfo) {
    let source = fs.readFileSync(RUNTIME, 'utf8');
    source = substitute(source, 'const MKF_CALL_WATCHDOG_MS = 120_000;', 'const MKF_CALL_WATCHDOG_MS = 300;');
    source = substitute(source, 'const MKF_ADVISER_WATCHDOG_MS = 600_000;', 'const MKF_ADVISER_WATCHDOG_MS = 1500;');
    source = substitute(source, "import * as Comlink from 'comlink';", 'const Comlink = { wrap: (worker) => worker.api };');
    // The copy runs from the test's output folder, so its import of a neighbour names the real file.
    source = substitute(source, "from './engineErrorEnvelope.js'", `from '${new URL('engineErrorEnvelope.js', pathToFileURL(RUNTIME)).href}'`);
    source = substitute(source, "from './engineCalls.js'", `from '${new URL('engineCalls.js', pathToFileURL(RUNTIME)).href}'`);
    const file = testInfo.outputPath('mkfRuntime.under-test.mjs');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source);
    return import(pathToFileURL(file).href);
}

const settle = (promise) => promise.then((value) => ({ ok: true, value }), (error) => ({ ok: false, message: error.message }));

test.describe('MKF worker watchdog', () => {
    test('times what a call runs, blames the stuck call, and restores the replacement', async ({}, testInfo) => {
        const workers = [];
        installFakeWorker(workers);
        const runtime = await loadRuntime(testInfo);
        runtime.setEngineRestoreHandler(async (mkf) => { await mkf.load_data(); });

        const mkf = await runtime.initWorker('/wasm/libMKF.wasm.js');
        await mkf.set_settings('{"coilUseRealWindingGeometry":true}');

        // Two 200 ms calls and a fast one: 400 ms of queue under a 300 ms watchdog. Each runs in
        // under 300 ms, so none of them is stuck.
        const queued = await Promise.all([mkf.take(200), mkf.take(200), mkf.fast()].map(settle));
        expect(queued.map((r) => r.ok)).toEqual([true, true, true]);
        expect(workers).toHaveLength(1);

        // The reported case: a call that never returns, and a 1 ms call queued behind it.
        const stuck = settle(mkf.hang());
        const behind = settle(mkf.resolve_dimension_with_tolerance('{"nominal":1e-4}'));
        const [stuckOutcome, behindOutcome] = await Promise.all([stuck, behind]);
        expect(stuckOutcome.message).toContain("MKF call 'hang' did not return within");
        expect(behindOutcome.ok).toBe(false);
        expect(behindOutcome.message).toContain("'resolve_dimension_with_tolerance' was cancelled");
        expect(behindOutcome.message).toContain("because 'hang' did not return");
        expect(behindOutcome.message).not.toContain("'resolve_dimension_with_tolerance' did not return");

        // The replacement has the last settings and the app's data before anyone can reach it.
        const fresh = await runtime.waitForMkf();
        // (with the web's own settings on top: strict thermal geometry off, ABT #2301)
        expect(await fresh.get_state()).toEqual({ worker: 1, settings: '{"coilUseRealWindingGeometry":true,"thermalNetworkStrictGeometry":false}', loaded: true });

        // Nothing left over from the dead worker replaces the new one later...
        await new Promise((resolve) => setTimeout(resolve, 700));
        expect(workers).toHaveLength(2);
        expect(workers[1].dead).toBe(false);
        // ...and a call through the dead worker's proxy is refused, not posted into the void.
        const stale = await settle(mkf.fast());
        expect(stale.message).toContain('has since been restarted');

        // A restart that cannot restore the engine rejects waitForMkf instead of hanging it.
        runtime.setEngineRestoreHandler(async (m) => { await m.fail(); });
        const secondStuck = await settle(fresh.hang());
        expect(secondStuck.message).toContain("MKF call 'hang' did not return within");
        const afterFailedRestart = await settle(runtime.waitForMkf());
        expect(afterFailedRestart.ok).toBe(false);
        expect(afterFailedRestart.message).toContain('could not be restarted');
        expect(afterFailedRestart.message).toContain('restore failed on purpose');
    });

    test('an adviser search longer than the call budget completes; a stuck one is still aborted', async ({}, testInfo) => {
        const workers = [];
        installFakeWorker(workers);
        const runtime = await loadRuntime(testInfo);
        runtime.setEngineRestoreHandler(async (mkf) => { await mkf.load_data(); });
        const mkf = await runtime.initWorker('/wasm/libMKF.wasm.js');

        // 800 ms is past the 300 ms call budget (the scaled 120 s) but inside the adviser budget: the
        // search must finish and hand back its result, on the same worker.
        const search = await settle(mkf.calculate_advised_magnetics(800));
        expect(search).toEqual({ ok: true, value: 'calculate_advised_magnetics answered after 800 ms' });
        const contextSearch = await settle(mkf.calculate_advised_cores_with_context(800));
        expect(contextSearch.ok).toBe(true);
        expect(workers).toHaveLength(1);
        expect(workers[0].dead).toBe(false);

        // A search that never returns is still a stuck call: aborted loudly and the engine restarted.
        const stuckSearch = await settle(mkf.calculate_advised_coil(Infinity));
        expect(stuckSearch.ok).toBe(false);
        expect(stuckSearch.message).toContain("MKF call 'calculate_advised_coil' did not return within 2s");
        const fresh = await runtime.waitForMkf();
        expect(workers).toHaveLength(2);
        // The engine started with the web's own settings (strict thermal geometry off, ABT #2301); the replacement gets them too.
        expect(await fresh.get_state()).toEqual({ worker: 1, settings: '{"thermalNetworkStrictGeometry":false}', loaded: true });

        // Every other call keeps the short budget.
        const slowCall = await settle(fresh.take(800));
        expect(slowCall.ok).toBe(false);
        expect(slowCall.message).toContain("MKF call 'take' did not return within 0s");
    });

    test('an aborted call says why, in words a page can show the user', async ({}, testInfo) => {
        const workers = [];
        installFakeWorker(workers);
        const runtime = await loadRuntime(testInfo);
        runtime.setEngineRestoreHandler(async (mkf) => { await mkf.load_data(); });
        const mkf = await runtime.initWorker('/wasm/libMKF.wasm.js');
        const rejection = (promise) => promise.then(
            (value) => { throw new Error(`expected a rejection, got ${JSON.stringify(value)}`); },
            (error) => error);

        // A stuck search, and a call queued behind it that dies with the worker.
        const [stuck, behind] = await Promise.all([
            rejection(mkf.calculate_advised_magnetics(Infinity)),
            rejection(mkf.calculate_advised_cores(10)),
        ]);
        expect(stuck).toBeInstanceOf(runtime.MkfCallAbortedError);
        expect(stuck).toMatchObject({ kind: 'watchdog', methodName: 'calculate_advised_magnetics', budgetMs: 1500 });
        expect(runtime.engineAbortMessage(stuck, 'The adviser')).toBe(
            'The adviser was stopped after 2 s without finishing \u2014 try narrower requirements or run it again.');
        expect(behind).toBeInstanceOf(runtime.MkfCallAbortedError);
        expect(behind).toMatchObject({ kind: 'restarted', methodName: 'calculate_advised_cores' });
        expect(runtime.engineAbortMessage(behind, 'The adviser')).toBe(
            'The adviser was stopped because the engine had to be restarted \u2014 run it again.');

        // A call through the dead worker's proxy is an abort too.
        const stale = await rejection(mkf.fast());
        expect(runtime.engineAbortMessage(stale, 'The adviser')).toContain('engine had to be restarted');

        // An engine exception is not an abort: the page reports it with its own message.
        expect(runtime.engineAbortMessage(new Error('Exception: no cores fit'), 'The adviser')).toBeNull();
    });
});
