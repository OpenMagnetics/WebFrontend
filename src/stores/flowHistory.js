import { defineStore } from 'pinia'
import { ref, computed } from 'vue'

/**
 * One history for the design flow (design-flow plan 1, P6; Claudio's ask, decided by Alf on 2026-12-01):
 * every step is either a screen visited or a change to the design, in one list. Undo walks it back: from
 * Verify it returns to Build, once more and it reverts the last change. Redo walks it forward; clicking a
 * step goes straight to it. Screens can be kept ("Keep this screen").
 *
 * The design states themselves stay in the builder's history store (the one the classic Undo uses): an
 * edit step holds the index of its state there, so both undo the same way and nothing is stored twice.
 * This store only keeps the order of steps and their labels.
 */
export const StepKind = Object.freeze({
    Screen: 'screen',
    Edit: 'edit',
});

const MAX_STEPS = 200;
const KEPT_KEY = 'om.keptScreens';

function readKept() {
    const stored = localStorage.getItem(KEPT_KEY);
    if (stored == null) return [];
    const kept = JSON.parse(stored);
    if (!Array.isArray(kept) || kept.some((k) => typeof k?.path !== 'string' || typeof k?.label !== 'string')) {
        throw new Error(`The kept screens stored under ${KEPT_KEY} are not a list of { path, label }`);
    }
    return kept;
}

export const useFlowHistoryStore = defineStore('flowHistory', () => {
    // [{ kind: 'screen', path, label } | { kind: 'edit', masPointer, label }]
    const steps = ref([]);
    const position = ref(-1);
    // The builder history's pointer before the first edit step: the design state at the start of this list.
    const basePointer = ref(null);
    const kept = ref(readKept());
    // What the last Undo / Redo did, shown for a few seconds (in the store: the header is mounted again on
    // every screen, and a move often changes the screen).
    const notice = ref(null);
    let noticeTimer = null;

    function say(text, durationMs) {
        notice.value = text;
        if (noticeTimer) clearTimeout(noticeTimer);
        noticeTimer = setTimeout(() => { notice.value = null; }, durationMs);
    }

    function truncateFuture() {
        if (position.value < steps.value.length - 1) steps.value = steps.value.slice(0, position.value + 1);
    }

    function push(step) {
        truncateFuture();
        const next = [...steps.value, step];
        const dropped = Math.max(0, next.length - MAX_STEPS);
        steps.value = next.slice(dropped);
        position.value = steps.value.length - 1;
    }

    /** The screen the user is on, at the current position: the last screen step at or before it. */
    function screenAt(index) {
        for (let i = index; i >= 0; i--) if (steps.value[i].kind === StepKind.Screen) return steps.value[i];
        return null;
    }

    /** The builder history pointer of the design at a position. */
    function masPointerAt(index) {
        for (let i = index; i >= 0; i--) if (steps.value[i].kind === StepKind.Edit) return steps.value[i].masPointer;
        return basePointer.value;
    }

    function screenVisited(path, label) {
        const current = screenAt(position.value);
        if (current != null && current.path === path) return;
        push({ kind: StepKind.Screen, path, label });
    }

    /**
     * The builder history recorded a design state at `masPointer`. `replaced`: it replaced its head entry (one
     * gesture), so the last edit step is that same change and only its label moves on.
     */
    function designEdited(masPointer, previousPointer, label, replaced) {
        if (basePointer.value == null) basePointer.value = previousPointer;
        const last = steps.value[position.value];
        if (replaced && last?.kind === StepKind.Edit && last.masPointer === masPointer) {
            steps.value = steps.value.map((step, i) => (i === position.value ? { ...step, label } : step));
            return;
        }
        push({ kind: StepKind.Edit, masPointer, label });
    }

    /** A new design was opened: its history starts here. */
    function reset() {
        steps.value = [];
        position.value = -1;
        basePointer.value = null;
    }

    function moveTo(index) {
        if (!Number.isInteger(index) || index < 0 || index >= steps.value.length) {
            throw new Error(`There is no step ${index} in the history (it has ${steps.value.length})`);
        }
        position.value = index;
    }

    function keepScreen(path, label) {
        if (kept.value.some((k) => k.path === path)) return;
        kept.value = [...kept.value, { path, label }];
        localStorage.setItem(KEPT_KEY, JSON.stringify(kept.value));
    }

    function dropKept(path) {
        kept.value = kept.value.filter((k) => k.path !== path);
        localStorage.setItem(KEPT_KEY, JSON.stringify(kept.value));
    }

    const canUndo = computed(() => position.value > 0);
    const canRedo = computed(() => position.value < steps.value.length - 1);

    return {
        steps, position, basePointer, kept, canUndo, canRedo, notice, say,
        screenAt, masPointerAt, screenVisited, designEdited, reset, moveTo, keepScreen, dropKept,
    };
});
