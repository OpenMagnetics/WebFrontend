/**
 * How Verify words MKF's manufacturability report (ABT #3579). MKF judges the rules and answers with enums: the
 * status, what a rule could not find (`missing`) and what its values are (`quantity`). This file turns those into
 * headlines, numbers in a person's units, and the place to go. No rule is judged here, and no text of MKF is read.
 */
import { BenchPart } from '/MagneticBuilder/src/components/MagneticBuilder/layouts/benchStructure.js';
import { PreviewFeature, isPreviewFeatureOn } from './previewFeatures.js';

// MKF ManufacturabilityStatus.
export const ManufacturabilityStatus = Object.freeze({
    Fail: 'FAIL',
    Warning: 'WARNING',
    Informational: 'INFORMATIONAL',
    Pass: 'PASS',
    NotEvaluated: 'NOT_EVALUATED',
    NotApplicable: 'NOT_APPLICABLE',
});

/** Where a button of the report leads. */
export const Destination = Object.freeze({
    Bench: 'bench',
    Requirements: 'requirements',
    InsulationCoordinator: 'insulationCoordinator',
    Pins: 'pins',
});

const bench = (part, label) => Object.freeze({ destination: Destination.Bench, part, label });
const GO_TO_CORE = bench(BenchPart.Core, 'Go to core');
const GO_TO_WINDINGS = bench(BenchPart.Windings, 'Go to windings');
const GO_TO_ARRANGEMENT = bench(BenchPart.Arrangement, 'Go to arrangement');
const ADD_PINS = Object.freeze({ destination: Destination.Pins, label: 'Add pins' });
const ASSIGN_PINS = Object.freeze({ destination: Destination.Pins, label: 'Assign pins' });
// The pin screen is a preview behind a switch in Settings (Alf, 2026-12-19): off, the pin rules go where they went
// before it (no button for the bobbin's pins, the bench's windings for the assignment).
const pinsScreen = () => isPreviewFeatureOn(PreviewFeature.BobbinPins);
const ADD_PINS_IF_PREVIEWED = () => (pinsScreen() ? ADD_PINS : null);
const ASSIGN_PINS_IF_PREVIEWED = () => (pinsScreen() ? ASSIGN_PINS : bench(BenchPart.Windings, 'Assign pins'));
const SET_IN_SPECIFY = Object.freeze({ destination: Destination.Requirements, label: 'Set it in Specify' });

// Per rule: what is wrong when it fails or warns, its short name in a list, and where it is put right. A rule whose
// remedy has no place in the app has no `goTo`.
const RULES = Object.freeze({
    R1: { problem: 'A winding ends on the far side of its section', short: 'even layers', goTo: GO_TO_WINDINGS },
    R2: { problem: 'The pins are not in the usual order', short: 'pin order', goTo: GO_TO_WINDINGS },
    R3: { problem: 'Thick and thin wire share a row of pins', short: 'wire sizes on one rail', goTo: GO_TO_WINDINGS },
    R4: { problem: 'The wire wrapped on a pin is too tall', short: 'wrap height', goTo: GO_TO_WINDINGS },
    R5: { problem: 'The wire is thick for a surface-mount part', short: 'heavy wire on a surface-mount part', goTo: GO_TO_WINDINGS },
    R6: { problem: 'The bobbin material does not stand reflow', short: 'bobbin material for reflow' },
    R7: { problem: 'Another way to insulate suits this core size better', short: 'insulation for the core size', goTo: GO_TO_WINDINGS },
    R8: { problem: 'The insulated wire is on the wrong winding or touches enamelled wire', short: 'insulated wire', goTo: GO_TO_WINDINGS },
    R9: { problem: 'Margin tape takes much of the winding window', short: 'margin tape', goTo: GO_TO_ARRANGEMENT },
    R10: { problem: 'Creepage and clearance', short: 'creepage and clearance' },
    R11: { problem: 'The leads are not protected as they need', short: 'protection of the leads', goTo: GO_TO_ARRANGEMENT },
    R12: { problem: 'The part ends in flying leads', short: 'no flying leads', goTo: Object.freeze({ destination: Destination.Requirements, label: 'Go to Specify' }) },
    R13: { problem: 'Wires need terminating by hand', short: 'termination by machine', goTo: GO_TO_WINDINGS },
    R14: { problem: 'A shield does not end on pins', short: 'shield on pins', goTo: GO_TO_ARRANGEMENT },
    R15: { problem: 'There is a gap outside the centre leg', short: 'gap only in the centre leg', goTo: GO_TO_CORE },
    R16: { problem: 'The toroid lacks insulation or does not fit its base', short: 'toroid insulation and base', goTo: GO_TO_CORE },
    R17: { problem: 'Production tests and tolerance', short: 'production tests and tolerance' },
    R18: { problem: 'Flat wire is wound in more than one layer', short: 'flat wire in one layer', goTo: GO_TO_WINDINGS },
    R19: { problem: 'A section is too full to wind', short: 'section fill', goTo: GO_TO_ARRANGEMENT },
    R20: { problem: 'Too much copper goes through the toroid', short: 'room in the toroid', goTo: GO_TO_WINDINGS },
    R21: { problem: 'Turns overlap', short: 'no overlapping turns', goTo: GO_TO_ARRANGEMENT },
    R22: { problem: 'A solid wire is thick for its frequency', short: 'wire for its frequency', goTo: GO_TO_WINDINGS },
});

// Per thing MKF could not find (ManufacturabilityMissing): `need` follows "needs"/"need", `state` is how it stands now.
const MISSING = Object.freeze({
    CORE: { need: 'the core', state: 'no core yet', goTo: GO_TO_CORE },
    COIL: { need: 'the windings', state: 'no windings yet', goTo: GO_TO_WINDINGS },
    WOUND_COIL: { need: 'the coil wound', state: 'not wound yet', goTo: GO_TO_ARRANGEMENT },
    BOBBIN_PINS: { need: "the bobbin's pins", state: 'the bobbin has none', goTo: ADD_PINS_IF_PREVIEWED },
    PIN_ASSIGNMENT: { need: 'the pin of each winding end', state: 'not assigned', goTo: ASSIGN_PINS_IF_PREVIEWED },
    BOBBIN_MATERIAL: { need: "the bobbin's material", state: 'not stated' },
    BOBBIN_WINDOW: { need: "the bobbin's winding window", state: 'not stated' },
    BOBBIN_BASE: { need: "the toroid's base", state: 'not stated' },
    TERMINAL_TYPE: { need: 'the terminal type', state: 'not stated', goTo: SET_IN_SPECIFY },
    TOPOLOGY: { need: 'the converter topology', state: 'not stated', goTo: SET_IN_SPECIFY },
    INSULATION_REQUIREMENT: { need: 'the insulation requirement', state: 'not stated', goTo: SET_IN_SPECIFY },
    SIMULATION_RESULTS: { need: 'the simulation results', state: 'not simulated yet' },
    WIRE_DIMENSIONS: { need: "the wires' dimensions", state: 'not stated', goTo: GO_TO_WINDINGS },
    UNSUPPORTED_LAYOUT: { need: 'another kind of winding layout', state: 'not covered' },
});
// Not missing: the insulation coordinator answers it.
const ANOTHER_CHECK = 'ANOTHER_CHECK';
const ANOTHER_CHECK_ROW = Object.freeze({
    detail: 'Checked by the insulation coordinator, not here.',
    goTo: Object.freeze({ destination: Destination.InsulationCoordinator, label: 'Open it' }),
});

const digits = (value) => String(Number(value.toPrecision(3)));
const length = (metres) => (metres !== 0 && Math.abs(metres) < 1e-5 ? `${digits(metres * 1e6)} µm` : `${digits(metres * 1e3)} mm`);
// MKF ManufacturabilityQuantity.
const QUANTITIES = Object.freeze({
    LENGTH: length,
    FRACTION: (value) => `${digits(value * 100)} %`,
    LAYERS: (value) => `${digits(value)} ${value === 1 ? 'layer' : 'layers'}`,
    PIN_PITCHES: (value) => `${digits(value)} pin pitches`,
    SKIN_DEPTHS: (value) => `${digits(value)} skin depths`,
    WIRE_GAUGES: (value) => `${digits(value)} gauges`,
    COUNT: String,
});

function entryOf(table, key, what) {
    if (!Object.hasOwn(table, key)) throw new Error(`MKF's manufacturability report has an unknown ${what}: '${key}'`);
    return table[key];
}

function shown(value, finding) {
    return value == null ? null : entryOf(QUANTITIES, finding.quantity, `quantity (rule ${finding.ruleId})`)(value);
}

const sentence = (words) => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** One row per rule that says something: what is wrong (or the rule's own title), MKF's sentence, its numbers. */
function ruleRow(finding) {
    const rule = entryOf(RULES, finding.ruleId, 'rule');
    const wrong = finding.status === ManufacturabilityStatus.Fail || finding.status === ManufacturabilityStatus.Warning;
    return {
        ruleId: finding.ruleId,
        status: finding.status,
        headline: wrong || finding.status === ManufacturabilityStatus.Informational ? rule.problem : sentence(rule.short).slice(0, -1),
        detail: finding.message,
        measured: shown(finding.measuredValue, finding),
        limit: shown(finding.thresholdValue, finding),
        goTo: wrong ? rule.goTo ?? null : null,
    };
}

/**
 * The report as Verify lists it: `problems` (fails, then warnings), `information`, `unchecked` (one entry per thing
 * that is missing, with the rules that need it) and `passes`.
 */
export function readManufacturabilityReport(report) {
    const of = (status) => report.findings.filter((finding) => finding.status === status);
    for (const finding of report.findings) {
        if (!Object.values(ManufacturabilityStatus).includes(finding.status)) throw new Error(`MKF gave rule ${finding.ruleId} an unknown status '${finding.status}'`);
    }
    const groups = new Map();
    for (const finding of of(ManufacturabilityStatus.NotEvaluated)) {
        groups.set(finding.missing, [...(groups.get(finding.missing) ?? []), finding]);
    }
    const unchecked = [...groups].map(([missing, findings]) => {
        const ruleIds = findings.map((finding) => finding.ruleId);
        const names = ruleIds.map((ruleId) => entryOf(RULES, ruleId, 'rule').short);
        if (missing === ANOTHER_CHECK) {
            return { missing, ruleIds, headline: sentence(list(names)).slice(0, -1), detail: ANOTHER_CHECK_ROW.detail, state: null, goTo: ANOTHER_CHECK_ROW.goTo };
        }
        const { need, state, goTo } = entryOf(MISSING, missing, 'missing item');
        return {
            missing, ruleIds, state, goTo: (typeof goTo === 'function' ? goTo() : goTo) ?? null,
            headline: ruleIds.length === 1 ? `1 rule needs ${need}` : `${ruleIds.length} rules need ${need}`,
            detail: sentence(names.join(', ')),
        };
    });
    // The one another check answers comes last: nothing is left for the user to add.
    unchecked.sort((a, b) => (a.missing === ANOTHER_CHECK) - (b.missing === ANOTHER_CHECK));
    const passes = of(ManufacturabilityStatus.Pass).map(ruleRow);
    const named = passes.slice(0, 4).map((row) => entryOf(RULES, row.ruleId, 'rule').short);
    return {
        problems: [...of(ManufacturabilityStatus.Fail), ...of(ManufacturabilityStatus.Warning)].map(ruleRow),
        information: of(ManufacturabilityStatus.Informational).map(ruleRow),
        unchecked,
        passes,
        passesNamed: passes.length === 0 ? '' : sentence(passes.length > 4 ? `${named.join(', ')} and ${passes.length - 4} more` : list(named)),
        notApplicable: of(ManufacturabilityStatus.NotApplicable).length,
    };
}
