// Keeps the open design in this browser for the design flow's Continue menu (design-flow P15; store:
// src/stores/localDesigns.js). It saves when the design changes (every state the builder's history records,
// and every edit of its requirements and operating points) and when the user moves to another stage, a couple of
// seconds after the last of them, or at once when another design is about to be opened; only while the flow is on
// and a design is open.
import { watch } from 'vue'
import { isBench } from './designFlow.js'
import { useLocalDesignsStore } from '/src/stores/localDesigns.js'
import { useHistoryStore } from '/MagneticBuilder/src/stores/history'
import { useMasStore } from '/MagneticBuilder/src/stores/mas'
import { useStateStore } from '/src/stores/state'
import { deepCopy } from 'WebSharedComponents/assets/js/utils.js'
import { DEFAULT_MAGNETIC_REFERENCE } from '/MagneticBuilder/src/components/MagneticBuilder/defaultReference.js'

const SAVE_AFTER_MS = 2000;

// The stage a design was last worked on, by the flow's pages; the classic tool's steps by what they do.
const STAGE_OF_ROUTE = Object.freeze({ SpecifyStage: 'Specify', ExploreStage: 'Explore', BuildBench: 'Build', VerifyStage: 'Verify', ReleaseStage: 'Release' });
const STAGE_OF_SUBSECTION = Object.freeze({
    designRequirements: 'Specify', operatingPoints: 'Specify', magneticAdviser: 'Explore', magneticCoreAdviser: 'Explore',
    magneticBuilder: 'Build', magneticSummary: 'Verify',
});

/** A design's name for the Continue menu: its reference, else what it was made for. */
export function designName(mas) {
    const reference = mas?.magnetic?.manufacturerInfo?.reference;
    if (typeof reference === 'string' && reference.trim() !== '' && reference !== DEFAULT_MAGNETIC_REFERENCE) return reference;
    const topology = mas?.inputs?.designRequirements?.topology;
    if (topology != null) return `${topology} design`;
    const name = mas?.inputs?.designRequirements?.name;
    if (typeof name === 'string' && name.trim() !== '' && name !== 'My Design Requirements') return name;
    return 'Design without a name';
}

export function startLocalAutosave(router) {
    const designs = useLocalDesignsStore();
    const stateStore = useStateStore();
    let timer = null;
    // Where the open design was last worked on: a save that comes due on a page that is no stage (Home) uses it.
    let lastStage = null;

    const stageNow = () => {
        const route = router.currentRoute.value;
        if (route.name in STAGE_OF_ROUTE) return STAGE_OF_ROUTE[route.name];
        if (route.name === 'MagneticTool') return STAGE_OF_SUBSECTION[stateStore.getCurrentToolState()?.subsection] ?? 'Build';
        return null;
    };

    const save = () => {
        timer = null;
        if (!isBench() || !stateStore.isAnyDesignLoaded()) return;
        const stage = stageNow() ?? lastStage;
        if (stage == null) return;
        const mas = useMasStore().mas;
        if (mas?.inputs == null || mas?.magnetic == null) return;
        designs.saveCurrent({ name: designName(mas), stage, mas: deepCopy(mas) });
    };
    const soon = () => {
        if (!isBench()) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(save, SAVE_AFTER_MS);
    };

    useHistoryStore().$onAction(({ name, after }) => {
        if (name === 'addToHistory') after(soon);
    });
    watch(() => useMasStore().mas?.inputs, soon, { deep: true });
    router.beforeEach(() => { lastStage = stageNow() ?? lastStage; });
    router.afterEach(soon);
    designs.onLeavingDesign(() => {
        if (timer == null) return;
        clearTimeout(timer);
        save();
    });
}
