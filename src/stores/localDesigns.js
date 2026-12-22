import { defineStore } from 'pinia'
import { ref } from 'vue'

/**
 * The designs kept in this browser for the design flow's Continue menu (design-flow plan 1, P15): every design
 * the user works on in the flow is saved here as it changes, the last one first, so "Continue" can open any of
 * them, not only the one design the browser holds today. Without an account they stay in this browser.
 *
 * Kept under its own localStorage key, apart from the persisted app stores. Simulation outputs are not kept (a
 * design opened again is simulated again). When the browser's storage is full, the oldest designs are dropped
 * to make room; if even the open design alone does not fit, saving stops and `saveError` says so.
 */
const STORAGE_KEY = 'om.localDesigns';
const MAX_DESIGNS = 12;

function read() {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored == null) return { designs: [], currentId: null };
    const parsed = JSON.parse(stored);
    if (!Array.isArray(parsed?.designs) || parsed.designs.some((d) => typeof d?.id !== 'string' || d?.mas == null)) {
        throw new Error(`The designs kept under ${STORAGE_KEY} are not a list of { id, mas, ... }`);
    }
    return { designs: parsed.designs, currentId: parsed.currentId ?? null };
}

const isQuotaError = (error) => error instanceof DOMException && (error.name === 'QuotaExceededError' || error.code === 22);

export const useLocalDesignsStore = defineStore('localDesigns', () => {
    const initial = read();
    const designs = ref(initial.designs);
    // The design open now; null until it is first saved (a new design gets its id then).
    const currentId = ref(initial.currentId);
    const saveError = ref(null);
    // Where a design reopened from Continue goes once the engine loader hands it over (a route location), or null.
    const pendingStage = ref(null);

    // Saves the edits the autosave still holds (set by localAutosave.js). Called before another design becomes
    // the open one, or those edits would be lost (ABT #3857).
    let savePending = () => {};
    function onLeavingDesign(save) {
        savePending = save;
    }

    function write(list, id) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ designs: list, currentId: id }));
    }

    /** The open design is a new one: the next save starts a new entry, and the previous one stays as it was. */
    function startNew() {
        savePending();
        currentId.value = null;
        designs.value = read().designs;
        write(designs.value, null);
    }

    /** Saves the open design: `entry` is { name, stage, mas } (outputs are dropped here). */
    function saveCurrent(entry) {
        if (typeof entry?.name !== 'string' || typeof entry?.stage !== 'string' || entry?.mas == null) {
            throw new Error('A design to keep needs its name, its stage and its MAS');
        }
        const id = currentId.value ?? `design-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const { outputs, ...mas } = entry.mas;
        const saved = { id, name: entry.name, stage: entry.stage, savedAt: Date.now(), mas };
        // From storage, not from this tab's list: another tab may have kept designs since (ABT #3857).
        let list = [saved, ...read().designs.filter((d) => d.id !== id)].slice(0, MAX_DESIGNS);
        while (true) {
            try {
                write(list, id);
                break;
            } catch (error) {
                if (!isQuotaError(error)) throw error;
                if (list.length <= 1) {
                    saveError.value = 'This browser has no room left to keep the open design: it is not saved for Continue. Save it to your account or download its MAS file.';
                    return;
                }
                list = list.slice(0, -1);
            }
        }
        designs.value = list;
        currentId.value = id;
        saveError.value = null;
    }

    /** A kept design. */
    function find(id) {
        const design = designs.value.find((d) => d.id === id);
        if (design == null) throw new Error(`No design '${id}' is kept in this browser`);
        return design;
    }

    /** Makes a kept design the open one: the next save goes to its entry. */
    function open(id) {
        find(id);
        savePending();
        currentId.value = id;
        designs.value = read().designs;
        write(designs.value, id);
    }

    function forget(id) {
        designs.value = read().designs.filter((d) => d.id !== id);
        if (currentId.value === id) currentId.value = null;
        write(designs.value, currentId.value);
    }

    return { designs, currentId, saveError, pendingStage, onLeavingDesign, startNew, saveCurrent, find, open, forget };
});
