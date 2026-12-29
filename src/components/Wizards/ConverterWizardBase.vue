<script>
import ConverterWaveformVisualizer from './ConverterWaveformVisualizer.vue'
import { recordDesign, recordFailure, TELEMETRY_ERROR_CODES } from 'WebSharedComponents/assets/js/telemetry.js'
import { useTaskQueueStore } from '../../stores/taskQueue'
import { useWizardInputsStore } from '../../stores/wizardInputs'
import { useAdviseCacheStore } from '../../stores/adviseCache'
import { toTitleCase } from 'WebSharedComponents/assets/js/utils.js'
import { windingNamesFromEngine } from 'WebSharedComponents/assets/js/windingNames'
/**
 * ConverterWizardBase - Base layout + common logic for all converter wizards.
 * Child wizards access common methods via this.$refs.base.methodName().
 *
 * COMMON METHODS:
  *   buildMagneticWaveformsFromInputs, convertConverterWaveforms,
 *   getTimeAxisOptions, getWaveformsList, getSingleWaveformDataForVisualizer,
 *   getPairedWaveformsList, getPairedWaveformDataForVisualizer,
 *   getPairedWaveformAxisLimits, getPairedWaveformTitle, getOperatingPointLabel,
 *   getMagnetizingInductanceDisplay, getTurnsRatioDisplay,
 *   formatFrequency, formatImpedance, formatInductance, formatCapacitance,
 *   pruneHarmonicsForInputs, processSimulatedOperatingPoints,
 *   processWaveformResults, processAnalyticalWaveforms, processSimulationWaveforms,
 *   navigateToReview, navigateToAdvise, validateWaveforms,
 *   extractSinglePeriod, extractSinglePeriodFromOperatingPoints
 */
export default {
  name: 'ConverterWizardBase',
  components: { ConverterWaveformVisualizer },
  props: {
    /** Wizard title displayed in the header */
    title: {
      type: String,
      required: true
    },
    titleIcon: {
      type: String,
      default: 'pi pi-bolt'
    },
    /** Optional subtitle/description for the wizard */
    subtitle: {
      type: String,
      default: ''
    },
    /** xl column width for column 1 (1-12) */
    col1Width: {
      type: [String, Number],
      default: 3
    },
    /** xl column width for column 2 (1-12) */
    col2Width: {
      type: [String, Number],
      default: 4
    },
    /** xl column width for column 3 (1-12) */
    col3Width: {
      type: [String, Number],
      default: 5
    },
    /** Show the Input Voltage card */
    showInputVoltage: {
      type: Boolean,
      default: true
    },
    /** Show the Number of Outputs card */
    showNumberOutputs: {
      type: Boolean,
      default: true
    },
    // --- Waveform props ---
    magneticWaveforms: {
      type: Array,
      default: () => []
    },
    converterWaveforms: {
      type: Array,
      default: () => []
    },
    waveformViewMode: {
      type: String,
      default: 'magnetic'
    },
    waveformForceUpdate: {
      type: Number,
      default: 0
    },
    simulatingWaveforms: {
      type: Boolean,
      default: false
    },
    waveformError: {
      type: String,
      default: ''
    },
    waveformSource: {
      type: String,
      default: ''
    },
    /** Error message displayed at the top of the wizard */
    errorMessage: {
      type: String,
      default: ''
    },
    /** Number of periods selector value */
    numberOfPeriods: {
      type: Number,
      default: 2
    },
    /** Number of steady-state periods */
    numberOfSteadyStatePeriods: {
      type: Number,
      default: 1
    },
    /** Whether to show periods/steady-state selectors in waveform header */
    showPeriodsSelector: {
      type: Boolean,
      default: true
    },
    /** Whether to show steady-state selector */
    showSteadyStateSelector: {
      type: Boolean,
      default: true
    },
    /** Disable action buttons */
    disableActions: {
      type: Boolean,
      default: false
    },
    /** Whether to show the Get SPICE Code button. */
    showSpiceCodeButton: {
      type: Boolean,
      default: true
    },
    /**
     * Catalog-input mode. When true, the wizard is being used as a catalog
     * lookup tool (e.g. el-choker) rather than a designer/advisor: the
     * "Review Specs" action should be hidden and the primary action label
     * should read "Find Magnetic" instead of "Design Magnetic".
     *
     * Consumed by wizards via the `col1-footer` scoped slot (see slot scope).
     */
    catalogMode: {
      type: Boolean,
      default: false
    },
    /**
     * Show the wizard topology header (icon + title + subtitle).
     * Default true. Set false when the host already provides its own
     * page header (e.g. el-choker, which has its own storyline bar
     * above the wizard).
     */
    showHeader: {
      type: Boolean,
      default: true
    },
  },
  emits: [
    'update:waveformViewMode',
    'update:numberOfPeriods',
    'update:numberOfSteadyStatePeriods',
    'get-analytical-waveforms',
    'get-simulated-waveforms',
    'get-spice-code',
    'dismiss-error',
  ],

  // Inputs that rejected what the user typed (user report #188). A rejected value is
  // never written to the wizard's data, so the wizard would design with the previous
  // value while the field shows the typed one. Each input reports here; while any is
  // rejected its reason is shown and the actions are disabled.
  provide() {
    return {
      reportWizardInputValidity: (inputName, message) => {
        const rejected = { ...this.rejectedInputs };
        if (message) rejected[inputName] = message;
        else delete rejected[inputName];
        this.rejectedInputs = rejected;
      },
    };
  },

  computed: {
    rejectedInputMessage() {
      const entries = Object.entries(this.rejectedInputs);
      if (entries.length === 0) return '';
      return entries.map(([inputName, message]) => `${toTitleCase(inputName)}: ${message}`).join(' ');
    },
    shownErrorMessage() {
      return this.rejectedInputMessage || this.errorMessage;
    },
    actionsDisabled() {
      return this.disableActions || this.rejectedInputMessage !== '';
    },
    // A wizard that produces its own converter traces wins; otherwise use the ones we fetched
    // lazily from component_waveforms when the user opened the converter view (KH ABT #905).
    effectiveConverterWaveforms() {
      return this.converterWaveforms?.length ? this.converterWaveforms : this.lazyConverterWaveforms;
    },
    primaryColor() {
      return this.$styleStore?.theme?.primary;
    },
    primaryRgb() {
      // Convert hex to rgb for rgba() usage
      const hex = this.primaryColor.replace('#', '');
      const r = parseInt(hex.substring(0, 2), 16);
      const g = parseInt(hex.substring(2, 4), 16);
      const b = parseInt(hex.substring(4, 6), 16);
      return { r, g, b };
    },
    headerBgStyle() {
      const { r, g, b } = this.primaryRgb;
      return {
        background: `linear-gradient(135deg, rgba(${r}, ${g}, ${b}, 0.15) 0%, rgba(${r}, ${g}, ${b}, 0.05) 50%, rgba(${r}, ${g}, ${b}, 0.1) 100%)`,
        borderBottom: `1px solid rgba(${r}, ${g}, ${b}, 0.25)`
      };
    },
    iconContainerStyle() {
      const { r, g, b } = this.primaryRgb;
      return {
        background: `linear-gradient(135deg, rgba(${r}, ${g}, ${b}, 0.3) 0%, rgba(${r}, ${g}, ${b}, 0.15) 100%)`,
        border: `1px solid rgba(${r}, ${g}, ${b}, 0.4)`,
        boxShadow: `0 4px 15px rgba(${r}, ${g}, ${b}, 0.2)`
      };
    },
    col1Class() {
      return `col-12 col-xl-${this.col1Width}`;
    },
    col2Class() {
      return `col-12 col-xl-${this.col2Width}`;
    },
    col3Class() {
      return `col-12 col-xl-${this.col3Width}`;
    },
    /**
     * Why the results on screen do not answer for the current inputs:
     *   'failed'  — the latest run threw; what is shown comes from an earlier run;
     *   'changed' — an input differs from the inputs of the run that produced them;
     *   ''        — they are current (or nothing is shown yet).
     */
    resultsStaleReason() {
      // Re-evaluate whenever results are replaced or a run fails.
      if (this.resultsRunId === 0) return '';
      const wi = this._resultsWizard;
      if (!wi) throw new Error('ConverterWizardBase: results were recorded without the wizard that produced them');
      const showsResults = (wi.magneticWaveforms?.length > 0) || (wi.simulatedOperatingPoints?.length > 0);
      if (!showsResults) return '';
      if (this.lastRunError) return 'failed';
      return this.currentParamsKey(wi) === this.resultsParamsKey ? '' : 'changed';
    },
    resultsStale() {
      return this.resultsStaleReason !== '';
    },
    // ABT #2304: this wizard handed off a design and its latest run (on screen, current, not
    // failed) answers for other inputs: offer to put that run into the design.
    designUpdateAvailable() {
      void this.resultsRunId;  // re-evaluate on every run
      const store = useWizardInputsStore();
      const handedOff = store.handOffByWizard[this.title];
      return handedOff != null && this.resultsParamsKey != null && !this.resultsStale
        && this.lastRunError === '' && this.resultsParamsKey !== handedOff;
    },
  },

  data() {
    return {
      spiceCode: '',
      showSpiceCodeModal: false,
      spiceCodeLoading: false,
      spiceCodeTopology: '',
      justCopied: false,
      // Lazy converter-node overlays (KH ABT #905). simulate_<topo>_ideal_waveforms returns the
      // assembled TAS but NOT the per-component traces: those need a second full ngspice run
      // (component_waveforms), which would double every Simulated click. So we keep the TAS here and
      // fetch the overlays the first time the user actually opens the converter view.
      converterTas: null,
      lazyConverterWaveforms: [],
      loadingConverterWaveforms: false,
      converterWaveformsError: '',
      // Stale-results tracking (ABT #1520). The wizard keeps the last run's waveforms and
      // diagnostics on screen after an input changes or a run throws; without a marker a user
      // reads them as the answer for the inputs they now see (a 3.3 kW LLC showing the 330 W
      // run's secondary current). `resultsParamsKey` is the same JSON.stringify(buildParams
      // ('analytical')) key processWizardData keys the stored run on (ABT #1368/#1370);
      // `lastRunError` is set while the latest run threw. The wizard whose results are shown is
      // kept on `this._resultsWizard` (a component proxy must not go into reactive data), and
      // `resultsRunId` is bumped with it so the computed below re-evaluates.
      resultsRunId: 0,
      resultsParamsKey: null,
      lastRunError: '',
      updatingDesign: false,
      designUpdateError: '',
      designUpdateDone: false,
      rejectedInputs: {},
    };
  },

  created() {
    // A wizard reopens with the inputs it was left with (ABT #2209: users go back and forth
    // between a wizard and the Magnetic Builder, and every visit used to start from the
    // defaults). Every wizard keeps its form in `localData` and mounts this base as a child.
    // Restoring here — before this component renders the wizard's input slots, and before the
    // wizard's own mounted() auto-run — means the fields and that first run both see the
    // restored inputs.
    // Through `$data`: the wizards use <script setup>, which makes them closed by default, so
    // `this.$parent` is an empty exposed proxy and `$parent.localData` reads undefined.
    // `$data` is always reachable through it.
    const wizard = this.$parent?.$data;
    if (!wizard || wizard.localData === undefined) {
      throw new Error(`ConverterWizardBase "${this.title}": the wizard that mounts it has no localData to keep`);
    }
    const store = useWizardInputsStore();
    const key = this.title;
    const stored = store.inputsByWizard[key];
    if (stored) {
      const wanted = Object.keys(wizard.localData).sort().join(',');
      const found = Object.keys(stored).sort().join(',');
      if (wanted === found) {
        wizard.localData = JSON.parse(JSON.stringify(stored));
      } else {
        // Saved by a build whose wizard had other fields (a deploy also wipes this store via
        // storeVersioning). Restoring a different shape would feed the engine a malformed spec.
        console.warn(`[${key}] saved wizard inputs have fields [${found}] but the wizard has [${wanted}]: starting from the defaults`);
        delete store.inputsByWizard[key];
      }
    }
    this.$watch(() => wizard.localData, (inputs) => {
      store.inputsByWizard[key] = JSON.parse(JSON.stringify(inputs));
    }, { deep: true });
  },

  methods: {

    /**
     * The key of the wizard's CURRENT inputs, comparable with the key a run was stamped with
     * (see executeWaveformAction / processWizardData). Returns null when the current inputs
     * cannot be assembled at all (buildParams throws on an incomplete edit): no run can have
     * answered for inputs that do not exist, so the caller treats null as "changed".
     */
    currentParamsKey(wi) {
      try {
        return JSON.stringify(wi.buildParams('analytical'));
      } catch (e) {
        return null;
      }
    },

    // ===================================================================
    // CENTRALIZED WAVEFORM ORCHESTRATION
    // Called by wizards: this.$refs.base.executeWaveformAction(this, 'analytical'|'simulation')
    // Wizard must implement: buildParams(mode), getCalculateFn(), getSimulateFn(), 
    //                        getDefaultFrequency(), and optionally postProcessResults(result, mode)
    // ===================================================================
    async executeWaveformAction(wizard, mode) {
      wizard.waveformSource = mode;
      wizard.simulatingWaveforms = true;
      wizard.waveformError = '';
      wizard.waveforms = [];
      wizard.converterWaveforms = [];
      this.converterTas = null;
      this.lazyConverterWaveforms = [];
      this.converterWaveformsError = '';
      this._resultsWizard = wizard;

      try {
        const aux = wizard.buildParams(mode);
        // The inputs this run answers for, captured BEFORE the engine call:
        // processWizardData only reuses the stored result while the wizard's
        // inputs still produce this same key. Keying after the call would
        // stamp a result computed for the old inputs with the new ones.
        const paramsKey = JSON.stringify(wizard.buildParams('analytical'));
        aux.numberOfPeriods = parseInt(wizard.numberOfPeriods, 10);
        if (mode === 'simulation') {
          aux.numberOfSteadyStatePeriods = parseInt(wizard.numberOfSteadyStatePeriods, 10);
        }

        let result;
        if (mode === 'analytical') {
          const calculateFn = wizard.getCalculateFn();
          result = await calculateFn(aux);
        } else {
          const simulateFn = wizard.getSimulateFn();
          result = await simulateFn(aux);
        }

        await this.processWaveformResults(wizard, result, {
          isSimulation: (mode === 'simulation'),
          defaultFrequency: wizard.getDefaultFrequency(),
          numberOfPeriods: wizard.numberOfPeriods,
          paramsKey,
        });

        if (wizard.postProcessResults) {
          wizard.postProcessResults(result, mode);
        }

        wizard.forceWaveformUpdate = (wizard.forceWaveformUpdate || 0) + 1;
        this.$nextTick(() => {
          if (this.$refs.waveformViewer && typeof this.$refs.waveformViewer.calculate === 'function') {
            this.$refs.waveformViewer.calculate();
          }
        });
      } catch (error) {
        console.error(`Error in ${mode} waveform action:`, error);
        wizard.waveformError = error.message || `Failed to get ${mode} waveforms`;
        // ABT #3504. No design attached: the run's inputs are the wizard's, not a MAS.
        recordFailure({ error_code: TELEMETRY_ERROR_CODES.WIZARD_RUN_FAILED, source: `wizard/${this.title}/${mode}`, mas: null, error });
        // Whatever is still on screen came from an earlier run: mark it, never let it pass
        // for the answer to the inputs that just failed (ABT #1520).
        this.lastRunError = wizard.waveformError;
        this.resultsRunId += 1;
      }

      wizard.simulatingWaveforms = false;
    },
    // ===== LAYOUT EMITTERS =====
    setWaveformViewMode(mode) {
      this.$emit('update:waveformViewMode', mode);
      // Opening the converter view is what pays for the second ngspice run (KH ABT #905).
      if (mode === 'converter') this.ensureConverterWaveforms();
    },

    /**
     * Fetch the per-component converter overlays for the current TAS, once.
     * No-op when the wizard already supplied converterWaveforms itself, when there is no TAS
     * (analytical run, or a topology whose simulate path returns none), or when a fetch is in
     * flight / already done. Errors surface in the converter panel — never silently empty.
     */
    async ensureConverterWaveforms() {
      if (this.converterWaveforms?.length || this.lazyConverterWaveforms.length) return;
      if (!this.converterTas?.length || this.loadingConverterWaveforms) return;

      this.loadingConverterWaveforms = true;
      this.converterWaveformsError = '';
      try {
        const tqs = this.$taskQueueStore || useTaskQueueStore();
        // One TAS per simulated operating point (one per input voltage entered, ABT #2160);
        // component_waveforms covers one TAS, so run it per point, in the points' order.
        const wrapped = [];
        for (const { name, tas } of this.converterTas) {
          const result = await tqs.getComponentWaveforms(tas);
          const period = result.referencePeriod > 0 ? result.referencePeriod : null;
          wrapped.push({
            switchingFrequency: period ? 1 / period : undefined,
            operatingPointName: this.converterTas.length > 1 ? `Converter Nodes, ${name}` : 'Converter Nodes',
            components: result.components || [],
          });
        }
        let converted = this.convertConverterWaveforms(wrapped, this.getDefaultFrequencyForDisplay());
        converted = this.tileWaveformsForDisplay(converted, this.numberOfPeriods);
        if (converted.length !== wrapped.length || converted.some((c) => !c.waveforms?.length)) {
          throw new Error('webKirchhoff returned no component waveforms for this design');
        }
        this.lazyConverterWaveforms = converted;
      } catch (e) {
        console.error('ensureConverterWaveforms:', e);
        this.converterWaveformsError = e.message || String(e);
      } finally {
        this.loadingConverterWaveforms = false;
      }
    },

    getDefaultFrequencyForDisplay() {
      const fromWaveforms = this.magneticWaveforms?.[0]?.frequency;
      return fromWaveforms > 0 ? fromWaveforms : 100000;
    },
    onGetAnalyticalWaveforms() { this.$emit('get-analytical-waveforms'); },
    onGetSimulatedWaveforms() { this.$emit('get-simulated-waveforms'); },
    onDismissError() { this.$emit('dismiss-error'); },

    // Period/steady-state changes must re-run the waveform generator so the
    // visible graph actually shows N periods. Without this, the dropdown
    // updates the value but the existing cached waveform stays at the old
    // period count (2 by default) until the user clicks Analytical/Simulated
    // again.
    onPeriodsChange(n) {
      this.$emit('update:numberOfPeriods', n);
      if (this.waveformSource === 'analytical') this.$emit('get-analytical-waveforms');
      else if (this.waveformSource === 'simulation') this.$emit('get-simulated-waveforms');
    },
    onSteadyStateChange(n) {
      this.$emit('update:numberOfSteadyStatePeriods', n);
      // Steady-state only affects simulated waveforms; analytical is symbolic.
      if (this.waveformSource === 'simulation') this.$emit('get-simulated-waveforms');
    },

    // ===== WAVEFORM BUILDING =====
    buildMagneticWaveformsFromInputs(operatingPoints, defaultFrequency) {
      if (!operatingPoints?.length) return [];
      return operatingPoints.map((op, opIdx) => {
        const opWf = { frequency: op.excitationsPerWinding?.[0]?.frequency || defaultFrequency, operatingPointName: op.name || `Operating Point ${opIdx+1}`, waveforms: [] };
        (op.excitationsPerWinding || []).forEach((exc, wIdx) => {
          const label = exc.name || (wIdx === 0 ? 'Primary' : `Secondary ${wIdx}`);
          if (exc.voltage?.waveform?.time && exc.voltage?.waveform?.data)
            opWf.waveforms.push({ label: `${label} Voltage`, x: exc.voltage.waveform.time, y: exc.voltage.waveform.data, type: 'voltage', unit: 'V' });
          if (exc.current?.waveform?.time && exc.current?.waveform?.data)
            opWf.waveforms.push({ label: `${label} Current`, x: exc.current.waveform.time, y: exc.current.waveform.data, type: 'current', unit: 'A' });
        });
        return opWf;
      }).filter(op => op.waveforms.length > 0);
    },

    convertConverterWaveforms(converterWaveforms, defaultFrequency) {
      if (!converterWaveforms?.length) return [];
      return converterWaveforms.map((cw, idx) => {
        const opWf = { frequency: cw.switchingFrequency || defaultFrequency, operatingPointName: cw.operatingPointName || `Operating Point ${idx+1}`, waveforms: [] };
        // webKirchhoff per-component overlays (component_waveforms, SPEC §6.5): one V/I trace pair
        // per non-magnetic device (Q1 V_DS/I, D1 V_AK/I, Cout V/I, ...) on the winding time grid.
        if (Array.isArray(cw.components)) {
          for (const comp of cw.components) {
            const name = comp.stage && comp.stage !== comp.ref ? `${comp.ref} (${comp.stage})` : comp.ref;
            const vwf = comp.voltage?.waveform;
            if (vwf?.time && vwf?.data)
              opWf.waveforms.push({ label: `${name} ${comp.voltage.label || 'V'}`, x: vwf.time, y: vwf.data, type: 'voltage', unit: 'V' });
            const iwf = comp.current?.waveform;
            if (iwf?.time && iwf?.data)
              opWf.waveforms.push({ label: `${name} I`, x: iwf.time, y: iwf.data, type: 'current', unit: 'A' });
          }
        }
        if (cw.inputVoltage?.time && cw.inputVoltage?.data)
          opWf.waveforms.push({ label: 'Input Voltage', x: cw.inputVoltage.time, y: cw.inputVoltage.data, type: 'voltage', unit: 'V' });
        if (cw.inputCurrent?.time && cw.inputCurrent?.data)
          opWf.waveforms.push({ label: 'Input Current', x: cw.inputCurrent.time, y: cw.inputCurrent.data, type: 'current', unit: 'A' });
        // Rail polarity is the ENGINE's business: KH designs from |Vout| and mirrors the output-side
        // wiring, so a negative rail already arrives negative. Never re-sign it here.
        if (cw.outputVoltages) cw.outputVoltages.forEach((v, i) => {
          if (v.time && v.data) opWf.waveforms.push({ label: `Output ${i+1} Voltage`, x: v.time, y: v.data, type: 'voltage', unit: 'V' });
        });
        if (cw.outputCurrents) cw.outputCurrents.forEach((c, i) => {
          if (c.time && c.data) opWf.waveforms.push({ label: `Output ${i+1} Current`, x: c.time, y: c.data, type: 'current', unit: 'A' });
        });
        return opWf;
      });
    },

    // ===== UNIFIED WAVEFORM PROCESSING =====
    async processWaveformResults(wizardInstance, result, options = {}) {
      const { isSimulation = false, defaultFrequency = 100000, numberOfPeriods = 2, paramsKey = null } = options;
      
      // Determine which processing method to use
      let processed;
      if (isSimulation) {
        processed = this.processSimulationWaveforms(result, { defaultFrequency, numberOfPeriods });
      } else {
        processed = this.processAnalyticalWaveforms(result, { numberOfPeriods });
      }
      
      // Process operating points to calculate harmonics and set CUSTOM label for waveforms
      // Only for simulated waveforms - analytical waveforms should be used as-is from WASM
      if (isSimulation && processed.operatingPoints?.length > 0) {
        processed.operatingPoints = await this.processSimulatedOperatingPoints(processed.operatingPoints, wizardInstance.taskQueueStore || this.$taskQueueStore);
      }
      
      // Assign to wizard instance properties
      wizardInstance.simulatedOperatingPoints = processed.operatingPoints;
      wizardInstance.designRequirements = processed.designRequirements;
      // Which inputs these stored points answer for (null: unknown, never reused).
      wizardInstance.storedResultParamsKey = paramsKey;
      wizardInstance.magneticWaveforms = processed.magneticWaveforms;
      wizardInstance.converterWaveforms = processed.converterWaveforms;
      this.converterTas = processed.converterTas ?? null;
      // The results on screen now answer for `paramsKey` (ABT #1520).
      this._resultsWizard = wizardInstance;
      this.resultsParamsKey = paramsKey;
      this.lastRunError = '';
      this.resultsRunId += 1;
      this.designUpdateDone = false;
      this.designUpdateError = '';
      if (paramsKey != null) {
        useWizardInputsStore().latestRunByWizard[this.title] = paramsKey;
      }

      // A run is a PREVIEW: its results stay on the wizard. The design (mas store) and the
      // builder's operating-point state are written only by processWizardData, i.e. by
      // "Design Magnetic" / "Review Specs". Writing them here replaced the design open in the
      // builder every time a wizard merely opened (its mount-time run uses the defaults), so a
      // finished magnetic sat against a spec the user never entered (ABT #2209).
      return processed;
    },
    
    // ===== WAVEFORM PROCESSING FROM RESULTS =====
    processAnalyticalWaveforms(result, options = {}) {
      const { numberOfPeriods = 2 } = options;
      
      if (!result?.operatingPoints?.length) {
        throw new Error("Analytical calculation did not return operating points");
      }
      
      const operatingPoints = result.operatingPoints;
      const designRequirements = result.designRequirements;
      
      // Build magnetic waveforms from operating points
      let magneticWaveforms = this.buildMagneticWaveformsFromInputs(operatingPoints);

      // webKirchhoff emits ONE canonical steady-state period per signal, and the MAS
      // operating points must stay canonical (harmonics/advisers assume waveform span
      // == 1/frequency). The Periods knob is display-only: tile the plotted arrays here,
      // never the store data.
      magneticWaveforms = this.tileWaveformsForDisplay(magneticWaveforms, numberOfPeriods);

      // Process and filter waveforms
      magneticWaveforms = magneticWaveforms.map(wf => ({
        ...wf,
        waveforms: (wf.waveforms || []).filter(w => 
          w && w.x && w.y && Array.isArray(w.x) && Array.isArray(w.y) && w.x.length > 0 && w.y.length > 0
        ).map(w => ({
          label: w.label || 'Unknown',
          x: w.x,
          y: w.y,
          colorLabel: w.color,
          type: 'value',
          position: 'left',
          unit: w.unit || 'A',
          numberDecimals: 3
        }))
      })).filter(wf => wf.waveforms.length > 0);
      
      return {
        operatingPoints,
        designRequirements,
        magneticWaveforms,
        converterWaveforms: []
      };
    },
    
    processSimulationWaveforms(result, options = {}) {
      const { defaultFrequency = 100000, numberOfPeriods = 2 } = options;

      if (result.error) {
        throw new Error(result.error);
      }

      // Standard format: { converterWaveforms: [...], inputs: { operatingPoints: [...], designRequirements: {...} } }
      // Or: { converterWaveforms: [...], operatingPoints: [...], designRequirements: {...} }
      const rawConverterWaveforms = result.converterWaveforms || [];
      // KH hands back the assembled TAS so the converter view can fetch its overlays on demand.
      // [{name, tas}] — one assembled TAS per simulated operating point.
      const converterTas = result.__converterTasPerOperatingPoint
        ?? (result.__converterTas ? [{ name: 'Converter Nodes', tas: result.__converterTas }] : null);
      const operatingPoints = result.inputs?.operatingPoints || result.operatingPoints || [];
      const designRequirements = result.inputs?.designRequirements || result.designRequirements || null;

      if (operatingPoints.length === 0) {
        throw new Error("Simulation did not return operating points");
      }
      // "Design Magnetic" builds the MAS from these; without them it failed much later
      // with "Cannot set properties of null (setting 'topology')".
      if (designRequirements == null) {
        throw new Error("Simulation result carries no designRequirements");
      }

      // Build magnetic waveforms from operating points (consistent across all topologies)
      let magneticWaveforms = this.buildMagneticWaveformsFromInputs(operatingPoints, defaultFrequency);

      if (magneticWaveforms.length === 0) {
        throw new Error("No magnetic waveforms were generated from operating points");
      }

      // Display-only period tiling — see processAnalyticalWaveforms.
      magneticWaveforms = this.tileWaveformsForDisplay(magneticWaveforms, numberOfPeriods);

      // Process converter waveforms to match expected visualizer format
      let converterWaveforms = this.convertConverterWaveforms(rawConverterWaveforms, defaultFrequency);
      converterWaveforms = this.tileWaveformsForDisplay(converterWaveforms, numberOfPeriods);

      return {
        operatingPoints,
        designRequirements,
        magneticWaveforms,
        converterWaveforms,
        converterTas
      };
    },

    // ===== VISUALIZER HELPERS =====
    getTimeAxisOptions() { return { label: 'Time', colorLabel: 'var(--p-light)', type: 'value', unit: 's' }; },
    getWaveformsList(waveforms, opIdx) { return waveforms?.[opIdx]?.waveforms || []; },

    getSingleWaveformDataForVisualizer(waveforms, opIdx, wfIdx) {
      const wf = waveforms?.[opIdx]?.waveforms?.[wfIdx];
      if (!wf) return [];
      let yData = wf.y;
      const isV = wf.unit === 'V', isI = wf.unit === 'A';
      if (isV && yData?.length > 0) {
        const s = [...yData].sort((a, b) => a - b);
        const p5 = s[Math.floor(s.length * 0.05)], p95 = s[Math.floor(s.length * 0.95)];
        const r = p95 - p5, m = r * 0.1;
        yData = yData.map(v => Math.max(p5 - m, Math.min(p95 + m, v)));
      }
      let color = 'var(--p-white)';
      if (isV) color = this.$styleStore?.operatingPoints?.voltageGraph?.color;
      else if (isI) color = this.$styleStore?.operatingPoints?.currentGraph?.color;
      return [{ label: wf.label, data: { x: wf.x, y: yData }, colorLabel: color, type: 'value', position: 'left', unit: wf.unit, numberDecimals: 6 }];
    },

    _clipVoltage(yData) {
      if (!yData?.length) return yData;
      const s = [...yData].sort((a, b) => a - b);
      const p5 = s[Math.floor(s.length * 0.05)], p95 = s[Math.floor(s.length * 0.95)];
      const r = p95 - p5, m = r * 0.1;
      return yData.map(v => Math.max(p5 - m, Math.min(p95 + m, v)));
    },

    _axisLimits(yData) {
      if (!yData?.length) return { mn: null, mx: null };
      const s = [...yData].sort((a, b) => a - b);
      const p5 = s[Math.floor(s.length * 0.05)], p95 = s[Math.floor(s.length * 0.95)];
      const r = p95 - p5, m = r * 0.1;
      return { mn: p5 - m, mx: p95 + m };
    },

    getPairedWaveformsList(waveforms, opIdx) {
      if (!waveforms?.[opIdx]?.waveforms) return [];
      const all = waveforms[opIdx].waveforms, pairs = [], used = new Set();
      all.forEach((wf, idx) => {
        if (used.has(idx) || wf.unit !== 'V') return;
        const bn = wf.label.replace(/voltage/i, '').replace(/V$/i, '').trim();
        const ci = all.findIndex((c, ci) => {
          if (ci === idx || used.has(ci) || c.unit !== 'A') return false;
          const cn = c.label.replace(/current/i, '').replace(/I$/i, '').trim();
          return bn.toLowerCase() === cn.toLowerCase() ||
            wf.label.toLowerCase().includes(cn.toLowerCase()) ||
            c.label.toLowerCase().includes(bn.toLowerCase());
        });
        if (ci !== -1) { pairs.push({ voltage: { wf, idx }, current: { wf: all[ci], idx: ci } }); used.add(idx); used.add(ci); }
        else { pairs.push({ voltage: { wf, idx }, current: null }); used.add(idx); }
      });
      all.forEach((wf, idx) => { if (!used.has(idx) && wf.unit === 'A') { pairs.push({ voltage: null, current: { wf, idx } }); used.add(idx); } });
      return pairs;
    },

    getPairedWaveformDataForVisualizer(waveforms, opIdx, pairIdx) {
      const pairs = this.getPairedWaveformsList(waveforms, opIdx);
      if (!pairs[pairIdx]) return [];
      const pair = pairs[pairIdx], result = [];
      if (pair.voltage) {
        result.push({ label: pair.voltage.wf.label, data: { x: pair.voltage.wf.x, y: this._clipVoltage(pair.voltage.wf.y) },
          colorLabel: this.$styleStore?.operatingPoints?.voltageGraph?.color, type: 'value', position: 'left', unit: 'V', numberDecimals: 6 });
      }
      if (pair.current) {
        result.push({ label: pair.current.wf.label, data: { x: pair.current.wf.x, y: pair.current.wf.y },
          colorLabel: this.$styleStore?.operatingPoints?.currentGraph?.color, type: 'value', position: 'right', unit: 'A', numberDecimals: 6 });
      }
      return result;
    },

    getPairedWaveformAxisLimits(waveforms, opIdx, pairIdx) {
      const pairs = this.getPairedWaveformsList(waveforms, opIdx);
      if (!pairs[pairIdx]) return { min: [], max: [] };
      const pair = pairs[pairIdx], min = [], max = [];
      [pair.voltage, pair.current].forEach(e => {
        if (e) { const l = this._axisLimits(e.wf.y); min.push(l.mn); max.push(l.mx); }
      });
      return { min, max };
    },

    getPairedWaveformTitle(waveforms, opIdx, pairIdx) {
      const pairs = this.getPairedWaveformsList(waveforms, opIdx);
      if (!pairs[pairIdx]) return '';
      const p = pairs[pairIdx];
      if (p.voltage && p.current) return p.voltage.wf.label.replace(/\s*\(Switch [Nn]ode\)/gi, '').replace(/voltage/i, '').replace(/V$/i, '').trim() || 'V & I';
      if (p.voltage) return p.voltage.wf.label.replace(/\s*\(Switch [Nn]ode\)/gi, '');
      if (p.current) return p.current.wf.label;
      return '';
    },

    getOperatingPointLabel(waveforms, opIdx) {
      return waveforms?.[opIdx]?.operatingPointName || `Operating Point ${opIdx + 1}`;
    },

    // ===== DISPLAY FORMATTERS =====
    getMagnetizingInductanceDisplay(simVal, dr) {
      if (simVal != null) return (simVal * 1e6).toFixed(1) + ' \u00B5H';
      if (dr?.magnetizingInductance?.nominal != null) return (dr.magnetizingInductance.nominal * 1e6).toFixed(1) + ' \u00B5H';
      return 'N/A';
    },

    getTurnsRatioDisplay(simTR, dr) {
      let tr = simTR?.length > 0 ? simTR : dr?.turnsRatios?.length > 0 ? dr.turnsRatios.map(t => t.nominal) : null;
      if (!tr?.length) return 'N/A';
      const parts = ['1'];
      for (const n of tr) { const inv = 1/n; parts.push(Math.abs(inv - Math.round(inv)) < 0.01 ? Math.round(inv).toString() : (1/n).toFixed(2)); }
      return parts.join(' : ');
    },

    formatFrequency(f) { if (f >= 1e9) return (f/1e9).toFixed(1)+' GHz'; if (f >= 1e6) return (f/1e6).toFixed(1)+' MHz'; if (f >= 1e3) return (f/1e3).toFixed(1)+' kHz'; return f.toFixed(0)+' Hz'; },
    formatImpedance(z) { if (z >= 1e6) return (z/1e6).toFixed(1)+' M\u03A9'; if (z >= 1e3) return (z/1e3).toFixed(1)+' k\u03A9'; return z.toFixed(1)+' \u03A9'; },
    formatInductance(l) { if (l >= 1) return l.toFixed(2)+' H'; if (l >= 1e-3) return (l*1e3).toFixed(2)+' mH'; if (l >= 1e-6) return (l*1e6).toFixed(2)+' \u00B5H'; return (l*1e9).toFixed(2)+' nH'; },
    formatCapacitance(c) { if (c >= 1e-3) return (c*1e3).toFixed(2)+' mF'; if (c >= 1e-6) return (c*1e6).toFixed(2)+' \u00B5F'; if (c >= 1e-9) return (c*1e9).toFixed(2)+' nF'; return (c*1e12).toFixed(2)+' pF'; },

    // ===== HARMONICS =====
    async pruneHarmonicsForInputs(inputs, tqs) {
      for (const op of inputs.operatingPoints) {
        if (!op.excitationsPerWinding) continue;
        for (const exc of op.excitationsPerWinding) {
          for (const [sig, th] of [['current', 0.1], ['voltage', 0.3]]) {
            if (exc[sig]?.harmonics?.amplitudes?.length > 1) {
              const mi = await tqs.getMainHarmonicIndexes(exc[sig].harmonics, th, 1);
              const ph = { amplitudes: [exc[sig].harmonics.amplitudes[0]], frequencies: [exc[sig].harmonics.frequencies[0]] };
              for (const i of mi) { ph.amplitudes.push(exc[sig].harmonics.amplitudes[i]); ph.frequencies.push(exc[sig].harmonics.frequencies[i]); }
              exc[sig].harmonics = ph;
            }
          }
        }
      }
      return inputs;
    },

    async processSimulatedOperatingPoints(ops, tqs) {
      for (const op of ops) {
        if (!op.excitationsPerWinding) continue;
        for (const exc of op.excitationsPerWinding) {
          const freq = exc.frequency;
          for (const [sig, th] of [['current', 0.1], ['voltage', 0.3]]) {
            if (exc[sig]?.waveform) {
              try {
                // The summary (effective frequencies, THD) is computed from the waveform's full
                // harmonic set (Alf, 2026-12-02): computed from the pruned set it understated a
                // rectangular voltage by half (Buck: 225 kHz against 465 kHz). Only the stored
                // harmonics are pruned, with MKF's main-harmonic selection, for the loss calculation.
                const harmonicsGiven = exc[sig].harmonics?.amplitudes?.length > 0;
                const fullHarmonics = harmonicsGiven ? exc[sig].harmonics : await tqs.calculateHarmonics(exc[sig].waveform, freq);
                if (!harmonicsGiven) {
                  const mi = await tqs.getMainHarmonicIndexes(fullHarmonics, th, 1);
                  const ph = { amplitudes: [fullHarmonics.amplitudes[0]], frequencies: [fullHarmonics.frequencies[0]] };
                  for (const i of mi) { ph.amplitudes.push(fullHarmonics.amplitudes[i]); ph.frequencies.push(fullHarmonics.frequencies[i]); }
                  exc[sig].harmonics = ph;
                }
                if (!exc[sig].processed?.rms) {
                  const pr = await tqs.calculateProcessed(fullHarmonics, exc[sig].waveform);
                  exc[sig].processed = { ...pr, label: "custom" };
                }
                else if (exc[sig].processed.effectiveFrequency == null) {
                  // The converter engines return the basic processed set (label, duty cycle,
                  // levels) without the effective frequencies and THD, which only MKF's full
                  // processing gives. The Op. Points step fills them in, but a hand-off goes
                  // straight to the builder, which then refused every AC figure of the wire
                  // (Wire Info's Jeff read as negative micro-amperes, ABT #2277). The engine's
                  // own fields are kept; only the ones it leaves out are completed.
                  const pr = await tqs.calculateProcessed(fullHarmonics, exc[sig].waveform);
                  for (const key of ['effectiveFrequency', 'acEffectiveFrequency', 'thd']) {
                    if (exc[sig].processed[key] == null) {
                      if (pr[key] == null) {
                        throw new Error(`MKF's processing of the ${sig} gives no ${key}`);
                      }
                      exc[sig].processed[key] = pr[key];
                    }
                  }
                }
              } catch (e) {
                // No fallback: fabricating zero harmonics here masked a real
                // engine bug (excitations arriving with frequency 0) for months.
                throw new Error(`processSimulatedOperatingPoints: ${sig} harmonics/processed calculation failed (frequency=${freq}): ${e.message}`);
              }
            }
          }
        }
      }
      return ops;
    },

    // ===== NAVIGATION =====
    trackWizardEvent(action, ms) {
      recordDesign({
        event_type: action === 'design_magnetic' ? 'wizard_submit' : 'wizard_review',
        source: 'wizard/' + this.title,
        mas: ms.mas,
      });
    },

    // The hand-off (processWizardData) has just written the wizard's operating points into the
    // design, so the builder must show every one of them as a manually defined waveform. This used
    // to happen on every wizard run; since a run is only a preview (ABT #2209) the hand-off is the
    // one place that does it. The state's default modes are [null] ("choose a mode"), so a guard on
    // "already set" never fired and the builder opened asking for a mode with the Builder step locked.
    /**
     * ABT #2304 (Alf, 2026-11-07): put the run on screen into the design this wizard handed off, when
     * the user asks ("Update the design's operating points"). The operating points and the design
     * requirements are replaced; the magnetic the user built (core, wires, turns) is kept. A run
     * with other windings cannot keep that magnetic: it throws, and "Design Magnetic" starts anew.
     */
    async applyRunToHandedOffDesign() {
      const wi = this._resultsWizard;
      if (!wi) throw new Error('ConverterWizardBase: no run on screen to apply to the design');
      const paramsKey = this.resultsParamsKey;
      this.updatingDesign = true;
      this.designUpdateError = '';
      try {
        const freq = wi.getDefaultFrequency ? wi.getDefaultFrequency() : (wi.getFrequency ? wi.getFrequency() : 100000);
        let ops = this.extractSinglePeriodFromOperatingPoints(wi.simulatedOperatingPoints, freq);
        ops = await this.processSimulatedOperatingPoints(ops, wi.taskQueueStore || this.$taskQueueStore);
        const coilNames = wi.masStore.mas.magnetic.coil.functionalDescription.map((winding) => winding.name);
        const newNames = ops[0].excitationsPerWinding.map((excitation) => excitation.name);
        // A design handed off before ABT #3580 still has the engine's names ("Secondary 0"): the same
        // windings. It keeps them, and the new excitations take them.
        if (JSON.stringify(windingNamesFromEngine(coilNames)) === JSON.stringify(newNames)) {
          ops = ops.map((op) => ({ ...op, excitationsPerWinding: op.excitationsPerWinding.map((excitation, index) => ({ ...excitation, name: coilNames[index] })) }));
        }
        else {
          throw new Error(`The design has the windings ${coilNames.join(', ')}, but these inputs give `
            + `${newNames.join(', ')}. Use "Design Magnetic" to start a new design from them.`);
        }
        await this.setupMasStore({ designRequirements: wi.designRequirements, operatingPoints: ops, topology: wi.getTopology(),
          isolationSides: wi.getIsolationSides(), coilGroups: [], insulationType: wi.getInsulationType?.(), wizardInstance: wi, keepMagnetic: true });
        // Results and advice were computed for the old operating points.
        wi.masStore.mas.outputs = [];
        const adviseCacheStore = useAdviseCacheStore();
        adviseCacheStore.cleanMasAdvises();
        adviseCacheStore.cleanCoreAdvises();
        const ss = this.$stateStore;
        this.setHandedOffOperatingPointsManual(ss, wi.masStore);
        if (ss.currentOperatingPoint >= ops.length) ss.currentOperatingPoint = 0;
        useWizardInputsStore().handOffByWizard[this.title] = paramsKey;
        this.designUpdateDone = true;
      }
      catch (error) {
        this.designUpdateError = error.message;
      }
      finally {
        this.updatingDesign = false;
      }
    },

    setHandedOffOperatingPointsManual(ss, ms) {
      const operatingPoints = ms.mas.inputs.operatingPoints;
      if (!Array.isArray(operatingPoints) || operatingPoints.length === 0) {
        throw new Error(`ConverterWizardBase "${this.title}": the hand-off produced no operating points`);
      }
      ss.operatingPoints.modePerPoint = operatingPoints.map(() => ss.OperatingPointsMode.Manual);
    },

    async navigateToReview(ss, ms, appType) {
      this.trackWizardEvent('review_specs', ms);
      ss.resetMagneticTool(); ss.designLoaded();
      ss.closeCoilAdvancedInfo();  // Ensure coil advanced info is disabled
      ss.selectApplication(ss.SupportedApplications[appType]);
      ss.selectWorkflow("design"); ss.selectTool("agnosticTool");
      ss.setCurrentToolSubsectionStatus("designRequirements", true);
      ss.setCurrentToolSubsectionStatus("operatingPoints", true);
      this.setHandedOffOperatingPointsManual(ss, ms);
    },

    async navigateToAdvise(ss, ms, appType) {
      this.trackWizardEvent('design_magnetic', ms);
      ss.resetMagneticTool(); ss.designLoaded();
      ss.closeCoilAdvancedInfo();  // Ensure coil advanced info is disabled
      ss.selectApplication(ss.SupportedApplications[appType]);
      ss.selectWorkflow("design"); ss.selectTool("agnosticTool");
      ss.setCurrentToolSubsection("magneticBuilder");
      ss.setCurrentToolSubsectionStatus("designRequirements", true);
      ss.setCurrentToolSubsectionStatus("operatingPoints", true);
      this.setHandedOffOperatingPointsManual(ss, ms);
    },

    // ===== VALIDATION =====
    validateWaveforms(mwf) {
      if (!mwf) return null;
      for (const wf of mwf) {
        if (wf.waveforms) {
          for (const w of wf.waveforms) {
            if (w.y) { for (let i = 0; i < w.y.length; i++) { if (!Number.isFinite(w.y[i])) return "Waveform produced invalid values (NaN/Inf)."; } }
            if (w.x) { for (let i = 0; i < w.x.length; i++) { if (!Number.isFinite(w.x[i])) return "Time axis invalid."; } }
          }
        }
      }
      return null;
    },

    // ===== PERIOD EXTRACTION =====
    extractSinglePeriod(time, data, frequency) {
      if (!time || !data || time.length < 2) return { time, data };
      
      // If we don't have a valid frequency, we can't determine the period
      // Return the waveform as-is - it's likely already a single period
      if (!frequency || frequency <= 0) {
        // No valid frequency, returning waveform as-is
        return { time, data };
      }
      
      const td = time[time.length-1] - time[0];
      const expectedPeriod = 1 / frequency;
      const numPeriodsInData = Math.max(1, Math.round(td / expectedPeriod));
      
      // If we only have one period, return as-is
      if (numPeriodsInData <= 1) {
        return { time, data };
      }
      
      // Multiple periods detected, extract just the first one
      const periodDuration = td / numPeriodsInData;
      const timeStep = td / (time.length - 1);
      let endIndex = Math.floor(time.length / numPeriodsInData);
      
      // Find the point closest to the end of the first period
      for (let i = Math.floor(endIndex * 0.9); i < Math.min(time.length, Math.floor(endIndex * 1.1)); i++) {
        if (time[i] - time[0] >= periodDuration - timeStep) { 
          endIndex = i + 1; 
          break; 
        }
      }
      
      // Ensure we include at least 2 points and don't exceed bounds
      endIndex = Math.max(2, Math.min(endIndex, time.length));
      return { time: time.slice(0, endIndex), data: data.slice(0, endIndex) };
    },

    extractSinglePeriodFromOperatingPoints(ops, freq) {
      if (!ops?.length) return ops;
      return ops.map(op => {
        if (!op.excitationsPerWinding?.length) return op;
        const ne = op.excitationsPerWinding.map(exc => {
          const e = { ...exc }; const f = exc.frequency || freq;
          if (exc.current?.waveform?.time && exc.current?.waveform?.data) {
            const sp = this.extractSinglePeriod(exc.current.waveform.time, exc.current.waveform.data, f);
            e.current = { ...exc.current, waveform: { ...exc.current.waveform, time: sp.time, data: sp.data } };
          }
          if (exc.voltage?.waveform?.time && exc.voltage?.waveform?.data) {
            const sp = this.extractSinglePeriod(exc.voltage.waveform.time, exc.voltage.waveform.data, f);
            e.voltage = { ...exc.voltage, waveform: { ...exc.voltage.waveform, time: sp.time, data: sp.data } };
          }
          return e;
        });
        return { ...op, excitationsPerWinding: ne };
      });
    },

    // ===== PROCESS WIZARD DATA =====
    /**
     * Gets operating points for masStore, using stored waveform data if available.
     * Falls back to analytical calculation if no stored data.
     * Always extracts single period from waveforms before returning.
     * Also calculates harmonics and processed data if missing from waveforms.
     * 
     * @param {Object} wi - Wizard instance with required methods/data
     * @param {Object} tqs - TaskQueueStore for calculating harmonics/processed
     * @returns {Promise<Object>} - { success: boolean, operatingPoints: Array, designRequirements: Object, error: string }
     */
    /**
     * Hands the wizard's design over to the app: the engine answers first, and only then is the open design replaced
     * by a new one of the kind `newMas` (resetMas) (ABT #3864). When anything fails the open design stays.
     */
    async processWizardData(wi, tqs, newMas) {
      try {
        const freq = wi.getDefaultFrequency ? wi.getDefaultFrequency() : (wi.getFrequency ? wi.getFrequency() : 100000);
        let ops, dr;
        
        // Reuse the stored operating points (from the last Analytical or
        // Simulated run) ONLY while they answer for the wizard's current
        // inputs. The wizards auto-run on mount with their defaults and
        // re-run edits after a debounce, so a click on "Design Magnetic"
        // right after an edit — or while the re-run is still in flight —
        // used to build the magnetic from the PREVIOUS inputs: the DMC
        // wizard shipped a 2-winding single-phase choke for a three-phase
        // configuration once the engine got fast enough to finish the
        // mount-time run before the user had changed anything.
        const currentParamsKey = wi.buildParams ? JSON.stringify(wi.buildParams('analytical')) : undefined;
        const hasStoredData = wi.simulatedOperatingPoints && wi.simulatedOperatingPoints.length > 0
          && wi.storedResultParamsKey != null && wi.storedResultParamsKey === currentParamsKey;
        
        if (hasStoredData) {
          // Use stored data (from last Analytical or Simulated run)
          ops = this.extractSinglePeriodFromOperatingPoints(wi.simulatedOperatingPoints, freq);
          dr = wi.designRequirements;
        } else {
          // Fallback: run analytical calculation
          const aux = wi.buildParams ? wi.buildParams('analytical') : (wi.buildInputs ? await wi.buildInputs() : null);
          if (!aux) throw new Error("Wizard must implement buildParams() or buildInputs()");
          
          const calculateFn = wi.getCalculateFn();
          const r = await calculateFn(aux);
          if (r.error) throw new Error(r.error);
          
          ops = this.extractSinglePeriodFromOperatingPoints(r.operatingPoints, freq);
          dr = r.designRequirements;
        }
        
        // Calculate harmonics and processed data if missing (required for masStore)
        ops = await this.processSimulatedOperatingPoints(ops, tqs);
        
        const openDesign = wi.masStore.mas;
        wi.masStore.resetMas(newMas);
        try {
          await this.setupMasStore({ designRequirements: dr, operatingPoints: ops, topology: wi.getTopology(), isolationSides: wi.getIsolationSides(), coilGroups: wi.getCoilGroups?.() ?? [], insulationType: wi.getInsulationType?.(), wizardInstance: wi });
        } catch (e) {
          wi.masStore.mas = openDesign;
          throw e;
        }
        this.$stateStore.closeCoilAdvancedInfo();
        // The design is now this wizard's, built from these inputs (ABT #2304).
        const wizardInputs = useWizardInputsStore();
        if (currentParamsKey != null) {
          wizardInputs.handOffByWizard[this.title] = currentParamsKey;
          wizardInputs.latestRunByWizard[this.title] = currentParamsKey;
        }
        else {
          delete wizardInputs.handOffByWizard[this.title];
        }
        // Another wizard's hand-off no longer describes the design in the builder.
        for (const title of Object.keys(wizardInputs.handOffByWizard)) {
          if (title !== this.title) delete wizardInputs.handOffByWizard[title];
        }
        return { success: true, operatingPoints: ops, designRequirements: dr };
      } catch (e) { 
        console.error('processWizardData:', e); 
        recordFailure({ error_code: TELEMETRY_ERROR_CODES.WIZARD_RUN_FAILED, source: `wizard/${this.title}/design_magnetic`, mas: null, error: e });
        return { success: false, error: e.message }; 
      }
    },

    async setupMasStore({ designRequirements, operatingPoints, topology, isolationSides, coilGroups, insulationType, wizardInstance: wi, keepMagnetic = false }) {
      // Normalize operating points to ensure processed data is properly structured.
      // Also name any unnamed point: this path REPLACES mas.inputs wholesale, and
      // the engine returns them nameless, and an unnamed point renders as
      // "null — <winding>" in the Magnetic Tool heading.
      const normalizedOperatingPoints = operatingPoints.map((op, idx) => ({
        ...op,
        name: op.name || `Operating Point ${idx + 1}`,
        // Every signal must arrive processed (processSimulatedOperatingPoints runs just
        // before this). A missing one used to be filled with an invented 50 % sinusoid,
        // which the advisers then sized the magnetic against. Say which one is missing.
        excitationsPerWinding: (op.excitationsPerWinding || []).map((exc, windingIndex) => {
          for (const signal of ['current', 'voltage']) {
            if (exc[signal] && !exc[signal].processed) {
              throw new Error(`Operating point ${idx + 1}, winding ${windingIndex + 1} (${exc.name ?? 'unnamed'}): the ${signal} has no processed data`);
            }
          }
          return exc;
        })
      }));
      // One isolation side per winding. A wizard's fixed list (e.g. [primary,
      // secondary]) is right only when it has exactly one entry per winding; a
      // Weinberg (4 windings) or a multi-output DAB/PSFB has more, and the extra
      // windings used to be labelled 'primary' by default — a secondary marked
      // primary, and a designRequirements.isolationSides shorter than the coil.
      // The engine returns one side per winding, so use it then; never guess.
      const windingCount = operatingPoints[0].excitationsPerWinding.length;
      const engineSides = designRequirements?.isolationSides;
      let sides;
      if (Array.isArray(isolationSides) && isolationSides.length === windingCount) {
        sides = isolationSides;
      } else if (Array.isArray(engineSides) && engineSides.length === windingCount) {
        sides = engineSides;
      } else {
        throw new Error(`setupMasStore: ${windingCount} windings but the wizard gives ${JSON.stringify(isolationSides)} `
          + `and the engine ${JSON.stringify(engineSides)} as isolation sides — one per winding is required`);
      }
      wi.masStore.mas.inputs = { designRequirements, operatingPoints: normalizedOperatingPoints };
      // keepMagnetic: updating a handed-off design's inputs keeps the windings the user built (ABT #2304).
      if (!keepMagnetic) wi.masStore.mas.magnetic.coil.functionalDescription = operatingPoints[0].excitationsPerWinding.map((e, i) => ({
        name: e.name, numberTurns: 0, numberParallels: 0, isolationSide: sides[i], wire: "Dummy"
      }));
      // Apply coil groups (windings that share sections via wound_with).
      // Each group is a list of winding names; every member's woundWith is
      // set to the OTHER group members. The Coil virtualization step then
      // collapses the group into a single virtual winding for section
      // layout, while keeping the per-winding turn counts intact.
      if (Array.isArray(coilGroups) && coilGroups.length > 0) {
        const fd = wi.masStore.mas.magnetic.coil.functionalDescription;
        const validNames = new Set(fd.map(w => w.name));
        for (const group of coilGroups) {
          if (!Array.isArray(group) || group.length < 2) continue;
          for (const name of group) {
            if (!validNames.has(name)) {
              throw new Error(`coilGroup references unknown winding "${name}"; available: ${[...validNames].join(', ')}`);
            }
          }
          for (const winding of fd) {
            if (group.includes(winding.name)) {
              winding.woundWith = group.filter(n => n !== winding.name);
            }
          }
        }
      }
      wi.masStore.mas.inputs.designRequirements.topology = topology;
      wi.masStore.mas.inputs.designRequirements.isolationSides = sides;
      // turnsRatios is required-array on the MAS DesignRequirements schema
      // (quicktype validator rejects undefined). For non-isolated topologies
      // there is no transformer ratio, so an empty array is the correct
      // value. Wizards that DO have a real ratio set it on `dr` before
      // calling setupMasStore; we never overwrite.
      if (!Array.isArray(wi.masStore.mas.inputs.designRequirements.turnsRatios)) {
        wi.masStore.mas.inputs.designRequirements.turnsRatios = [];
      }
      if (insulationType && insulationType !== 'No') {
        const { defaultDesignRequirements } = await import('/WebSharedComponents/assets/js/defaults.js');
        wi.masStore.mas.inputs.designRequirements.insulation = defaultDesignRequirements.insulation;
        wi.masStore.mas.inputs.designRequirements.insulation.insulationType = insulationType;
      }
    },

    // ===== SPICE CODE GENERATION =====
    onGetSpiceCode() {
      this.$emit('get-spice-code');
    },

    async generateSpiceCode(wizard) {
      this.spiceCodeLoading = true;
      this.spiceCode = '';
      this.spiceCodeTopology = '';
      wizard.waveformError = '';

      try {
        // Check if wizard has required methods
        if (!wizard.buildParams || !wizard.getTopology) {
          throw new Error('Wizard missing required methods: buildParams or getTopology');
        }

        const aux = wizard.buildParams('spice');
        const topology = wizard.getTopology();
        this.spiceCodeTopology = topology;

        // Use the wizard's taskQueueStore instance
        const taskQueueStore = wizard.taskQueueStore;
        if (!taskQueueStore) {
          throw new Error('taskQueueStore not available on wizard instance');
        }

        // Generating SPICE code
        const netlist = await taskQueueStore.generateSpiceCode(topology, aux);

        this.spiceCode = netlist;
        this.showSpiceCodeModal = true;
      } catch (error) {
        console.error('Error generating SPICE code:', error);
        wizard.waveformError = error.message || `Failed to generate SPICE code for ${wizard.getTopology?.() || 'unknown'}`;
      } finally {
        this.spiceCodeLoading = false;
      }
    },

    async copySpiceCodeToClipboard() {
      try {
        await navigator.clipboard.writeText(this.spiceCode);
        this.justCopied = true;
        setTimeout(() => {
          this.justCopied = false;
        }, 2000);
      } catch (err) {
        console.error('Failed to copy:', err);
      }
    },

    closeSpiceCodeModal() {
      this.showSpiceCodeModal = false;
      this.spiceCode = '';
      this.spiceCodeTopology = '';
    },

    // ===== SHARED WAVEFORM UTILITIES (moved from individual wizards) =====

    // Tile chart waveforms to the Periods knob. webKirchhoff (the engine of record) emits ONE
    // canonical steady-state period; the MAS store keeps it canonical, only the plotted x/y
    // arrays are replicated. Fresh arrays — never mutate the store-shared originals.
    tileWaveformsForDisplay(waveformGroups, numberOfPeriods) {
      const n = Number.isFinite(numberOfPeriods) && numberOfPeriods > 1 ? Math.floor(numberOfPeriods) : 1;
      if (n === 1 || !Array.isArray(waveformGroups)) return waveformGroups;
      return waveformGroups.map(group => ({
        ...group,
        waveforms: (group.waveforms || []).map(w => {
          if (!Array.isArray(w.x) || !Array.isArray(w.y) || w.x.length < 2) return w;
          const period = w.x[w.x.length - 1] - w.x[0];
          if (!(period > 0)) return w;
          const x = [], y = [];
          for (let k = 0; k < n; k++) {
            for (let j = 0; j < w.x.length; j++) {
              // skip each repeat's first sample (duplicate of the previous period's last)
              if (k > 0 && j === 0) continue;
              x.push(w.x[j] + k * period);
              y.push(w.y[j]);
            }
          }
          return { ...w, x, y };
        }),
      }));
    },

    // Synthesize time-domain waveform from harmonics (Fourier synthesis)
    synthesizeWaveformFromHarmonics(harmonics, frequency, numPoints = 200, numberOfPeriods = 1) {
      if (!harmonics?.amplitudes || !harmonics?.frequencies || harmonics.amplitudes.length === 0) {
        return null;
      }

      const period = 1 / frequency;
      const xData = [];
      const yData = [];

      for (let i = 0; i < numPoints; i++) {
        const t = (i / numPoints) * period * numberOfPeriods;
        xData.push(t);

        let value = 0;
        for (let h = 0; h < harmonics.amplitudes.length; h++) {
          const amplitude = harmonics.amplitudes[h];
          const freq = harmonics.frequencies[h];
          const phase = harmonics.phases ? harmonics.phases[h] : 0;

          if (freq === 0) {
            value += amplitude;
          } else {
            value += amplitude * Math.cos(2 * Math.PI * freq * t + phase);
          }
        }
        yData.push(value);
      }

      return { x: xData, y: yData };
    },

    getPairedWaveformsList(waveforms, operatingPointIndex, isMagnetic = false) {
      if (!waveforms || !waveforms[operatingPointIndex] || !waveforms[operatingPointIndex].waveforms) {
        return [];
      }

      let allWaveforms = waveforms[operatingPointIndex].waveforms;

      if (isMagnetic) {
        allWaveforms = allWaveforms.filter(wf =>
          wf.label.toLowerCase().includes('winding') ||
          wf.label.toLowerCase().includes('inductor') ||
          wf.label.toLowerCase().includes('magnetizing') ||
          wf.label.toLowerCase().includes('primary') ||
          wf.label.toLowerCase().includes('secondary')
        );

        const pairs = [];
        const used = new Set();

        for (let i = 0; i < allWaveforms.length; i++) {
          if (used.has(i)) continue;

          const wf = allWaveforms[i];
          const isVoltage = wf.unit === 'V';
          const isCurrent = wf.unit === 'A';

          let pairIndex = -1;
          const labelPrefix = wf.label.replace(/(Voltage|Current)/i, '').trim();

          for (let j = 0; j < allWaveforms.length; j++) {
            if (i === j || used.has(j)) continue;
            const otherWf = allWaveforms[j];
            const otherPrefix = otherWf.label.replace(/(Voltage|Current)/i, '').trim();

            if (labelPrefix === otherPrefix) {
              if ((isVoltage && otherWf.unit === 'A') || (isCurrent && otherWf.unit === 'V')) {
                pairIndex = j;
                break;
              }
            }
          }

          if (pairIndex >= 0) {
            used.add(i);
            used.add(pairIndex);
            pairs.push({
              voltageWf: isVoltage ? allWaveforms[i] : allWaveforms[pairIndex],
              currentWf: isCurrent ? allWaveforms[i] : allWaveforms[pairIndex]
            });
          } else {
            used.add(i);
            pairs.push({
              voltageWf: isVoltage ? allWaveforms[i] : null,
              currentWf: isCurrent ? allWaveforms[i] : null
            });
          }
        }

        return pairs;
      }

      const pairs = [];

      const switchNodeVoltage = allWaveforms.find(wf => wf.label.toLowerCase().includes('switch node'));
      const inductorCurrent = allWaveforms.find(wf =>
        (wf.label.toLowerCase().includes('inductor') || wf.label.toLowerCase().includes('primary')) &&
        wf.unit === 'A'
      );
      const inputVoltage = allWaveforms.find(wf => wf.label.toLowerCase().includes('input') && wf.unit === 'V');
      const outputVoltage = allWaveforms.find(wf => wf.label.toLowerCase().includes('output') && wf.unit === 'V');

      if (switchNodeVoltage || inductorCurrent) {
        pairs.push({
          voltageWf: switchNodeVoltage || null,
          currentWf: inductorCurrent || null
        });
      }

      if (inputVoltage || outputVoltage) {
        pairs.push({
          leftWf: inputVoltage || null,
          rightWf: outputVoltage || null,
          isVoltagePair: true
        });
      }

      return pairs;
    },

    isVoltagePairAtIndex(waveforms, operatingPointIndex, pairIndex, isMagnetic) {
      const pairs = this.getPairedWaveformsList(waveforms, operatingPointIndex, isMagnetic);
      if (!pairs || pairIndex >= pairs.length) return false;
      return pairs[pairIndex].isVoltagePair === true;
    },

    getVoltagePairAxisLimits(waveforms, operatingPointIndex, pairIndex, isMagnetic) {
      if (!this.isVoltagePairAtIndex(waveforms, operatingPointIndex, pairIndex, isMagnetic)) {
        return { forceAxisMin: null, forceAxisMax: null };
      }

      const data = this.getPairedWaveformDataForVisualizer(waveforms, operatingPointIndex, pairIndex, isMagnetic);
      if (!data || data.length < 2) {
        return { forceAxisMin: [0, 0], forceAxisMax: null };
      }

      const maxLeft = Math.max(...data[0].data.y);
      const maxRight = Math.max(...data[1].data.y);
      const sharedMax = Math.max(maxLeft, maxRight) * 1.1;

      return {
        forceAxisMin: [0, 0],
        forceAxisMax: [sharedMax, sharedMax]
      };
    }
  }
}
</script>

<template>
  <div class="wizard-container container-fluid px-3">
    <!-- Header -->
    <slot name="header">
      <div v-if="showHeader" class="wizard-header" :style="headerBgStyle">
        <div class="wizard-header-content">
          <div class="wizard-icon-container" :style="iconContainerStyle">
            <i :class="[titleIcon, 'wizard-icon']"></i>
          </div>
          <div class="wizard-title-section">
            <h4 class="wizard-title">{{ title }}</h4>
            <p v-if="subtitle" class="wizard-subtitle">{{ subtitle }}</p>
          </div>
        </div>
      </div>
    </slot>

    <!-- Top-level Error Message (dismissible) -->
    <div v-if="shownErrorMessage" class="alert alert-danger alert-dismissible fade show py-2 mt-3" role="alert" style="font-size: 0.85rem;" data-cy="ConverterWizard-error-message">
      <i class="pi pi-exclamation-circle mr-2"></i>{{ shownErrorMessage }}
      <button type="button" class="btn-close btn-close-sm" @click="onDismissError"></button>
    </div>

    <div class="row g-2 mt-2 wizard-columns">
      <!-- Column 1 -->
      <div :class="col1Class" class="wizard-col1">
        <div class="d-flex flex-column gap-2 wizard-setup">

          <!-- Design Mode (only rendered if the wizard supplies the slot;
               AHB and PSHB intentionally omit it — see WIZARDS_GUIDE §3.5) -->
          <div v-if="$slots['design-mode']" class="compact-card">
            <div class="compact-header"><i class="pi pi-sliders-h mr-1"></i>Design Mode</div>
            <div class="compact-body pl-4">
              <slot name="design-mode">
              </slot>
            </div>
          </div>

          <!-- Conditional: Design Parameters OR Switch Params -->
          <div v-if="$slots['design-or-switch-parameters']" class="compact-card">
            <slot name="design-or-switch-parameters-title">
            </slot>
            <div class="compact-body pl-4 pr-3">
              <slot name="design-or-switch-parameters">
              </slot>
            </div>
          </div>

          <!-- Conditions -->
          <div v-if="$slots.conditions" class="compact-card">
            <div class="compact-header"><i class="pi pi-gauge mr-1"></i>Conditions</div>
            <div class="compact-body pl-4">
              <slot name="conditions">
              </slot>
          </div>
          </div>
        </div>
        <!-- In a page too narrow for three columns this block is a bar that stays in view (see the styles). -->
        <div class="wizard-actions" data-cy="wizard-actions">
        <!-- Footer area below col1 (actions, inline error, etc.).
             resultsStale: the results on screen do not answer for the current inputs; wizards
             disable "Design Magnetic" on it until a new run (ABT #1520). -->
        <slot name="col1-footer" :catalogMode="catalogMode" :resultsStale="resultsStale">
          <!-- Wizard can place action buttons here -->
        </slot>
        <!-- Next to the button it blocks: a disabled Design Magnetic must say why (bug report 204, users
             clicked it and saw nothing happen; the banner over the waveforms is out of sight here). -->
        <div v-if="resultsStale" class="design-blocked-reason mt-1" role="status" data-cy="wizard-design-magnetic-blocked-reason">
          <i class="pi pi-info-circle mr-1"></i>
          <span v-if="resultsStaleReason === 'failed'">Design Magnetic is off: the last run failed. Fix the inputs and run Analytical or Simulated again.</span>
          <span v-else>Design Magnetic is off: the inputs changed since these results. Run Analytical or Simulated again.</span>
        </div>
        <!-- ABT #2304: this wizard's latest run is not in the design it handed off. -->
        <div v-if="designUpdateAvailable || designUpdateError || designUpdateDone" class="compact-card mt-2" data-cy="wizard-update-design-card">
          <div class="compact-body">
            <template v-if="designUpdateAvailable">
              <div class="mb-2" style="font-size: 0.85rem;">These results are not in the design you are building.</div>
              <button
                data-cy="wizard-update-design-button"
                class="action-btn-sm primary w-100"
                :disabled="updatingDesign"
                @click="applyRunToHandedOffDesign">
                Update the design's operating points (keeps the core and wires)
              </button>
            </template>
            <div v-if="designUpdateDone" class="text-success" style="font-size: 0.85rem;" data-cy="wizard-update-design-done">The design's operating points were updated.</div>
            <div v-if="designUpdateError" class="text-danger" style="font-size: 0.85rem;" data-cy="wizard-update-design-error">{{ designUpdateError }}</div>
          </div>
        </div>
        </div>
      </div>

      <!-- Column 2 -->
      <div :class="col2Class" class="wizard-col2">
        <div class="d-flex flex-column gap-2">

          <!-- Input Voltage -->
          <div v-if="showInputVoltage" class="compact-card">
            <div class="compact-header"><i class="pi pi-bolt mr-1"></i>Input Voltage</div>
            <div class="compact-body">
              <slot name="input-voltage">
              </slot>
            </div>
          </div>

          <!-- Outputs -->
          <div v-if="$slots.outputs" class="compact-card">
            <div class="compact-header"><i class="pi pi-box-arrow-right mr-1"></i>Outputs</div>
            <div class="compact-body pl-4 pr-3">
              <slot name="outputs">
              </slot>
            </div>
          </div>

          <!-- Diagnostics (optional): topology-specific read-only diagnostic rows. -->
          <div v-if="$slots.diagnostics" class="compact-card" data-cy="wizard-diagnostics-card">
            <div class="compact-header d-flex justify-content-between align-items-center">
              <span><i class="pi pi-chart-line mr-1"></i>Diagnostics</span>
              <span v-if="resultsStale" class="results-stale-tag" data-cy="wizard-diagnostics-stale-tag">Out of date</span>
            </div>
            <div class="compact-body pl-4 pr-3" :class="{ 'results-stale': resultsStale }" data-cy="wizard-diagnostics-body">
              <slot name="diagnostics"></slot>
            </div>
          </div>

        </div>
      </div>

      <!-- Column 3: Visualization -->
      <div :class="col3Class" class="wizard-col3">
        <div class="d-flex flex-column gap-2">

          <!-- Waveforms Card -->
          <div class="compact-card simulation-card" :class="'h-100'">
            <div class="compact-header d-flex flex-wrap justify-content-between align-items-center gap-1">
              <span class="text-nowrap"><i class="pi pi-volume-up mr-1"></i>Waveforms</span>
              <div class="d-flex flex-wrap align-items-center gap-2">
                <!-- Periods Selector -->
                <div v-if="showPeriodsSelector" class="periods-selector">
                  <label class="periods-label">Periods:</label>
                  <select
                    :value="numberOfPeriods"
                    @change="onPeriodsChange(Number($event.target.value))"
                    class="periods-select"
                  >
                    <option v-for="n in 10" :key="n" :value="n">{{ n }}</option>
                  </select>
                </div>
                <!-- Steady State Selector -->
                <div v-if="showSteadyStateSelector" class="periods-selector">
                  <label class="periods-label">Steady:</label>
                  <input
                    type="number"
                    :value="numberOfSteadyStatePeriods"
                    @input="onSteadyStateChange(Number($event.target.value))"
                    min="1"
                    max="20"
                    class="periods-select"
                    style="width: 50px;"
                  />
                </div>
                <!-- Waveform Control Buttons -->
                <div class="sim-btns">
                  <slot name="waveform-controls">
                    <button
                      class="sim-btn analytical"
                      :disabled="actionsDisabled || simulatingWaveforms"
                      @click="onGetAnalyticalWaveforms"
                      title="Get analytical waveforms"
                    >
                      <span v-if="simulatingWaveforms && waveformSource === 'analytical'">
                        <i class="pi pi-refresh fa-spin fa-spin"></i>
                      </span>
                      <span v-else><i class="pi pi-calculator"></i> Analytical</span>
                    </button>
                    <button
                      class="sim-btn simulated"
                      :disabled="actionsDisabled || simulatingWaveforms"
                      @click="onGetSimulatedWaveforms"
                      title="Simulate ideal waveforms"
                    >
                      <span v-if="simulatingWaveforms && waveformSource === 'simulation'">
                        <i class="pi pi-refresh fa-spin fa-spin"></i>
                      </span>
                      <span v-else><i class="pi pi-play"></i> Simulated</span>
                    </button>
                    <button
                      v-if="showSpiceCodeButton"
                      class="sim-btn spice"
                      :disabled="actionsDisabled || spiceCodeLoading"
                      @click="onGetSpiceCode"
                      title="Get SPICE netlist for external simulation"
                    >
                      <span v-if="spiceCodeLoading">
                        <i class="pi pi-refresh fa-spin fa-spin"></i>
                      </span>
                      <span v-else><i class="pi pi-file-code"></i> SPICE</span>
                    </button>
                  </slot>
                </div>
              </div>
            </div>
            <div class="compact-body simulation-body">
              <div v-if="waveformError" class="error-text mb-2">
                <i class="pi pi-exclamation-circle mr-1"></i>{{ waveformError }}
              </div>
              <div
                v-if="resultsStale"
                class="results-stale-banner mb-2"
                role="status"
                data-cy="wizard-results-stale-banner"
                :data-stale-reason="resultsStaleReason"
              >
                <i class="pi pi-exclamation-triangle mr-1"></i>
                <span v-if="resultsStaleReason === 'failed'">The last run failed — the results below are from an earlier run. Fix the inputs and run again.</span>
                <span v-else>Inputs changed — run again to update these results.</span>
              </div>
              <div class="d-flex flex-column flex-grow-1" :class="{ 'results-stale': resultsStale }" data-cy="wizard-waveforms-results">
                <slot name="waveforms">
                  <ConverterWaveformVisualizer
                    :magneticWaveforms="magneticWaveforms"
                    :converterWaveforms="effectiveConverterWaveforms"
                    :converterAvailable="!!converterTas?.length"
                    :converterLoading="loadingConverterWaveforms"
                    :converterError="converterWaveformsError"
                    :viewMode="waveformViewMode"
                    @update:viewMode="setWaveformViewMode"
                    :forceUpdate="waveformForceUpdate"
                  />
                </slot>
              </div>
            </div>
          </div>

          <!-- Extra content in col3 -->
          <slot name="col3-extra"></slot>
        </div>
      </div>
    </div>
  </div>

  <!-- SPICE Code Modal -->
  <div v-if="showSpiceCodeModal" class="modal fade show" tabindex="-1" style="display: block; z-index: 1055;">
    <div class="modal-dialog modal-lg modal-dialog-centered">
      <div class="modal-content" :style="{ background: 'rgba(var(--p-dark-rgb), 0.95)', border: '1px solid ' + primaryColor }">
        <div class="modal-header" :style="{ borderBottom: '1px solid rgba(var(--p-white-rgb), 0.1)' }">
          <h5 class="modal-title" :style="{ color: primaryColor }">
            <i class="pi pi-file-code mr-2"></i>SPICE Netlist<span v-if="spiceCodeTopology"> - {{ spiceCodeTopology }}</span>
          </h5>
          <button type="button" class="btn-close btn-close-white" @click="closeSpiceCodeModal"></button>
        </div>
        <div class="modal-body">
          <div style="position: relative;">
            <button 
              class="p-button p-button-sm btn-outline-light position-absolute" 
              style="top: 8px; left: 8px; z-index: 10; padding: 4px 8px; font-size: 0.75rem;"
              @click="copySpiceCodeToClipboard"
              title="Copy to clipboard"
            >
              <i class="pi pi-copy"></i>
            </button>
            <pre class="p-3 rounded" :style="{ background: 'rgba(var(--p-black-rgb), 0.5)', color: 'var(--p-white)', maxHeight: '60vh', overflow: 'auto', fontSize: '0.75rem', fontFamily: 'monospace', border: '1px solid rgba(var(--p-white-rgb), 0.1)', paddingTop: '40px' }"><code>{{ spiceCode }}</code></pre>
          </div>
        </div>
        <div class="modal-footer" :style="{ borderTop: '1px solid rgba(var(--p-white-rgb), 0.1)' }">
          <button class="p-button p-button-sm" @click="copySpiceCodeToClipboard" :style="{ color: 'var(--p-white)', borderColor: 'var(--p-white)', backgroundColor: justCopied ? 'rgba(var(--p-white-rgb), 0.2)' : 'transparent' }">
            <i class="pi pi-copy mr-1"></i>{{ justCopied ? 'Copied' : 'Copy to Clipboard' }}
          </button>
          <button class="p-button p-button-primary btn-sm" @click="closeSpiceCodeModal">Close</button>
        </div>
      </div>
    </div>
  </div>
  <div v-if="showSpiceCodeModal" class="modal-backdrop fade show" style="z-index: 1050;" @click="closeSpiceCodeModal"></div>
</template>

<style>
/* Wizard fields carry full names (design-flow P11: the short labels were cleaned in the move). A name longer than
   the label column wraps to a second line instead of being cut to "Minimum freque...". */
.wizard-container .dim-label,
.wizard-container .dim-ro-label {
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: 1.15;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
/* An output's voltage and current share one row: the name keeps its longest word whole and the number gets the
   rest (ABT #3580: "Voltage" broke into "Voltag / e"). */
.wizard-container .pod-dim .dim-label {
  flex: 0 0 min-content;
  max-width: none;
  overflow-wrap: normal;
}

/* Two fields stay beside each other only while each can show its number; else they go one under the other. */
.wizard-container .pod-dim {
  flex-basis: 13rem;
}

/* A two-line name keeps its distance from the next field's. */
.wizard-container .compact-body .dim-container {
  padding-block: 0.15rem;
}

.wizard-container { max-width: 1800px; margin: 0 auto; container: wizard / inline-size; }

/* Three columns need about 1400 px of page: in less, their fields cut the numbers typed in them (ABT #3922). Then the
   inputs are one column beside the results, and the buttons a bar at the foot that stays in view; in a phone's width
   everything is one column. */
@container wizard (max-width: 1400px) {
  .wizard-container .wizard-columns {
    display: grid;
    grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
    grid-template-rows: auto 1fr auto;
    grid-template-areas: "setup waves" "inputs waves" "actions actions";
    gap: 0.5rem;
    margin-inline: 0;
  }
  .wizard-container .wizard-columns > .wizard-col1 { display: contents; }
  .wizard-container .wizard-columns > .wizard-col2,
  .wizard-container .wizard-columns > .wizard-col3 { width: auto; max-width: none; padding: 0; margin: 0; }
  .wizard-container .wizard-setup { grid-area: setup; }
  .wizard-container .wizard-col2 { grid-area: inputs; }
  .wizard-container .wizard-col3 { grid-area: waves; }
  .wizard-container .wizard-actions {
    grid-area: actions;
    position: sticky;
    bottom: 0;
    z-index: 5;
    padding: 0.25rem 0 0.5rem;
    background: var(--p-dark);
    border-top: 1px solid var(--p-gray-800);
  }
}
@container wizard (max-width: 860px) {
  .wizard-container .wizard-columns {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: none;
    grid-template-areas: "setup" "inputs" "waves" "actions";
  }
}
@container wizard (max-width: 420px) {
  .wizard-container .compact-body { padding-inline: 0.6rem !important; }
}

/* Header Styles */
.wizard-header { 
  border-radius: 12px; 
  padding: 16px 24px;
  margin-bottom: 16px;
}

.wizard-header-content {
  display: flex;
  align-items: center;
  gap: 16px;
}

.wizard-icon-container {
  width: 56px;
  height: 56px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.wizard-icon {
  font-size: 1.75rem;
  color: var(--om-primary);
}

.wizard-title-section {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.wizard-title { 
  font-size: 1.4rem; 
  font-weight: 600; 
  color: var(--om-primary);
  margin: 0;
  letter-spacing: -0.02em;
}

.wizard-subtitle {
  font-size: 0.85rem;
  color: rgba(var(--p-white-rgb), 0.6);
  margin: 0;
  font-weight: 400;
}

/* Card styles - using primary color tones */
.compact-card { background: rgba(var(--p-dark-rgb), 0.6); border: 1px solid rgb(from var(--om-primary) r g b / 0.2); border-radius: 8px; overflow: hidden; }
.compact-header { padding: 6px 10px; background: rgb(from var(--om-primary) r g b / 0.1); border-bottom: 1px solid rgb(from var(--om-primary) r g b / 0.15); font-size: 0.8rem; font-weight: 500; color: var(--om-primary); }
.compact-body { padding: 8px; }

/* Schematic */
.schematic-card { min-height: 200px; }
.schematic-body { min-height: 180px; }

/* Simulation / Waveforms */
.simulation-card { min-height: 300px; }
.simulation-body { min-height: 250px; display: flex; flex-direction: column; }

/* Action Buttons - using primary color tones */
.action-btns { display: flex; gap: 8px; }
.action-btn-sm { padding: 6px 14px; border-radius: 6px; font-size: 0.8rem; font-weight: 500; cursor: pointer; border: none; }
.action-btn-sm.primary { background: linear-gradient(135deg, var(--om-primary) 0%, rgb(from var(--om-primary) r g b / 0.7) 100%); color: var(--p-white); }
.action-btn-sm.secondary { background: rgb(from var(--om-primary) r g b / 0.15); border: 1px solid rgb(from var(--om-primary) r g b / 0.3); color: var(--om-primary); }
.action-btn-sm:disabled { opacity: 0.4; cursor: not-allowed; }

/* Sim Buttons - using primary color tones */
.sim-btns { display: flex; gap: 4px; }
.sim-btn { background: linear-gradient(135deg, var(--om-primary) 0%, rgb(from var(--om-primary) r g b / 0.7) 100%); border: none; border-radius: 4px; padding: 4px 10px; color: var(--p-white); font-size: 0.7rem; font-weight: 500; cursor: pointer; }
.sim-btn.analytical { background: linear-gradient(135deg, var(--p-secondary) 0%, var(--p-gray-700) 100%); }
.sim-btn.spice { background: linear-gradient(135deg, var(--p-info) 0%, rgb(from var(--p-info) r g b / 0.75) 100%); }
.sim-btn:disabled { opacity: 0.5; cursor: not-allowed; }

/* Periods selector - using primary color tones */
.periods-selector { display: flex; align-items: center; gap: 4px; }
.periods-label { font-size: 0.75rem; color: var(--p-gray-500); }
.periods-select { background: rgba(var(--p-dark-rgb), 0.8); border: 1px solid rgb(from var(--om-primary) r g b / 0.3); border-radius: 4px; padding: 2px 6px; font-size: 0.75rem; color: inherit; }

/* Design mode radio buttons */
.design-mode-selector { display: flex; flex-direction: column; gap: 4px; }
.design-mode-option { display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 0.8rem; color: var(--om-white); }
.design-mode-option input[type="radio"] { accent-color: var(--om-primary); }
.design-mode-label { font-size: 0.8rem; }

/* Computed value display */
.computed-value-row { display: flex; justify-content: space-between; align-items: center; padding: 2px 0; font-size: 0.8rem; }
.computed-label { color: var(--om-white); opacity: 0.7; }
.computed-value { color: var(--om-primary); font-weight: 500; }

/* Waveform items */
.waveform-item { margin-bottom: 8px; }

/* Empty state */
.empty-state-compact { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; color: rgba(var(--p-white-rgb), 0.3); font-size: 0.9rem; gap: 8px; }
.empty-state-compact i { font-size: 2rem; }

/* Error text */
.error-text { color: var(--p-danger); font-size: 0.8rem; }

/* Results that no longer answer for the current inputs (ABT #1520) */
.results-stale { opacity: 0.4; filter: grayscale(1); transition: opacity 0.15s ease, filter 0.15s ease; }
.results-stale-banner { background: rgb(from var(--p-warning) r g b / 0.12); border: 1px solid rgb(from var(--p-warning) r g b / 0.5); border-radius: 6px; color: var(--p-warning); font-size: 0.8rem; font-weight: 500; padding: 6px 10px; }
.design-blocked-reason { color: var(--p-warning); font-size: 0.75rem; text-align: right; }
.results-stale-tag { color: var(--p-warning); font-size: 0.7rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.03em; }

/* Form check */
.form-check-label.small { font-size: 0.75rem; }
/* Breathing room between the checkbox and its label, across all wizards.
   Scoped to .wizard-container so it doesn't affect checkboxes elsewhere
   (this style block is global). Wizard checkboxes are slotted inside it. */
.wizard-container .form-check-label { padding-left: 0.4rem; }

/* Responsive */
@media (max-width: 1199px) {
  .schematic-card { min-height: 250px; }
  .schematic-body { min-height: 230px; }
  
  .wizard-header { padding: 12px 16px; }
  .wizard-icon-container { width: 48px; height: 48px; }
  .wizard-icon { font-size: 1.5rem; }
  .wizard-title { font-size: 1.2rem; }
}
</style>
