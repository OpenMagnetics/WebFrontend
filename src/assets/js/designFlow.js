// Which design the app shows: the classic builder (today's) or the new Build bench of the design-flow
// redesign. Both are in production; the bench is reached only after the easter egg switches it on
// (Alf, 2026-12-01: "both designs in production, an easter egg button that switches between them, and
// both have to work"). The choice is kept in this browser.
import { ref } from 'vue';

export const DesignFlow = Object.freeze({
    Classic: 'classic',
    Bench: 'bench',
});

const STORAGE_KEY = 'om.designFlow';

function read() {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored == null) return DesignFlow.Classic;
    if (!Object.values(DesignFlow).includes(stored)) {
        throw new Error(`Unknown design flow '${stored}' stored under ${STORAGE_KEY}; expected one of ${Object.values(DesignFlow).join(', ')}.`);
    }
    return stored;
}

export const designFlow = ref(read());

export function setDesignFlow(flow) {
    if (!Object.values(DesignFlow).includes(flow)) {
        throw new Error(`Unknown design flow '${flow}'; expected one of ${Object.values(DesignFlow).join(', ')}.`);
    }
    localStorage.setItem(STORAGE_KEY, flow);
    designFlow.value = flow;
}

export function toggleDesignFlow() {
    setDesignFlow(designFlow.value === DesignFlow.Bench ? DesignFlow.Classic : DesignFlow.Bench);
    return designFlow.value;
}

export const isBench = () => designFlow.value === DesignFlow.Bench;

/** The routes of the five stages: the pages that carry the stage bar. */
export const FLOW_STAGE_ROUTES = Object.freeze(['SpecifyStage', 'ExploreStage', 'BuildBench', 'VerifyStage', 'ReleaseStage']);
