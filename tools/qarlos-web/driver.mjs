#!/usr/bin/env node
/**
 * Qarlos Web driver: one headless Chromium, driven over stdin/stdout, one JSON object per line.
 *
 * WHY A LONG-LIVED PROCESS AND NOT ONE SCRIPT PER STEP. The app compiles a 35 MB WASM engine in a
 * worker on first use (30-90 s cold). A process per step would pay that on every click and lose
 * the Pinia state a designer builds up across screens, which is exactly what we are testing.
 *
 * WHY NOT `claude -p` + the Playwright MCP. Three reasons, in order of weight:
 *   1. Headless is not guaranteed there: the MCP entry in ~/.claude.json is configured for a
 *      headed browser on DISPLAY=:0 (it is used for vendor scraping). Here headless is set in code.
 *   2. Reproducibility: every action this driver executes is a plain JSON command, written to the
 *      run's tape. A finding is replayed by re-sending the tape, with no model in the loop.
 *   3. Cost: an MCP-driven run spends a model turn and an accessibility snapshot on every click.
 *      Here the model is called to JUDGE a finished scenario (and, in explore mode, to plan a few
 *      steps), never to click.
 *
 * Targets: {cy} exact data-cy | {field} the input inside a data-cy wrapper | {cyEnds} | {css} |
 *   {label} | {placeholder} | {text, role?, exact?} | {ref} (from the last observe); optional
 *   `within` (card text) and `nth`.
 *
 * Protocol: each stdin line is {"id": n, "cmd": "<name>", ...args}; each reply is
 * {"id": n, "ok": bool, ...} on stdout. Logs go to stderr. Commands:
 *   start {baseUrl, runDir, viewport?}       launch the browser
 *   goto {path}                              navigate (relative to baseUrl only: never a remote URL)
 *   click {target}                           target = {cy}|{text, role?, exact?}|{css}|{label}|{ref}
 *   fill {target, value, commit?}            triple-click, fill, Tab (commit=false skips the Tab)
 *   select {target, value|label}             <select> by value or by visible label
 *   press {key}                              keyboard
 *   reload | back | forward
 *   openWizard {cy}                          header Wizards menu -> link, waits for the wizard
 *   resetState {}                            clear local/session storage, back to "/" (a new visitor)
 *   clickDownload {target, timeoutMs?}       click, wait until the browser saved a download
 *   upload {file|"@lastDownload", cy?}       a file from this run's directory into a file input
 *   settle {timeoutMs?}                      wait until no spinner is visible (reports if still busy)
 *   observe {maxText?, maxElements?}         visible text + interactive elements (with refs)
 *   shot {name}                              jpeg screenshot of the viewport
 *   mas {}                                   read-only summary of the Pinia 'mas' store
 *   events {}                                console errors / page errors / failed requests since last call
 *   stop                                     close the browser and exit
 *
 * A failed command replies {"ok": false, "kind": <ErrorKind>, "error": <text>}. Callers decide on
 * `kind` (a fixed enum, below), never on the wording of `error`, which is for people.
 *
 * The driver NEVER evaluates arbitrary code sent to it: `mas` and `observe` are fixed probes.
 * It refuses navigation outside baseUrl's origin, so a mis-planned explore step cannot reach
 * production or anything else on the network.
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { isKnownNoise } from '../../tests/utils/console.js';

let browser = null;
let context = null;
let page = null;
let baseUrl = '';
let runDir = '';
let events = { console: [], pageErrors: [], failedRequests: [], noise: 0 };
let shotIndex = 0;
let lastDownloadPath = null;
let downloadCount = 0;   // completed saves this session; clickDownload waits for it to grow

// Why a command failed, as a fixed enum. The Python side decides on this, never on message text:
//   no_element      the target never appeared (a stale selector OR an app that did not render it)
//   timeout         Playwright timed out waiting for the page (navigation, click, URL, state)
//   option_missing  a dropdown did not offer the requested option
//   refused         the driver refused (navigation off-origin, upload outside the run dir)
//   no_download     a click that should download did not produce a file
//   bad_command     malformed command / unknown command / bad target
//   app_error       anything else thrown while acting on the page
const ErrorKind = Object.freeze({
    NO_ELEMENT: 'no_element', TIMEOUT: 'timeout', OPTION_MISSING: 'option_missing', REFUSED: 'refused',
    NO_DOWNLOAD: 'no_download', BAD_COMMAND: 'bad_command', APP_ERROR: 'app_error',
});
class QwError extends Error {
    constructor(kind, message) { super(message); this.kind = kind; }
}
function kindOf(e) {
    if (e instanceof QwError) return e.kind;
    if (e?.name === 'TimeoutError') return ErrorKind.TIMEOUT;
    return ErrorKind.APP_ERROR;
}

const log = (...a) => process.stderr.write(`[driver] ${a.join(' ')}\n`);
const reply = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');

// Backend calls the app fires and forgets. The local stack has no Python backend (localhost:8000),
// so a real local user sees these fail too; they are analytics, not features. The Playwright suite
// mocks exactly these (tests/_coverage.js); everything else is left alone so a broken feature still
// shows up as a failed request.
const FIRE_AND_FORGET = [/\/telemetry$/, /\/stats\/script\.js$/, /\/load_external_core_materials$/];

function backendHost() {
    try {
        const env = fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../.env'), 'utf8');
        const m = env.match(/^VITE_API_ENDPOINT=(.*)$/m);
        return m ? new URL(m[1].trim()).host : null;
    } catch { return null; }
}
const BACKEND = backendHost();

function wire(p) {
    p.on('console', (msg) => {
        if (msg.type() !== 'error' && msg.type() !== 'warning') return;
        const text = msg.text().slice(0, 600);
        if (isKnownNoise(text)) { events.noise++; return; }
        if (msg.type() === 'warning' && !/exception|error|nan|infinity|undefined/i.test(text)) return;
        events.console.push({ type: msg.type(), text, url: p.url() });
    });
    p.on('pageerror', (err) => {
        const text = (err?.stack || err?.message || String(err)).slice(0, 900);
        if (isKnownNoise(text)) { events.noise++; return; }
        events.pageErrors.push({ text, url: p.url() });
    });
    p.on('requestfailed', (req) => {
        const u = req.url();
        const f = req.failure()?.errorText || 'failed';
        if (/ERR_ABORTED/.test(f)) return;            // navigation cancelled a fetch: not a failure
        const host = (() => { try { return new URL(u).host; } catch { return ''; } })();
        events.failedRequests.push({ url: u.slice(0, 300), error: f, backendOffline: host === BACKEND });
    });
    p.on('response', (res) => {
        if (res.status() < 400) return;
        const u = res.url();
        const host = (() => { try { return new URL(u).host; } catch { return ''; } })();
        events.failedRequests.push({ url: u.slice(0, 300), status: res.status(), backendOffline: host === BACKEND });
    });
}

function within(urlStr) {
    const u = new URL(urlStr, baseUrl);
    return u.origin === new URL(baseUrl).origin ? u.toString() : null;
}

// ---------------------------------------------------------------- locating
async function locate(target) {
    if (!target || typeof target !== 'object') throw new QwError(ErrorKind.BAD_COMMAND, `bad target ${JSON.stringify(target)}`);
    let loc;
    if (target.ref) loc = page.locator(`[data-qw-ref="${target.ref}"]`);
    else if (target.cy) loc = page.locator(`[data-cy="${target.cy}"]`);
    else if (target.field) loc = page.locator(`[data-cy="${target.field}"] input, input[data-cy="${target.field}"]`);
    else if (target.cyEnds) loc = page.locator(`[data-cy$="${target.cyEnds}"]`);
    else if (target.css) loc = page.locator(target.css);
    else if (target.label) loc = page.getByLabel(target.label, { exact: !!target.exact });
    else if (target.placeholder) loc = page.getByPlaceholder(target.placeholder, { exact: !!target.exact });
    else if (target.text && target.role) loc = page.getByRole(target.role, { name: target.text, exact: !!target.exact });
    else if (target.text) loc = page.getByText(target.text, { exact: !!target.exact });
    else throw new QwError(ErrorKind.BAD_COMMAND, `target has no locator key: ${JSON.stringify(target)}`);
    if (target.within) {
        // Scope to a card/section by its visible text (e.g. the wizard's "Conditions" card).
        const scope = page.locator(target.withinCss || '.compact-card, .card, section, .p-card')
            .filter({ hasText: target.within }).first();
        loc = scope.locator(loc);
    }
    // Prefer a visible match: many components render a hidden duplicate (mobile nav, dropdowns).
    // A real user waits for the page to show the control; so do we, up to 15 s (the app mounts
    // its header and lazy routes after domcontentloaded).
    let n = await loc.count();
    const t0 = Date.now();
    while (n === 0 && Date.now() - t0 < (target.waitMs ?? 15000)) {
        await page.waitForTimeout(300);
        n = await loc.count();
    }
    if (n === 0) throw new QwError(ErrorKind.NO_ELEMENT, `no element for ${JSON.stringify(target)}`);
    const idx = Number.isInteger(target.nth) ? target.nth : null;
    if (idx !== null) return loc.nth(idx);
    for (let i = 0; i < Math.min(n, 12); i++) {
        if (await loc.nth(i).isVisible()) return loc.nth(i);
    }
    return loc.first();
}

// ---------------------------------------------------------------- probes
async function busyState() {
    return page.evaluate(() => {
        const vis = (el) => !!(el && (el.offsetParent !== null || el.getClientRects().length));
        const sels = ['.fa-spin', '.spinner-border', '.p-progressspinner', '.p-progress-spinner',
            '[data-cy="magneticAdviser-loading"]', '.loading-overlay', '.engine-loading'];
        const busy = sels.flatMap((s) => Array.from(document.querySelectorAll(s))).filter(vis);
        return { busy: busy.length, onLoader: location.pathname.includes('engine_loader'),
            what: busy.slice(0, 3).map((e) => e.className?.toString().slice(0, 60)) };
    });
}

async function settle(timeoutMs = 120000) {
    const t0 = Date.now();
    // Give the click a moment to start whatever it starts: a spinner that has not appeared yet
    // would otherwise read as "done".
    await page.waitForTimeout(400);
    let last = null;
    while (Date.now() - t0 < timeoutMs) {
        try { last = await busyState(); } catch { last = { busy: 0, onLoader: false, navigating: true }; }
        if (!last.busy && !last.onLoader) {
            await page.waitForTimeout(300);
            try { last = await busyState(); } catch { /* navigating */ }
            if (!last.busy && !last.onLoader) return { settled: true, ms: Date.now() - t0 };
        }
        await page.waitForTimeout(500);
    }
    return { settled: false, ms: Date.now() - t0, stillBusy: last };
}

async function observe(maxText = 6000, maxElements = 140) {
    return page.evaluate(({ maxText, maxElements }) => {
        const vis = (el) => {
            if (!el || !(el.offsetParent !== null || el.getClientRects().length)) return false;
            const r = el.getBoundingClientRect();
            const st = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
        };
        const labelOf = (el) => {
            if (el.id) {
                const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
                if (l && l.innerText.trim()) return l.innerText.trim();
            }
            const aria = el.getAttribute('aria-label') || el.getAttribute('title');
            if (aria) return aria;
            // Wizard rows put the label text in a sibling a level or two up.
            let p = el.parentElement;
            for (let i = 0; i < 3 && p; i++, p = p.parentElement) {
                const t = (p.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean)[0];
                if (t && t.length < 60) return t;
            }
            return '';
        };
        const els = Array.from(document.querySelectorAll(
            'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="option"], [data-cy]'))
            .filter(vis);
        let n = 0;
        const out = [];
        const chrome = (el) => !!el.closest('header, footer, nav, .navbar, [data-cy^="Footer-"]');
        for (const el of els) {
            if (out.length >= maxElements) break;
            if (chrome(el) && !el.getAttribute('data-cy')?.startsWith('Header-new') &&
                !/Load MAS|Continue design|New Magnetic|Wizards|Tools/.test(el.innerText || '')) continue;
            const tag = el.tagName.toLowerCase();
            const cy = el.getAttribute('data-cy') || '';
            const interactive = ['button', 'a', 'input', 'select', 'textarea'].includes(tag) ||
                el.getAttribute('role');
            if (!interactive && !/button|input|select|link|tab/i.test(cy)) continue;
            let ref = el.getAttribute('data-qw-ref');
            if (!ref) { ref = `e${++n}_${Math.random().toString(36).slice(2, 6)}`; el.setAttribute('data-qw-ref', ref); }
            const item = { ref, tag };
            if (cy) item.cy = cy;
            const text = (el.innerText || el.value || '').trim().replace(/\s+/g, ' ').slice(0, 60);
            if (text && tag !== 'input' && tag !== 'select') item.text = text;
            if (tag === 'input' || tag === 'textarea' || tag === 'select') {
                // Wizard inputs carry their data-cy on a wrapping span: report it as `field`, the
                // locator the scenarios and the tape use ({"field": "<data-cy>"}).
                const host = el.closest('[data-cy]');
                if (!cy && host) item.field = host.getAttribute('data-cy');
                item.type = el.type;
                item.value = String(el.value ?? '').slice(0, 40);
                item.label = labelOf(el).slice(0, 60);
                if (tag === 'select') item.options = Array.from(el.options).slice(0, 25).map((o) => o.text.trim());
                if (el.type === 'radio' || el.type === 'checkbox') item.checked = el.checked;
            }
            if (el.disabled) item.disabled = true;
            // +/- spinner buttons beside every number input carry neither text nor data-cy; they
            // are reachable by the input itself, and listing 60 of them buries the real controls.
            if (tag === 'button' && !item.text && !item.cy && !el.getAttribute('aria-label') && !el.getAttribute('title')) continue;
            if (tag === 'div' && item.cy && /radio-input$/.test(item.cy)) continue;   // the <input> inside is listed
            out.push(item);
        }
        const dialogs = Array.from(document.querySelectorAll('.p-dialog, .modal.show')).filter(vis)
            .map((d) => (d.innerText || '').slice(0, 1500));
        const main = document.querySelector('main') || document.body;
        const text = (main.innerText || '').replace(/\n{3,}/g, '\n\n');
        return { url: location.pathname + location.search, title: document.title,
            text: text.slice(0, maxText), textTruncated: text.length > maxText,
            dialogs, elements: out };
    }, { maxText, maxElements });
}

async function masSummary() {
    // READ-ONLY: a structural summary of what the app holds. No physics is computed here; the
    // numbers a finding quotes must come from what the page shows or from these stored values.
    return page.evaluate(() => {
        const app = document.querySelector('#app')?.__vue_app__;
        const pinia = app?.config?.globalProperties?.$pinia;
        const store = pinia?._s?.get?.('mas');
        if (!store) return { error: 'no mas store (engine not loaded on this page?)' };
        const mas = JSON.parse(JSON.stringify(store.mas ?? store.$state?.mas ?? null));
        if (!mas) return { error: 'mas store empty' };
        const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && o[k] !== undefined).map((k) => [k, o[k]]));
        const dr = mas.inputs?.designRequirements || {};
        const ops = (mas.inputs?.operatingPoints || []).map((op) => ({
            name: op.name,
            conditions: op.conditions,
            excitations: (op.excitationsPerWinding || []).map((e) => ({
                name: e.name, frequency: e.frequency,
                current: pick(e.current?.processed || {}, ['rms', 'peak', 'peakToPeak', 'offset', 'dutyCycle', 'label']),
                voltage: pick(e.voltage?.processed || {}, ['rms', 'peak', 'peakToPeak', 'offset', 'dutyCycle', 'label']),
            })),
        }));
        const core = mas.magnetic?.core?.functionalDescription || {};
        const nameOf = (x) => (typeof x === 'string' ? x : x?.name ?? null);
        const coil = mas.magnetic?.coil?.functionalDescription || [];
        const out = {
            topology: dr.topology, application: dr.application, subApplication: dr.subApplication,
            designRequirements: pick(dr, ['magnetizingInductance', 'turnsRatios', 'leakageInductance',
                'insulation', 'maximumDimensions', 'operatingTemperature', 'isolationSides', 'name']),
            operatingPoints: ops,
            core: { shape: nameOf(core.shape), material: nameOf(core.material), type: core.type,
                numberStacks: core.numberStacks,
                gapping: (core.gapping || []).map((g) => pick(g, ['type', 'length'])) },
            coil: coil.map((w) => ({ name: w.name, numberTurns: w.numberTurns, numberParallels: w.numberParallels,
                wire: nameOf(w.wire), isolationSide: w.isolationSide })),
            outputs: (mas.outputs || []).map((o) => ({
                magnetizingInductance: o.magnetizingInductance?.magnetizingInductance?.nominal ??
                    o.magnetizingInductance?.magnetizingInductance,
                coreLosses: o.coreLosses ? pick(o.coreLosses, ['coreLosses', 'methodUsed', 'temperature']) : undefined,
                windingLosses: o.windingLosses ? pick(o.windingLosses, ['windingLosses', 'methodUsed']) : undefined,
                temperature: o.temperature ? pick(o.temperature, ['maximumTemperature', 'methodUsed']) : undefined,
                bPeak: o.coreLosses?.magneticFluxDensity?.processed?.peak,
            })),
        };
        return out;
    });
}

async function openWizard(cy) {
    // Same route the Playwright suite takes (tests/utils/nav.js openWizard): the header's
    // Wizards dropdown, the submenu group, the link. Done with DOM clicks because the menu opens
    // on hover in a real browser.
    await page.goto(new URL('/', baseUrl).toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.locator(`[data-cy="${cy}"]`).first().waitFor({ state: 'attached', timeout: 30000 });
    const clicked = await page.evaluate((c) => {
        const toggles = Array.from(document.querySelectorAll('.dropdown-toggle'));
        const wizardsToggle = toggles.find((el) => el.textContent.includes('Wizards'));
        if (wizardsToggle) {
            wizardsToggle.click();
            const menu = (wizardsToggle.closest('.dropdown') || wizardsToggle.parentElement)?.querySelector('.dropdown-menu');
            if (menu) menu.classList.add('show');
        }
        const link = document.querySelector(`[data-cy="${c}"]`);
        if (!link) return false;
        const groupLi = link.closest('.dropdown-submenu');
        if (groupLi) {
            groupLi.querySelector('.dropdown-submenu-toggle')?.click();
            groupLi.querySelector('.submenu-panel')?.classList.add('submenu-open');
        }
        link.click();
        return true;
    }, cy);
    if (!clicked) throw new QwError(ErrorKind.NO_ELEMENT, `openWizard: [data-cy="${cy}"] not in the header menu`);
    await page.waitForURL('**/wizards', { timeout: 300000 });
    await page.locator('.sim-btn.analytical').first().waitFor({ state: 'visible', timeout: 30000 });
}

async function shot(name) {
    const file = path.join(runDir, `${String(++shotIndex).padStart(3, '0')}-${name.replace(/[^a-z0-9_-]+/gi, '_').slice(0, 40)}.jpg`);
    // Viewport only, jpeg q50: the disk is nearly full and a full-page PNG of the builder is ~1 MB.
    await page.screenshot({ path: file, type: 'jpeg', quality: 50, fullPage: false, timeout: 20000 });
    return file;
}

// ---------------------------------------------------------------- commands
const COMMANDS = {
    async start(a) {
        baseUrl = a.baseUrl;
        runDir = a.runDir;
        fs.mkdirSync(runDir, { recursive: true });
        // Headless, always (Alf's rule; WebFrontend enforces the same in playwright.config.js).
        browser = await chromium.launch({ headless: true, args: ['--js-flags=--max-old-space-size=3072'] });
        context = await browser.newContext({
            viewport: a.viewport || { width: 1440, height: 900 },
            acceptDownloads: true,
            locale: a.locale || 'en-US',
        });
        // A first-time visitor would click "Accept" on the cookie banner; pre-accepting it, as the
        // Playwright suite does, keeps the banner from covering the controls in every screenshot.
        await context.addInitScript(() => { try { localStorage.setItem('om_cookie_consent', 'accepted'); } catch { /* */ } });
        for (const re of FIRE_AND_FORGET) {
            await context.route(re, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}',
                headers: { 'Access-Control-Allow-Origin': '*' } }));
        }
        page = await context.newPage();
        page.setDefaultTimeout(20000);
        wire(page);
        page.on('download', async (d) => {
            const dest = path.join(runDir, `download-${Date.now()}-${d.suggestedFilename()}`.slice(0, 200));
            try { await d.saveAs(dest); lastDownloadPath = dest; downloadCount++; events.downloads = (events.downloads || []).concat([dest]); } catch (e) { log('download save failed', e.message); }
        });
        return {};
    },
    async goto(a) {
        const url = within(a.path || '/');
        if (!url) throw new QwError(ErrorKind.REFUSED, `refusing to leave ${baseUrl}: ${a.path}`);
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        return { url: page.url() };
    },
    async click(a) {
        const loc = await locate(a.target);
        await loc.scrollIntoViewIfNeeded().catch(() => {});
        const disabled = await loc.isDisabled().catch(() => false);
        if (disabled && !a.force) return { clicked: false, disabled: true };
        await loc.click({ timeout: a.timeoutMs || 15000, force: !!a.force });
        return { clicked: true };
    },
    async fill(a) {
        const loc = await locate(a.target);
        await loc.scrollIntoViewIfNeeded().catch(() => {});
        await loc.click({ clickCount: 3 });
        await loc.fill(String(a.value));
        if (a.commit !== false) await loc.press('Tab');
        return { value: await loc.inputValue().catch(() => null) };
    },
    async select(a) {
        const loc = await locate(a.target);
        const v = a.value !== undefined ? { value: String(a.value) } : { label: String(a.label) };
        await loc.selectOption(v);
        return {};
    },
    async choose(a) {
        // PrimeVue <Select> (ElementFromList): open the overlay, click the option by its label.
        const loc = await locate(a.target);
        await loc.scrollIntoViewIfNeeded().catch(() => {});
        await loc.click();
        const opt = page.locator('.p-select-overlay [role="option"], .p-select-list [role="option"]')
            .filter({ hasText: new RegExp(`^\\s*${String(a.option).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) }).first();
        try {
            await opt.waitFor({ state: 'attached', timeout: 10000 });
        } catch {
            const avail = await page.locator('.p-select-overlay [role="option"]').allInnerTexts().catch(() => []);
            await page.keyboard.press('Escape');
            throw new QwError(ErrorKind.OPTION_MISSING, `option "${a.option}" not offered; first options: ${avail.slice(0, 15).join(' | ')}`);
        }
        await opt.scrollIntoViewIfNeeded().catch(() => {});
        await opt.click();
        return { chosen: a.option };
    },
    async upload(a) {
        // Only files from this run's directory (an exported MAS): never arbitrary paths.
        // "@lastDownload" names the file the last clickDownload saved, so a tape that exports and
        // re-loads a MAS replays without knowing the file name in advance.
        let src = a.file;
        if (src === '@lastDownload') {
            src = (events.downloads || []).slice(-1)[0] || lastDownloadPath;
            if (!src) throw new QwError(ErrorKind.NO_DOWNLOAD, 'upload @lastDownload: nothing was downloaded in this session');
        }
        if (!src) throw new QwError(ErrorKind.BAD_COMMAND, 'upload needs `file`');
        const file = path.resolve(src);
        if (!file.startsWith(path.resolve(runDir) + path.sep)) throw new QwError(ErrorKind.REFUSED, `upload outside the run dir refused: ${file}`);
        const loc = page.locator(`[data-cy="${a.cy || 'Header-Load-MAS-file-button'}"]`).first();
        await loc.setInputFiles(file);
        return { uploaded: path.basename(file) };
    },
    async lastDownload() {
        const d = (events.downloads || []).slice(-1)[0] || lastDownloadPath;
        return { file: d || null };
    },
    async clickDownload(a) {
        // The download event fires after the click returns and the save is asynchronous: wait
        // for the saved-file count to grow rather than reading lastDownload straight away (which
        // returned null in the first live test, 2026-12-08, with the file still being written).
        const before = downloadCount;
        const loc = await locate(a.target);
        await loc.scrollIntoViewIfNeeded().catch(() => {});
        await loc.click({ timeout: 15000 });
        const t0 = Date.now();
        while (downloadCount === before && Date.now() - t0 < (a.timeoutMs || 20000)) await page.waitForTimeout(250);
        if (downloadCount === before) throw new QwError(ErrorKind.NO_DOWNLOAD, `no download within ${a.timeoutMs || 20000} ms after clicking ${JSON.stringify(a.target)}`);
        const file = lastDownloadPath;
        return { file, bytes: fs.statSync(file).size };
    },
    async resetState() {
        // A fresh visitor: the persisted Pinia stores live in localStorage, so without this every
        // scenario would inherit the previous one's design (and a "leak" finding would be ours).
        // The cookie consent is re-set by the init script on the next navigation.
        await page.goto(new URL('/', baseUrl).toString(), { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
        await page.goto(new URL('/', baseUrl).toString(), { waitUntil: 'domcontentloaded', timeout: 60000 });
        events = { console: [], pageErrors: [], failedRequests: [], noise: 0 };
        return { url: page.url() };
    },
    async press(a) { await page.keyboard.press(a.key); return {}; },
    async reload() { await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 }); return { url: page.url() }; },
    async back() { await page.goBack({ waitUntil: 'domcontentloaded', timeout: 30000 }); return { url: page.url() }; },
    async forward() { await page.goForward({ waitUntil: 'domcontentloaded', timeout: 30000 }); return { url: page.url() }; },
    async waitUrl(a) {
        await page.waitForURL((u) => u.toString().includes(a.contains), { timeout: a.timeoutMs || 60000 });
        return { url: page.url() };
    },
    async waitFor(a) {
        // Wait for a target to reach a state (visible|hidden|attached|detached).
        const loc = await locate(a.target).catch(() => null);
        const l = loc || page.locator('__none__');
        if (!loc && (a.state || 'visible') !== 'hidden' && a.state !== 'detached') {
            // Not there yet: poll by re-locating until timeout.
            const t0 = Date.now();
            while (Date.now() - t0 < (a.timeoutMs || 60000)) {
                try { const x = await locate(a.target); await x.waitFor({ state: a.state || 'visible', timeout: 2000 }); return { found: true, ms: Date.now() - t0 }; } catch { await page.waitForTimeout(500); }
            }
            throw new QwError(ErrorKind.TIMEOUT, `waitFor timed out: ${JSON.stringify(a.target)}`);
        }
        await l.waitFor({ state: a.state || 'visible', timeout: a.timeoutMs || 60000 });
        return { found: true };
    },
    async openWizard(a) { await openWizard(a.cy); return { url: page.url() }; },
    async settle(a) { return settle(a.timeoutMs || 120000); },
    async observe(a) { return observe(a.maxText, a.maxElements); },
    async shot(a) { return { file: await shot(a.name || 'shot') }; },
    async mas() { return { mas: await masSummary() }; },
    async events() {
        const e = events;
        events = { console: [], pageErrors: [], failedRequests: [], noise: 0 };
        return { events: e };
    },
    async stop() {
        try { await browser?.close(); } catch { /* */ }
        return {};
    },
};

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch (e) { reply({ ok: false, kind: ErrorKind.BAD_COMMAND, error: `bad json: ${e.message}` }); return; }
    const fn = COMMANDS[msg.cmd];
    if (!fn) { reply({ id: msg.id, ok: false, kind: ErrorKind.BAD_COMMAND, error: `unknown command ${msg.cmd}` }); return; }
    try {
        const out = await fn(msg);
        reply({ id: msg.id, ok: true, ...out });
    } catch (e) {
        reply({ id: msg.id, ok: false, kind: kindOf(e), error: (e?.message || String(e)).split('\n').slice(0, 6).join('\n').slice(0, 900) });
    }
    if (msg.cmd === 'stop') process.exit(0);
});
rl.on('close', async () => { try { await browser?.close(); } catch { /* */ } process.exit(0); });
