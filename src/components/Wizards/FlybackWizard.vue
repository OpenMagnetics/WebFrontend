<script setup>
import { IsolationSide, Topology } from 'WebSharedComponents/assets/ts/MAS.ts'
import { useMasStore } from '../../stores/mas'
import { useTaskQueueStore } from '../../stores/taskQueue'
import { combinedStyle, combinedClass, deepCopy } from 'WebSharedComponents/assets/js/utils.js'
import Dimension from 'WebSharedComponents/DataInput/Dimension.vue'
import DimensionReadOnly from 'WebSharedComponents/DataInput/DimensionReadOnly.vue'
import ElementFromListRadio from 'WebSharedComponents/DataInput/ElementFromListRadio.vue'
import ElementFromList from 'WebSharedComponents/DataInput/ElementFromList.vue'
import PairOfDimensions from 'WebSharedComponents/DataInput/PairOfDimensions.vue'
import { outputTurnsRatioTitle as turnsRatioTitleFor } from './turnsRatioLabels.js'
import DimensionWithTolerance from 'WebSharedComponents/DataInput/DimensionWithTolerance.vue'
import { defaultFlybackWizardInputs, defaultDesignRequirements, minimumMaximumScalePerParameter, filterMas } from 'WebSharedComponents/assets/js/defaults.js'
import ConverterWizardBase from './ConverterWizardBase.vue'
import KhDiagnosticsPanel from './KhDiagnosticsPanel.vue'
import CompactVoltageInput from './CompactVoltageInput.vue'
import { khDesiredDutyCycle, dutyCycleWithoutInputVoltageMessage, isVariableFrequencyFlybackMode } from 'WebSharedComponents/assets/js/kirchhoffRuntime'
import { tooltipsConverterWizards, dropdownLabelsConverterWizards } from 'WebSharedComponents/assets/js/texts'
</script>

<script>

export default {
    props: {
        dataTestLabel: {
            type: String,
            default: 'FlybackWizard'},
        labelWidthProportionClass:{
            type: String,
            default: 'col-12 md:col-9'
        },
        valueWidthProportionClass:{
            type: String,
            default: 'col-12 md:col-3'
        }},
    data() {
        const masStore = useMasStore();
        const taskQueueStore = useTaskQueueStore();
        const designLevelOptions = ['Help me with the design', 'I know the design I want'];
        const mosfetOptions = ['Its maximum duty cycle', 'Its maximum drain-source voltage'];
        const insulationTypes = ['no', 'basic', 'reinforced'];
        const conductionModeOptions = Object.keys(dropdownLabelsConverterWizards.flybackMode);
        const errorMessage = "";
        const localData = deepCopy(defaultFlybackWizardInputs);
        localData["mosfetInputType"] = mosfetOptions[0];
        return {
            flybackDiagnostics: null,
            masStore,
            taskQueueStore, dropdownLabelsConverterWizards,
            designLevelOptions,
            mosfetOptions,
            insulationTypes,
            conductionModeOptions,
            localData,
            errorMessage,
            simulatingWaveforms: false,
            waveformError: "",
            waveformSource: "", // 'simulation' or 'analytical'
            simulatedOperatingPoints: [],
            designRequirements: null,
            simulatedMagnetizingInductance: null,
            simulatedTurnsRatios: null,
            magneticWaveforms: [],
            converterWaveforms: [],
            waveformViewMode: 'magnetic', // 'magnetic' or 'converter'
            forceWaveformUpdate: 0,
            // Per-rail counters bound to each derived turns-ratio input's forceUpdate: Dimension caches its
            // displayed value, so a ratio re-derived here would stay stale on screen without a bump (ABT #1543).
            turnsRatioRefresh: {},
            numberOfPeriods: 2,
            numberOfSteadyStatePeriods: 50}
    },
    computed: {
        // Boundary and quasi-resonant: the converter sets its own on-time and frequency.
        variableFrequency() { return isVariableFrequencyFlybackMode(this.localData.conductionMode); },
        frequencySetByInductance() {
            return this.variableFrequency && this.localData.designLevel == 'I know the design I want';
        },
        // The lowest frequency of the last run over its input voltages; null before a run and in the other modes.
        lowestSolvedFrequency() {
            const points = this.flybackDiagnostics?.inputVoltagePoints;
            if (!this.variableFrequency || !points?.length) return null;
            return Math.min(...points.map(({ name, diagnostics }) => {
                if (!(diagnostics?.switchingFrequency > 0)) throw new Error(`Flyback: the engine returned no switching frequency for ${name}`);
                return diagnostics.switchingFrequency;
            }));
        },
    },
    watch: {
        waveformViewMode() {
            // Trigger update when switching between magnetic/converter view
            this.$nextTick(() => {
                this.forceWaveformUpdate += 1;
            });
        }},
    mounted() {
        this.$nextTick(() => {
            if (this._autoRunDone) return;
            this._autoRunDone = true;
            try { this.updateErrorMessage?.(); } catch (e) { return; }
            if (!this.errorMessage) this.getAnalyticalWaveforms?.();
        });
    },
    methods: {
        outputTurnsRatioTitle(index) {
            return turnsRatioTitleFor(index, this.localData.outputsParameters.length);
        },

    // ===== WIZARD CONTRACT (used by ConverterWizardBase.executeWaveformAction) =====
    buildParams(mode) {
      const aux = {};
      aux['inputVoltage'] = this.localData.inputVoltage;
      aux['switchingFrequency'] = this.localData.switchingFrequency;
      aux['diodeVoltageDrop'] = this.localData.diodeVoltageDrop;
      aux['efficiency'] = this.localData.efficiency;
      aux['conductionMode'] = this.localData.conductionMode;
      if (this.variableFrequency && this.localData.minimumSwitchingFrequency != null) {
        aux['minimumSwitchingFrequency'] = this.localData.minimumSwitchingFrequency;
      }
      if (this.localData.designLevel == 'I know the design I want') {
        aux['desiredInductance'] = this.localData.inductance;
        // Each typed duty belongs to the input voltage of its row (Nom. / Min. / Max.); a duty
        // whose input voltage is empty throws the message the wizard shows (ABT #2160).
        // Boundary and quasi-resonant have no duty to choose, and no Duty Cycle rows.
        const desiredDutyCycle = this.variableFrequency ? null
          : khDesiredDutyCycle(this.localData.inputVoltage, this.localData.dutyCycle);
        if (desiredDutyCycle) aux['desiredDutyCycle'] = desiredDutyCycle;
        aux['desiredDeadTime'] = [this.localData.deadTime];
        aux['desiredTurnsRatios'] = this.localData.outputsParameters.map(e => e.turnsRatio);
      } else {
        if (this.localData.mosfetInputType == 'Its maximum duty cycle') { aux['maximumDutyCycle'] = this.localData.maximumDutyCycle; }
        else { aux['maximumDrainSourceVoltage'] = this.localData.maximumDrainSourceVoltage; }
        // No currentRippleRatio: this wizard has no input for it, and Kirchhoff now receives it
        // (kirchhoffRuntime.js); the hidden default (1.0) would have resized every flyback.
      }
      const auxOp = { outputVoltages: [], outputCurrents: [] };
      this.localData.outputsParameters.forEach(e => { auxOp.outputVoltages.push(e.voltage); auxOp.outputCurrents.push(e.current); });
      auxOp['switchingFrequency'] = this.localData.switchingFrequency;
      auxOp['ambientTemperature'] = this.localData.ambientTemperature;
      aux['operatingPoints'] = [auxOp];
      return aux;
    },
    getCalculateFn() {
      if (this.localData.designLevel == 'I know the design I want') return (aux) => this.taskQueueStore.calculateAdvancedFlybackInputs(aux);
      return (aux) => this.taskQueueStore.calculateFlybackInputs(aux);
    },
    getSimulateFn() { return (aux) => this.taskQueueStore.simulateFlybackIdealWaveforms(aux); },
    getDefaultFrequency() { return this.localData.switchingFrequency; },
    postProcessResults(result, mode) {
            this.flybackDiagnostics = result?.flybackDiagnostics ?? null;
      if (this.designRequirements) {
        this.simulatedMagnetizingInductance = this.designRequirements.magnetizingInductance?.nominal || null;
        this.simulatedTurnsRatios = this.designRequirements.turnsRatios?.map(tr => tr.nominal) || null;
      }
    },
    getTopology() { return Topology.FlybackConverter; },
    getIsolationSides() {
      const sides = [IsolationSide.Primary];
      for (let i = 0; i < this.localData.outputsParameters.length; i++) sides.push(IsolationSide.Secondary);
      return sides;
    },
    getInsulationType() { return this.localData.insulationType; },

        // A flyback's secondaries all share one core, so only the MAIN rail's (voltage, ratio) pair is
        // free — it fixes the reflected voltage Vor. Every other rail's ratio then follows from its
        // own voltage: n_i = Vor / (|V_i| + Vd). Keep those in step automatically, so the common case
        // is right without the user having to compute anything (ABT #914). A ratio the user edits
        // DELIBERATELY is left alone — turns are integers in practice, so accepting a slightly
        // different rail voltage is a legitimate choice — and updateErrorMessage() then reports the
        // discrepancy rather than silently designing something else.
        onOutputParameterUpdate(event, index) {
            const rails = this.localData.outputsParameters;
            const dimension = event?.dimension;
            const vd = Number(this.localData.diodeVoltageDrop) || 0;
            const vor0 = Number(rails[0]?.turnsRatio) * (Math.abs(Number(rails[0]?.voltage)) + vd);

            if (vor0 > 0) {
                // Changing THIS rail's voltage re-derives THIS rail's ratio; changing the main rail's
                // voltage or ratio moves Vor, so every dependent rail follows.
                if (dimension === 'voltage' && index > 0) {
                    this.deriveTurnsRatio(index, vor0, vd);
                }
                else if (index === 0 && (dimension === 'voltage' || dimension === 'turnsRatio')) {
                    for (let i = 1; i < rails.length; i++) this.deriveTurnsRatio(i, vor0, vd);
                }
            }
            this.updateErrorMessage();
        },
        deriveTurnsRatio(index, vor0, vd) {
            const rail = this.localData.outputsParameters[index];
            const denominator = Math.abs(Number(rail.voltage)) + vd;
            if (!(denominator > 0)) return;
            // 2 decimals: the engine rounds provided ratios the same way.
            rail.turnsRatio = Math.round((vor0 / denominator) * 100) / 100;
            this.turnsRatioRefresh[index] = (this.turnsRatioRefresh[index] ?? 0) + 1;
        },
        updateErrorMessage() {
            this.errorMessage = "";
            // A duty typed for an input voltage the user did not enter belongs to no operating point.
            if (this.localData.designLevel == 'I know the design I want' && !this.variableFrequency) {
                const dutyMessage = dutyCycleWithoutInputVoltageMessage(this.localData.inputVoltage, this.localData.dutyCycle);
                if (dutyMessage) { this.errorMessage = dutyMessage; return; }
            }

            // Every secondary of a flyback shares one core, so the rails are NOT independent: each
            // turns ratio must satisfy n_i*(|V_i| + Vd) = Vor, the same reflected voltage for all of
            // them. In "I know the design I want" the user supplies BOTH the rail voltage and the
            // ratio, and the engine honours the ratio (req::provided_turns_ratio) — so an
            // inconsistent pair silently designs a DIFFERENT converter than the one described.
            //
            // That is what a user hit (ABT #914): `turnsRatio` defaults to 8 and updateNumberOutputs
            // copies the previous rail's values, so four rails all carried 8. Their entered voltages
            // were ignored and every winding came out at the same ~10.5 V — the "5 V" rail included.
            // Say so instead of quietly building it.
            if (this.localData.designLevel != 'I know the design I want') return;

            const rails = this.localData.outputsParameters;
            if (!rails?.length) return;
            const vd = Number(this.localData.diodeVoltageDrop) || 0;
            const reflected = (r) => Number(r.turnsRatio) * (Math.abs(Number(r.voltage)) + vd);
            const vor0 = reflected(rails[0]);
            if (!(vor0 > 0)) return;

            for (let i = 1; i < rails.length; i++) {
                const vorI = reflected(rails[i]);
                if (!(vorI > 0)) continue;
                // 2% is well inside what rounding the ratio to 2 decimals can explain.
                if (Math.abs(vorI - vor0) / vor0 <= 0.02) continue;
                // What this rail will ACTUALLY be, given the ratio the engine will use.
                const actual = vor0 / Number(rails[i].turnsRatio) - vd;
                this.errorMessage =
                    `Output ${i + 1}: a turns ratio of ${rails[i].turnsRatio} makes this rail ` +
                    `${actual.toFixed(2)} V, not the ${rails[i].voltage} V entered. All secondaries ` +
                    `share one core, so every ratio must give the same reflected voltage as Output 1 ` +
                    `(${vor0.toFixed(1)} V). Use ${(vor0 / (Math.abs(Number(rails[i].voltage)) + vd)).toFixed(2)} ` +
                    `for ${rails[i].voltage} V.`;
                return;
            }
        },
        updateNumberOutputs(newNumber) {
            if (newNumber > this.localData.outputsParameters.length) {
                const diff = newNumber - this.localData.outputsParameters.length;
                for (let i = 0; i < diff; i++) {
                    var newOutput;
                    if (this.localData.outputsParameters.length == 0) {
                        newOutput = {
                            voltage: defaultFlybackWizardInputs.outputsParameters[0].voltage,
                            current: defaultFlybackWizardInputs.outputsParameters[0].current,
                            turnsRatio: defaultFlybackWizardInputs.outputsParameters[0].turnsRatio}
                    }
                    else {
                        newOutput = {
                            voltage: this.localData.outputsParameters[this.localData.outputsParameters.length - 1].voltage,
                            current: this.localData.outputsParameters[this.localData.outputsParameters.length - 1].current,
                            turnsRatio: this.localData.outputsParameters[this.localData.outputsParameters.length - 1].turnsRatio}
                    }

                    this.localData.outputsParameters.push(newOutput);
                }
            }
            else if (newNumber < this.localData.outputsParameters.length) {
                const diff = this.localData.outputsParameters.length - newNumber;
                this.localData.outputsParameters.splice(-diff, diff);
            }
            this.updateErrorMessage();
        },

        async process() {
            this.masStore.resetMas("power");
            this.$stateStore.closeCoilAdvancedInfo();
            
            try {
                const result = await this.$refs.base.processWizardData(this, this.taskQueueStore);
                if (!result.success) {
                    this.errorMessage = result.error;
                    return;
                }
                
                this.designRequirements = result.designRequirements;
                this.errorMessage = "";
            } catch (error) {
                console.error(error);
                this.errorMessage = error.message || error;
            }
        },
        async processAndReview() {
            await this.process();

            await this.$refs.base.navigateToReview(this.$stateStore, this.masStore, "Power");
            if (this.errorMessage == "") {
                await this.$nextTick();
                await this.$router.push(`${import.meta.env.BASE_URL}magnetic_tool`);
            }
            else {
                setTimeout(() => {this.errorMessage = ""}, 5000);
            }
        },
        async processAndAdvise() {
            await this.process();
            await this.$refs.base.navigateToAdvise(this.$stateStore, this.masStore, "Power");
            if (this.errorMessage == "") {
                await this.$nextTick();
                await this.$router.push(`${import.meta.env.BASE_URL}magnetic_tool`);
            }
            else {
                setTimeout(() => {this.errorMessage = ""}, 5000);
            }
        },
        async simulateIdealWaveforms() {
      await this.$refs.base.executeWaveformAction(this, 'simulation');
    },
        async getAnalyticalWaveforms() {
      await this.$refs.base.executeWaveformAction(this, 'analytical');
    },
        async getSpiceCode() {
      await this.$refs.base.generateSpiceCode(this);
    },
    }
}

</script>

<template>
  <ConverterWizardBase
    ref="base"
    title="Flyback Wizard"
    titleIcon="pi pi-bolt"
      subtitle="Isolated DC-DC Converter with Energy Storage"
    :col1Width="3" :col2Width="4" :col3Width="5"
    :magneticWaveforms="magneticWaveforms"
    :converterWaveforms="converterWaveforms"
    :waveformViewMode="waveformViewMode"
    :waveformForceUpdate="forceWaveformUpdate"
    :simulatingWaveforms="simulatingWaveforms"
    :waveformSource="waveformSource"
    :waveformError="waveformError"
    :errorMessage="errorMessage"
    :numberOfPeriods="numberOfPeriods"
    :numberOfSteadyStatePeriods="numberOfSteadyStatePeriods"
    :disableActions="errorMessage != ''"
    @update:waveformViewMode="waveformViewMode = $event"
    @update:numberOfPeriods="numberOfPeriods = $event"
    @update:numberOfSteadyStatePeriods="numberOfSteadyStatePeriods = $event"
    @get-analytical-waveforms="getAnalyticalWaveforms"
    @get-simulated-waveforms="simulateIdealWaveforms"
    @get-spice-code="getSpiceCode"
    @dismiss-error="errorMessage = ''; waveformError = ''"
  >
    <template #design-mode>
      <!-- Design Mode -->
      <ElementFromListRadio
        :name="'designLevel'" :tooltip="tooltipsConverterWizards['designLevel']" :dataTestLabel="dataTestLabel + '-DesignLevel'"
        :replaceTitle="''" :options="designLevelOptions" :titleSameRow="false"
        v-model="localData"
        :labelWidthProportionClass="'d-none'" :valueWidthProportionClass="'col-12'"
        :valueFontSize="$styleStore.wizard.inputFontSize"
        :labelFontSize="$styleStore.wizard.inputLabelFontSize"
        :labelBgColor="'transparent'" :valueBgColor="'transparent'"
        :textColor="$styleStore.wizard.inputTextColor"
        @update="updateErrorMessage"
      />
    </template>

    <template #design-or-switch-parameters-title>
        <div class="compact-header"><i class="pi pi-cog-wide-connected mr-1"></i>{{localData.designLevel == 'I know the design I want'? "Design Parameters" : "Switch Parameters"}}</div>
    </template>

    <template #design-or-switch-parameters>
          <ElementFromList :name="'conductionMode'" :tooltip="tooltipsConverterWizards['flybackConductionMode']" :replaceTitle="'Conduction mode'"
            :dataTestLabel="dataTestLabel + '-ConductionMode'"
            :options="conductionModeOptions" :optionLabels="dropdownLabelsConverterWizards.flybackMode"
            :titleSameRow="true" v-model="localData"
            :labelWidthProportionClass="'col-5'" :valueWidthProportionClass="'col-7'"
            :valueFontSize="$styleStore.wizard.inputFontSize"
            :labelFontSize="$styleStore.wizard.inputLabelFontSize"
            :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor"
            :textColor="$styleStore.wizard.inputTextColor"
            @update="updateErrorMessage"
          />
          <Dimension v-if="variableFrequency"
            :name="'minimumSwitchingFrequency'" :tooltip="tooltipsConverterWizards['flybackMinimumSwitchingFrequency']" :replaceTitle="'Minimum switching frequency'" unit="Hz"
            :optional="true"
            :dataTestLabel="dataTestLabel + '-MinimumSwitchingFrequency'"
            :min="minimumMaximumScalePerParameter['frequency']['min']"
            :max="minimumMaximumScalePerParameter['frequency']['max']"
            v-model="localData"
            :labelWidthProportionClass="'col-5'" :valueWidthProportionClass="'col-7'"
            :valueFontSize="$styleStore.wizard.inputFontSize"
            :labelFontSize="$styleStore.wizard.inputLabelFontSize"
            :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor"
            :textColor="$styleStore.wizard.inputTextColor"
            @update="updateErrorMessage"
          />
        <div v-if="localData.designLevel == 'I know the design I want'">
          <Dimension :name="'inductance'" :tooltip="tooltipsConverterWizards['inductance']" :replaceTitle="'Inductance'" unit="H"
            :dataTestLabel="dataTestLabel + '-Inductance'"
            :min="minimumMaximumScalePerParameter['inductance']['min']"
            :max="minimumMaximumScalePerParameter['inductance']['max']"
            v-model="localData"
            :labelWidthProportionClass="'col-5'" :valueWidthProportionClass="'col-7'"
            :valueFontSize="$styleStore.wizard.inputFontSize"
            :labelFontSize="$styleStore.wizard.inputLabelFontSize"
            :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor"
            :textColor="$styleStore.wizard.inputTextColor"
            @update="updateErrorMessage"
          />
          <!-- Duty Cycle rows are the duty AT each input voltage row (optional; the duty falls as the
               voltage rises), not a tolerance band: no ordering between them, and all may be empty. -->
          <DimensionWithTolerance v-if="!variableFrequency" :name="'dutyCycle'" :tooltip="tooltipsConverterWizards['dutyCycle']" :replaceTitle="'Duty Cycle'" :unit="null"
            :allowAllNull="true"
            :dataTestLabel="dataTestLabel + '-DutyCycle'"
            :min="0.01" :max="0.99"
            :allowUnsorted="true"
            :labelWidthProportionClass="'col-5'" :valueWidthProportionClass="'col-7'"
            v-model="localData.dutyCycle" :severalRows="true"
            :addButtonStyle="$styleStore.wizard.addButton"
            :removeButtonBgColor="$styleStore.wizard.removeButton['background-color']"
            :titleFontSize="$styleStore.wizard.inputLabelFontSize"
            :valueFontSize="$styleStore.wizard.inputFontSize"
            :labelFontSize="$styleStore.wizard.inputLabelFontSize"
            :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor"
            :textColor="$styleStore.wizard.inputTextColor"
            @update="updateErrorMessage"
          />
          <Dimension :name="'deadTime'" :tooltip="tooltipsConverterWizards['deadTime']" :replaceTitle="'Dead Time'" unit="s"
            :dataTestLabel="dataTestLabel + '-DeadTime'"
            :min="0" :max="1e-3"
            v-model="localData"
            :labelWidthProportionClass="'col-5'" :valueWidthProportionClass="'col-7'"
            :valueFontSize="$styleStore.wizard.inputFontSize"
            :labelFontSize="$styleStore.wizard.inputLabelFontSize"
            :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor"
            :textColor="$styleStore.wizard.inputTextColor"
            @update="updateErrorMessage"
          />
      </div>
        <div v-else>
          <ElementFromListRadio
            :name="'mosfetInputType'" :tooltip="tooltipsConverterWizards['mosfetInputType']" :dataTestLabel="dataTestLabel + '-MosfetInputType'"
            :replaceTitle="''" :options="mosfetOptions" :titleSameRow="false"
            v-model="localData"
            :labelWidthProportionClass="'d-none'" :valueWidthProportionClass="'col-12'"
            :valueFontSize="$styleStore.wizard.inputFontSize"
            :labelFontSize="$styleStore.wizard.inputLabelFontSize"
            :labelBgColor="'transparent'" :valueBgColor="'transparent'"
            :textColor="$styleStore.wizard.inputTextColor"
            @update="updateErrorMessage"
          />
          <Dimension v-if="localData.mosfetInputType == 'Its maximum duty cycle'"
          :name="'maximumDutyCycle'" :tooltip="tooltipsConverterWizards['maximumDutyCycle']" :replaceTitle="'Maximum duty cycle'" :unit="null"
          :dataTestLabel="dataTestLabel + '-MaximumDutyCycle'"
          :min="0.01" :max="0.99"
          v-model="localData"
          :labelWidthProportionClass="'col-6'" :valueWidthProportionClass="'col-6'"
          :valueFontSize="$styleStore.wizard.inputFontSize"
          :labelFontSize="$styleStore.wizard.inputLabelFontSize"
          :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor"
          :textColor="$styleStore.wizard.inputTextColor"
          @update="updateErrorMessage"
        />
        <Dimension v-else-if="localData.mosfetInputType == 'Its maximum drain-source voltage'"
          :name="'maximumDrainSourceVoltage'" :tooltip="tooltipsConverterWizards['maximumDrainSourceVoltage']" :replaceTitle="'Maximum drain-source voltage'" unit="V"
            :dataTestLabel="dataTestLabel + '-MaximumSwitchCurrent'"
            :min="minimumMaximumScalePerParameter['current']['min']"
            :max="minimumMaximumScalePerParameter['current']['max']"
            v-model="localData"
            :labelWidthProportionClass="'col-6'" :valueWidthProportionClass="'col-6'"
            :valueFontSize="$styleStore.wizard.inputFontSize"
            :labelFontSize="$styleStore.wizard.inputLabelFontSize"
            :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor"
            :textColor="$styleStore.wizard.inputTextColor"
            @update="updateErrorMessage"
          />
      </div>
    </template>

    <template #conditions>
      <!-- With a typed inductance the boundary and quasi-resonant modes leave no frequency to choose: it is a result. -->
      <Dimension v-if="!frequencySetByInductance"
        :name="'switchingFrequency'" :tooltip="tooltipsConverterWizards[variableFrequency ? 'flybackVariableSwitchingFrequency' : 'switchingFrequency']" :replaceTitle="'Switching frequency'" unit="Hz"
        :dataTestLabel="dataTestLabel + '-SwitchingFrequency'"
        :min="minimumMaximumScalePerParameter['frequency']['min']"
        :max="minimumMaximumScalePerParameter['frequency']['max']"
        v-model="localData"
        :labelWidthProportionClass="'col-5'" :valueWidthProportionClass="'col-7'"
        :valueFontSize="$styleStore.wizard.inputFontSize"
        :labelFontSize="$styleStore.wizard.inputLabelFontSize"
        :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor"
        :textColor="$styleStore.wizard.inputTextColor"
        @update="updateErrorMessage"
      />
      <DimensionReadOnly v-if="lowestSolvedFrequency != null"
        :name="'lowestSolvedFrequency'" :tooltip="tooltipsConverterWizards['flybackLowestSolvedFrequency']" :replaceTitle="'Lowest frequency (solved)'" unit="Hz"
        :dataTestLabel="dataTestLabel + '-LowestSolvedFrequency'"
        :value="lowestSolvedFrequency" :numberDecimals="2"
        :labelWidthProportionClass="'col-5'" :valueWidthProportionClass="'col-7'"
        :valueFontSize="$styleStore.wizard.inputFontSize"
        :labelFontSize="$styleStore.wizard.inputLabelFontSize"
        :labelBgColor="'bg-transparent'" :valueBgColor="'bg-transparent'"
        :textColor="$styleStore.wizard.inputTextColor"
      />
      <Dimension :name="'ambientTemperature'" :tooltip="tooltipsConverterWizards['ambientTemperature']" :replaceTitle="'Ambient temperature'" unit=" C"
        :dataTestLabel="dataTestLabel + '-AmbientTemperature'"
        :min="minimumMaximumScalePerParameter['temperature']['min']"
        :max="minimumMaximumScalePerParameter['temperature']['max']"
        :allowNegative="true" :allowZero="true"
        v-model="localData"
        :labelWidthProportionClass="'col-5'" :valueWidthProportionClass="'col-7'"
        :valueFontSize="$styleStore.wizard.inputFontSize"
        :labelFontSize="$styleStore.wizard.inputLabelFontSize"
        :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor"
        :textColor="$styleStore.wizard.inputTextColor"
        @update="updateErrorMessage"
      />
      <Dimension :name="'diodeVoltageDrop'" :tooltip="tooltipsConverterWizards['diodeVoltageDrop']" :replaceTitle="'Diode forward voltage'" unit="V"
        :dataTestLabel="dataTestLabel + '-DiodeVoltageDrop'"
        :min="0" :max="10"
        v-model="localData"
        :labelWidthProportionClass="'col-5'" :valueWidthProportionClass="'col-7'"
        :valueFontSize="$styleStore.wizard.inputFontSize"
        :labelFontSize="$styleStore.wizard.inputLabelFontSize"
        :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor"
        :textColor="$styleStore.wizard.inputTextColor"
        @update="updateErrorMessage"
      />
      <Dimension :name="'efficiency'" :tooltip="tooltipsConverterWizards['efficiency']" :replaceTitle="'Efficiency'" unit="%" :visualScale="100"
        :dataTestLabel="dataTestLabel + '-Efficiency'"
        :min="0.5" :max="1"
        v-model="localData"
        :labelWidthProportionClass="'col-5'" :valueWidthProportionClass="'col-7'"
        :valueFontSize="$styleStore.wizard.inputFontSize"
        :labelFontSize="$styleStore.wizard.inputLabelFontSize"
        :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor"
        :textColor="$styleStore.wizard.inputTextColor"
        @update="updateErrorMessage"
      />
      <ElementFromList :name="'insulationType'" :tooltip="tooltipsConverterWizards['insulationType']" :replaceTitle="'Insulation'" :options="insulationTypes" :optionLabels="dropdownLabelsConverterWizards.insulationType"
        :titleSameRow="true" v-model="localData"
        :labelWidthProportionClass="'col-5'" :valueWidthProportionClass="'col-7'"
        :valueFontSize="$styleStore.wizard.inputFontSize"
        :labelFontSize="$styleStore.wizard.inputLabelFontSize"
        :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor"
        :textColor="$styleStore.wizard.inputTextColor"
        @update="updateErrorMessage"
      />
    </template>

    <template #col1-footer="{ resultsStale }">
      <div class="d-flex align-items-center justify-content-between mt-2">
        <span v-if="errorMessage" class="error-text"><i class="pi pi-exclamation-triangle mr-1"></i>{{ errorMessage }}</span>
        <span v-else></span>
        <div class="action-btns">
          <button :disabled="errorMessage != ''" class="action-btn-sm secondary" @click="processAndReview"><i class="pi pi-search mr-1"></i>Review Specs</button>
          <button data-cy="wizard-design-magnetic-button" :title="resultsStale ? 'These results are out of date: run again before designing the magnetic' : undefined" :disabled="errorMessage != '' || resultsStale" class="action-btn-sm primary" @click="processAndAdvise"><i class="pi pi-sparkles mr-1"></i>Design Magnetic</button>
        </div>
      </div>
    </template>
    <template #input-voltage>
      <CompactVoltageInput
        :name="'inputVoltage'"
        :tooltip="tooltipsConverterWizards['inputVoltage']"
        :dataTestLabel="dataTestLabel + '-InputVoltage'"
        unit="V"
        :modelValue="localData.inputVoltage"
        @update="updateErrorMessage"
      />
    </template>

    <template #outputs>
      <div class="mb-3">
        <ElementFromList :name="'numberOutputs'" :tooltip="tooltipsConverterWizards['numberOutputs']" :replaceTitle="'Number of outputs'"
          :dataTestLabel="dataTestLabel + '-NumberOutputs'"
          :options="Array.from({length: 10}, (_, i) => i + 1)"
          :titleSameRow="true" v-model="localData"
          :labelWidthProportionClass="'col-7'" :valueWidthProportionClass="'col-5'"
          :valueFontSize="$styleStore.wizard.inputFontSize"
          :labelFontSize="$styleStore.wizard.inputLabelFontSize"
          :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor"
          :textColor="$styleStore.wizard.inputTextColor"
          @update="updateNumberOutputs"
        />
      </div>
      <div v-for="(datum, index) in localData.outputsParameters" :key="'output-' + index" class="mb-2">
        <template v-if="localData.designLevel == 'I know the design I want'">
          <PairOfDimensions
            :names="['voltage', 'current']"
            :replaceTitle="['Voltage', 'Current']"
            :units="['V', 'A']"
            :mins="[minimumMaximumScalePerParameter['voltage']['min'], minimumMaximumScalePerParameter['current']['min']]"
            :maxs="[minimumMaximumScalePerParameter['voltage']['max'], minimumMaximumScalePerParameter['current']['max']]"
            :allowNegatives="[true, false]"
            v-model="localData.outputsParameters[index]"
            :dataTestLabel="dataTestLabel + '-OutputsParameters'"
            :labelWidthProportionClass="'col-4'"
            :valueWidthProportionClass="'col-7'"
            :valueFontSize="$styleStore.wizard.inputFontSize"
            :labelFontSize="$styleStore.wizard.inputLabelFontSize"
            :labelBgColor="'transparent'"
            :valueBgColor="$styleStore.wizard.inputValueBgColor"
            :textColor="$styleStore.wizard.inputTextColor"
            @update="onOutputParameterUpdate($event, index)"
          />
          <Dimension :name="'turnsRatio'" :tooltip="tooltipsConverterWizards['turnsRatio']"
            :replaceTitle="outputTurnsRatioTitle(index)" :unit="null" :min="0.01" :max="100"
            v-model="localData.outputsParameters[index]"
            :forceUpdate="turnsRatioRefresh[index] ?? 0"
            :dataTestLabel="dataTestLabel + '-OutputsParameters' + ' turnsRatio'"
            :labelWidthProportionClass="'col-5'" :valueWidthProportionClass="'col-7'"
            :valueFontSize="$styleStore.wizard.inputFontSize" :labelFontSize="$styleStore.wizard.inputLabelFontSize"
            :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor" :textColor="$styleStore.wizard.inputTextColor"
            @update="(value) => onOutputParameterUpdate({ value, dimension: 'turnsRatio' }, index)"
          />
        </template>
        <PairOfDimensions v-else
          :names="['voltage', 'current']"
          :replaceTitle="['Voltage', 'Current']"
          :units="['V', 'A']"
          :mins="[minimumMaximumScalePerParameter['voltage']['min'], minimumMaximumScalePerParameter['current']['min']]"
          :maxs="[minimumMaximumScalePerParameter['voltage']['max'], minimumMaximumScalePerParameter['current']['max']]"
          :allowNegatives="[true, false]"
          v-model="localData.outputsParameters[index]"
          :dataTestLabel="dataTestLabel + '-OutputsParameters'"
          :labelWidthProportionClass="'col-4'"
          :valueWidthProportionClass="'col-7'"
          :valueFontSize="$styleStore.wizard.inputFontSize"
          :labelFontSize="$styleStore.wizard.inputLabelFontSize"
          :labelBgColor="'transparent'"
          :valueBgColor="$styleStore.wizard.inputValueBgColor"
          :textColor="$styleStore.wizard.inputTextColor"
          @update="updateErrorMessage"
        />
      </div>
    </template>

    <template v-if="flybackDiagnostics" #diagnostics>
      <!-- KH is the master of diagnostics: render its universal envelope directly. -->
      <KhDiagnosticsPanel :diagnostics="flybackDiagnostics" :dataTestLabel="dataTestLabel + '-KhDiagnostics'" />
    </template>
  </ConverterWizardBase>
</template>
