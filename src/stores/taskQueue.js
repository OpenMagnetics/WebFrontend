import { recordAdviserRun } from 'WebSharedComponents/assets/js/telemetry.js'
// Used at call time only (kirchhoffHandoff imports this store), so the import cycle is harmless.
import { masIsBuildable } from '/src/composables/kirchhoffHandoff'
import { defineStore } from 'pinia'
import { applyWindingPlacementSetting, waitForMkf, startSearchEngine, isWorkerMode, updateEngineSettings, queueEngineSettingsTask } from 'WebSharedComponents/assets/js/mkfRuntime'
// Converter design + ngspice simulation moved from webMKF (magnetics-only now) to webKirchhoff.
// In the converter wizard methods below, the `mkf` local is the webKirchhoff proxy (waitForKirchhoff),
// NOT the magnetics module. Its proxy accepts the legacy per-topology function names
// (calculate_<topo>_inputs / simulate_<topo>_ideal_waveforms / generate_<topo>_ngspice_circuit) and
// reshapes webKirchhoff's process_converter/design_tas output back to the legacy contract — see
// kirchhoffRuntime.js. The current transformer, CMC and DMC methods below also run on webKirchhoff
// (waitForKirchhoff): their requirement synthesis and ngspice decks live in Kirchhoff, not MKF.
// Magnetics methods (extract_operating_point, calculate_advised_*, mas_autocomplete, load_*) stay on
// webMKF via waitForMkf().
import { waitForKirchhoff } from 'WebSharedComponents/assets/js/kirchhoffRuntime'
import { assertValidMas } from 'WebSharedComponents/assets/js/masValidator.js'
import { DETAILS_SEPARATOR } from 'WebSharedComponents/assets/js/noticeText.js'
import { withoutNulls } from 'WebSharedComponents/assets/js/utils'
import { unitSystem } from 'WebSharedComponents/assets/js/units.js'
import { loadPartsIntoEngine } from '/src/assets/js/engineParts.js'
import { useEngineDiagnosticsStore } from '/src/stores/engineDiagnostics'
import { useInventoryStore, ENGINE_HAS_CONTEXT_ADVISERS } from '../stores/inventory'
import { requireInventoryInEngine } from '/MagneticBuilder/src/stores/inventoryInEngine.js'
import { requireAdviserExcitations, requireCoreAdviseMode } from 'WebSharedComponents/assets/js/adviserInputs.js'

// MAS sentry. Validates an outgoing payload against the generated MAS schema
// (via quicktype's `Convert.to*`) before we hand it to the WASM. Loud failure
// here is far cheaper to diagnose than a generic "Input JSON does not conform
// to schema!" coming back from C++ MAS.hpp deserialization.
//
// `where`: short label for the call site (e.g. "calculateAdvisedCores").
// `kind`:  one of "Mas" | "Inputs" | "Magnetic" | "Coil" | "Wire".
// `obj`:   the JS object we are about to JSON.stringify and send to WASM.
//
// We never silently downgrade — on failure we throw with the full quicktype
// error message (which includes the offending field path).
// What each sentry-guarded call is, as the user knows it.
const SENTRY_CALLS = {
    masAutocomplete: 'the design could not be completed',
    magneticAutocomplete: 'the magnetic could not be completed',
    calculateAdvisedCores: 'the core adviser was not run',
    calculateAdvisedMagnetics: 'the magnetic adviser was not run',
    getMaximumDimensions: 'its dimensions were not calculated',
    calculateLeakageInductance: 'the leakage inductance was not calculated',
    exportMagneticAsSubcircuit: 'the SPICE subcircuit was not exported',
    exportMagneticAsSymbol: 'the schematic symbol was not exported',
    simulateFlybackWithMagnetic: 'the flyback simulation was not run',
};

/** The wire standard of the user's unit system, on the engine settings the wire advise reads. */
function setPreferredWireStandard(settings) {
    if (!('preferredWireStandard' in settings)) {
        throw new Error('Engine settings do not expose preferredWireStandard: libMKF is older than the wire-standard preference');
    }
    settings.preferredWireStandard = unitSystem() === 'imperial' ? 'NEMA MW 1000 C' : 'IEC 60317';
}

function masSentry(where, kind, obj) {
    // Sentry-local cleaner. Recursively strips keys whose value is `null`,
    // `"null"`, or `undefined` from objects (not arrays). Quicktype's optional
    // fields are decoded as `u(undefined, ...)` and reject explicit `null`.
    // We INTENTIONALLY do NOT strip empty arrays or empty objects: required
    // array fields (e.g. `outputs`) must remain present even when empty.
    function stripNulls(v) {
        if (Array.isArray(v)) {
            for (const item of v) stripNulls(item);
            return v;
        }
        if (v && typeof v === 'object') {
            for (const k of Object.keys(v)) {
                const val = v[k];
                if (val === null || val === 'null' || val === undefined) {
                    delete v[k];
                } else {
                    stripNulls(val);
                }
            }
        }
        return v;
    }
    try {
        const cleaned = stripNulls(JSON.parse(JSON.stringify(obj)));
        // The real MAS JSON Schema (ABT #1388), not only quicktype's type check:
        // bounds, patterns, const and oneOf included.
        assertValidMas(kind, cleaned, where);
    } catch (e) {
        const cleaned = stripNulls(JSON.parse(JSON.stringify(obj)));
        const dr = cleaned?.inputs?.designRequirements ?? cleaned?.designRequirements ?? cleaned;
        const drKeys = dr ? Object.keys(dr) : '<no DR>';
        const drApp = dr ? ('application' in dr ? `application=${JSON.stringify(dr.application)}` : '<no application key>') : '';
        const msg = `[MAS sentry @ ${where}/${kind}] Frontend produced invalid payload: ${e.message} | DR keys: ${JSON.stringify(drKeys)} | ${drApp}`;
        // eslint-disable-next-line no-console
        console.error(msg);
        const call = SENTRY_CALLS[where];
        if (call == null) {
            throw new Error(`[MAS sentry] no description of the call '${where}' for the user: add it to SENTRY_CALLS. ${msg}`);
        }
        // masValidator words the violations; its own report follows ' Details: ', and is the
        // detail of this message too (the Engine log shows it as a tooltip).
        // At most 8 of them, as the load dialog does; the full report is the detail.
        const sentences = Array.isArray(e.masSchemaSentences) ? e.masSchemaSentences : [];
        const inWords = sentences.length === 0 ? ''
            : ` ${sentences.slice(0, 8).join(' ')}${sentences.length > 8 ? ` (and ${sentences.length - 8} more)` : ''}`;
        const separator = e.message.indexOf(DETAILS_SEPARATOR);
        const technical = separator >= 0 ? e.message.slice(separator + DETAILS_SEPARATOR.length) : e.message;
        throw new Error(`The design does not follow the MAS format, so ${call}.${inWords} `
            + 'Correct these values, or report this design if you did not set them.'
            + `${DETAILS_SEPARATOR}[MAS sentry @ ${where}/${kind}] ${technical} | DR keys: ${JSON.stringify(drKeys)} | ${drApp}`);
    }
}

/**
 * Convert Embind vector or array to JS array.
 * In worker mode, vectors are already converted to arrays.
 * In main-thread mode, we need to iterate using .size() and .get()
 */
function toArray(vectorOrArray) {
    if (vectorOrArray == null) return [];
    
    // Already a JS array (worker mode)
    if (Array.isArray(vectorOrArray)) {
        return vectorOrArray;
    }
    
    // Embind vector (main-thread mode)
    if (typeof vectorOrArray.size === 'function') {
        const arr = [];
        for (let i = 0; i < vectorOrArray.size(); i++) {
            arr.push(vectorOrArray.get(i));
        }
        return arr;
    }
    
    // Unknown type, return as-is
    return vectorOrArray;
}

/**
 * WebFrontend Task Queue Store
 * 
 * This store provides a centralized way to call MKF methods,
 * supporting both Web Worker mode and main-thread mode.
 * 
 * Each method follows the pattern:
 * 1. Wait for MKF to be ready
 * 2. Call the MKF method
 * 3. Parse/process the result
 * 4. Emit an action callback for reactive updates
 * 5. Return the result
 */
export const useTaskQueueStore = defineStore('taskQueue', {
    state: () => ({
        task_standard_response_delay: 20
    }),
    actions: {
        // ==========================================
        // Core/Material Data Methods
        // ==========================================

        coreDataCalculated(success = true, dataOrMessage = '') {
        },

        async calculateCoreData(core, resolveUnspecifiedDimensions = false) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const coreResult = await mkf.calculate_core_data(JSON.stringify(core), resolveUnspecifiedDimensions);
            if (coreResult.startsWith('Exception')) {
                setTimeout(() => { this.coreDataCalculated(false, coreResult); }, this.task_standard_response_delay);
                throw new Error(coreResult);
            }
            const coreData = JSON.parse(coreResult);
            setTimeout(() => { this.coreDataCalculated(true, coreData); }, this.task_standard_response_delay);
            return coreData;
        },

        materialDataGotten(success = true, dataOrMessage = '') {
        },

        async getMaterialData(materialName) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const materialResult = await mkf.get_material_data(materialName);
            if (materialResult.startsWith('Exception')) {
                setTimeout(() => { this.materialDataGotten(false, materialResult); }, this.task_standard_response_delay);
                throw new Error(materialResult);
            }
            const materialData = JSON.parse(materialResult);
            setTimeout(() => { this.materialDataGotten(true, materialData); }, this.task_standard_response_delay);
            return materialData;
        },

        // MKF's verdict on a core material alone, without a design (check_core_material): a material
        // name in the library or a full CoreMaterial (e.g. the copy a stored design embeds). Returns
        // {material, valid, problems: [{code, property, message, engineMessage, temperature, frequency}],
        // coverage, notChecked}; each problem carries the error code the design calculation throws
        // when it refuses the material there. For the loader's verdict on a stored material copy
        // (services/coreMaterialFreshness.js); nothing listens to this one.
        async checkCoreMaterial(material) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const argument = typeof material === 'string' ? material : JSON.stringify(withoutNulls(material));
            const result = await mkf.check_core_material(argument);
            if (result.startsWith('Exception')) {
                throw new Error(result);
            }
            return JSON.parse(result);
        },

        // Two copies of a core material priced with the design's core-loss path at points taken
        // from the REFERENCE copy's own data (compare_core_material_volumetric_losses). Each is a
        // material name in the library or a full CoreMaterial. Returns {reference, other,
        // pointsSource, points: [{frequency, magneticFluxDensityPeak, temperature, reference:
        // {volumetricLosses, code, message}, other: {...}, relativeDifference}],
        // maximumAbsoluteRelativeDifference, pointsRefusedByReference, pointsRefusedByOther}.
        async compareCoreMaterialVolumetricLosses(reference, other) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const argument = (material) => typeof material === 'string' ? material : JSON.stringify(withoutNulls(material));
            const result = await mkf.compare_core_material_volumetric_losses(argument(reference), argument(other));
            if (result.startsWith('Exception')) {
                throw new Error(result);
            }
            return JSON.parse(result);
        },

        coreTemperatureDependantParametersGotten(success = true, dataOrMessage = '') {
        },

        async getCoreTemperatureDependantParameters(core, temperature) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.get_core_temperature_dependant_parameters(JSON.stringify(core), temperature);
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.coreTemperatureDependantParametersGotten(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const data = JSON.parse(result);
            setTimeout(() => { this.coreTemperatureDependantParametersGotten(true, data); }, this.task_standard_response_delay);
            return data;
        },

        masAutocompleted(success = true, dataOrMessage = '') {
        },

        async masAutocomplete(mas, flag = false, settings = {}) {
            const mkf = await waitForMkf();
            await mkf.ready;

            masSentry('masAutocomplete', 'Mas', mas);
            await applyWindingPlacementSetting(mkf, mas.magnetic?.coil);
            const result = await mkf.mas_autocomplete(JSON.stringify(mas), flag, JSON.stringify(settings));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.masAutocompleted(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const masResult = JSON.parse(result);
            setTimeout(() => { this.masAutocompleted(true, masResult); }, this.task_standard_response_delay);
            return masResult;
        },

        magneticAutocompleted(success = true, dataOrMessage = '') {
        },

        // Completes a magnetic on its own (core processed, wires and bobbin resolved), without
        // the inputs: what is left to do for a design whose operating points MKF refuses.
        async magneticAutocomplete(magnetic, settings = {}) {
            const mkf = await waitForMkf();
            await mkf.ready;

            masSentry('magneticAutocomplete', 'Magnetic', magnetic);
            await applyWindingPlacementSetting(mkf, magnetic.coil);
            const result = await mkf.magnetic_autocomplete(JSON.stringify(magnetic), JSON.stringify(settings));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.magneticAutocompleted(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const magneticResult = JSON.parse(result);
            setTimeout(() => { this.magneticAutocompleted(true, magneticResult); }, this.task_standard_response_delay);
            return magneticResult;
        },

        // ==========================================
        // Settings Methods
        // ==========================================

        settingsGotten(success = true, dataOrMessage = '') {
        },

        async getSettings() {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.get_settings();
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.settingsGotten(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const settings = JSON.parse(result);
            setTimeout(() => { this.settingsGotten(true, settings); }, this.task_standard_response_delay);
            return settings;
        },

        settingsSet(success = true, dataOrMessage = '') {
        },

        /**
         * The wire standard follows the profile unit system (ABT #1110): IEC 60317
         * under SI, NEMA MW 1000 C under imperial. The magnetic and core advisers
         * wind their candidates with MKF's coil adviser, which only offers wires of
         * the engine's preferred standard, so it is set for every advise: inside the
         * settings queue, together with the advise call itself, so no other settings
         * writer can put the other standard back in between (ABT #1660).
         */
        withPreferredWireStandard(mkf, engineCall) {
            return updateEngineSettings(mkf, setPreferredWireStandard, engineCall);
        },

        /** Run `search` on an engine of its own, loaded as the app's is, and end that engine. */
        async onSearchEngine(search, signal) {
            const diagnostics = useEngineDiagnosticsStore();
            const engine = await startSearchEngine(async (own) => {
                await loadPartsIntoEngine(own);
                const settings = JSON.parse(await own.get_settings());
                setPreferredWireStandard(settings);
                await own.set_settings(JSON.stringify(settings));
            }, signal);
            try {
                const collecting = await diagnostics.armSearchEngine(engine.mkf);
                const result = await search(engine.mkf);
                if (collecting) await diagnostics.drain(engine.mkf);
                return result;
            }
            finally {
                engine.close();
            }
        },

        async setSettings(settings) {
            const mkf = await waitForMkf();
            await mkf.ready;

            await queueEngineSettingsTask(() => mkf.set_settings(JSON.stringify(settings)));
            setTimeout(() => { this.settingsSet(true, settings); }, this.task_standard_response_delay);
            return settings;
        },

        /**
         * Change some engine settings without overwriting anyone else's: `change`
         * sets its fields on the current settings (see updateEngineSettings).
         */
        async updateSettings(change) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const settings = await updateEngineSettings(mkf, change);
            setTimeout(() => { this.settingsSet(true, settings); }, this.task_standard_response_delay);
            return settings;
        },

        // ==========================================
        // Adviser Methods
        // ==========================================

        advisedCoresCalculated(success = true, dataOrMessage = '') {
        },

        // Every run is recorded with its number of results, or its failure (ABT #3504).
        async calculateAdvisedCores(inputs, weights, count, mode) {
            return recordAdviserRun({ source: 'core_adviser', run: () => this.calculateAdvisedCoresInEngine(inputs, weights, count, mode), countOf: (result) => result.data.length });
        },

        async calculateAdvisedCoresInEngine(inputs, weights, count, mode) {
            const mkf = await waitForMkf();
            await mkf.ready;

            // Deep-clone so nothing below mutates the caller's MAS store
            inputs = JSON.parse(JSON.stringify(inputs));

            // Bad inputs throw, naming the operating point and winding, instead
            // of being rewritten to a default the user never chose (ABT #1417).
            const modeString = requireCoreAdviseMode(mode);
            requireAdviserExcitations(inputs);

            masSentry('calculateAdvisedCores', 'Inputs', inputs);
            // Inventory scoping: with scope 'only', run against the account
            // inventory through the engine's LibraryContext instead of the
            // public catalog (the context is loaded on engine init /
            // scope change by inventory.applyScope).
            const inventoryStore = useInventoryStore();
            let result;
            if (inventoryStore.scope === 'only') {
                if (!ENGINE_HAS_CONTEXT_ADVISERS) {
                    throw new Error("Inventory-only advising needs the next engine update (gate in inventory.js)");
                }
                await requireInventoryInEngine(mkf);
                result = await this.withPreferredWireStandard(mkf, () => mkf.calculate_advised_cores_with_context(
                    JSON.stringify(inputs), JSON.stringify(weights), count, modeString, '{}', true));
            } else {
                result = await this.withPreferredWireStandard(mkf, () => mkf.calculate_advised_cores(JSON.stringify(inputs), JSON.stringify(weights), count, modeString));
            }
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.advisedCoresCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const advisedCores = JSON.parse(result);
            setTimeout(() => { this.advisedCoresCalculated(true, advisedCores); }, this.task_standard_response_delay);
            return advisedCores;
        },

        advisedMagneticsCalculated(success = true, dataOrMessage = '') {
        },

        // Every run is recorded with its number of results, or its failure (ABT #3504).
        /**
         * `signal` given: the search runs on an engine of its own, so the app's engine keeps answering meanwhile,
         * and aborting the signal cancels it (it then throws an error whose kind is 'cancelled').
         */
        async calculateAdvisedMagnetics(inputs, weights, count, mode, signal = null) {
            // Counted as the user sees them: designs that failed MKF's validity filters are not offered (ABT #260).
            return recordAdviserRun({ source: 'magnetic_adviser', run: () => this.calculateAdvisedMagneticsInEngine(inputs, weights, count, mode, signal),
                                      countOf: (result) => result.data.filter((datum) => masIsBuildable(datum.mas)).length });
        },

        async calculateAdvisedMagneticsInEngine(inputs, weights, count, mode, signal = null) {
            const mkf = await waitForMkf();
            if (signal == null) await mkf.ready;

            // Deep-clone so nothing below mutates the caller's MAS store
            inputs = JSON.parse(JSON.stringify(inputs));

            // Transform weights keys from UPPERCASE to Title Case for MKF compatibility
            const weightsMapping = {
                'COST': 'Cost',
                'LOSSES': 'Losses',
                'DIMENSIONS': 'Dimensions',
                'EFFICIENCY': 'Efficiency',
                'AREA_PRODUCT': 'Area Product',
                'ENERGY_STORED': 'Energy Stored',
                'ESTIMATED_COST': 'Estimated Cost',
                'CORE_AND_DC_LOSSES': 'Core And DC Losses',
                'CORE_DC_AND_SKIN_LOSSES': 'Core DC And Skin Losses',
                'LOSSES_NO_PROXIMITY': 'Losses No Proximity',
                'CORE_MINIMUM_IMPEDANCE': 'Core Minimum Impedance',
                'AREA_NO_PARALLELS': 'Area No Parallels'
            };
            
            const transformedWeights = {};
            for (const [key, value] of Object.entries(weights)) {
                const transformedKey = weightsMapping[key] || key;
                transformedWeights[transformedKey] = value;
            }
            
            // Bad inputs throw, naming the operating point and winding, instead
            // of being rewritten to a default the user never chose (ABT #1417).
            const modeString = requireCoreAdviseMode(mode);
            requireAdviserExcitations(inputs);

            masSentry('calculateAdvisedMagnetics', 'Inputs', inputs);
            // Inventory scoping — see calculateAdvisedCores.
            const inventoryStore = useInventoryStore();
            const onlyInventory = inventoryStore.scope === 'only';
            if (onlyInventory) {
                if (!ENGINE_HAS_CONTEXT_ADVISERS) {
                    throw new Error("Inventory-only advising needs the next engine update (gate in inventory.js)");
                }
            }
            const search = async (engine) => {
                if (onlyInventory) await requireInventoryInEngine(engine);
                return onlyInventory ? engine.calculate_advised_magnetics_with_context(
                    JSON.stringify(inputs), JSON.stringify(transformedWeights), count, modeString, '{}', true)
                : engine.calculate_advised_magnetics(JSON.stringify(inputs), JSON.stringify(transformedWeights), count, modeString);
            };
            const result = signal == null
                ? await this.withPreferredWireStandard(mkf, () => search(mkf))
                : await this.onSearchEngine(search, signal);
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.advisedMagneticsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const advisedMagnetics = JSON.parse(result);
            setTimeout(() => { this.advisedMagneticsCalculated(true, advisedMagnetics); }, this.task_standard_response_delay);
            return advisedMagnetics;
        },

        // ==========================================
        // Waveform Processing Methods
        // ==========================================

        harmonicsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateHarmonics(waveform, frequency) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.calculate_harmonics(JSON.stringify(waveform), frequency);
            if (result.startsWith("Exception")) {
                setTimeout(() => { this.harmonicsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            // WASM returns pre-allocated arrays padded with nulls — strip them at the source
            const harmonics = this._sanitizeHarmonics(JSON.parse(result));
            setTimeout(() => { this.harmonicsCalculated(true, harmonics); }, this.task_standard_response_delay);
            return harmonics;
        },

        processedCalculated(success = true, dataOrMessage = '') {
        },

        async calculateProcessed(harmonics, waveform) {
            const mkf = await waitForMkf();
            await mkf.ready;

            // Sanitize harmonics: strip null entries that cause WASM type errors
            const sanitizedHarmonics = this._sanitizeHarmonics(harmonics);
            const result = await mkf.calculate_processed(JSON.stringify(sanitizedHarmonics), JSON.stringify(waveform));
            if (result.startsWith("Exception")) {
                setTimeout(() => { this.processedCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const processed = JSON.parse(result);
            setTimeout(() => { this.processedCalculated(true, processed); }, this.task_standard_response_delay);
            return processed;
        },

        basicProcessedDataCalculated(success = true, dataOrMessage = '') {
        },

        async calculateBasicProcessedData(waveform) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.calculate_basic_processed_data(JSON.stringify(waveform));
            if (result.startsWith("Exception")) {
                setTimeout(() => { this.basicProcessedDataCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const processed = JSON.parse(result);
            setTimeout(() => { this.basicProcessedDataCalculated(true, processed); }, this.task_standard_response_delay);
            return processed;
        },

        waveformCreated(success = true, dataOrMessage = '') {
        },

        async createWaveform(processed, frequency) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.create_waveform(JSON.stringify(processed), frequency);
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.waveformCreated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveform = JSON.parse(result);
            setTimeout(() => { this.waveformCreated(true, waveform); }, this.task_standard_response_delay);
            return waveform;
        },

        currentSignConventionAssessed(success = true, dataOrMessage = '') {
        },

        // Every operating point whose currents have the wrong sign for `calculation` (CurrentSignCalculation), as
        // [{operatingPointIndex, windingIndices}]: a refusal names only the first (ABT #3527).
        async assessCurrentSignConvention(inputs, magnetic, calculation) {
            const mkf = await waitForMkf();
            await mkf.ready;

            // MKF refuses an explicit null for an absent optional.
            const payload = (value) => JSON.stringify(value, (key, each) => each === null ? undefined : each);
            const result = await mkf.assess_current_sign_convention(payload(inputs), payload(magnetic), calculation);
            if (result.startsWith("Exception")) {
                setTimeout(() => { this.currentSignConventionAssessed(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const violations = JSON.parse(result);
            setTimeout(() => { this.currentSignConventionAssessed(true, violations); }, this.task_standard_response_delay);
            return violations;
        },

        excitationCurrentInverted(success = true, dataOrMessage = '') {
        },

        // The excitation with every sample of its current negated; MKF recalculates the current's harmonics and
        // processed data and labels it custom, so nothing redraws it in the shape it had (ABT #3527).
        async invertExcitationCurrent(excitation) {
            const mkf = await waitForMkf();
            await mkf.ready;

            // MKF refuses an explicit null for an absent optional.
            const payload = JSON.stringify(excitation, (key, value) => value === null ? undefined : value);
            const result = await mkf.invert_excitation_current(payload);
            if (result.startsWith("Exception")) {
                setTimeout(() => { this.excitationCurrentInverted(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inverted = JSON.parse(result);
            setTimeout(() => { this.excitationCurrentInverted(true, inverted); }, this.task_standard_response_delay);
            return inverted;
        },

        waveformScaled(success = true, dataOrMessage = '') {
        },

        async scaleWaveformTimeToFrequency(waveform, frequency) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.scale_waveform_time_to_frequency(JSON.stringify(waveform), frequency);
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.waveformScaled(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const scaledWaveform = JSON.parse(result);
            setTimeout(() => { this.waveformScaled(true, scaledWaveform); }, this.task_standard_response_delay);
            return scaledWaveform;
        },

        excitationScaled(success = true, dataOrMessage = '') {
        },

        async scaleExcitationTimeToFrequency(excitation, frequency) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.scale_excitation_time_to_frequency(JSON.stringify(excitation), frequency);
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.excitationScaled(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const scaledExcitation = JSON.parse(result);
            setTimeout(() => { this.excitationScaled(true, scaledExcitation); }, this.task_standard_response_delay);
            return scaledExcitation;
        },

        signalDescriptorStandardized(success = true, dataOrMessage = '') {
        },

        async standardizeSignalDescriptor(signalDescriptor, frequency) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.standardize_signal_descriptor(JSON.stringify(signalDescriptor), frequency);
            if (typeof result === 'string' && result.startsWith("Exception")) {
                throw new Error(result);
            }
            const standardized = JSON.parse(result);
            setTimeout(() => { this.signalDescriptorStandardized(true, standardized); }, this.task_standard_response_delay);
            return standardized;
        },

        mainHarmonicIndexesGotten(success = true, dataOrMessage = '') {
        },

        async getMainHarmonicIndexes(harmonics, threshold, maxHarmonics) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.get_main_harmonic_indexes(JSON.stringify(harmonics), threshold, maxHarmonics);
            const indexes = toArray(result);
            setTimeout(() => { this.mainHarmonicIndexesGotten(true, indexes); }, this.task_standard_response_delay);
            return indexes;
        },

        // ==========================================
        // Power Calculation Methods
        // ==========================================

        rmsPowerCalculated(success = true, dataOrMessage = '') {
        },

        async calculateRmsPower(excitation) {
            // Validate excitation has required waveform data with actual numeric values
            const currentWaveform = excitation?.current?.waveform;
            const voltageWaveform = excitation?.voltage?.waveform;
            const currentData = currentWaveform?.data;
            const voltageData = voltageWaveform?.data;
            const currentTime = currentWaveform?.time;
            const voltageTime = voltageWaveform?.time;
            
            // Check that both waveforms exist and have actual data points with valid numbers
            if (!currentData || !voltageData || !currentTime || !voltageTime ||
                !Array.isArray(currentData) || !Array.isArray(voltageData) ||
                !Array.isArray(currentTime) || !Array.isArray(voltageTime) ||
                currentData.length === 0 || voltageData.length === 0 ||
                currentTime.length === 0 || voltageTime.length === 0 ||
                currentData.some(v => v == null || isNaN(v)) ||
                voltageData.some(v => v == null || isNaN(v))) {
                return null;
            }
            
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.calculate_rms_power(JSON.stringify(excitation));
            if (typeof result === 'string' && result.startsWith("Exception")) {
                setTimeout(() => { this.rmsPowerCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const rmsPower = JSON.parse(result);  // a JSON number (ABT #1706)
            setTimeout(() => { this.rmsPowerCalculated(true, rmsPower); }, this.task_standard_response_delay);
            return rmsPower;
        },

        instantaneousPowerCalculated(success = true, dataOrMessage = '') {
        },

        async calculateInstantaneousPower(excitation) {
            // Validate excitation has required waveform data with actual numeric values
            const currentWaveform = excitation?.current?.waveform;
            const voltageWaveform = excitation?.voltage?.waveform;
            const currentData = currentWaveform?.data;
            const voltageData = voltageWaveform?.data;
            const currentTime = currentWaveform?.time;
            const voltageTime = voltageWaveform?.time;
            
            // Check that both waveforms exist and have actual data points with valid numbers
            if (!currentData || !voltageData || !currentTime || !voltageTime ||
                !Array.isArray(currentData) || !Array.isArray(voltageData) ||
                !Array.isArray(currentTime) || !Array.isArray(voltageTime) ||
                currentData.length === 0 || voltageData.length === 0 ||
                currentTime.length === 0 || voltageTime.length === 0 ||
                currentData.some(v => v == null || isNaN(v)) ||
                voltageData.some(v => v == null || isNaN(v))) {
                return null;
            }
            
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.calculate_instantaneous_power(JSON.stringify(excitation));
            if (typeof result === 'string' && result.startsWith("Exception")) {
                setTimeout(() => { this.instantaneousPowerCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            setTimeout(() => { this.instantaneousPowerCalculated(true, result); }, this.task_standard_response_delay);
            return result;
        },

        // ==========================================
        // Dimension Resolution Methods
        // ==========================================

        dimensionResolved(success = true, dataOrMessage = '') {
        },

        async resolveDimensionWithTolerance(dimension, fieldName = 'value') {
            const mkf = await waitForMkf();
            await mkf.ready;

            // Web bug report #171: "I struggle to use the waveform import. No matter how the
            // file is formatted, it always gives 'bad_optional_access'."
            //
            // That string is a raw std::bad_optional_access escaping the engine. Unlike every
            // binding around it, resolve_dimension_with_tolerance has no try/catch in
            // WebLibMKF (it returns a double, so it cannot answer with an "ERROR:" string),
            // so the C++ throw arrives in JS as an opaque WebAssembly.Exception whose message
            // is the exception's type name. resolve_dimensional_values() throws that way ON
            // PURPOSE when a dimensionWithTolerance carries no nominal, minimum or maximum --
            // it refuses to invent a number, which is right -- but the user was shown the
            // C++ type name instead of which field they had left blank.
            //
            // Check it here, where we know what the field IS, and say so.
            const hasValue = dimension != null && typeof dimension === 'object' &&
                [dimension.nominal, dimension.minimum, dimension.maximum].some(v => typeof v === 'number' && Number.isFinite(v));
            if (!hasValue) {
                const reason = `No value for ${fieldName}: it has no nominal, minimum or maximum. Set it before continuing.`;
                setTimeout(() => { this.dimensionResolved(false, reason); }, this.task_standard_response_delay);
                throw new Error(reason);
            }

            let result;
            try {
                result = await mkf.resolve_dimension_with_tolerance(JSON.stringify(dimension));
            }
            catch (error) {
                // Anything still coming out of the engine here is a genuine engine fault, not a
                // blank field. Name the field anyway so the message is actionable.
                const detail = error?.message ?? String(error);
                const reason = `Could not read ${fieldName} (${detail}).`;
                setTimeout(() => { this.dimensionResolved(false, reason); }, this.task_standard_response_delay);
                throw new Error(reason);
            }
            setTimeout(() => { this.dimensionResolved(true, result); }, this.task_standard_response_delay);
            return result;
        },

        maximumDimensionsGotten(success = true, dataOrMessage = '') {
        },

        async getMaximumDimensions(magnetic) {
            const mkf = await waitForMkf();
            await mkf.ready;

            masSentry('getMaximumDimensions', 'Magnetic', magnetic);
            const result = await mkf.get_maximum_dimensions(JSON.stringify(magnetic));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.maximumDimensionsGotten(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            // In worker mode the proxy already converts Embind vectors to plain arrays,
            // so `result` is a JS array (or an Embind vector with .get/.size in main mode).
            // Only JSON.parse if the worker returned a JSON string (legacy main-thread path).
            let dimensions;
            if (Array.isArray(result)) {
                dimensions = result;
            } else if (typeof result === 'string') {
                dimensions = JSON.parse(result);
            } else if (result && typeof result.size === 'function') {
                dimensions = [];
                for (let i = 0; i < result.size(); i++) dimensions.push(result.get(i));
            } else {
                dimensions = result;
            }
            setTimeout(() => { this.maximumDimensionsGotten(true, dimensions); }, this.task_standard_response_delay);
            return dimensions;
        },

        // ==========================================
        // Excitation Calculation Methods
        // ==========================================

        reflectedPrimaryCalculated(success = true, dataOrMessage = '') {
        },

        async calculateReflectedPrimary(excitation, turnRatio) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.calculate_reflected_primary(JSON.stringify(excitation), turnRatio);
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.reflectedPrimaryCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const reflected = JSON.parse(result);
            setTimeout(() => { this.reflectedPrimaryCalculated(true, reflected); }, this.task_standard_response_delay);
            return reflected;
        },

        reflectedSecondaryCalculated(success = true, dataOrMessage = '') {
        },

        async calculateReflectedSecondary(excitation, turnRatio) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.calculate_reflected_secondary(JSON.stringify(excitation), turnRatio);
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.reflectedSecondaryCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const reflected = JSON.parse(result);
            setTimeout(() => { this.reflectedSecondaryCalculated(true, reflected); }, this.task_standard_response_delay);
            return reflected;
        },

        inducedVoltageCalculated(success = true, dataOrMessage = '') {
        },

        async calculateInducedVoltage(excitation, magnetizingInductance) {
            const mkf = await waitForMkf();
            await mkf.ready;

            // Sanitize: strip null entries from harmonics before sending to WASM
            const sanitized = this._sanitizeExcitationForInduce(excitation);
            const result = await mkf.calculate_induced_voltage(JSON.stringify(sanitized), magnetizingInductance);
            if (result.startsWith('Exception')) {
                throw new Error(result);
            }
            const voltage = JSON.parse(result);
            setTimeout(() => { this.inducedVoltageCalculated(true, voltage); }, this.task_standard_response_delay);
            return voltage;
        },

        inducedCurrentCalculated(success = true, dataOrMessage = '') {
        },

        async calculateInducedCurrent(excitation, magnetizingInductance) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const sanitized = this._sanitizeExcitationForInduce(excitation);
            const result = await mkf.calculate_induced_current(JSON.stringify(sanitized), magnetizingInductance);
            if (result.startsWith('Exception')) {
                throw new Error(result);
            }
            const current = JSON.parse(result);
            setTimeout(() => { this.inducedCurrentCalculated(true, current); }, this.task_standard_response_delay);
            return current;
        },

        _sanitizeHarmonics(harmonics) {
            if (!harmonics) return harmonics;
            const h = JSON.parse(JSON.stringify(harmonics));
            if (h.amplitudes && h.frequencies) {
                let validLen = Math.min(h.amplitudes.length, h.frequencies.length);
                for (let i = 0; i < validLen; i++) {
                    if (h.amplitudes[i] == null || h.frequencies[i] == null) {
                        validLen = i;
                        break;
                    }
                }
                h.amplitudes = h.amplitudes.slice(0, validLen);
                h.frequencies = h.frequencies.slice(0, validLen);
                // Strip duplicate zero-frequency entries past index 0.
                // calculate_buck_inputs returns all-zero freq arrays for some operating points;
                // MKF rejects freq=0 past the DC slot. Index 0 at freq=0 is the valid DC
                // component and must be kept.
                const keep = h.frequencies.map((f, i) => i === 0 || f !== 0);
                h.amplitudes  = h.amplitudes.filter((_, i) => keep[i]);
                h.frequencies = h.frequencies.filter((_, i) => keep[i]);
            }
            return h;
        },

        _hasValidHarmonics(harmonics) {
            return harmonics?.amplitudes?.length > 0 && harmonics?.frequencies?.length > 0;
        },

        _sanitizeExcitationForInduce(excitation) {
            const clone = JSON.parse(JSON.stringify(excitation));
            for (const signal of ['current', 'voltage']) {
                if (clone[signal]?.harmonics) {
                    const h = clone[signal].harmonics;
                    if (h.amplitudes && h.frequencies) {
                        // Trim both arrays at the first null in either
                        let validLen = Math.min(h.amplitudes.length, h.frequencies.length);
                        for (let i = 0; i < validLen; i++) {
                            if (h.amplitudes[i] == null || h.frequencies[i] == null) {
                                validLen = i;
                                break;
                            }
                        }
                        h.amplitudes = h.amplitudes.slice(0, validLen);
                        h.frequencies = h.frequencies.slice(0, validLen);
                    }
                }
            }
            return clone;
        },

        // ==========================================
        // Leakage and Current Density Methods
        // ==========================================

        leakageInductanceCalculated(success = true, dataOrMessage = '') {
        },

        async calculateLeakageInductance(magnetic, frequency, operatingPointIndex) {
            const mkf = await waitForMkf();
            await mkf.ready;

            masSentry('calculateLeakageInductance', 'Magnetic', magnetic);
            const result = await mkf.calculate_leakage_inductance(JSON.stringify(magnetic), frequency, operatingPointIndex);
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.leakageInductanceCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const leakage = JSON.parse(result);
            setTimeout(() => { this.leakageInductanceCalculated(true, leakage); }, this.task_standard_response_delay);
            return leakage;
        },

        effectiveCurrentDensityCalculated(success = true, dataOrMessage = '') {
        },

        // The excitation (its current and frequency), not the bare current: the engine samples the current at the
        // excitation's frequency (ABT #2279). Answers a JSON number, or "Exception: <reason>", which throws.
        async calculateEffectiveCurrentDensity(wire, excitation, temperature) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.calculate_effective_current_density(JSON.stringify(wire), JSON.stringify(excitation), temperature);
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.effectiveCurrentDensityCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const effectiveCurrentDensity = JSON.parse(result);
            setTimeout(() => { this.effectiveCurrentDensityCalculated(true, effectiveCurrentDensity); }, this.task_standard_response_delay);
            return effectiveCurrentDensity;
        },

        // ==========================================
        // Exporter Methods
        // ==========================================

        magneticExportedAsSubcircuit(success = true, dataOrMessage = '') {
        },

        async exportMagneticAsSubcircuit(magnetic, temperature, format, extra) {
            const mkf = await waitForMkf();
            await mkf.ready;

            masSentry('exportMagneticAsSubcircuit', 'Magnetic', magnetic);
            const result = await mkf.export_magnetic_as_subcircuit(JSON.stringify(magnetic), temperature, format, extra);
            // The engine answers a refusal as text: saved as the model, the user got a .cir holding an error (ABT #3257).
            if (typeof result !== 'string' || result.startsWith('Exception') || result.trim() === '') {
                const reason = typeof result === 'string' && result.startsWith('Exception') ? result : `MKF returned no ${format} subcircuit`;
                setTimeout(() => { this.magneticExportedAsSubcircuit(false, reason); }, this.task_standard_response_delay);
                throw new Error(reason);
            }
            setTimeout(() => { this.magneticExportedAsSubcircuit(true, result); }, this.task_standard_response_delay);
            return result;
        },

        magneticExportedAsSymbol(success = true, dataOrMessage = '') {
        },

        async exportMagneticAsSymbol(magnetic, format, extra) {
            const mkf = await waitForMkf();
            await mkf.ready;

            masSentry('exportMagneticAsSymbol', 'Magnetic', magnetic);
            const result = await mkf.export_magnetic_as_symbol(JSON.stringify(magnetic), format, extra);
            // MKF writes symbols only for some simulators and answers "" for the rest; an
            // empty file offered as a symbol is a silent failure (ABT #1233).
            if (typeof result !== 'string' || result.startsWith('Exception') || result.trim() === '') {
                const reason = typeof result === 'string' && result.startsWith('Exception') ? result : `MKF returned no ${format} symbol`;
                setTimeout(() => { this.magneticExportedAsSymbol(false, reason); }, this.task_standard_response_delay);
                throw new Error(reason);
            }
            setTimeout(() => { this.magneticExportedAsSymbol(true, result); }, this.task_standard_response_delay);
            return result;
        },

        // ==========================================
        // Operating Point Extraction Methods
        // ==========================================

        operatingPointExtracted(success = true, dataOrMessage = '') {
        },

        async extractOperatingPoint(file, numberWindings, frequency, magnetizingInductance, mapColumnNames) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.extract_operating_point(file, numberWindings, frequency, magnetizingInductance, JSON.stringify(mapColumnNames));
            // WASM bindings return "ERROR:<message>" on failure. Surface the real reason
            // instead of letting JSON.parse choke on the prefix.
            if (typeof result === 'string' && result.startsWith('ERROR:')) {
                const reason = result.slice('ERROR:'.length).trim();
                setTimeout(() => { this.operatingPointExtracted(false, reason); }, this.task_standard_response_delay);
                throw new Error(reason || 'Could not extract operating point from the uploaded file.');
            }
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.operatingPointExtracted(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const operatingPoint = JSON.parse(result);
            setTimeout(() => { this.operatingPointExtracted(true, operatingPoint); }, this.task_standard_response_delay);
            return operatingPoint;
        },

        mapColumnNamesExtracted(success = true, dataOrMessage = '') {
        },

        async extractMapColumnNames(file, numberWindings, frequency) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.extract_map_column_names(file, numberWindings, frequency);
            if (typeof result === 'string' && result.startsWith('ERROR:')) {
                const reason = result.slice('ERROR:'.length).trim();
                setTimeout(() => { this.mapColumnNamesExtracted(false, reason); }, this.task_standard_response_delay);
                throw new Error(reason || 'Could not auto-detect columns in the uploaded file.');
            }
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.mapColumnNamesExtracted(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const mapColumnNames = JSON.parse(result);
            setTimeout(() => { this.mapColumnNamesExtracted(true, mapColumnNames); }, this.task_standard_response_delay);
            return mapColumnNames;
        },

        columnNamesExtracted(success = true, dataOrMessage = '') {
        },

        async extractColumnNames(file) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.extract_column_names(file);
            if (typeof result === 'string' && result.startsWith('ERROR:')) {
                const reason = result.slice('ERROR:'.length).trim();
                setTimeout(() => { this.columnNamesExtracted(false, reason); }, this.task_standard_response_delay);
                throw new Error(reason || 'Could not read columns from the uploaded file.');
            }
            // Result is a JSON string, parse it to get the array
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.columnNamesExtracted(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const columnNames = JSON.parse(result);
            setTimeout(() => { this.columnNamesExtracted(true, columnNames); }, this.task_standard_response_delay);
            return columnNames;
        },

        // ==========================================
        // Wizard Calculation Methods - Buck/Boost
        // ==========================================

        buckInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateBuckInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_buck_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.buckInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        advancedBuckInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateAdvancedBuckInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_advanced_buck_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.advancedBuckInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.advancedBuckInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        boostInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateBoostInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_boost_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.boostInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        advancedBoostInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateAdvancedBoostInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_advanced_boost_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.advancedBoostInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.advancedBoostInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        buckIdealWaveformsCalculated(success = true, dataOrMessage = '') {
        },

        async simulateBuckIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_buck_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.buckIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.buckIdealWaveformsCalculated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        boostIdealWaveformsCalculated(success = true, dataOrMessage = '') {
        },

        async simulateBoostIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_boost_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.boostIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.boostIdealWaveformsCalculated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Calculation/Simulation - Cuk / Zeta / FSBB / Weinberg / Clllc
        // ==========================================
        // Backend: WebLibMKF 17916ff exposes calculate_*_inputs (analytical
        // .process()) and simulate_*_ideal_waveforms (ngspice) for each.
        // No "advanced" variants yet — those wizards skip the design-level radio
        // and always use the analytical/help-me-design path. If the result
        // string starts with "Exception" the MKF wrapper caught a std::exception
        // and returned it as text; we surface that as a thrown Error so the
        // wizard's executeWaveformAction shows it in waveformError.

        // ----- Cuk -----
        cukInputsCalculated(success = true, dataOrMessage = '') {},
        async calculateCukInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.calculate_cuk_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) { throw new Error(result); }
            const parsed = JSON.parse(result);
            if (parsed.error) { throw new Error(parsed.error); }
            setTimeout(() => { this.cukInputsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },
        cukIdealWaveformsCalculated(success = true, dataOrMessage = '') {},
        async simulateCukIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.simulate_cuk_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.cukIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const parsed = JSON.parse(result);
            if (parsed.error) {
                setTimeout(() => { this.cukIdealWaveformsCalculated(false, parsed.error); }, this.task_standard_response_delay);
                throw new Error(parsed.error);
            }
            setTimeout(() => { this.cukIdealWaveformsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },

        // ----- Zeta -----
        zetaInputsCalculated(success = true, dataOrMessage = '') {},
        async calculateZetaInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.calculate_zeta_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) { throw new Error(result); }
            const parsed = JSON.parse(result);
            if (parsed.error) { throw new Error(parsed.error); }
            setTimeout(() => { this.zetaInputsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },
        zetaIdealWaveformsCalculated(success = true, dataOrMessage = '') {},
        async simulateZetaIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.simulate_zeta_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.zetaIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const parsed = JSON.parse(result);
            if (parsed.error) {
                setTimeout(() => { this.zetaIdealWaveformsCalculated(false, parsed.error); }, this.task_standard_response_delay);
                throw new Error(parsed.error);
            }
            setTimeout(() => { this.zetaIdealWaveformsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },

        // ----- FourSwitchBuckBoost -----
        fourSwitchBuckBoostInputsCalculated(success = true, dataOrMessage = '') {},
        async calculateFourSwitchBuckBoostInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.calculate_four_switch_buck_boost_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) { throw new Error(result); }
            const parsed = JSON.parse(result);
            if (parsed.error) { throw new Error(parsed.error); }
            setTimeout(() => { this.fourSwitchBuckBoostInputsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },
        fourSwitchBuckBoostIdealWaveformsCalculated(success = true, dataOrMessage = '') {},
        async simulateFourSwitchBuckBoostIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.simulate_four_switch_buck_boost_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.fourSwitchBuckBoostIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const parsed = JSON.parse(result);
            if (parsed.error) {
                setTimeout(() => { this.fourSwitchBuckBoostIdealWaveformsCalculated(false, parsed.error); }, this.task_standard_response_delay);
                throw new Error(parsed.error);
            }
            setTimeout(() => { this.fourSwitchBuckBoostIdealWaveformsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },

        // ----- Weinberg -----
        weinbergInputsCalculated(success = true, dataOrMessage = '') {},
        async calculateWeinbergInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.calculate_weinberg_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) { throw new Error(result); }
            const parsed = JSON.parse(result);
            if (parsed.error) { throw new Error(parsed.error); }
            setTimeout(() => { this.weinbergInputsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },
        weinbergIdealWaveformsCalculated(success = true, dataOrMessage = '') {},
        async simulateWeinbergIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.simulate_weinberg_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.weinbergIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const parsed = JSON.parse(result);
            if (parsed.error) {
                setTimeout(() => { this.weinbergIdealWaveformsCalculated(false, parsed.error); }, this.task_standard_response_delay);
                throw new Error(parsed.error);
            }
            setTimeout(() => { this.weinbergIdealWaveformsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },

        // ----- Clllc (bidirectional symmetric resonant) -----
        clllcInputsCalculated(success = true, dataOrMessage = '') {},
        async calculateClllcInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.calculate_clllc_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) { throw new Error(result); }
            const parsed = JSON.parse(result);
            if (parsed.error) { throw new Error(parsed.error); }
            setTimeout(() => { this.clllcInputsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },
        clllcIdealWaveformsCalculated(success = true, dataOrMessage = '') {},
        async simulateClllcIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.simulate_clllc_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.clllcIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const parsed = JSON.parse(result);
            if (parsed.error) {
                setTimeout(() => { this.clllcIdealWaveformsCalculated(false, parsed.error); }, this.task_standard_response_delay);
                throw new Error(parsed.error);
            }
            setTimeout(() => { this.clllcIdealWaveformsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },

        // ----- Advanced (I-know-the-design) variants for the 5 new wizards -----
        async calculateAdvancedCukInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.calculate_advanced_cuk_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) { throw new Error(result); }
            const parsed = JSON.parse(result);
            if (parsed.error) { throw new Error(parsed.error); }
            setTimeout(() => { this.cukInputsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },
        async calculateAdvancedZetaInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.calculate_advanced_zeta_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) { throw new Error(result); }
            const parsed = JSON.parse(result);
            if (parsed.error) { throw new Error(parsed.error); }
            setTimeout(() => { this.zetaInputsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },
        async calculateAdvancedFourSwitchBuckBoostInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.calculate_advanced_four_switch_buck_boost_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) { throw new Error(result); }
            const parsed = JSON.parse(result);
            if (parsed.error) { throw new Error(parsed.error); }
            setTimeout(() => { this.fourSwitchBuckBoostInputsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },
        async calculateAdvancedWeinbergInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.calculate_advanced_weinberg_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) { throw new Error(result); }
            const parsed = JSON.parse(result);
            if (parsed.error) { throw new Error(parsed.error); }
            setTimeout(() => { this.weinbergInputsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },
        async calculateAdvancedClllcInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;
            const result = await mkf.calculate_advanced_clllc_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) { throw new Error(result); }
            const parsed = JSON.parse(result);
            if (parsed.error) { throw new Error(parsed.error); }
            setTimeout(() => { this.clllcInputsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },

        // ==========================================
        // Wizard Calculation/Simulation Methods - SEPIC
        // ==========================================

        sepicInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateSepicInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_sepic_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.sepicInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        advancedSepicInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateAdvancedSepicInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_advanced_sepic_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.advancedSepicInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        sepicIdealWaveformsCalculated(success = true, dataOrMessage = '') {
        },

        async simulateSepicIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_sepic_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.sepicIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.sepicIdealWaveformsCalculated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Simulation Methods - Forward
        // ==========================================

        forwardIdealWaveformsCalculated(success = true, dataOrMessage = '') {
        },

        async simulateForwardIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_forward_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.forwardIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.forwardIdealWaveformsCalculated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Simulation Methods - Two Switch Forward
        // ==========================================

        twoSwitchForwardIdealWaveformsCalculated(success = true, dataOrMessage = '') {
        },

        async simulateTwoSwitchForwardIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_two_switch_forward_ideal_waveforms(JSON.stringify(params));

            if (result.startsWith('Exception')) {
                setTimeout(() => { this.twoSwitchForwardIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            
            setTimeout(() => { this.twoSwitchForwardIdealWaveformsCalculated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Simulation Methods - Active Clamp Forward
        // ==========================================

        activeClampForwardIdealWaveformsCalculated(success = true, dataOrMessage = '') {
        },

        async simulateActiveClampForwardIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_active_clamp_forward_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.activeClampForwardIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.activeClampForwardIdealWaveformsCalculated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Simulation Methods - Push-Pull
        // ==========================================

        pushPullIdealWaveformsCalculated(success = true, dataOrMessage = '') {
        },

        async simulatePushPullIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_push_pull_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.pushPullIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.pushPullIdealWaveformsCalculated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Simulation Methods - Isolated Buck-Boost
        // ==========================================

        isolatedBuckBoostIdealWaveformsCalculated(success = true, dataOrMessage = '') {
        },

        async simulateIsolatedBuckBoostIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_isolated_buck_boost_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.isolatedBuckBoostIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.isolatedBuckBoostIdealWaveformsCalculated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        isolatedBuckIdealWaveformsCalculated(success = true, dataOrMessage = '') {
        },

        async simulateIsolatedBuckIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_isolated_buck_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.isolatedBuckIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.isolatedBuckIdealWaveformsCalculated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Calculation Methods - Isolated Buck/Boost
        // ==========================================

        isolatedBuckInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateIsolatedBuckInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_isolated_buck_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.isolatedBuckInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.isolatedBuckInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        advancedIsolatedBuckInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateAdvancedIsolatedBuckInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_advanced_isolated_buck_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.advancedIsolatedBuckInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.advancedIsolatedBuckInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        isolatedBuckBoostInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateIsolatedBuckBoostInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_isolated_buck_boost_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.isolatedBuckBoostInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.isolatedBuckBoostInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        advancedIsolatedBuckBoostInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateAdvancedIsolatedBuckBoostInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_advanced_isolated_buck_boost_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.advancedIsolatedBuckBoostInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.advancedIsolatedBuckBoostInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        // ==========================================
        // Wizard Calculation Methods - Flyback
        // ==========================================

        flybackInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateFlybackInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_flyback_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.flybackInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.flybackInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        advancedFlybackInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateAdvancedFlybackInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_advanced_flyback_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.advancedFlybackInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.advancedFlybackInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        flybackIdealWaveformsCalculated(success = true, dataOrMessage = '') {
        },

        async simulateFlybackIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_flyback_ideal_waveforms(JSON.stringify(params));

            if (result.startsWith('Exception')) {
                setTimeout(() => { this.flybackIdealWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            
            setTimeout(() => { this.flybackIdealWaveformsCalculated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        flybackRealMagneticWaveformsCalculated(success = true, dataOrMessage = '') {
        },

        async simulateFlybackWithMagnetic(flybackParams, magnetic) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            masSentry('simulateFlybackWithMagnetic', 'Magnetic', magnetic);
            const result = await mkf.simulate_flyback_with_magnetic(JSON.stringify(flybackParams), JSON.stringify(magnetic));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.flybackRealMagneticWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.flybackRealMagneticWaveformsCalculated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Converter-node waveforms (per-component overlays)
        // ==========================================

        componentWaveformsCalculated(success = true, dataOrMessage = '') {
        },

        /**
         * Per-component time-domain waveforms (switch V_DS, diode current, cap ripple, …) for an
         * assembled TAS — Kirchhoff's `component_waveforms`, SPEC §6.5. This is a SECOND full ngspice
         * run over the deck, so it is NOT part of the Simulated click: the wizard calls it lazily the
         * first time the user opens the converter view, using the `__converterTas` that
         * simulate_<topo>_ideal_waveforms carried on its result.
         * @param {Object} tas assembled TAS document from the simulation result
         * @returns {Promise<Object>} {engine, referencePeriod, components:[…]}
         */
        async getComponentWaveforms(tas) {
            if (!tas) throw new Error('getComponentWaveforms: no TAS to simulate (run Simulated first)');
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            // The window: Kirchhoff's 'auto' reads the last switching period of a DC converter and, for a
            // line-frequency one (PFC, Vienna), the period at the line-current peak, where the switching ripple is.
            const result = await mkf.component_waveforms(JSON.stringify(tas), '{"origin":"REQUIREMENTS"}', '{"at":"auto"}');
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.componentWaveformsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const parsed = JSON.parse(result);
            // KH returns {"success":false,…} when it was built without libngspice — surface it, never
            // fall back to an empty overlay that would read as "this converter has no components".
            if (parsed.success === false) {
                const message = parsed.error || 'component_waveforms failed in webKirchhoff';
                setTimeout(() => { this.componentWaveformsCalculated(false, message); }, this.task_standard_response_delay);
                throw new Error(message);
            }
            setTimeout(() => { this.componentWaveformsCalculated(true, parsed); }, this.task_standard_response_delay);
            return parsed;
        },

        // ==========================================
        // SPICE Code Generation Methods
        // ==========================================

        spiceCodeGenerated(success = true, dataOrMessage = '') {
        },

        async generateSpiceCode(topology, params, inputVoltageIndex = 0, operatingPointIndex = 0) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            // Map topology → WASM function. Keys are MAS schema enum strings
            // returned by each wizard's getTopology() (e.g. 'flybackConverter').
            // CRITICAL: keep aligned with MAS designRequirements.topology enum
            // and with mas.js / MagneticBuilder readers — drift silently breaks
            // the SPICE button.
            const topologyMap = {
                'flybackConverter':                 'generate_flyback_ngspice_circuit',
                'buckConverter':                    'generate_buck_ngspice_circuit',
                'boostConverter':                   'generate_boost_ngspice_circuit',
                'sepicConverter':                   'generate_sepic_ngspice_circuit',
                'powerFactorCorrection':            'generate_pfc_ngspice_circuit',
                'viennaRectifierConverter':         'generate_vienna_ngspice_circuit',
                'pushPullConverter':                'generate_push_pull_ngspice_circuit',
                'singleSwitchForwardConverter':     'generate_forward_ngspice_circuit',
                'twoSwitchForwardConverter':        'generate_two_switch_forward_ngspice_circuit',
                'activeClampForwardConverter':      'generate_active_clamp_forward_ngspice_circuit',
                'isolatedBuckConverter':            'generate_isolated_buck_ngspice_circuit',
                'isolatedBuckBoostConverter':       'generate_isolated_buck_boost_ngspice_circuit',
                'llcResonantConverter':             'generate_llc_ngspice_circuit',
                'cllcResonantConverter':            'generate_cllc_ngspice_circuit',
                'dualActiveBridgeConverter':        'generate_dab_ngspice_circuit',
                'phaseShiftedFullBridgeConverter':  'generate_psfb_ngspice_circuit',
                'phaseShiftedHalfBridgeConverter':  'generate_pshb_ngspice_circuit',
                'asymmetricHalfBridgeConverter':    'generate_ahb_ngspice_circuit',
                'clllcResonantConverter':           'generate_clllc_ngspice_circuit',
                'seriesResonantConverter':          'generate_src_ngspice_circuit',
                'weinbergConverter':                'generate_weinberg_ngspice_circuit',
                'cukConverter':                     'generate_cuk_ngspice_circuit',
                'zetaConverter':                    'generate_zeta_ngspice_circuit',
                'fourSwitchBuckBoostConverter':     'generate_four_switch_buck_boost_ngspice_circuit',
                'commonModeChoke':                  'generate_cmc_ngspice_circuit',
                'differentialModeChoke':            'generate_dmc_ngspice_circuit',
            };

            const wasmFunction = topologyMap[topology];

            if (!wasmFunction) {
                console.error(`[generateSpiceCode] No mapping found for topology: ${topology}`);
                throw new Error(`SPICE code generation not available for topology: ${topology}`);
            }

            if (!mkf[wasmFunction]) {
                console.error(`[generateSpiceCode] Function ${wasmFunction} not found on mkf object`);
                throw new Error(`SPICE code generation function not available: ${wasmFunction}`);
            }

            const result = await mkf[wasmFunction](JSON.stringify(params), inputVoltageIndex, operatingPointIndex);

            if (result.startsWith('Exception')) {
                setTimeout(() => { this.spiceCodeGenerated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }

            setTimeout(() => { this.spiceCodeGenerated(true, result); }, this.task_standard_response_delay);
            return result;
        },

        // ==========================================
        // Wizard Calculation Methods - Forward
        // ==========================================

        singleSwitchForwardInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateSingleSwitchForwardInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_single_switch_forward_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.singleSwitchForwardInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.singleSwitchForwardInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        advancedSingleSwitchForwardInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateAdvancedSingleSwitchForwardInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_advanced_single_switch_forward_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            
            // Check for error response
            if (inputs.error) {
                throw new Error(inputs.message || 'Unknown error from C++ library');
            }
            
            setTimeout(() => { this.advancedSingleSwitchForwardInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        twoSwitchForwardInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateTwoSwitchForwardInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_two_switch_forward_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.twoSwitchForwardInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.twoSwitchForwardInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        advancedTwoSwitchForwardInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateAdvancedTwoSwitchForwardInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_advanced_two_switch_forward_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            
            // Check for error response
            if (inputs.error) {
                throw new Error(inputs.message || 'Unknown error from C++ library');
            }
            
            setTimeout(() => { this.advancedTwoSwitchForwardInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        activeClampForwardInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateActiveClampForwardInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_active_clamp_forward_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.activeClampForwardInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.activeClampForwardInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        advancedActiveClampForwardInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateAdvancedActiveClampForwardInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_advanced_active_clamp_forward_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            
            // Check for error response
            if (inputs.error) {
                throw new Error(inputs.message || 'Unknown error from C++ library');
            }
            
            setTimeout(() => { this.advancedActiveClampForwardInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        // ==========================================
        // Wizard Calculation Methods - Push Pull
        // ==========================================

        pushPullInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculatePushPullInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_push_pull_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.pushPullInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.pushPullInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        advancedPushPullInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateAdvancedPushPullInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_advanced_push_pull_inputs(JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.advancedPushPullInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.advancedPushPullInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        // ==========================================
        // Wizard Calculation Methods - Dual Active Bridge (DAB)
        // ==========================================

        dabInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateDabInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_dab_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.dabInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.dabInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        dabWaveformsSimulated(success = true, dataOrMessage = '') {
        },

        async simulateDabIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_dab_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.dabWaveformsSimulated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.dabWaveformsSimulated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Calculation Methods - LLC Resonant
        // ==========================================

        llcInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateLlcInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_llc_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.llcInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            console.log('🔍 [calculateLlcInputs] WASM returns:', {
                turnsRatios: inputs.designRequirements?.turnsRatios,
                turnsRatiosCount: inputs.designRequirements?.turnsRatios?.length,
                excitationsCount: inputs.operatingPoints?.[0]?.excitationsPerWinding?.length,
                excitationNames: inputs.operatingPoints?.[0]?.excitationsPerWinding?.map(e => e.name)
            });
            setTimeout(() => { this.llcInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        llcWaveformsSimulated(success = true, dataOrMessage = '') {
        },

        async simulateLlcIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_llc_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.llcWaveformsSimulated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            console.log('🔍 [simulateLlcIdealWaveforms] WASM returns:', {
                operatingPointsCount: waveforms.operatingPoints?.length,
                excitationsCount: waveforms.operatingPoints?.[0]?.excitationsPerWinding?.length,
                excitationNames: waveforms.operatingPoints?.[0]?.excitationsPerWinding?.map(e => e.name),
                converterWaveformsCount: waveforms.converterWaveforms?.length
            });
            setTimeout(() => { this.llcWaveformsSimulated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Calculation Methods - CLLC Resonant
        // ==========================================

        cllcInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateCllcInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_cllc_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.cllcInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            // CLLC backend may also return {"error": "..."} JSON on validation failure
            // (libMKF.cpp:8396). Surface those too — no silent fallback.
            if (inputs.error) {
                setTimeout(() => { this.cllcInputsCalculated(false, inputs.error); }, this.task_standard_response_delay);
                throw new Error(inputs.error);
            }
            setTimeout(() => { this.cllcInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        cllcWaveformsSimulated(success = true, dataOrMessage = '') {
        },

        async simulateCllcIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_cllc_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.cllcWaveformsSimulated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            if (waveforms.error) {
                setTimeout(() => { this.cllcWaveformsSimulated(false, waveforms.error); }, this.task_standard_response_delay);
                throw new Error(waveforms.error);
            }
            setTimeout(() => { this.cllcWaveformsSimulated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Calculation Methods - Phase Shift Full Bridge (PSFB)
        // ==========================================

        psfbInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculatePsfbInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_psfb_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.psfbInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            if (inputs.error) {
                setTimeout(() => { this.psfbInputsCalculated(false, inputs.error); }, this.task_standard_response_delay);
                throw new Error(inputs.error);
            }
            setTimeout(() => { this.psfbInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        psfbWaveformsSimulated(success = true, dataOrMessage = '') {
        },

        async simulatePsfbIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_psfb_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.psfbWaveformsSimulated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.psfbWaveformsSimulated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Calculation Methods - Phase Shift Half Bridge (PSHB)
        // ==========================================

        pshbInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculatePshbInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_pshb_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.pshbInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.pshbInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        pshbWaveformsSimulated(success = true, dataOrMessage = '') {
        },

        async simulatePshbIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_pshb_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.pshbWaveformsSimulated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.pshbWaveformsSimulated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Calculation Methods - Asymmetric Half Bridge (AHB)
        // ==========================================

        ahbInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateAhbInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_ahb_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.ahbInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.ahbInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        ahbWaveformsSimulated(success = true, dataOrMessage = '') {
        },

        async simulateAhbIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_ahb_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.ahbWaveformsSimulated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.ahbWaveformsSimulated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Calculation Methods - Series Resonant Converter (SRC)
        // ==========================================

        srcInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateSrcInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_src_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.srcInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.srcInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        srcWaveformsSimulated(success = true, dataOrMessage = '') {
        },

        async simulateSrcIdealWaveforms(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_src_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.srcWaveformsSimulated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.srcWaveformsSimulated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Calculation Methods - Vienna Rectifier
        // ==========================================

        viennaInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateViennaInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_vienna_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.viennaInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.viennaInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        viennaWaveformsSimulated(success = true, dataOrMessage = '') {
        },

        async simulateViennaIdealWaveforms(params) {
            // Vienna SPICE in MKF is currently a single-phase emulation:
            // one phase solved at peak-of-line, replicated to B/C by 120-deg
            // symmetry. The wizard surfaces this via `viennaDiagnostics.note`
            // on the returned payload. Full 3-phase netlist is MKF Phase 3+.
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_vienna_ideal_waveforms(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.viennaWaveformsSimulated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.viennaWaveformsSimulated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Calculation Methods - Current Transformer
        // ==========================================

        currentTransformerProcessed(success = true, dataOrMessage = '') {
        },

        async processCurrentTransformer(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.process_current_transformer(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.currentTransformerProcessed(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.currentTransformerProcessed(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        // ==========================================
        // Wizard Calculation Methods - Common Mode Choke (CMC)
        // ==========================================

        cmcInputsCalculated(success = true, dataOrMessage = '') {
        },

        // CMC design lives in webKirchhoff (design_cmc; its proxy maps the legacy
        // calculate_cmc_inputs names). The CMC wizard's analytical path runs through here.
        async calculateCmcInputs(params, { advanced = false } = {}) {
            const kirchhoff = await waitForKirchhoff();
            await kirchhoff.ready;

            const fn = advanced ? 'calculate_advanced_cmc_inputs' : 'calculate_cmc_inputs';
            const result = await kirchhoff[fn](JSON.stringify(params));
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.cmcInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = typeof result === 'string' ? JSON.parse(result) : result;
            setTimeout(() => { this.cmcInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        cmcWaveformsSimulated(success = true, dataOrMessage = '') {
        },

        async simulateCmcIdealWaveforms(params, inductance, parasiticCap_pF, dvdt_V_ns) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.simulate_cmc_ideal_waveforms(JSON.stringify(params), inductance, parasiticCap_pF, dvdt_V_ns);
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.cmcWaveformsSimulated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.cmcWaveformsSimulated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ==========================================
        // Wizard Calculation Methods - Differential Mode Choke (DMC)
        // ==========================================

        dmcInputsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateDmcInputs(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.calculate_dmc_inputs(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.dmcInputsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const inputs = JSON.parse(result);
            setTimeout(() => { this.dmcInputsCalculated(true, inputs); }, this.task_standard_response_delay);
            return inputs;
        },

        dmcAttenuationVerified(success = true, dataOrMessage = '') {
        },

        dmcDesignProposed(success = true, dataOrMessage = '') {
        },

        async proposeDmcDesign(params) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            const result = await mkf.propose_dmc_design(JSON.stringify(params));
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.dmcDesignProposed(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const proposal = JSON.parse(result);
            setTimeout(() => { this.dmcDesignProposed(true, proposal); }, this.task_standard_response_delay);
            return proposal;
        },

        dmcWaveformsSimulated(success = true, dataOrMessage = '') {
        },

        async simulateDmcWaveforms(params, inductance, capacitance = 0) {
            const mkf = await waitForKirchhoff();
            await mkf.ready;

            // capacitance 0 = let Kirchhoff resolve it (spec filterCapacitance, else
            // the fc = fsw/10 auto-sizing). The wasm binding takes exactly 3 args.
            const result = await mkf.simulate_dmc_waveforms(JSON.stringify(params), inductance, capacitance);
            if (result.startsWith('Exception')) {
                setTimeout(() => { this.dmcWaveformsSimulated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const waveforms = JSON.parse(result);
            setTimeout(() => { this.dmcWaveformsSimulated(true, waveforms); }, this.task_standard_response_delay);
            return waveforms;
        },

        // ABT #2372: the MAS core type a shape family is built as (EI -> pieceAndPlate, E -> twoPieceSet,
        // T -> toroidal, ...), from MKF's single family -> type rule. Same contract as MagneticBuilder's.
        async getCoreTypeForShapeFamily(family) {
            const mkf = await waitForMkf();
            await mkf.ready;
            const result = await mkf.get_core_type_for_shape_family(String(family));
            if (result.startsWith('Exception')) {
                throw new Error(result);
            }
            return result;
        },

        // The current catalogue name of a core shape, as MKF resolves it: MAS renames shapes and keeps
        // the old name as an alias, so a design may name its shape by a name the catalogue replaced.
        // Throws what MKF answers for a name it does not know.
        async getCurrentShapeName(shapeName) {
            const mkf = await waitForMkf();
            await mkf.ready;
            const result = await mkf.get_shape_data(String(shapeName));
            // A name the catalogue does not know at all is answered, not thrown: the design keeps it
            // and its stored dimensions (old MAS always loads). Any other engine failure throws.
            if (result.startsWith('Exception') && result.includes('[CORE_SHAPE_NOT_FOUND]')) {
                return { found: false, reason: result };
            }
            if (result.startsWith('Exception')) {
                throw new Error(result);
            }
            const name = JSON.parse(result).name;
            if (typeof name !== 'string' || name === '') {
                throw new Error(`MKF returned core shape '${shapeName}' without a name`);
            }
            return { found: true, name };
        },

        // ==========================================
        // Core Studio (/core_studio) wrappers
        // ==========================================

        coreShapeFamiliesGotten(success = true, dataOrMessage = '') {
        },

        async getCoreShapeFamilies() {
            const mkf = await waitForMkf();
            await mkf.ready;

            const families = toArray(await mkf.get_available_core_shape_families());
            setTimeout(() => { this.coreShapeFamiliesGotten(true, families); }, this.task_standard_response_delay);
            return families;
        },

        coreShapesByFamilyGotten(success = true, dataOrMessage = '') {
        },

        async getCoreShapesByFamily(family) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const shapes = toArray(await mkf.get_available_core_shapes_by_family(family));
            setTimeout(() => { this.coreShapesByFamilyGotten(true, shapes); }, this.task_standard_response_delay);
            return shapes;
        },

        shapeDataGotten(success = true, dataOrMessage = '') {
        },

        async getShapeData(shapeName) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const shapeResult = await mkf.get_shape_data(shapeName);
            if (shapeResult.startsWith('Exception')) {
                setTimeout(() => { this.shapeDataGotten(false, shapeResult); }, this.task_standard_response_delay);
                throw new Error(shapeResult);
            }
            const shape = JSON.parse(shapeResult);
            setTimeout(() => { this.shapeDataGotten(true, shape); }, this.task_standard_response_delay);
            return shape;
        },

        shapeFamilySubtypesGotten(success = true, dataOrMessage = '') {
        },

        async getShapeFamilySubtypes(family) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const subtypes = toArray(await mkf.get_shape_family_subtypes(family));
            setTimeout(() => { this.shapeFamilySubtypesGotten(true, subtypes); }, this.task_standard_response_delay);
            return subtypes;
        },

        shapeFamilyDimensionsGotten(success = true, dataOrMessage = '') {
        },

        async getShapeFamilyDimensions(family, subtype = '') {
            const mkf = await waitForMkf();
            await mkf.ready;

            const dimensions = toArray(await mkf.get_shape_family_dimensions(family, subtype));
            setTimeout(() => { this.shapeFamilyDimensionsGotten(true, dimensions); }, this.task_standard_response_delay);
            return dimensions;
        },

        coreMaterialManufacturersGotten(success = true, dataOrMessage = '') {
        },

        async getCoreMaterialsByManufacturer() {
            const mkf = await waitForMkf();
            await mkf.ready;

            const materialsPerManufacturer = {};
            const manufacturers = toArray(await mkf.get_available_core_manufacturers()).sort();
            for (const manufacturer of manufacturers) {
                materialsPerManufacturer[manufacturer] = toArray(await mkf.get_available_core_materials(manufacturer));
            }
            setTimeout(() => { this.coreMaterialManufacturersGotten(true, materialsPerManufacturer); }, this.task_standard_response_delay);
            return materialsPerManufacturer;
        },

        steinmetzCoefficientsCalculated(success = true, dataOrMessage = '') {
        },

        async calculateSteinmetzCoefficients(volumetricLossesPoints, frequencyRanges) {
            const mkf = await waitForMkf();
            await mkf.ready;

            const result = await mkf.calculate_steinmetz_coefficients(
                JSON.stringify(volumetricLossesPoints),
                JSON.stringify(frequencyRanges)
            );
            if (typeof result === 'string' && result.startsWith('Exception')) {
                setTimeout(() => { this.steinmetzCoefficientsCalculated(false, result); }, this.task_standard_response_delay);
                throw new Error(result);
            }
            const coefficients = JSON.parse(result);
            setTimeout(() => { this.steinmetzCoefficientsCalculated(true, coefficients); }, this.task_standard_response_delay);
            return coefficients;
        },

        // ==========================================
        // Database Loading Methods (for main.js)
        // ==========================================

        coreMaterialsLoaded(success = true, dataOrMessage = '') {
        },

        async loadCoreMaterials(data = '') {
            const mkf = await waitForMkf();
            await mkf.ready;

            await mkf.load_core_materials(data);
            setTimeout(() => { this.coreMaterialsLoaded(true); }, this.task_standard_response_delay);
        },

        coreShapesLoaded(success = true, dataOrMessage = '') {
        },

        async loadCoreShapes(data = '') {
            const mkf = await waitForMkf();
            await mkf.ready;

            await mkf.load_core_shapes(data);
            setTimeout(() => { this.coreShapesLoaded(true); }, this.task_standard_response_delay);
        },

        wiresLoaded(success = true, dataOrMessage = '') {
        },

        async loadWires(data = '') {
            const mkf = await waitForMkf();
            await mkf.ready;

            await mkf.load_wires(data);
            setTimeout(() => { this.wiresLoaded(true); }, this.task_standard_response_delay);
        },

        coresLoaded(success = true, dataOrMessage = '') {
        },

    }
});
