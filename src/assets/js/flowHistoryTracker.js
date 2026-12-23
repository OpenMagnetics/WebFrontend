// Records the design flow's one history (design-flow plan 1, P6; store: src/stores/flowHistory.js) and walks it.
//
// Screens: every route the router reaches, and every step of the magnetic tool's storyline (the tool keeps one
// route and changes its subsection). Edits: every state the builder's history store records (the store the
// classic Undo uses), labelled by what changed in the structure the bench shows. Recording happens only while
// the design flow is on (the footer's easter egg); the classic app is untouched.
import { isBench } from './designFlow.js'
import { useFlowHistoryStore, StepKind } from '/src/stores/flowHistory.js'
import { useHistoryStore } from '/MagneticBuilder/src/stores/history'
import { useMasStore } from '/MagneticBuilder/src/stores/mas'
import { useStateStore } from '/src/stores/state'
import { coreSummary, windingsSummary, arrangementSummary } from '/MagneticBuilder/src/components/MagneticBuilder/layouts/benchStructure.js'

const MAGNETIC_TOOL = '/magnetic_tool';
const ENGINE_LOADER = '/engine_loader';

// The storyline steps of the magnetic tool, by the stage of the design flow they belong to.
const SUBSECTION_LABELS = Object.freeze({
    designRequirements: 'Specify: design requirements',
    operatingPoints: 'Specify: operating points',
    magneticAdviser: 'Explore: magnetic adviser',
    magneticCoreAdviser: 'Explore: core adviser',
    magneticBuilder: 'Build: classic builder',
    magneticSummary: 'Verify: summary',
});

const ROUTE_LABELS = Object.freeze({
    '/': 'Home',
    '/build': 'Build',
    '/build/pins': 'Build: pins of the bobbin',
    '/specify': 'Specify',
    '/explore': 'Explore',
    '/verify': 'Verify',
    '/release': 'Release',
    '/library': 'Library',
    '/wizards': 'Specify: converter',
    '/wizards_landing': 'Specify: choose a converter',
    '/designs': 'My designs',
    '/catalog': 'Catalogue',
    '/catalog_tool': 'Catalogue',
    '/insulation_adviser': 'Insulation coordinator',
    '/core_studio': 'Core Studio',
    '/magnetic_viewer': 'Magnetic viewer',
    '/cross_referencer_selection': 'Cross-referencers',
    '/core_cross_referencer': 'Core cross-referencer',
    '/core_material_cross_referencer': 'Core material cross-referencer',
    '/core_shape_cross_referencer': 'Core shape cross-referencer',
    '/core_cross_referencer_fair_rite': 'Fair-Rite core cross-referencer',
    '/core_material_cross_referencer_fair_rite': 'Fair-Rite core material cross-referencer',
    '/core_shape_cross_referencer_fair_rite': 'Fair-Rite core shape cross-referencer',
    '/account': 'My account',
    '/inventory': 'My inventory',
    '/orgs': 'My organizations',
    '/cookie_policy': 'Cookie policy',
    '/legal_notice': 'Legal notice',
    '/terms': 'Terms',
});

// While the history itself moves the app, what that move records is not a new step.
let walking = false;

function screenOfRoute(route, stateStore) {
    const path = route.path;
    if (path === MAGNETIC_TOOL) {
        const subsection = stateStore.getCurrentToolState()?.subsection ?? null;
        return {
            path,
            tool: { workflow: stateStore.selectedWorkflow, tool: stateStore.selectedTool, subsection },
            label: SUBSECTION_LABELS[subsection] ?? `Magnetic tool: ${subsection ?? 'start'}`,
        };
    }
    return { path, tool: null, label: ROUTE_LABELS[path] ?? path };
}

// What the structure's summaries leave out, in words.
const HIDDEN_FIELDS = Object.freeze([
    ['core', 'functionalDescription', 'details of the core'],
    ['coil', 'bobbin', 'the bobbin'],
    ['coil', 'functionalDescription', 'details of the windings'],
    ['coil', 'sectionsDescription', 'the sections'],
    ['coil', 'layersDescription', 'the layers and insulation'],
    ['coil', 'turnsDescription', 'where the turns lie'],
]);

const screenKey = (screen) => JSON.stringify([screen.path, screen.tool]);

/** What changed between two design states, in the words of the bench's structure. */
export function editLabel(before, after) {
    if (before == null) return 'The design was set';
    const changes = [];
    const lines = (summary) => summary.lines.join('; ');
    const parts = [
        ['Core', (mas) => coreSummary(mas, true)],
        ['Windings', windingsSummary],
        ['Arrangement', arrangementSummary],
    ];
    for (const [name, summary] of parts) {
        const a = lines(summary(before));
        const b = lines(summary(after));
        if (a !== b) changes.push(`${name}: ${a} → ${b}`);
    }
    if (JSON.stringify(before.inputs?.operatingPoints) !== JSON.stringify(after.inputs?.operatingPoints)) changes.push('Operating points changed');
    if (JSON.stringify(before.inputs?.designRequirements) !== JSON.stringify(after.inputs?.designRequirements)) changes.push('Requirements changed');
    if (changes.length === 0) {
        // The structure's summaries do not show every field (a coil's layout, a material's data): say where.
        const differs = (part, field) => JSON.stringify(before.magnetic?.[part]?.[field]) !== JSON.stringify(after.magnetic?.[part]?.[field]);
        const where = HIDDEN_FIELDS.filter(([part, field]) => differs(part, field)).map(([, , words]) => words);
        changes.push(where.length > 0 ? `Changed: ${where.join(', ')}` : 'Change to the design');
    }
    return changes.join('; ');
}

export function startFlowHistory(router) {
    const flow = useFlowHistoryStore();
    const history = useHistoryStore();
    const stateStore = useStateStore();

    const recordScreen = () => {
        if (walking || !isBench()) return;
        // The wait for the engine is no screen of the design.
        if (router.currentRoute.value.path === ENGINE_LOADER) return;
        const screen = screenOfRoute(router.currentRoute.value, stateStore);
        flow.screenVisited(screenKey(screen), screen.label);
    };

    router.afterEach(() => recordScreen());
    stateStore.$onAction(({ name, after }) => {
        if (name === 'setCurrentToolSubsection') after(() => recordScreen());
    });

    history.$onAction(({ name, after }) => {
        if (name === 'reset') {
            after(() => flow.reset());
            return;
        }
        if (name === 'back' || name === 'forward') {
            // The classic Undo moved the design: the history lands on the step of that state.
            after(() => {
                if (walking || !isBench()) return;
                const index = flow.steps.findLastIndex((step) => step.kind === StepKind.Edit && step.masPointer === history.historyPointer);
                if (index >= 0) flow.moveTo(index);
            });
            return;
        }
        if (name !== 'addToHistory') return;
        const beforePointer = history.historyPointer;
        const beforeLength = history.masHistory.length;
        const beforeHead = history.masHistory[beforePointer];
        after(() => {
            if (walking || !isBench()) return;
            const pointer = history.historyPointer;
            const head = history.masHistory[pointer];
            if (head == null || head === beforeHead) return;
            const replaced = pointer === beforePointer && history.masHistory.length === beforeLength;
            flow.designEdited(pointer, replaced ? pointer - 1 : beforePointer, editLabel(history.masHistory[pointer - 1] ?? null, head), replaced);
        });
    });

    return {
        /** Goes to step `index`: the design state there, then the screen there. */
        async goTo(index) {
            flow.moveTo(index);
            const masPointer = flow.masPointerAt(index);
            const screenStep = flow.screenAt(index);
            walking = true;
            try {
                if (masPointer != null && masPointer !== history.historyPointer) {
                    let state = null;
                    while (history.historyPointer > masPointer) state = history.back();
                    while (history.historyPointer < masPointer) state = history.forward();
                    useMasStore().mas = state;
                    history.historyPointerUpdated();
                    // As the classic Undo: the restored state re-processes; that rebound is not an edit.
                    history.blockAdditions(2000);
                }
                if (screenStep != null) await this.openScreen(screenStep.path);
            } finally {
                walking = false;
            }
        },
        /** Opens a screen by its key (a step's `path`, a kept screen's `path`). */
        async openScreen(key) {
            const [path, tool] = JSON.parse(key);
            const screen = { path, tool };
            if (screen.tool != null) {
                stateStore.selectWorkflow(screen.tool.workflow);
                stateStore.selectTool(screen.tool.tool);
                stateStore.setCurrentToolSubsection(screen.tool.subsection);
            }
            if (router.currentRoute.value.path !== screen.path) await router.push(screen.path);
        },
        screenLabelHere() {
            return screenOfRoute(router.currentRoute.value, stateStore);
        },
        screenKey,
    };
}
