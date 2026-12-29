import { defineStore } from 'pinia'
import api from '../services/accountApi'
import { reportNotice } from 'WebSharedComponents/assets/js/notices.js'

// The shipped engine (MKF 0585475c + the LibraryContext fix 10bb2a3c,
// WebLibMKF 31f268c) carries working calculate_advised_*_with_context
// twins — 'only my inventory' is live. Verified natively (adviser-level
// ctx regression test) and in-browser before this flip.
export const ENGINE_HAS_CONTEXT_ADVISERS = true;

// Why a part of the inventory is not in the engine (state.problems).
export const InventoryProblem = Object.freeze({
    RefusedByEngine: 'refusedByEngine',     // a private record the engine cannot read
    NotInCatalogue: 'notInCatalogue',       // a catalogue reference whose name the engine does not know
    NoLookup: 'noLookup',                   // a reference to a kind of part the engine cannot look up by name
});

// The catalogue parts the engine can look up by name, so that a reference to one can be used.
const CATALOGUE_LOOKUPS = Object.freeze({
    coreMaterials: (mkf, name) => mkf.get_material_data(name),
    coreShapes: (mkf, name) => mkf.get_shape_data(name),
    wires: (mkf, name) => mkf.get_wire_data_by_name(name),
});
export const REFERENCEABLE_PART_TYPES = Object.freeze(['coreShape', 'coreMaterial', 'wire']);

// The engine's load_* calls do not throw: they answer how many parts the catalogue holds, or size_t(-1) when refused.
const LOAD_REFUSED = 0xFFFFFFFF;

async function loadLines(load, records) {
    const count = await load(records.map((record) => JSON.stringify(record)).join('\n'));
    if (count === LOAD_REFUSED || count === -1) {
        throw new Error('the engine cannot read this part');
    }
}

const ENGINE_LOADERS = Object.freeze({
    coreMaterials: (mkf, records) => loadLines((lines) => mkf.load_core_materials(lines), records),
    coreShapes: (mkf, records) => loadLines((lines) => mkf.load_core_shapes(lines), records),
    wires: (mkf, records) => loadLines((lines) => mkf.load_wires(lines), records),
});

/** Loads `records` and returns those the engine took: all at once, and one by one when it refuses some of them. */
async function loadRecords(records, load, refused) {
    if (records.length === 0) return [];
    try {
        await load(records);
        return records;
    } catch (_) {
        const taken = [];
        for (const record of records) {
            try {
                await load([record]);
                taken.push(record);
            } catch (error) {
                refused(record, error);
            }
        }
        return taken;
    }
}

// Account inventory (Phase 2): the user's approved-parts list, fetched from
// the backend and fed to the WASM engine. Two integration modes, selected by
// `scope` (persisted):
//   'public' — advisers see only the public catalog (today's behavior)
//   'merge'  — private parts are upserted into the engine databases on every
//              engine init (exactly like customParts.reinject), so they appear
//              in all selectors AND the adviser search space
//   'only'   — advisers run against the inventory alone via the engine's
//              LibraryContext (library_context_load + *_with_context calls)
// The parts themselves are NOT persisted — the server is the source of truth.
export const useInventoryStore = defineStore("inventory", {
    state: () => {
        return {
            scope: 'public',
            // /inventory/context.json payload: {context: {wires: [...], ...}, catalogRefs: {...}}
            context: null,
            catalogRefs: null,
            fetchedAt: null,
            // Why the inventory is not in the engine at all, or null.
            lastError: null,
            // The parts of it that are not: [{ kind: InventoryProblem, partType, name, message }].
            problems: [],
            // True only after library_context_load succeeded in the RUNNING
            // engine. The 'only'-scope adviser routes refuse to run without it
            // (an unloaded context would silently behave like the full catalog).
            engineContextLoaded: false,
        };
    },
    getters: {
        hasParts: (state) => {
            if (state.context == null && state.catalogRefs == null) {
                return false;
            }
            const counts = [
                ...Object.values(state.context || {}).map((records) => records.length),
                ...Object.values(state.catalogRefs || {}).map((names) => names.length),
            ];
            return counts.some((n) => n > 0);
        },
        // Names of all private parts, for the telemetry privacy filter.
        privatePartNames: (state) => {
            const names = [];
            for (const records of Object.values(state.context || {})) {
                for (const record of records) {
                    if (record?.name) {
                        names.push(String(record.name));
                    }
                }
            }
            return names;
        },
    },
    actions: {
        async fetchContext() {
            const { data } = await api.get('/inventory/context.json');
            this.context = data.context;
            this.catalogRefs = data.catalogRefs;
            this.fetchedAt = new Date().toISOString();
            this.lastError = null;
            return data;
        },
        // A part that stays out of the engine: listed in My inventory and in the Engine log.
        addProblem(kind, partType, name, message) {
            if (this.problems.some((problem) => problem.kind === kind && problem.partType === partType && problem.name === name)) {
                return;
            }
            this.problems.push({ kind, partType, name, message });
            reportNotice('WARNING', 'My inventory', `${name}: ${message}`);
        },
        refusedBy(partType) {
            return (record, error) => this.addProblem(InventoryProblem.RefusedByEngine, partType, String(record?.name ?? 'a part without a name'), error?.message ?? String(error));
        },
        // Merge-inject private parts into the running engine databases, the
        // customParts.reinject pattern. Safe to call on every engine init. A
        // record the engine refuses stays out and is reported; the others go in.
        async injectMerge(mkf) {
            if (this.context == null) {
                return;
            }
            for (const [partType, load] of Object.entries(ENGINE_LOADERS)) {
                await loadRecords(this.context[partType] || [], (records) => load(mkf, records), this.refusedBy(partType));
            }
            // Cores/bobbins intentionally not merge-injected (same policy as
            // customParts): a core is usable by assembling shape+material, and
            // bobbins are generated from the core. In 'only' scope they DO
            // participate via the LibraryContext below.
        },
        // Build and load the engine LibraryContext for 'only' scope. Catalog
        // references are resolved to full records through the engine's
        // by-name getters; those that cannot be are reported.
        async loadEngineContext(mkf) {
            if (this.context == null) {
                throw new Error("inventory.loadEngineContext: no inventory fetched");
            }
            const payload = {};
            for (const [key, records] of Object.entries(this.context)) {
                payload[key] = [...records];
            }
            for (const [key, names] of Object.entries(this.catalogRefs || {})) {
                for (const name of names) {
                    const lookUp = CATALOGUE_LOOKUPS[key];
                    if (lookUp == null) {
                        this.addProblem(InventoryProblem.NoLookup, key, name, 'catalogue parts of this kind cannot be used by name yet: import the part itself');
                        continue;
                    }
                    const result = await lookUp(mkf, name);
                    if (typeof result === 'string' && result.startsWith('Exception')) {
                        this.addProblem(InventoryProblem.NotInCatalogue, key, name, 'the catalogue has no part with this name');
                        continue;
                    }
                    payload[key] = payload[key] || [];
                    payload[key].push(typeof result === 'string' ? JSON.parse(result) : result);
                }
            }
            await mkf.library_context_clear();
            const usable = {};
            for (const [key, records] of Object.entries(payload)) {
                const taken = await loadRecords(records, (some) => mkf.library_context_load(JSON.stringify({ [key]: some }), 'replace'), this.refusedBy(key));
                if (taken.length > 0) {
                    usable[key] = taken;
                }
            }
            // An engine without a context searches the public catalogue, so nothing usable is a failure (ABT #3850).
            if (Object.keys(usable).length === 0) {
                await mkf.library_context_clear();
                throw new Error('it holds no part the advisers can use');
            }
            await mkf.library_context_load(JSON.stringify(usable), 'replace');
        },
        // One entry point for the app: bring the engine in line with the
        // current scope. Called after engine init and on scope changes.
        async applyScope(mkf) {
            if (this.scope === 'only' && !ENGINE_HAS_CONTEXT_ADVISERS) {
                throw new Error("The 'only my inventory' scope needs the next engine update — " +
                    "the shipped engine lacks the context-adviser exports (see inventory.js gate)");
            }
            if (this.scope === 'public') {
                return;
            }
            this.problems = [];
            try {
                if (this.context == null) {
                    await this.fetchContext();
                }
                // 'only' also merge-injects so selectors can show the parts;
                // the restriction itself is enforced per adviser call.
                await this.injectMerge(mkf);
                if (this.scope === 'only') {
                    await this.loadEngineContext(mkf);
                    this.engineContextLoaded = true;
                }
                this.lastError = null;
            } catch (error) {
                this.engineContextLoaded = false;
                this.lastError = error?.message ?? String(error);
                reportNotice('ERROR', 'My inventory', `Your inventory is not in the engine: ${this.lastError}`);
                throw error;
            }
        },
        reset() {
            this.scope = 'public';
            this.context = null;
            this.catalogRefs = null;
            this.fetchedAt = null;
            this.lastError = null;
            this.problems = [];
            this.engineContextLoaded = false;
        },
    },
    persist: {
        pick: ['scope'],
    },
})
