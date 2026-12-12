<script setup>
import { useMasStore } from '../../stores/mas'
import { useTaskQueueStore } from '../../stores/taskQueue'
import { toTitleCase, removeTrailingZeroes, formatUnit, formatDimension, formatTemperature, formatInductance,
         formatPower, formatResistance, deepCopy, downloadBase64asPDF, clean, download, isMobile } from 'WebSharedComponents/assets/js/utils.js'
import Magnetic2DVisualizer, { PLOT_MODES } from 'WebSharedComponents/Common/Magnetic2DVisualizer.vue'
import CoreExporter from '../Exporters/CoreExporter.vue'
import CoilExporter from '../Exporters/CoilExporter.vue'
import MASExporter from '../Exporters/MASExporter.vue'
import CircuitSimulatorsExporter from '../Exporters/CircuitSimulatorsExporter.vue'
import { recordDesign } from 'WebSharedComponents/assets/js/telemetry.js'
import { drawCoilSchematic, resolveConnectionEnds } from 'WebSharedComponents/assets/js/coilSchematic.js'
// The builder's analyze_results call and its description of a core held at a data limit, so the
// summary states what Core Info and Coil Info state.
import { useTaskQueueStore as useMagneticBuilderTaskQueueStore } from '/MagneticBuilder/src/stores/taskQueue'
import { describeCoreHold } from '/MagneticBuilder/src/components/MagneticBuilder/coreHold.js'
import { coreInfoModels } from '/MagneticBuilder/src/components/MagneticBuilder/Core/coreInfoModels.js'
import { useModelSettingsStore } from '/MagneticBuilder/src/stores/modelSettings'
</script>

<script>
// MAS connectionType values as the summary prints them.
const connectionEndLabels = { start: 'Start of', finish: 'End of', tap: 'Tap of' };
const connectionTypeLabels = {
    pin: 'Pin',
    screw: 'Screw',
    smt: 'SMT pad',
    flyingLead: 'Flying lead',
    tht: 'THT pin',
    pcbPad: 'PCB pad',
    chassis: 'Chassis',
    junction: 'Junction',
};

export default {
    emits: ["canContinue"],
    props: {
        dataTestLabel: {
            type: String,
            default: '',
        },
        mas: {
            type: Object,
        },
    },
    data() {
        const taskQueueStore = useTaskQueueStore();
        return {
            taskQueueStore,
            localTexts: {},
            plotMode: PLOT_MODES.BASIC,
            includeFringing: true,
            PLOT_MODES,
            processedMas: null,
            coreExporterVisible: false,
            coilExporterVisible: false,
            masExporterVisible: false,
            circuitExporterVisible: false,
            // MKF's analyze_results on the outputs shown: null while it runs, then its findings
            // [{operatingPointIndex, code, message}] or the error it failed with.
            resultFindings: null,
            resultFindingsError: null,
            // Core Info's description of the hold (describeCoreHold), when MKF found one.
            coreHoldDescription: null,
            resultFindingsRequest: 0,
        }
    },
    computed: {
        // ABT #162: the datasheet/summary is only meaningful for a fully
        // characterised design. Detect the required pieces explicitly so we can
        // render a loud "design incomplete" state — instead of crashing in the
        // mounted hook (reading magnetizingInductance off an undefined output)
        // or silently rendering a blank datasheet full of "N/A".
        // The magnetizing-inductance output moved from the legacy top level of
        // outputs[] into outputs[].inductance (current MAS schema). Read the
        // current path first; keep the legacy fallback for in-memory documents
        // that predate the load-time migration.
        magnetizingInductanceOutput() {
            const outputs = this.mas?.outputs?.[0];
            return outputs?.inductance?.magnetizingInductance?.magnetizingInductance
                ?? outputs?.magnetizingInductance?.magnetizingInductance
                ?? null;
        },
        missingRequirements() {
            const missing = [];
            const mas = this.mas;
            if (mas == null) {
                missing.push('the design (MAS) object');
                return missing;
            }
            if (mas.inputs?.designRequirements == null) missing.push('design requirements');
            if (mas.magnetic?.core?.functionalDescription == null) missing.push('a selected core');
            if (mas.magnetic?.coil?.functionalDescription == null) missing.push('a wound coil');
            const outputs = mas.outputs?.[0];
            if (outputs == null) {
                missing.push('computed outputs (magnetizing inductance, losses)');
            } else if (this.magnetizingInductanceOutput == null && outputs.windingLosses == null) {
                // A simulated point with winding losses but no inductance is one whose core the engine
                // found past its magnetisation curve: complete, and coreLossesVerdict states why.
                missing.push('magnetizing inductance');
            }
            return missing;
        },
        isDesignComplete() {
            return this.missingRequirements.length === 0;
        },
        // MKF's verdict on the core of the operating point the summary shows (analyze_results):
        // - 'saturates' (CORE_SATURATES): the saturated core's inductance, flux density, core losses and total
        //   are shown, in the danger colour, with the finding on hover (Alf, 2026-11-20: never hidden, marked);
        // - 'held' (CORE_ABOVE_MATERIAL_DATA_LIMIT, ABT #2370): the core losses MKF computes on the held core are
        //   not the design's (33 uW for a core that lost 11 W before the hold); the losses just before the hold
        //   are shown instead, with the total that adds them, in the danger colour with the hold on hover (Alf,
        //   2026-11-20). The held (paramagnetic) core's flux density is not shown: the hold replaces it;
        // - 'checking' / 'failed': while the check runs, or when it failed, the core values are not shown
        //   (a held core's would be shown as the design's);
        // - 'missing': the engine returned no core losses.
        // { state: 'checking' | 'failed' | 'held' | 'saturates' | 'missing' | 'ok', message }
        coreLossesVerdict() {
            if (this.resultFindingsError != null) {
                return { state: 'failed', message: `The engine could not check the simulated results for problems, so the losses and flux density are not shown: ${this.resultFindingsError}` };
            }
            if (this.resultFindings == null) {
                return { state: 'checking', message: 'Checking the results with the engine…' };
            }
            const held = this.resultFindings.find((finding) =>
                finding.code == 'CORE_ABOVE_MATERIAL_DATA_LIMIT' && finding.operatingPointIndex == 0);
            if (held != null) {
                // The engine's core-loss calculation did not describe the hold analyze_results found:
                // state MKF's own finding.
                return { state: 'held', message: this.coreHoldDescription != null ? this.coreHoldDescription.error : held.message };
            }
            const saturates = this.resultFindings.find((finding) =>
                finding.code == 'CORE_SATURATES' && finding.operatingPointIndex == 0);
            if (this.mas?.outputs?.[0]?.coreLosses?.coreLosses == null) {
                return { state: 'missing', message: saturates?.message ?? 'The engine computed no core losses for this operating point and reported no reason for it.' };
            }
            if (saturates != null) return { state: 'saturates', message: saturates.message };
            return { state: 'ok', message: '' };
        },
        // The verdict in a few words, for the key-parameter tiles that show no value.
        coreLossesVerdictShort() {
            return { checking: 'Checking…', failed: 'Not checked', held: 'No steady temperature',
                     missing: 'Not computed' }[this.coreLossesVerdict.state];
        },
        // The core values of the summary, each { value (number), marked } or { verdict: true } when the
        // verdict replaces it, or null when there is nothing to show. marked: shown in the danger colour
        // with coreLossesVerdict.message on hover.
        coreValues() {
            const state = this.coreLossesVerdict.state;
            const outputs = this.mas?.outputs?.[0];
            const marked = state == 'saturates' || state == 'held';
            const shown = (value) => value == null ? null : { value, marked };
            const verdict = { verdict: true };
            const hidden = state == 'checking' || state == 'failed' || state == 'missing';
            const inductance = this.magnetizingInductanceOutput == null ? (state == 'ok' ? null : verdict)
                : shown(this.magnetizingInductanceOutput.nominal || this.magnetizingInductanceOutput);
            const peakFluxDensity = hidden || state == 'held' ? verdict
                : shown(outputs?.coreLosses?.magneticFluxDensity?.processed?.peak || null);
            let coreLosses;
            if (hidden) coreLosses = verdict;
            else if (state == 'held') coreLosses = this.coreHoldDescription?.lossesBeforeHold != null ? shown(this.coreHoldDescription.lossesBeforeHold) : verdict;
            else coreLosses = shown(outputs?.coreLosses?.coreLosses);
            const windingLosses = outputs?.windingLosses?.windingLosses;
            let totalLosses = null;
            if (coreLosses?.verdict) totalLosses = verdict;
            else if (coreLosses != null && windingLosses != null) totalLosses = shown(coreLosses.value + windingLosses);
            return { inductance, peakFluxDensity, coreLosses, totalLosses };
        },
        partNumber() {
            return this.mas?.magnetic?.manufacturerInfo?.reference || 'Custom Design';
        },
        partDescription() {
            const shape = this.mas?.magnetic?.core?.functionalDescription?.shape?.name || '';
            const material = typeof this.mas?.magnetic?.core?.functionalDescription?.material === 'string' 
                ? this.mas.magnetic.core.functionalDescription.material 
                : this.mas?.magnetic?.core?.functionalDescription?.material?.name || '';
            return `${shape} ${material}`.trim() || 'Magnetic Component';
        },
        componentType() {
            const numWindings = this.mas?.magnetic?.coil?.functionalDescription?.length || 1;
            if (numWindings === 1) return 'Power Inductor / Filter Choke';
            if (numWindings === 2) return 'Power Transformer';
            return 'Multi-Winding Transformer';
        },
        coreShape() {
            return this.mas?.magnetic?.core?.functionalDescription?.shape?.name || 'N/A';
        },
        coreMaterial() {
            const mat = this.mas?.magnetic?.core?.functionalDescription?.material;
            return typeof mat === 'string' ? mat : mat?.name || 'N/A';
        },
        operatingFrequency() {
            const freq = this.mas?.inputs?.operatingPoints?.[0]?.excitationsPerWinding?.[0]?.frequency;
            if (!freq) return 'N/A';
            if (freq >= 1e6) return `${(freq / 1e6).toFixed(1)} MHz`;
            if (freq >= 1e3) return `${(freq / 1e3).toFixed(1)} kHz`;
            return `${freq.toFixed(1)} Hz`;
        },
        ambientTemperature() {
            const temp = this.mas?.inputs?.operatingPoints?.[0]?.conditions?.ambientTemperature;
            return temp ? `${temp}°C` : '25°C';
        },
        keyParameters() {
            const params = [];
            const outputs = this.mas?.outputs?.[0];

            const verdict = this.coreLossesVerdict;
            const values = this.coreValues;
            // A value in the danger colour, or the verdict in a few words, with the verdict on hover.
            const tile = (label, icon, key, cell, format) => {
                if (cell == null) return;
                if (cell.verdict) {
                    params.push({ label, value: this.coreLossesVerdictShort, unit: '', icon, error: verdict.message, state: verdict.state, key });
                    return;
                }
                const aux = format(cell.value);
                params.push({ label, value: removeTrailingZeroes(aux.label, 2), unit: aux.unit, icon,
                              ...(cell.marked ? { error: verdict.message, state: verdict.state, key } : {}) });
            };
            tile('Inductance', 'bi-infinity', 'Inductance', values.inductance, formatInductance);
            if (outputs?.coreLosses?.coreLosses < 0) {
                console.error('[MagneticSummary] Negative core losses received from MKF:', outputs.coreLosses.coreLosses, 'methodUsed:', outputs.coreLosses.methodUsed, 'material:', this.mas?.magnetic?.core?.functionalDescription?.material?.name ?? this.mas?.magnetic?.core?.functionalDescription?.material);
            }
            tile('Core Loss', 'bi-fire', 'CoreLoss', values.coreLosses, formatPower);

            if (outputs?.windingLosses?.windingLosses != null) {
                const aux = formatPower(outputs.windingLosses.windingLosses);
                params.push({ label: 'Winding Loss', value: removeTrailingZeroes(aux.label, 2), unit: aux.unit, icon: 'bi-lightning-fill' });
            }

            tile('Peak B', 'bi-magnet-fill', 'PeakB', values.peakFluxDensity, (value) => formatUnit(value, 'T'));

            params.push({ label: 'Core', value: this.coreShape, unit: '', icon: 'bi-box' });

            return params;
        },

        electricalSpecs() {
            const specs = [];
            const outputs = this.mas?.outputs?.[0];
            const inputs = this.mas?.inputs?.operatingPoints?.[0];
            
            // A value in the danger colour with the verdict on hover, or the verdict in place of the value.
            const verdict = this.coreLossesVerdict;
            const specRow = (parameter, symbol, key, cell, format, conditions) => {
                if (cell == null) return;
                if (cell.verdict) {
                    specs.push({ parameter, symbol, typ: verdict.message, unit: '', conditions: 'At operating point', error: true, state: verdict.state, key });
                    return;
                }
                const aux = format(cell.value);
                specs.push({ parameter, symbol, typ: removeTrailingZeroes(aux.label, 2), unit: aux.unit, conditions,
                             ...(cell.marked ? { error: true, state: verdict.state, key, title: verdict.message } : {}) });
            };
            specRow('Magnetizing Inductance', 'L', 'Inductance', this.coreValues.inductance, formatInductance, '0 A DC');

            // Operating frequency
            const freq = inputs?.excitationsPerWinding?.[0]?.frequency;
            if (freq) {
                const aux = formatUnit(freq, 'Hz');
                specs.push({
                    parameter: 'Operating Frequency',
                    symbol: 'f',
                    typ: removeTrailingZeroes(aux.label, 0),
                    unit: aux.unit,
                    conditions: ''
                });
            }
            
            // Peak flux density (not the held core's: see coreValues)
            specRow('Peak Flux Density', 'Bpk', 'PeakB', this.coreValues.peakFluxDensity, (value) => formatUnit(value, 'T'), 'At operating point');

            // Leakage inductance (for transformers). All values are referred to the
            // primary winding (web bug report #134: a user compared the displayed value
            // against a secondary-side measurement — off by the turns ratio squared).
            if (outputs?.leakageInductance?.leakageInductancePerWinding?.length > 0) {
                const leak = this.leakageForWinding(1);
                if (leak != null) {
                    const aux = formatInductance(leak.nominal || leak);
                    specs.push({
                        parameter: 'Leakage Inductance',
                        symbol: 'Llk',
                        typ: removeTrailingZeroes(aux.label, 2),
                        unit: aux.unit,
                        conditions: 'Referred to primary, secondary shorted'
                    });
                }
            }
            
            return specs;
        },
        coreData() {
            const core = this.mas?.magnetic?.core;
            const data = [];
            
            data.push({ parameter: 'Core Shape', value: this.coreShape });
            data.push({ parameter: 'Core Material', value: this.coreMaterial });
            
            if (core?.functionalDescription?.numberStacks) {
                data.push({ parameter: 'Number of Stacks', value: core.functionalDescription.numberStacks.toString() });
            }
            
            const processed = core?.processedDescription;
            if (processed?.effectiveParameters) {
                if (processed.effectiveParameters.effectiveLength) {
                    const aux = formatUnit(processed.effectiveParameters.effectiveLength, 'm');
                    data.push({ parameter: 'Effective Length (le)', value: `${removeTrailingZeroes(aux.label, 2)} ${aux.unit}` });
                }
                if (processed.effectiveParameters.effectiveArea) {
                    const aux = formatUnit(processed.effectiveParameters.effectiveArea, 'm²', 2);
                    data.push({ parameter: 'Effective Area (Ae)', value: `${removeTrailingZeroes(aux.label, 2)} ${aux.unit}` });
                }
                if (processed.effectiveParameters.effectiveVolume) {
                    const aux = formatUnit(processed.effectiveParameters.effectiveVolume, 'm³', 3);
                    data.push({ parameter: 'Effective Volume (Ve)', value: `${removeTrailingZeroes(aux.label, 2)} ${aux.unit}` });
                }
                if (processed.effectiveParameters.minimumArea) {
                    const aux = formatUnit(processed.effectiveParameters.minimumArea, 'm²', 2);
                    data.push({ parameter: 'Minimum Area', value: `${removeTrailingZeroes(aux.label, 2)} ${aux.unit}` });
                }
            }
            
            // Gap info
            const gapping = core?.functionalDescription?.gapping;
            if (gapping?.length > 0) {
                const nonResidualGaps = gapping.filter(g => g.type?.toLowerCase() !== 'residual');
                // Web bug report #169: this used to be labelled "Total Gap Length" and was a
                // plain sum over every gap. Gaps in DIFFERENT columns are parallel branches of
                // the magnetic circuit, not series ones -- flux crosses the centre gap and then
                // ONE lateral, so summing all three overstates a spacer by 50% on a 3-column
                // core (a 1.05 mm spacer read as 3.15 mm). Report what each number actually is
                // and let the reluctance stay MKF's job; do not invent an effective gap here.
                const lengths = nonResidualGaps.map(g => g.length || 0);
                const sumOfGaps = lengths.reduce((sum, l) => sum + l, 0);
                const allEqual = lengths.length > 0 && lengths.every(l => Math.abs(l - lengths[0]) <= 1e-12);

                if (allEqual && lengths.length > 1) {
                    // The spacer case: one gap of equal length per column.
                    const perColumn = formatDimension(lengths[0]);
                    data.push({
                        parameter: 'Gap Length (per column)',
                        value: `${removeTrailingZeroes(perColumn.label, 3)} ${perColumn.unit}`
                    });
                }
                // The number the reporter of #169 actually wanted: the gap the FLUX PATH
                // crosses. A path leaves the centre column, crosses its gap, returns through
                // ONE lateral column and crosses that one -- the laterals are parallel
                // branches, so only one of them is in any given path.
                //
                // This is series addition within a branch plus a column count, not a
                // reluctance model: gaps stacked in the SAME column (distributed gapping) are
                // genuinely in series and do add. Anything beyond that -- fringing, unequal
                // lateral areas, the parallel combination when the laterals differ -- is
                // MKF's, and when the laterals are NOT identical this deliberately shows
                // nothing rather than guessing.
                const columns = core?.processedDescription?.columns;
                let seriesGapLength = null;
                let gapsInPath = null;
                if (Array.isArray(columns) && columns.length > 0 && nonResidualGaps.every(g => Array.isArray(g.coordinates))) {
                    const columnOf = (gap) => {
                        let best = null, bestDistance = Infinity;
                        columns.forEach((column) => {
                            if (!Array.isArray(column.coordinates)) return;
                            const distance = Math.abs((gap.coordinates[0] ?? 0) - (column.coordinates[0] ?? 0));
                            if (distance < bestDistance) { bestDistance = distance; best = column; }
                        });
                        return best;
                    };
                    const perColumnLength = new Map();
                    const perColumnCount = new Map();
                    const perColumnType = new Map();
                    let unmatched = false;
                    nonResidualGaps.forEach((gap) => {
                        const column = columnOf(gap);
                        if (column == null) { unmatched = true; return; }
                        const key = column.coordinates.join(',');
                        perColumnLength.set(key, (perColumnLength.get(key) || 0) + (gap.length || 0));
                        perColumnCount.set(key, (perColumnCount.get(key) || 0) + 1);
                        perColumnType.set(key, column.type);
                    });
                    if (!unmatched && perColumnLength.size > 0) {
                        const centralKeys = [...perColumnType.entries()].filter(([, t]) => t === 'central').map(([k]) => k);
                        const lateralKeys = [...perColumnType.entries()].filter(([, t]) => t !== 'central').map(([k]) => k);
                        const lateralLengths = lateralKeys.map(k => perColumnLength.get(k));
                        const lateralsMatch = lateralLengths.length === 0 ||
                            lateralLengths.every(l => Math.abs(l - lateralLengths[0]) <= 1e-12);
                        if (centralKeys.length <= 1 && lateralsMatch) {
                            const centralLength = centralKeys.length ? perColumnLength.get(centralKeys[0]) : 0;
                            const centralCount = centralKeys.length ? perColumnCount.get(centralKeys[0]) : 0;
                            const lateralLength = lateralKeys.length ? perColumnLength.get(lateralKeys[0]) : 0;
                            const lateralCount = lateralKeys.length ? perColumnCount.get(lateralKeys[0]) : 0;
                            seriesGapLength = centralLength + lateralLength;
                            gapsInPath = centralCount + lateralCount;
                        }
                    }
                }

                if (seriesGapLength != null) {
                    const seriesAux = formatDimension(seriesGapLength);
                    data.push({
                        parameter: 'Gap in the Flux Path',
                        value: `${removeTrailingZeroes(seriesAux.label, 3)} ${seriesAux.unit}`
                    });
                    data.push({ parameter: 'Gaps in the Flux Path', value: String(gapsInPath) });
                }

                const aux = formatDimension(sumOfGaps);
                data.push({
                    parameter: 'Sum of All Gaps',
                    value: `${removeTrailingZeroes(aux.label, 3)} ${aux.unit}`
                });
                data.push({ parameter: 'Number of Gaps', value: nonResidualGaps.length.toString() });
            }
            
            return data;
        },
        gappingData() {
            const gapping = this.mas?.magnetic?.core?.functionalDescription?.gapping || [];
            return gapping.map((gap, index) => {
                const lengthAux = formatDimension(gap.length);
                return {
                    index: index + 1,
                    type: toTitleCase(gap.type || 'Unknown'),
                    length: `${removeTrailingZeroes(lengthAux.label, 2)} ${lengthAux.unit}`
                };
            });
        },
        materialData() {
            const data = [];
            const mat = this.mas?.magnetic?.core?.functionalDescription?.material;
            if (!mat || typeof mat === 'string') return data;
            
            if (mat.manufacturerInfo?.name) {
                data.push({ parameter: 'Manufacturer', value: mat.manufacturerInfo.name });
            }
            if (mat.curieTemperature) {
                const aux = formatTemperature(mat.curieTemperature);
                data.push({ parameter: 'Curie Temperature', value: `${removeTrailingZeroes(aux.label, 0)} ${aux.unit}` });
            }
            if (mat.density) {
                const aux = formatUnit(mat.density * 1000, 'g/m³');
                data.push({ parameter: 'Density', value: `${removeTrailingZeroes(aux.label, 2)} ${aux.unit}` });
            }
            
            return data;
        },
        windingTable() {
            const coil = this.mas?.magnetic?.coil;
            const windings = coil?.functionalDescription || [];
            
            return windings.map((w, i) => {
                let wireName = 'N/A';
                const wire = w.wire;
                
                if (wire) {
                    // Wire can be a string reference or an object
                    if (typeof wire === 'string') {
                        wireName = wire;
                    } else if (wire.type === 'round') {
                        if (wire.conductingDiameter) {
                            const diam = wire.conductingDiameter.nominal || wire.conductingDiameter;
                            const diamMm = (diam * 1000).toFixed(3);
                            wireName = `Round \u00D8${diamMm} mm`;
                        } else if (wire.standard === 'NEMA MW 1000 C' && wire.standardName) {
                            wireName = `AWG ${wire.standardName}`;
                        } else if (wire.standardName) {
                            wireName = `Round ${wire.standardName}`;
                        } else if (wire.name) {
                            wireName = `Round ${wire.name}`;
                        } else {
                            wireName = 'Round';
                        }
                    } else if (wire.type === 'litz') {
                        if (wire.name) {
                            wireName = `Litz ${wire.name}`;
                        } else if (wire.numberConductors && wire.strand?.conductingDiameter) {
                            const strandDiam = wire.strand.conductingDiameter.nominal || wire.strand.conductingDiameter;
                            wireName = `Litz ${wire.numberConductors}x\u00D8${(strandDiam * 1000).toFixed(2)} mm`;
                        } else {
                            wireName = 'Litz';
                        }
                    } else if (wire.type === 'rectangular') {
                        if (wire.conductingWidth && wire.conductingHeight) {
                            const w = (wire.conductingWidth.nominal || wire.conductingWidth) * 1000;
                            const h = (wire.conductingHeight.nominal || wire.conductingHeight) * 1000;
                            wireName = `Rect. ${w.toFixed(2)}x${h.toFixed(2)} mm`;
                        } else if (wire.name) {
                            wireName = `Rect. ${wire.name.split(' - ')[0]}`;
                        } else {
                            wireName = 'Rectangular';
                        }
                    } else if (wire.type === 'foil') {
                        if (wire.conductingWidth && wire.conductingHeight) {
                            const w = (wire.conductingWidth.nominal || wire.conductingWidth) * 1000;
                            const h = (wire.conductingHeight.nominal || wire.conductingHeight) * 1000;
                            wireName = `Foil ${w.toFixed(1)}x${h.toFixed(3)} mm`;
                        } else if (wire.name) {
                            wireName = `Foil ${wire.name}`;
                        } else {
                            wireName = 'Foil';
                        }
                    } else if (wire.name) {
                        wireName = wire.name;
                    } else if (wire.type) {
                        wireName = toTitleCase(wire.type);
                    }
                }
                
                return {
                    name: toTitleCase(w.name?.toLowerCase() || `Winding ${i + 1}`),
                    turns: w.numberTurns || 'N/A',
                    parallels: w.numberParallels || 1,
                    wire: wireName
                };
            });
        },
        isWoundMagnetic() {
            // Check if this is a wound magnetic (not planar/printed)
            // Check groups description for wiring technology type
            const groups = this.mas?.magnetic?.coil?.groupsDescription || [];
            if (groups.length > 0) {
                // If any group is "Printed", "Stamped", or "Deposition", it's not wound
                const nonWoundTypes = ['printed', 'stamped', 'deposition'];
                const hasNonWound = groups.some(g => nonWoundTypes.includes(g.type?.toLowerCase()));
                return !hasNonWound;
            }
            // Also check design requirements wiring technology
            const wiringTech = this.mas?.inputs?.designRequirements?.wiringTechnology;
            if (wiringTech && wiringTech.toLowerCase() !== 'wound') {
                return false;
            }
            return true;
        },
        windingConstructionSteps() {
            const coil = this.mas?.magnetic?.coil;
            const layers = coil?.layersDescription || [];
            const sections = coil?.sectionsDescription || [];
            const windings = coil?.functionalDescription || [];
            
            if (layers.length === 0 && sections.length === 0) {
                return [];
            }
            
            const steps = [];
            let stepNum = 1;
            
            // If we have layers, use them
            if (layers.length > 0) {
                layers.forEach((layer, index) => {
                    const layerType = layer.type || 'conduction';
                    
                    if (layerType === 'insulation') {
                        const material = typeof layer.insulationMaterial === 'string' 
                            ? layer.insulationMaterial 
                            : layer.insulationMaterial?.name || 'Insulation tape';
                        const thickness = layer.dimensions?.[0] 
                            ? formatDimension(layer.dimensions[0]) 
                            : null;
                        steps.push({
                            step: stepNum++,
                            type: 'insulation',
                            description: thickness && thickness.label > 0
                                ? `Apply ${material} (${removeTrailingZeroes(thickness.label, 2)} ${thickness.unit})` 
                                : `Apply ${material}`,
                            icon: 'bi-record-circle',
                            isolation: null
                        });
                    } else if (layerType === 'conduction') {
                        const partialWinding = layer.partialWindings?.[0];
                        const windingName = partialWinding?.winding || `Layer ${index + 1}`;
                        
                        // Find the winding in functional description
                        const winding = windings.find(w => w.name === windingName);
                        const totalTurns = winding?.numberTurns || 0;
                        const numParallels = winding?.numberParallels || 1;
                        
                        // Calculate physical turns in this layer from parallelsProportion
                        const parallelsProportion = partialWinding?.parallelsProportion || [];
                        let layerTurns = 0;
                        if (parallelsProportion.length > 0) {
                            // Sum the proportions and multiply by total turns
                            const proportionSum = parallelsProportion.reduce((a, b) => a + b, 0);
                            layerTurns = Math.round(proportionSum * totalTurns);
                        }
                        
                        const wire = winding?.wire;
                        let wireDesc = '';
                        if (wire) {
                            if (typeof wire === 'string') {
                                wireDesc = ` using ${wire}`;
                            } else if (wire.name) {
                                wireDesc = ` using ${wire.name}`;
                            }
                        }
                        
                        const activeParallels = parallelsProportion.filter(p => p > 0).length || numParallels;
                        const parallelInfo = activeParallels > 1 ? ` (${activeParallels} parallels)` : '';
                        const turnsDisplay = layerTurns > 0 ? layerTurns : totalTurns;
                        
                        steps.push({
                            step: stepNum++,
                            type: 'winding',
                            description: `Wind ${toTitleCase(windingName)}: ${turnsDisplay} turns${parallelInfo}${wireDesc}`,
                            icon: 'bi-arrow-repeat',
                            isolation: winding?.isolationSide ? toTitleCase(winding.isolationSide) : null
                        });
                    }
                });
            }
            // Otherwise use sections if available
            else if (sections.length > 0) {
                sections.forEach((section) => {
                    const sectionType = section.type || 'conduction';
                    
                    if (sectionType === 'insulation') {
                        steps.push({
                            step: stepNum++,
                            type: 'insulation',
                            description: 'Apply insulation layer',
                            icon: 'bi-record-circle',
                            isolation: null
                        });
                    } else if (sectionType === 'conduction') {
                        const partialWinding = section.partialWindings?.[0];
                        const windingName = partialWinding?.winding || section.name;
                        const winding = windings.find(w => w.name === windingName);
                        const totalTurns = winding?.numberTurns || 0;
                        
                        steps.push({
                            step: stepNum++,
                            type: 'winding',
                            description: `Wind ${toTitleCase(windingName)}: ${totalTurns} turns`,
                            icon: 'bi-arrow-repeat',
                            isolation: winding?.isolationSide ? toTitleCase(winding.isolationSide) : null
                        });
                    }
                });
            }
            
            return steps;
        },
        windingTerminations() {
            const windings = this.mas?.magnetic?.coil?.functionalDescription || [];
            // One step per connection, grouped by winding (in functionalDescription
            // order): "Start of"/"End of"/"Tap of" <winding> to <type> <pin>, e.g.
            // "Start of Primary to Pin 3". The end is the one the schematic draws; one that cannot be known is said.
            const result = [];
            windings.forEach((winding, index) => {
                const name = toTitleCase(winding.name?.toLowerCase() || `Winding ${index + 1}`);
                const connections = winding?.connections || [];
                const { ends } = resolveConnectionEnds(connections);
                connections.forEach((c, ci) => {
                    // Show only what the connection states: a missing type or pin is said, never invented.
                    const type = c.type == null ? 'connection of unstated type' : (connectionTypeLabels[c.type] ?? c.type);
                    const pin = (c.pinName != null && c.pinName !== '') ? c.pinName : '(pin not stated)';
                    result.push({
                        step: result.length + 1,
                        description: `${connectionEndLabels[ends[ci]] ?? 'Unstated end of'} ${name} to ${type} ${pin}`,
                        icon: 'bi-plug-fill'
                    });
                });
            });
            return result;
        },
        // The coil's electrical schematic: { svg, width, notes } as drawn, or { error } with the
        // reason when the coil's data cannot be drawn truthfully.
        coilSchematic() {
            try {
                const { svg, notes } = drawCoilSchematic(this.mas.magnetic.coil);
                // One viewBox unit per pixel, so its 11-unit text matches the datasheet's 11 px.
                const width = Number(svg.match(/viewBox="\S+ \S+ (\S+) \S+"/)[1]);
                return { svg, width, notes };
            } catch (error) {
                console.error('[MagneticSummary] The coil schematic cannot be drawn:', error);
                return { error: error.message.replace(/^coilSchematic: /, '') };
            }
        },
        performanceData() {
            const data = [];
            const outputs = this.mas?.outputs?.[0];
            
            const verdict = this.coreLossesVerdict;
            const values = this.coreValues;
            const power = (value) => {
                const aux = formatPower(value);
                return `${removeTrailingZeroes(aux.label, 3)} ${aux.unit}`;
            };
            // Core losses
            if (values.coreLosses?.verdict) {
                data.push({ parameter: 'Core Losses (Pcore)', value: verdict.message, error: true, state: verdict.state, key: 'CoreLosses' });
            }
            else if (values.coreLosses != null) {
                data.push({ parameter: 'Core Losses (Pcore)', value: power(values.coreLosses.value),
                            ...(values.coreLosses.marked ? { error: true, state: verdict.state, key: 'CoreLosses', title: verdict.message } : {}) });
            }

            // Winding losses breakdown
            if (outputs?.windingLosses?.windingLossesPerWinding) {
                let totalOhmic = 0, totalSkin = 0, totalProx = 0;
                outputs.windingLosses.windingLossesPerWinding.forEach(w => {
                    totalOhmic += w.ohmicLosses?.losses || 0;
                    totalSkin += (w.skinEffectLosses?.lossesPerHarmonic || []).reduce((a, b) => a + b, 0);
                    totalProx += (w.proximityEffectLosses?.lossesPerHarmonic || []).reduce((a, b) => a + b, 0);
                });
                
                const ohmicAux = formatPower(totalOhmic);
                const skinAux = formatPower(totalSkin);
                const proxAux = formatPower(totalProx);
                
                data.push({ parameter: 'Ohmic Losses', value: `${removeTrailingZeroes(ohmicAux.label, 3)} ${ohmicAux.unit}` });
                data.push({ parameter: 'Skin Effect Losses', value: `${removeTrailingZeroes(skinAux.label, 3)} ${skinAux.unit}` });
                data.push({ parameter: 'Proximity Losses', value: `${removeTrailingZeroes(proxAux.label, 3)} ${proxAux.unit}` });
            }
            
            // Total losses
            if (values.totalLosses?.verdict) {
                const totalText = {
                    missing: 'No total losses: the engine computed no core losses for this operating point.',
                }[verdict.state] ?? verdict.message;
                data.push({ parameter: 'Total Losses', value: totalText, isTotal: true, error: true, state: verdict.state, key: 'TotalLosses' });
            }
            else if (values.totalLosses != null) {
                data.push({ parameter: 'Total Losses', value: power(values.totalLosses.value), isTotal: true,
                            ...(values.totalLosses.marked ? { error: true, state: verdict.state, key: 'TotalLosses', title: verdict.message } : {}) });
            }
            
            return data;
        },
        windingPerformance() {
            const outputs = this.mas?.outputs?.[0];
            const windings = this.mas?.magnetic?.coil?.functionalDescription || [];
            
            if (!outputs?.windingLosses?.windingLossesPerWinding) return [];
            
            return windings.map((w, i) => {
                const wLoss = outputs.windingLosses.windingLossesPerWinding[i];
                const dcr = outputs.windingLosses.dcResistancePerWinding?.[i];
                const leak = this.leakageForWinding(i);
                
                const ohmicLoss = wLoss?.ohmicLosses?.losses || 0;
                const skinLoss = (wLoss?.skinEffectLosses?.lossesPerHarmonic || []).reduce((a, b) => a + b, 0);
                const proxLoss = (wLoss?.proximityEffectLosses?.lossesPerHarmonic || []).reduce((a, b) => a + b, 0);
                const totalLoss = ohmicLoss + skinLoss + proxLoss;
                
                const dcrAux = dcr ? formatResistance(dcr) : null;
                const lossAux = formatPower(totalLoss);
                const leakAux = leak ? formatInductance(leak.nominal || leak) : null;
                
                return {
                    name: toTitleCase(w.name?.toLowerCase() || `Winding ${i + 1}`),
                    dcr: dcrAux ? `${removeTrailingZeroes(dcrAux.label, 2)} ${dcrAux.unit}` : '-',
                    loss: `${removeTrailingZeroes(lossAux.label, 2)} ${lossAux.unit}`,
                    leakage: leakAux ? `${removeTrailingZeroes(leakAux.label, 2)} ${leakAux.unit}` : '-'
                };
            });
        },
        currentDate() {
            return new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
        },
        operatingPointData() {
            const opPoints = this.mas?.inputs?.operatingPoints || [];
            if (opPoints.length === 0) return null;
            
            const op = opPoints[0];
            const conditions = op.conditions || {};
            const excitations = op.excitationsPerWinding || [];
            const windings = this.mas?.magnetic?.coil?.functionalDescription || [];
            
            return {
                name: op.name || 'Operating Point 1',
                conditions: {
                    ambientTemperature: conditions.ambientTemperature,
                    ambientRelativeHumidity: conditions.ambientRelativeHumidity,
                    cooling: conditions.cooling?.fluid || null
                },
                excitations: excitations.map((ex, i) => {
                    const windingName = windings[i]?.name || `Winding ${i + 1}`;
                    const freq = ex.frequency;
                    const freqFormatted = freq 
                        ? (freq >= 1e6 ? `${(freq / 1e6).toFixed(1)} MHz` : freq >= 1e3 ? `${(freq / 1e3).toFixed(1)} kHz` : `${freq.toFixed(1)} Hz`)
                        : 'N/A';
                    
                    const voltage = ex.voltage;
                    const current = ex.current;
                    
                    // Voltage details
                    let voltageInfo = null;
                    if (voltage) {
                        const proc = voltage.processed || {};
                        const wf = voltage.waveform;
                        voltageInfo = {
                            label: proc.label || (wf?.ancillaryLabel) || 'Custom',
                            peakToPeak: proc.peakToPeak,
                            peak: proc.peak,
                            offset: proc.offset,
                            rms: proc.rms,
                            dutyCycle: proc.dutyCycle,
                            waveformData: wf?.data,
                            waveformTime: wf?.time
                        };
                    }
                    
                    // Current details
                    let currentInfo = null;
                    if (current) {
                        const proc = current.processed || {};
                        const wf = current.waveform;
                        currentInfo = {
                            label: proc.label || (wf?.ancillaryLabel) || 'Custom',
                            peakToPeak: proc.peakToPeak,
                            peak: proc.peak,
                            offset: proc.offset,
                            rms: proc.rms,
                            dutyCycle: proc.dutyCycle,
                            waveformData: wf?.data,
                            waveformTime: wf?.time
                        };
                    }
                    
                    return {
                        windingName: toTitleCase(windingName.toLowerCase()),
                        frequency: freqFormatted,
                        voltage: voltageInfo,
                        current: currentInfo
                    };
                })
            };
        }
    },
    watch: {
        // The storyline panel shows "Fix Errors" for a step that never reports; the
        // summary used to be one, so its last page always claimed something was wrong.
        missingRequirements: {
            handler(missing) {
                this.$emit("canContinue", missing.length === 0,
                    missing.map((item) => `The summary needs ${item}. Go back to the Magnetic Builder and complete the design.`));
            },
            immediate: true,
        },
        // MKF's verdict on the outputs shown, asked again whenever they change.
        'mas.outputs': {
            handler() {
                this.analyzeShownResults();
            },
            deep: true,
        },
    },
    mounted() {
        // ABT #162: never run computeTexts / recordDesign on a partial design.
        // computeTexts dereferences mas.magnetic.core... and recordDesign would
        // register a bogus "finished design". Fail loudly instead; the template
        // renders an explicit "design incomplete" panel.
        if (!this.isDesignComplete) {
            console.error(
                '[MagneticSummary] Cannot render summary — design is incomplete. Missing: '
                + this.missingRequirements.join(', ')
            );
            return;
        }
        this.computeTexts();
        this.analyzeShownResults();
        // Reaching the magnetic-adviser report = a finished design (screenshot-safe,
        // counted even if the user never downloads anything).
        recordDesign({ event_type: 'design_report', source: 'adviser', mas: this.mas });
    },
    methods: {
        analyzeShownResults() {
            if (!this.isDesignComplete) return;
            const request = ++this.resultFindingsRequest;
            this.resultFindings = null;
            this.resultFindingsError = null;
            this.coreHoldDescription = null;
            const taskQueue = useMagneticBuilderTaskQueueStore();
            taskQueue.analyzeResults(this.mas).then(async (findings) => {
                const held = findings.some((finding) => finding.code == 'CORE_ABOVE_MATERIAL_DATA_LIMIT' && finding.operatingPointIndex == 0);
                let holdDescription = null;
                if (held) {
                    // The hold's limit and the losses before it are not in the MAS outputs: Core
                    // Info's core-loss calculation states them, so ask it with Core Info's models.
                    const models = coreInfoModels(this.$userStore, useModelSettingsStore(), this.$stateStore.pendingSimulationModels);
                    if (!models.magneticFieldStrength || !models.magneticFieldStrengthFringingEffect) {
                        throw new Error('the magnetic field strength models are not loaded yet, so the core losses before the hold cannot be computed');
                    }
                    const data = await taskQueue.calculateCoreLosses(this.mas.magnetic, this.mas.inputs, 0, models);
                    if (data == null) {
                        throw new Error('the core of this design is not complete enough to compute its losses before the hold');
                    }
                    holdDescription = describeCoreHold(data.coreLossesData);
                }
                if (request == this.resultFindingsRequest) {
                    this.coreHoldDescription = holdDescription;
                    this.resultFindings = findings;
                }
            })
            .catch((error) => {
                if (request == this.resultFindingsRequest) this.resultFindingsError = error?.message || String(error);
                console.error('[MagneticSummary] analyze_results failed:', error);
            });
        },
        // Per-winding leakage (referred to the primary) for winding index i, tolerating both
        // producer shapes of outputs.leakageInductance.leakageInductancePerWinding:
        // - current engine (winding-indexed, N entries, 0 at the primary slot)
        // - legacy saved MAS (secondaries-only, N-1 entries)
        // Returns null for the primary and when no value exists (web bug reports #125/#134/#139).
        leakageForWinding(windingIndex) {
            if (windingIndex === 0) return null;
            const perWinding = this.mas?.outputs?.[0]?.leakageInductance?.leakageInductancePerWinding;
            if (!perWinding?.length) return null;
            const numberWindings = this.mas?.magnetic?.coil?.functionalDescription?.length || 0;
            const isWindingIndexed = perWinding.length === numberWindings;
            return perWinding[isWindingIndexed ? windingIndex : windingIndex - 1] ?? null;
        },
        plotModeChange(newMode) {
            this.plotMode = newMode;
        },
        swapIncludeFringing() {
            this.includeFringing = !this.includeFringing;
        },
        printDatasheet() {
            window.print();
        },
        generateWaveformPath(data, time, width = 120, height = 40) {
            if (!data || data.length < 2) return '';
            
            const padding = 4;
            const w = width - padding * 2;
            const h = height - padding * 2;
            
            // Normalize data to fit in the height
            const min = Math.min(...data);
            const max = Math.max(...data);
            const range = max - min || 1;
            
            // If we have time data, use it; otherwise distribute evenly
            const points = data.map((val, i) => {
                const t = time ? time[i] / Math.max(...time) : i / (data.length - 1);
                const x = padding + t * w;
                const y = padding + h - ((val - min) / range) * h;
                return { x, y };
            });
            
            // Build SVG path
            let path = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
            for (let i = 1; i < points.length; i++) {
                path += ` L ${points[i].x.toFixed(1)} ${points[i].y.toFixed(1)}`;
            }
            
            return path;
        },
        formatSignalValue(value, unit) {
            if (value == null) return '-';
            const aux = formatUnit(value, unit);
            return `${removeTrailingZeroes(aux.label, 2)} ${aux.unit}`;
        },
        async computeTexts() {
            // Keep original text computation for backward compatibility
            try {
                const materialName = this.mas.magnetic.core.functionalDescription.material;
                if (typeof materialName === 'string' || materialName instanceof String) {
                    var materialData = await this.taskQueueStore.getMaterialData(materialName);
                    this.mas.magnetic.core.functionalDescription.material = materialData;
                }
            } catch (error) {
                console.error("Error processing material data", error);
            }
        }
    }
}
</script>

<template>
    <!-- ABT #162: loud, explicit incomplete-design state. No silent blanks. -->
    <div v-if="!isDesignComplete" class="datasheet-incomplete" :data-cy="dataTestLabel + '-incomplete'">
        <i class="pi pi-exclamation-triangle datasheet-incomplete-icon"></i>
        <h2 class="datasheet-incomplete-title">Design incomplete</h2>
        <p class="datasheet-incomplete-text">
            The summary cannot be generated yet — this design is still missing:
        </p>
        <ul class="datasheet-incomplete-list">
            <li v-for="item in missingRequirements" :key="item">{{ item }}</li>
        </ul>
        <p class="datasheet-incomplete-text">
            Go back and complete the earlier steps (requirements, core, coil, and run the adviser/simulation) before opening the summary.
        </p>
    </div>
    <div v-else class="datasheet-wrapper">
        <!-- Exporters -->
        <CoreExporter v-model:visible="coreExporterVisible" :data-cy="dataTestLabel + '-CoreExporter'"/>
        <CoilExporter v-model:visible="coilExporterVisible" :data-cy="dataTestLabel + '-CoilExporter'" />
        <MASExporter v-model:visible="masExporterVisible" :data-cy="dataTestLabel + '-MASExporter'" />
        <CircuitSimulatorsExporter v-model:visible="circuitExporterVisible" :data-cy="dataTestLabel + '-CircuitSimulatorsExporter'" />

        <!-- Toolbar (hidden when printing) -->
        <div class="datasheet-toolbar d-print-none">
            <div class="toolbar-left">
                <button :data-cy="dataTestLabel + '-download-MAS-File-button'" class="summary-btn summary-btn-primary mr-2" @click="masExporterVisible = true">
                    <i class="pi pi-file-export mr-1"></i> MAS
                </button>
                <button class="summary-btn summary-btn-primary mr-2" @click="coreExporterVisible = true">
                    <i class="pi pi-box mr-1"></i> Core
                </button>
                <button class="summary-btn summary-btn-primary mr-2" @click="coilExporterVisible = true">
                    <i class="pi pi-link mr-1"></i> Coil
                </button>
                <button class="summary-btn summary-btn-danger" @click="circuitExporterVisible = true">
                    <i class="pi pi-microchip mr-1"></i> Circuit Sim
                </button>
            </div>
            <div class="toolbar-right">
                <button :data-cy="dataTestLabel + '-download-PDF-File-button'" class="summary-btn summary-btn-outline" @click="printDatasheet">
                    <i class="pi pi-print mr-1"></i> Print / Save PDF
                </button>
            </div>
        </div>

        <!-- Datasheet Content -->
        <div class="datasheet-container">
            <!-- Header Banner -->
            <div class="datasheet-header">
                <div class="header-content">
                    <div class="header-left">
                        <div class="header-badge">
                            <i class="pi pi-microchip"></i>
                            <span>Datasheet</span>
                        </div>
                        <h1 class="part-number">{{ partNumber }}</h1>
                        <p class="part-description">{{ partDescription }}</p>
                        <p class="part-type">{{ componentType }}</p>
                    </div>
                    <div class="header-right">
                        <div class="company-name">OpenMagnetics</div>
                        <div class="revision">{{ currentDate }}</div>
                    </div>
                </div>
            </div>

            <!-- Key Parameters Box -->
            <div class="key-params-box">
                <div class="key-param" v-for="param in keyParameters" :key="param.label">
                    <div class="key-param-icon"><i :class="'bi ' + param.icon"></i></div>
                    <div class="key-param-body">
                        <div class="param-label">{{ param.label }}</div>
                        <div class="param-value-row">
                            <span
                                v-if="param.error"
                                class="param-value param-value-error"
                                :class="{ 'text-danger': param.state != 'checking' }"
                                :data-cy="dataTestLabel + '-KeyParameter-' + param.key + '-' + param.state"
                                :title="param.error"
                            >{{ param.value }}</span>
                            <span v-else class="param-value">{{ param.value }}</span>
                            <span class="param-unit">{{ param.unit }}</span>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Visualizer Section -->
            <div class="section">
                <h3 class="section-title"><i class="pi pi-box"></i>Component Visualization</h3>
                <div class="visualizer-container">
                    <Magnetic2DVisualizer
                        :modelValue="mas"
                        :enableZoom="false"
                        :plotModeInit="plotMode"
                        :includeFringingInit="includeFringing"
                        @plotModeChange="plotModeChange"
                        @swapIncludeFringing="swapIncludeFringing"
                    />
                </div>
            </div>

            <!-- Electrical Specifications -->
            <div class="section">
                <h3 class="section-title"><i class="pi pi-bolt"></i>Electrical Specifications</h3>
                <table class="spec-table">
                    <thead>
                        <tr>
                            <th>Parameter</th>
                            <th>Symbol</th>
                            <th>Typical</th>
                            <th>Unit</th>
                            <th>Conditions</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="(spec, index) in electricalSpecs" :key="spec.parameter" :class="{ 'alt-row': index % 2 === 1 }">
                            <td>{{ spec.parameter }}</td>
                            <td class="symbol">{{ spec.symbol }}</td>
                            <td
                                v-if="spec.error"
                                class="typ-value param-val-error"
                                :class="{ 'text-danger': spec.state != 'checking' }"
                                :role="spec.state != 'checking' ? 'alert' : null"
                                :data-cy="dataTestLabel + '-ElectricalSpecs-' + spec.key + '-' + spec.state"
                                :title="spec.title"
                            >{{ spec.typ }}</td>
                            <td v-else class="typ-value">{{ spec.typ || '-' }}</td>
                            <td>{{ spec.unit }}</td>
                            <td class="conditions">{{ spec.conditions || '' }}</td>
                        </tr>
                    </tbody>
                </table>
            </div>

            <!-- Operating Point Details -->
            <div class="section" v-if="operatingPointData">
                <h3 class="section-title"><i class="pi pi-volume-up"></i>Operating Point Excitation</h3>
                <p class="test-conditions">
                    <template v-if="operatingPointData.conditions.ambientTemperature">
                        T<sub>amb</sub> = {{ operatingPointData.conditions.ambientTemperature }}°C
                    </template>
                    <template v-if="operatingPointData.conditions.ambientRelativeHumidity">
                        &nbsp;|&nbsp; RH = {{ (operatingPointData.conditions.ambientRelativeHumidity * 100).toFixed(0) }}%
                    </template>
                    <template v-if="operatingPointData.conditions.cooling">
                        &nbsp;|&nbsp; Cooling: {{ operatingPointData.conditions.cooling }}
                    </template>
                </p>
                
                <div v-for="(ex, idx) in operatingPointData.excitations" :key="idx" class="excitation-card">
                    <div class="excitation-header">
                        <span class="winding-badge">{{ ex.windingName }}</span>
                        <span class="frequency-badge">f = {{ ex.frequency }}</span>
                    </div>
                    
                    <div class="excitation-content">
                        <!-- Voltage -->
                        <div class="signal-block" v-if="ex.voltage">
                            <div class="signal-header voltage-header">
                                <i class="pi pi-bolt"></i> Voltage
                                <span class="waveform-label">{{ ex.voltage.label }}</span>
                            </div>
                            <div class="signal-details">
                                <div class="signal-params">
                                    <div class="signal-param" v-if="ex.voltage.peakToPeak != null">
                                        <span class="param-label">V<sub>pk-pk</sub></span>
                                        <span class="param-value">{{ formatSignalValue(ex.voltage.peakToPeak, 'V') }}</span>
                                    </div>
                                    <div class="signal-param" v-if="ex.voltage.peak != null">
                                        <span class="param-label">V<sub>pk</sub></span>
                                        <span class="param-value">{{ formatSignalValue(ex.voltage.peak, 'V') }}</span>
                                    </div>
                                    <div class="signal-param" v-if="ex.voltage.rms != null">
                                        <span class="param-label">V<sub>rms</sub></span>
                                        <span class="param-value">{{ formatSignalValue(ex.voltage.rms, 'V') }}</span>
                                    </div>
                                    <div class="signal-param" v-if="ex.voltage.offset != null">
                                        <span class="param-label">V<sub>offset</sub></span>
                                        <span class="param-value">{{ formatSignalValue(ex.voltage.offset, 'V') }}</span>
                                    </div>
                                    <div class="signal-param" v-if="ex.voltage.dutyCycle != null">
                                        <span class="param-label">Duty</span>
                                        <span class="param-value">{{ (ex.voltage.dutyCycle * 100).toFixed(1) }}%</span>
                                    </div>
                                </div>
                                <div class="waveform-preview" v-if="ex.voltage.waveformData?.length > 1">
                                    <svg viewBox="0 0 120 40" class="waveform-svg voltage-waveform" preserveAspectRatio="none">
                                        <line x1="4" y1="20" x2="116" y2="20" class="waveform-baseline"/>
                                        <path :d="generateWaveformPath(ex.voltage.waveformData, ex.voltage.waveformTime)"
                                              fill="none" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"/>
                                    </svg>
                                </div>
                            </div>
                        </div>
                        
                        <!-- Current -->
                        <div class="signal-block" v-if="ex.current">
                            <div class="signal-header current-header">
                                <i class="pi pi-volume-up"></i> Current
                                <span class="waveform-label">{{ ex.current.label }}</span>
                            </div>
                            <div class="signal-details">
                                <div class="signal-params">
                                    <div class="signal-param" v-if="ex.current.peakToPeak != null">
                                        <span class="param-label">I<sub>pk-pk</sub></span>
                                        <span class="param-value">{{ formatSignalValue(ex.current.peakToPeak, 'A') }}</span>
                                    </div>
                                    <div class="signal-param" v-if="ex.current.peak != null">
                                        <span class="param-label">I<sub>pk</sub></span>
                                        <span class="param-value">{{ formatSignalValue(ex.current.peak, 'A') }}</span>
                                    </div>
                                    <div class="signal-param" v-if="ex.current.rms != null">
                                        <span class="param-label">I<sub>rms</sub></span>
                                        <span class="param-value">{{ formatSignalValue(ex.current.rms, 'A') }}</span>
                                    </div>
                                    <div class="signal-param" v-if="ex.current.offset != null">
                                        <span class="param-label">I<sub>offset</sub></span>
                                        <span class="param-value">{{ formatSignalValue(ex.current.offset, 'A') }}</span>
                                    </div>
                                    <div class="signal-param" v-if="ex.current.dutyCycle != null">
                                        <span class="param-label">Duty</span>
                                        <span class="param-value">{{ (ex.current.dutyCycle * 100).toFixed(1) }}%</span>
                                    </div>
                                </div>
                                <div class="waveform-preview" v-if="ex.current.waveformData?.length > 1">
                                    <svg viewBox="0 0 120 40" class="waveform-svg current-waveform" preserveAspectRatio="none">
                                        <line x1="4" y1="20" x2="116" y2="20" class="waveform-baseline"/>
                                        <path :d="generateWaveformPath(ex.current.waveformData, ex.current.waveformTime)"
                                              fill="none" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"/>
                                    </svg>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Two Column: Core Data + Winding Data -->
            <div class="two-column-section">
                <div class="column">
                    <div class="section">
                        <h3 class="section-title"><i class="pi pi-box"></i>Core Data</h3>
                        <table class="data-table">
                            <tbody>
                                <tr v-for="(item, index) in coreData" :key="item.parameter" :class="{ 'alt-row': index % 2 === 1 }">
                                    <td class="param-name">{{ item.parameter }}</td>
                                    <td class="param-val">{{ item.value }}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    
                    <!-- Gapping Table -->
                    <div class="section" v-if="gappingData.length > 0">
                        <h3 class="section-title"><i class="pi pi-arrows-h"></i>Core Gapping</h3>
                        <table class="spec-table compact">
                            <thead>
                                <tr>
                                    <th>#</th>
                                    <th>Type</th>
                                    <th>Length</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="(gap, index) in gappingData" :key="gap.index" :class="{ 'alt-row': index % 2 === 1 }">
                                    <td>{{ gap.index }}</td>
                                    <td>{{ gap.type }}</td>
                                    <td>{{ gap.length }}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    
                    <!-- Material Data -->
                    <div class="section" v-if="materialData.length > 0">
                        <h3 class="section-title"><i class="pi pi-bolt"></i>Material Properties</h3>
                        <table class="data-table">
                            <tbody>
                                <tr v-for="(item, index) in materialData" :key="item.parameter" :class="{ 'alt-row': index % 2 === 1 }">
                                    <td class="param-name">{{ item.parameter }}</td>
                                    <td class="param-val">{{ item.value }}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>
                <div class="column">
                    <div class="section">
                        <h3 class="section-title"><i class="pi pi-database"></i>Winding Configuration</h3>
                        <table class="spec-table">
                            <thead>
                                <tr>
                                    <th>Winding</th>
                                    <th>Turns</th>
                                    <th>Parallels</th>
                                    <th>Wire</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="(w, index) in windingTable" :key="w.name" :class="{ 'alt-row': index % 2 === 1 }">
                                    <td>{{ w.name }}</td>
                                    <td>{{ w.turns }}</td>
                                    <td>{{ w.parallels }}</td>
                                    <td>{{ w.wire }}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    
                    <!-- Performance Analysis -->
                    <div class="section">
                        <h3 class="section-title"><i class="pi pi-gauge"></i>Performance Analysis</h3>
                        <p class="test-conditions">
                            Test Conditions: f = {{ operatingFrequency }}, T<sub>amb</sub> = {{ ambientTemperature }}
                        </p>
                        <table class="data-table">
                            <tbody>
                                <tr v-for="(item, index) in performanceData" :key="item.parameter" 
                                    :class="{ 'alt-row': index % 2 === 1, 'total-row': item.isTotal }">
                                    <td class="param-name">{{ item.parameter }}</td>
                                    <td
                                        v-if="item.error"
                                        class="param-val param-val-error"
                                        :class="{ 'text-danger': item.state != 'checking' }"
                                        :role="item.state != 'checking' ? 'alert' : null"
                                        :data-cy="dataTestLabel + '-Performance-' + item.key + '-' + item.state"
                                        :title="item.title"
                                    >{{ item.value }}</td>
                                    <td v-else class="param-val">{{ item.value }}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    
                    <!-- Winding Performance -->
                    <div class="section" v-if="windingPerformance.length > 0">
                        <h3 class="section-title"><i class="pi pi-chart-line"></i>Winding Performance</h3>
                        <table class="spec-table compact">
                            <thead>
                                <tr>
                                    <th>Winding</th>
                                    <th>DCR</th>
                                    <th>Loss</th>
                                    <th>Leakage (ref. primary)</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="(w, index) in windingPerformance" :key="w.name" :class="{ 'alt-row': index % 2 === 1 }">
                                    <td>{{ w.name }}</td>
                                    <td>{{ w.dcr }}</td>
                                    <td>{{ w.loss }}</td>
                                    <td>{{ w.leakage }}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            <!-- Winding Construction Steps -->
            <div class="section" v-if="isWoundMagnetic && windingConstructionSteps.length > 0">
                <h3 class="section-title"><i class="pi pi-list"></i>Winding Construction Steps</h3>
                <div class="construction-steps">
                    <div v-for="step in windingConstructionSteps" :key="step.step" 
                         class="construction-step" 
                         :class="{ 'step-insulation': step.type === 'insulation', 'step-winding': step.type === 'winding' }">
                        <div class="step-number">{{ step.step }}</div>
                        <div class="step-icon">
                            <i :class="'bi ' + step.icon"></i>
                        </div>
                        <div class="step-description">{{ step.description }}</div>
                        <div v-if="step.isolation" class="step-isolation" :title="'Isolation side: ' + step.isolation">
                            <i class="bi bi-shield-fill"></i>{{ step.isolation }}
                        </div>
                    </div>
                </div>
            </div>

            <!-- Winding Termination -->
            <div class="section" v-if="isWoundMagnetic && windingTerminations.length > 0" :data-cy="dataTestLabel + '-WindingTermination'">
                <h3 class="section-title"><i class="pi pi-link"></i>Winding Termination</h3>
                <div class="construction-steps">
                    <div v-for="step in windingTerminations" :key="step.step"
                         class="construction-step step-connection">
                        <div class="step-number">{{ step.step }}</div>
                        <div class="step-icon">
                            <i :class="'bi ' + step.icon"></i>
                        </div>
                        <div class="step-description">{{ step.description }}</div>
                    </div>
                </div>
            </div>

            <!-- Schematic -->
            <div class="section schematic-section" v-if="isWoundMagnetic" :data-cy="dataTestLabel + '-Schematic'">
                <h3 class="section-title"><i class="pi pi-sitemap"></i>Schematic</h3>
                <p v-if="coilSchematic.error" class="schematic-error" role="alert" :data-cy="dataTestLabel + '-Schematic-error'">
                    The schematic cannot be drawn: {{ coilSchematic.error }}.
                </p>
                <template v-else>
                    <!-- drawCoilSchematic escapes every name it takes from the MAS -->
                    <div class="schematic-drawing" :style="{ maxWidth: coilSchematic.width + 'px' }" v-html="coilSchematic.svg"></div>
                    <p v-for="note in coilSchematic.notes" :key="note.message" class="schematic-note" :data-cy="dataTestLabel + '-Schematic-note-' + note.code">{{ note.message }}</p>
                </template>
            </div>

            <div class="document-footer">
                <i class="pi pi-info-circle"></i>
                <span>Auto-generated from design specs and simulation. Verify before production use.</span>
                <span class="footer-brand">OpenMagnetics</span>
            </div>
        </div>
    </div>
</template>

<style scoped>
.datasheet-wrapper {
    background: var(--p-dark);
    min-height: 100vh;
    padding: 15px;
}

/* ABT #162: incomplete-design panel */
.datasheet-incomplete {
    background: var(--p-dark);
    min-height: 60vh;
    padding: 40px 15px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    color: var(--p-text-color, #eee);
}
.datasheet-incomplete-icon {
    font-size: 3rem;
    color: #e0a800;
    margin-bottom: 12px;
}
.datasheet-incomplete-title {
    margin: 0 0 8px 0;
    font-weight: 600;
}
.datasheet-incomplete-text {
    max-width: 520px;
    opacity: 0.85;
}
.datasheet-incomplete-list {
    text-align: left;
    display: inline-block;
    margin: 8px auto 16px auto;
    color: #ffca6b;
}

.datasheet-toolbar {
    max-width: 210mm;
    margin: 0 auto 15px auto;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0.6rem 0.85rem;
    background: linear-gradient(180deg,
        rgba(var(--p-primary-rgb), 0.06) 0%,
        rgba(var(--p-primary-rgb), 0.02) 100%),
        var(--p-dark);
    border: 1px solid rgba(var(--p-primary-rgb), 0.2);
    border-left: 3px solid rgba(var(--p-primary-rgb), 0.7);
    border-radius: 12px;
    box-shadow: 0 4px 14px rgba(var(--p-black-rgb), 0.35), inset 0 1px 0 rgba(var(--p-white-rgb), 0.05);
}

.toolbar-left, .toolbar-right {
    display: flex;
    gap: 8px;
}

.datasheet-container {
    font-family: 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
    max-width: 210mm;
    margin: 0 auto;
    padding: 0;
    background: var(--p-dark);
    color: var(--p-white);
    font-size: 11px;
    line-height: 1.4;
    box-shadow: 0 6px 24px rgba(var(--p-black-rgb), 0.5);
    border: 1px solid rgba(var(--p-primary-rgb), 0.18);
    border-radius: 12px;
    overflow: hidden;
}

/* Header */
.datasheet-header {
    background:
        linear-gradient(180deg,
            rgba(var(--p-primary-rgb), 0.1) 0%,
            rgba(var(--p-primary-rgb), 0.03) 100%),
        var(--p-dark);
    border-bottom: 1px solid rgba(var(--p-primary-rgb), 0.18);
    border-left: 3px solid rgba(var(--p-primary-rgb), 0.7);
    color: var(--p-white);
    padding: 18px 24px;
}

.header-content {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
}

.header-badge {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.2rem 0.55rem;
    background: rgba(var(--p-primary-rgb), 0.12);
    border: 1px solid rgba(var(--p-primary-rgb), 0.3);
    border-radius: 999px;
    color: var(--p-primary);
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    margin-bottom: 8px;
}

.header-badge i {
    filter: drop-shadow(0 0 4px rgba(var(--p-primary-rgb), 0.5));
}

.header-left .part-number {
    font-size: 24px;
    font-weight: 700;
    margin: 0 0 4px 0;
    letter-spacing: 0.3px;
    color: var(--p-white);
}

.header-left .part-description {
    font-size: 13px;
    margin: 0 0 2px 0;
    color: rgba(var(--p-white-rgb), 0.8);
}

.header-left .part-type {
    font-size: 11px;
    margin: 0;
    color: rgba(var(--p-white-rgb), 0.55);
}

.header-right {
    text-align: right;
}

.header-right .company-name {
    font-size: 14px;
    font-weight: 600;
    color: var(--p-primary);
    letter-spacing: 0.02em;
}

.header-right .revision {
    font-size: 10px;
    color: rgba(var(--p-white-rgb), 0.55);
    margin-top: 4px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
}

/* Key Parameters Box */
.key-params-box {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 0.5rem;
    padding: 12px 18px 14px;
    background: rgba(var(--p-primary-rgb), 0.03);
    border-bottom: 1px solid rgba(var(--p-primary-rgb), 0.18);
}

.key-param {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.5rem 0.7rem;
    background: rgba(var(--p-primary-rgb), 0.08);
    border: 1px solid rgba(var(--p-primary-rgb), 0.18);
    border-radius: 10px;
    transition: background 0.15s, border-color 0.15s;
}

.key-param:hover {
    background: rgba(var(--p-primary-rgb), 0.12);
    border-color: rgba(var(--p-primary-rgb), 0.3);
}

.key-param-icon {
    width: 1.8rem;
    height: 1.8rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: rgba(var(--p-primary-rgb), 0.18);
    border: 1px solid rgba(var(--p-primary-rgb), 0.4);
    border-radius: 999px;
    color: var(--p-primary);
    font-size: 0.85rem;
    flex-shrink: 0;
}

.key-param-body {
    display: flex;
    flex-direction: column;
    min-width: 0;
}

.key-param .param-label {
    font-size: 9px;
    color: rgba(var(--p-white-rgb), 0.65);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    font-weight: 600;
    line-height: 1.1;
}

.key-param .param-value-row {
    display: flex;
    align-items: baseline;
    gap: 4px;
    margin-top: 2px;
}

.key-param .param-value {
    font-size: 15px;
    font-weight: 700;
    color: var(--p-primary);
    line-height: 1.1;
}

.key-param .param-unit {
    font-size: 11px;
    color: rgba(var(--p-white-rgb), 0.55);
}

/* Sections */
.section {
    margin: 12px 20px;
}

.section-title {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 12px;
    font-weight: 600;
    color: var(--p-primary);
    margin: 0 0 8px 0;
    padding: 4px 0 4px 8px;
    border-left: 3px solid rgba(var(--p-primary-rgb), 0.7);
    border-bottom: 1px solid rgba(var(--p-primary-rgb), 0.25);
    letter-spacing: 0.04em;
    text-transform: uppercase;
}

.section-title i {
    font-size: 0.85rem;
    filter: drop-shadow(0 0 4px rgba(var(--p-primary-rgb), 0.5));
}

/* Two column layout */
.two-column-section {
    display: flex;
    gap: 20px;
    padding: 0 20px;
    margin-bottom: 10px;
}

.two-column-section .column {
    flex: 1;
}

.two-column-section .section {
    margin: 12px 0;
}

/* Visualizer */
.visualizer-container {
    background: var(--p-dark);
    border: 1px solid rgba(var(--p-white-rgb), 0.08);
    border-radius: 4px;
    min-height: 200px;
    overflow: hidden;
}

/* Shared table system (spec + data) */
.spec-table,
.data-table {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    font-size: 10px;
    background: rgba(var(--p-primary-rgb), 0.03);
    border: 1px solid rgba(var(--p-primary-rgb), 0.15);
    border-radius: 8px;
    overflow: hidden;
}

.spec-table.compact {
    font-size: 9px;
}

.spec-table th {
    background: rgba(var(--p-primary-rgb), 0.15);
    color: var(--p-primary);
    padding: 6px 10px;
    text-align: left;
    font-weight: 600;
    font-size: 9px;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    border-bottom: 1px solid rgba(var(--p-primary-rgb), 0.25);
}

.spec-table td,
.data-table td {
    padding: 5px 10px;
    border-bottom: 1px solid rgba(var(--p-white-rgb), 0.06);
}

.spec-table tr:last-child td,
.data-table tr:last-child td {
    border-bottom: none;
}

.spec-table .alt-row,
.data-table .alt-row {
    background: rgba(var(--p-primary-rgb), 0.07);
}

.spec-table .symbol {
    font-style: italic;
    color: rgba(var(--p-white-rgb), 0.7);
}

.spec-table .typ-value {
    font-weight: 600;
    color: var(--p-primary);
}

.spec-table .conditions {
    font-size: 9px;
    color: rgba(var(--p-white-rgb), 0.45);
}

.data-table .param-name {
    color: rgba(var(--p-white-rgb), 0.65);
}

.data-table .param-val {
    font-weight: 600;
    text-align: right;
    color: var(--p-white);
}

.data-table .total-row {
    font-weight: 700;
    background: rgba(var(--p-primary-rgb), 0.2) !important;
    color: var(--p-primary);
}

/* Test conditions */
.test-conditions {
    font-size: 10px;
    color: rgba(var(--p-white-rgb), 0.65);
    margin-bottom: 8px;
    font-style: italic;
}

/* Construction Steps */
.construction-steps {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
}

.construction-step {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    background: rgba(var(--p-primary-rgb), 0.1);
    border-radius: 4px;
    border-left: 3px solid var(--p-primary);
    flex: 1 1 calc(50% - 8px);
    min-width: 250px;
}

.construction-step.step-insulation {
    background: rgba(var(--p-warning-rgb), 0.1);
    border-left-color: rgb(var(--p-warning-rgb));
}

.construction-step.step-winding {
    background: rgba(var(--p-primary-rgb), 0.1);
    border-left-color: var(--p-primary);
}

.construction-step.step-connection {
    background: rgba(var(--p-success-rgb), 0.1);
    border-left-color: rgb(var(--p-success-rgb));
}

.step-number {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    background: var(--p-primary);
    color: var(--p-white);
    border-radius: 50%;
    font-size: 11px;
    font-weight: 700;
    flex-shrink: 0;
}

.step-insulation .step-number {
    background: rgb(var(--p-warning-rgb));
    color: var(--p-dark);
}

.step-icon {
    color: var(--p-primary);
    font-size: 14px;
    flex-shrink: 0;
}

.step-insulation .step-icon {
    color: rgb(var(--p-warning-rgb));
}

.step-description {
    font-size: 11px;
    color: var(--p-white);
}

.step-isolation {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    font-size: 10px;
    font-weight: 600;
    color: rgb(var(--p-info-rgb));
    background: rgba(var(--p-info-rgb), 0.12);
    border-radius: 10px;
    white-space: nowrap;
    flex-shrink: 0;
}

/* Schematic */
.schematic-section {
    break-inside: avoid;
}

.schematic-drawing {
    margin: 0 auto 8px;
    color: var(--p-white);
}

.schematic-drawing :deep(svg) {
    display: block;
    width: 100%;
    height: auto;
}

.schematic-note {
    margin: 0 0 2px 0;
    font-size: 10px;
    font-style: italic;
    color: rgba(var(--p-white-rgb), 0.65);
}

.schematic-error {
    margin: 0;
    font-weight: 600;
    color: var(--p-danger);
    overflow-wrap: anywhere;
}

/* Operating Point Excitation */
.excitation-card {
    background: rgba(var(--p-primary-rgb), 0.05);
    border: 1px solid rgba(var(--p-white-rgb), 0.08);
    border-radius: 6px;
    margin-bottom: 12px;
    overflow: hidden;
}

.excitation-header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    background: rgba(var(--p-primary-rgb), 0.15);
    border-bottom: 1px solid rgba(var(--p-white-rgb), 0.08);
}

.winding-badge {
    background: var(--p-primary);
    color: var(--p-white);
    padding: 2px 10px;
    border-radius: 12px;
    font-size: 11px;
    font-weight: 600;
}

.frequency-badge {
    font-size: 11px;
    color: rgba(var(--p-white-rgb), 0.65);
    font-style: italic;
}

.excitation-content {
    display: flex;
    gap: 15px;
    padding: 12px;
}

.signal-block {
    flex: 1;
    background: rgba(var(--p-dark-rgb), 0.5);
    border-radius: 4px;
    overflow: hidden;
}

.signal-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    font-size: 11px;
    font-weight: 600;
}

.signal-header.voltage-header {
    background: rgba(var(--p-warning-rgb), 0.2);
    color: rgb(var(--p-warning-rgb));
}

.signal-header.current-header {
    background: rgba(var(--p-primary-rgb), 0.2);
    color: var(--p-primary);
}

.signal-header .waveform-label {
    margin-left: auto;
    font-weight: 400;
    font-style: italic;
    opacity: 0.8;
}

.signal-details {
    display: flex;
    gap: 10px;
    padding: 8px 10px;
    align-items: center;
}

.signal-params {
    flex: 1;
    display: flex;
    flex-wrap: wrap;
    gap: 6px 12px;
}

.signal-param {
    display: flex;
    flex-direction: column;
    min-width: 60px;
}

.signal-param .param-label {
    font-size: 9px;
    color: rgba(var(--p-white-rgb), 0.45);
    text-transform: uppercase;
}

.signal-param .param-value {
    font-size: 11px;
    font-weight: 600;
    color: var(--p-white);
}

.waveform-preview {
    flex-shrink: 0;
    width: 140px;
    height: 48px;
    background:
        radial-gradient(circle at 50% 50%,
            rgba(var(--p-primary-rgb), 0.08) 0%,
            rgba(var(--p-dark-rgb), 0.9) 75%);
    border-radius: 6px;
    border: 1px solid rgba(var(--p-primary-rgb), 0.18);
    padding: 2px;
}

.waveform-svg {
    width: 100%;
    height: 100%;
    display: block;
    overflow: visible;
}

.waveform-baseline {
    stroke: rgba(var(--p-white-rgb), 0.15);
    stroke-width: 1;
    stroke-dasharray: 2 3;
}

.waveform-svg.voltage-waveform path {
    stroke: rgb(var(--p-warning-rgb));
    filter: drop-shadow(0 0 3px rgba(var(--p-warning-rgb), 0.5));
}

.waveform-svg.current-waveform path {
    stroke: var(--p-primary);
    filter: drop-shadow(0 0 3px rgba(var(--p-primary-rgb), 0.5));
}

/* Footer */
.document-footer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 20px;
    margin-top: 10px;
    border-top: 1px solid rgba(var(--p-primary-rgb), 0.15);
    background: rgba(var(--p-primary-rgb), 0.03);
    font-size: 9px;
    color: rgba(var(--p-white-rgb), 0.55);
    letter-spacing: 0.02em;
}

.document-footer i {
    color: rgba(var(--p-primary-rgb), 0.7);
    font-size: 10px;
}

.document-footer .footer-brand {
    margin-left: auto;
    color: var(--p-primary);
    font-weight: 600;
    letter-spacing: 0.05em;
}

/* A loss the summary does not show (core held at a data limit, or results not checked). */
.param-value-error {
    font-size: 0.85rem;
}

.param-val-error {
    font-weight: 600;
    white-space: normal;
}

/* Print styles */
@page {
    margin: 1.2cm;
    size: A4 portrait;
}

@media print {
    .datasheet-wrapper {
        background: var(--p-white);
        padding: 0;
    }

    .d-print-none {
        display: none !important;
    }

    .datasheet-container {
        box-shadow: none;
        max-width: 100%;
        background: var(--p-white);
        color: #212529;
        border: none;
    }
    
    .key-params-box {
        background: #f5f8fa;
    }
    
    .key-param .param-label,
    .key-param .param-unit {
        color: rgba(var(--p-white-rgb), 0.45);
    }
    
    .data-table .param-name,
    .schematic-note,
    .test-conditions {
        color: #495057;
    }
    
    .schematic-drawing,
    .schematic-error,
    .data-table .param-val {
        color: #212529;
    }
    
    .spec-table td,
    .data-table td {
        border-bottom-color: #dee2e6;
    }
    
    .spec-table .alt-row,
    .data-table .alt-row {
        background: #f5f8fa;
    }
    
    .data-table .total-row {
        background: #e3f2fd !important;
        color: #005f48;
    }
    
    .document-footer {
        border-top-color: #dee2e6;
        background: #f8f9fa;
        color: #495057;
    }

    .document-footer .footer-brand {
        color: #005f48;
    }
    
    .construction-step {
        background: #f5f8fa;
    }
    
    .construction-step.step-insulation {
        background: #fff3cd;
        border-left-color: #ffc107;
    }
    
    .step-description {
        color: #212529;
    }
    
    .step-insulation .step-number {
        background: #ffc107;
    }
    
    .step-insulation .step-icon {
        color: #856404;
    }
    
    .excitation-card {
        background: #f8f9fa;
        border-color: #dee2e6;
    }
    
    .excitation-header {
        background: #e9ecef;
        border-bottom-color: #dee2e6;
    }
    
    .frequency-badge {
        color: #495057;
    }
    
    .signal-block {
        background: var(--p-white);
    }
    
    .signal-header.voltage-header {
        background: #fff3cd;
        color: #856404;
    }
    
    .signal-header.current-header {
        background: #d4edda;
        color: #155724;
    }
    
    .signal-param .param-value {
        color: #212529;
    }
    
    .waveform-preview {
        background: #f8f9fa;
        border-color: #dee2e6;
    }
    
    .waveform-svg.voltage-waveform path {
        stroke: #856404;
    }
    
    .waveform-svg.current-waveform path {
        stroke: #155724;
    }
    
    .datasheet-header,
    .key-params-box,
    .spec-table th,
    .alt-row,
    .total-row,
    .construction-step,
    .step-number {
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
    }
    
    .section {
        page-break-inside: avoid;
        break-inside: avoid;
    }

    .two-column-section {
        page-break-inside: avoid;
        break-inside: avoid;
    }

    .spec-table {
        page-break-inside: avoid;
        break-inside: avoid;
    }

    .spec-table tr {
        page-break-inside: avoid;
        break-inside: avoid;
    }

    .construction-step {
        page-break-inside: avoid;
        break-inside: avoid;
    }

    .excitation-card {
        page-break-inside: avoid;
        break-inside: avoid;
    }

    .key-params-box {
        page-break-inside: avoid;
        break-inside: avoid;
    }

    .section + .section {
        break-before: auto;
    }
}

/* Responsive */
@media (max-width: 768px) {
    .two-column-section {
        flex-direction: column;
    }
    
    .key-params-box {
        flex-wrap: wrap;
    }
    
    .key-param {
        min-width: 80px;
    }
    
    .datasheet-toolbar {
        flex-direction: column;
        gap: 10px;
    }
    
    .toolbar-left, .toolbar-right {
        width: 100%;
        justify-content: center;
    }
    
    .excitation-content {
        flex-direction: column;
    }
    
    .signal-details {
        flex-direction: column;
        align-items: flex-start;
    }
    
    .waveform-preview {
        width: 100%;
        height: 50px;
    }
}

/* Modernized pill buttons */
.summary-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    padding: 0.35rem 0.85rem;
    border-radius: 999px;
    font-size: 0.78rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    border: 1px solid transparent;
    cursor: pointer;
    transition: filter 0.15s, box-shadow 0.2s, transform 0.1s, background 0.15s, color 0.15s;
    white-space: nowrap;
    text-decoration: none;
    line-height: 1.15;
}

.summary-btn:hover:not(:disabled) {
    filter: brightness(1.12);
    transform: translateY(-1px);
}

.summary-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
}

.summary-btn-primary {
    background: linear-gradient(135deg,
        color-mix(in srgb, var(--p-primary) 115%, transparent 0%) 0%,
        var(--p-primary) 55%,
        rgb(var(--p-primary-rgb) / 0.85) 100%);
    color: var(--p-white);
    border: 1px solid color-mix(in srgb, var(--p-primary) 70%, var(--p-white) 30%);
    box-shadow:
        0 0 0 1px rgb(var(--p-primary-rgb) / 0.35),
        0 2px 8px rgb(var(--p-primary-rgb) / 0.4),
        inset 0 1px 0 rgba(var(--p-white-rgb), 0.3);
    text-shadow: 0 1px 1px rgba(var(--p-dark-rgb), 0.25);
}

.summary-btn-success {
    background: linear-gradient(135deg,
        color-mix(in srgb, var(--p-success) 115%, transparent 0%) 0%,
        var(--p-success) 55%,
        rgb(var(--p-success-rgb) / 0.85) 100%);
    color: var(--p-white);
    border: 1px solid color-mix(in srgb, var(--p-success) 70%, var(--p-white) 30%);
    box-shadow:
        0 0 0 1px rgb(var(--p-success-rgb) / 0.35),
        0 2px 8px rgb(var(--p-success-rgb) / 0.4),
        inset 0 1px 0 rgba(var(--p-white-rgb), 0.3);
    text-shadow: 0 1px 1px rgba(var(--p-dark-rgb), 0.25);
}

.summary-btn-danger {
    background: rgb(var(--p-danger-rgb) / 0.2);
    border: 1px solid rgb(var(--p-danger-rgb) / 0.55);
    color: var(--p-danger);
    box-shadow: 0 1px 4px rgba(var(--p-dark-rgb), 0.25);
}

.summary-btn-danger:hover:not(:disabled) {
    background: rgb(var(--p-danger-rgb) / 0.3);
    border-color: rgb(var(--p-danger-rgb) / 0.75);
}

.summary-btn-outline {
    background: rgba(var(--p-white-rgb), 0.08);
    border: 1px solid rgba(var(--p-white-rgb), 0.22);
    color: var(--p-white);
    box-shadow: 0 1px 4px rgba(var(--p-dark-rgb), 0.25);
}

.summary-btn-outline:hover:not(:disabled) {
    background: rgba(var(--p-white-rgb), 0.14);
    border-color: rgba(var(--p-white-rgb), 0.35);
    color: var(--p-white);
}
</style>
