<script setup>
import { IsolationSide } from 'WebSharedComponents/assets/ts/MAS.ts'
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
import { defaultForwardWizardInputs, defaultDesignRequirements, minimumMaximumScalePerParameter, filterMas } from 'WebSharedComponents/assets/js/defaults.js'
import ConverterWizardBase from './ConverterWizardBase.vue'
import KhDiagnosticsPanel from './KhDiagnosticsPanel.vue'
import CompactVoltageInput from './CompactVoltageInput.vue'
import { khDesiredDutyCycle, dutyCycleWithoutInputVoltageMessage, khEngineErrorFor } from 'WebSharedComponents/assets/js/kirchhoffRuntime'
import { tooltipsConverterWizards, dropdownLabelsConverterWizards } from 'WebSharedComponents/assets/js/texts'
</script>

<script>

export default {
    props: {
        converterName: {
            type: String,
            default: 'Single-Switch Forward',
        },
        dataTestLabel: {
            type: String,
            default: 'ForwardWizard',
        },
        labelWidthProportionClass:{
            type: String,
            default: 'col-12 md:col-9'
        },
        valueWidthProportionClass:{
            type: String,
            default: 'col-12 md:col-3'
        },
    },
    data() {
        const masStore = useMasStore();
        const taskQueueStore = useTaskQueueStore();
        const designLevelOptions = ['Help me with the design', 'I know the design I want'];
        const insulationTypes = ['no', 'basic', 'reinforced'];
        const errorMessage = "";
        var localData = deepCopy(defaultForwardWizardInputs);
        return {
            forwardDiagnostics: null,
            masStore,
            taskQueueStore, dropdownLabelsConverterWizards,
            designLevelOptions,
            insulationTypes,
            localData,
            errorMessage,
            simulatingWaveforms: false,
            waveformError: "",
            outputsRenderKey: 0,
            waveformSource: "", // 'simulation' or 'analytical'
            simulatedOperatingPoints: [],
            designRequirements: null,
            simulatedMagnetizingInductance: null,
            simulatedTurnsRatios: null,
            magneticWaveforms: [],
            converterWaveforms: [],
            waveformViewMode: 'magnetic',
            forceWaveformUpdate: 0,
            numberOfPeriods: 2,
            numberOfSteadyStatePeriods: 50,
        }
    },
    computed: {
        // The engine refused the typed Np/Ns because the demagnetizing winding cannot reset the core at the duty it
        // needs (Kirchhoff KirchhoffErrorCode FORWARD_DUTY_ABOVE_RESET_LIMIT): offer the largest Np/Ns that resets
        // at that input. Decided on the engine's code, never on its message.
        resetLimitOffer() {
            const error = khEngineErrorFor(this.waveformError);
            if (error?.code !== 'FORWARD_DUTY_ABOVE_RESET_LIMIT') return null;
            const { required, limit, maximumTurnsRatio } = error.data;
            if (![required, limit, maximumTurnsRatio].every(Number.isFinite)) {
                throw new Error('FORWARD_DUTY_ABOVE_RESET_LIMIT arrived without its required duty, limit and maximum turns ratio');
            }
            // Rounded down, so the offered ratio stays inside the limit.
            return { required, limit, turnsRatio: Math.floor(maximumTurnsRatio * 1000) / 1000 };
        },
        // Negative output rails (ABT #904). All three forward variants are supported engine-side now:
        // active clamp joined once it was clear its synchronous rectifier is no obstacle — the emitted
        // ideal switches are controlled by (gate, 0), independent of their power terminals, so the
        // mirror never disturbs the gate drive.
        supportsNegativeRails() {
            return true;
        },
        wizardIcon() {
            switch (this.converterName) {
                case 'Single-Switch Forward': return 'pi pi-circle-off';
                case 'Two-Switch Forward': return 'pi pi-circle-on';
                case 'Active Clamp Forward': return 'pi pi-arrows-h-angle-contract';
                default: return 'pi pi-arrow-right';
            }
        },
        wizardSubtitle() {
            switch (this.converterName) {
                case 'Single-Switch Forward': return 'Isolated DC-DC with Reset Winding';
                case 'Two-Switch Forward': return 'Isolated DC-DC with Dual Switches';
                case 'Active Clamp Forward': return 'Isolated DC-DC with Active Clamp Reset';
                default: return 'Isolated DC-DC Converter';
            }
        },
    },
    watch: {
        waveformViewMode() {
            this.$nextTick(() => {
                this.forceWaveformUpdate += 1;
            });
        },
    },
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

    // ===== WIZARD CONTRACT =====
    buildParams(mode) {
      const aux = {};
      aux['inputVoltage'] = this.localData.inputVoltage;
      aux['switchingFrequency'] = this.localData.switchingFrequency;
      aux['diodeVoltageDrop'] = this.localData.diodeVoltageDrop;
      aux['efficiency'] = this.localData.efficiency;
      aux['converterType'] = this.converterName;
      // No currentRippleRatio / maximumSwitchCurrent: this wizard has no input for either, and
      // Kirchhoff now receives both (kirchhoffRuntime.js). The hidden defaults (0.3, 3 A) would
      // have reached the engine as if the user had entered them; a 3 A switch-current limit the
      // user cannot see refuses any design above a few amps.
      if (this.localData.designLevel == 'I know the design I want') {
        aux['desiredInductance'] = this.localData.inductance;
        // Each typed duty belongs to the input voltage of its row (Nom. / Min. / Max.); a duty
        // whose input voltage is empty throws the message the wizard shows (ABT #2160).
        const desiredDutyCycle = khDesiredDutyCycle(this.localData.inputVoltage, this.localData.dutyCycle);
        if (desiredDutyCycle) aux['desiredDutyCycle'] = desiredDutyCycle;
        // One typed Np/Ns per output. The Single-Switch Forward's 1:1 demagnetization winding is not
        // a typed ratio: the runtime puts it ahead of the outputs' (kirchhoffRuntime.js,
        // KH_TURNS_RATIO_AT_INDEX_1). Sending it here as well made it the secondary's ratio, so a
        // typed ratio was dropped and the secondary came out 1:1 with the primary.
        aux['desiredTurnsRatios'] = this.localData.outputsParameters.map(e => e.turnsRatio);
      }
      const auxOp = { outputVoltages: [], outputCurrents: [] };
      this.localData.outputsParameters.forEach(e => { auxOp.outputVoltages.push(e.voltage); auxOp.outputCurrents.push(e.current); });
      auxOp['switchingFrequency'] = this.localData.switchingFrequency;
      auxOp['ambientTemperature'] = this.localData.ambientTemperature;
      aux['operatingPoints'] = [auxOp];
      return aux;
    },
    _getForwardApiPrefix() {
      const prefixMap = {
        'Single-Switch Forward': 'SingleSwitchForward',
        'Two-Switch Forward':    'TwoSwitchForward',
        'Active Clamp Forward':  'ActiveClampForward',
      };
      if (!prefixMap[this.converterName]) {
        throw new Error(`ForwardWizard: unknown converterName '${this.converterName}'`);
      }
      return prefixMap[this.converterName];
    },
    getCalculateFn() {
      const p = this._getForwardApiPrefix();
      if (this.localData.designLevel == 'I know the design I want') return (aux) => this.taskQueueStore[`calculateAdvanced${p}Inputs`](aux);
      return (aux) => this.taskQueueStore[`calculate${p}Inputs`](aux);
    },
    // The Simulated button MUST hit this converter's own topology. It used to call
    // simulateForwardIdealWaveforms() unconditionally, which routes through
    // kirchhoffRuntime's legacy alias `forward` == SINGLE-switch forward — so a
    // Two-Switch / Active Clamp design came back with the single-switch reset
    // winding ("Demagnetization winding", turnsRatios[0] == 1) and those bogus
    // three-winding results were then merged straight into the MAS store.
    // Two-switch forward resets through the clamp diodes and active clamp through
    // the clamp cap/FET: neither has a demag winding.
    getSimulateFn() {
      const simulateMap = {
        'Single-Switch Forward': 'simulateForwardIdealWaveforms',
        'Two-Switch Forward':    'simulateTwoSwitchForwardIdealWaveforms',
        'Active Clamp Forward':  'simulateActiveClampForwardIdealWaveforms',
      };
      const fnName = simulateMap[this.converterName];
      if (!fnName) {
        throw new Error(`ForwardWizard: unknown converterName '${this.converterName}'`);
      }
      return (aux) => this.taskQueueStore[fnName](aux);
    },
    getDefaultFrequency() { return this.localData.switchingFrequency; },
    postProcessResults(result, mode) {
            this.forwardDiagnostics = result?.singleSwitchForwardDiagnostics ?? result?.twoSwitchForwardDiagnostics ?? result?.activeClampForwardDiagnostics ?? null;
      if (this.designRequirements) {
        this.simulatedMagnetizingInductance = this.designRequirements.magnetizingInductance?.nominal || null;
        this.simulatedTurnsRatios = this.designRequirements.turnsRatios?.map(tr => tr.nominal) || null;
      }
    },
    getTopology() {
      const topologyMap = {
        'Single-Switch Forward': 'singleSwitchForwardConverter',
        'Two-Switch Forward':    'twoSwitchForwardConverter',
        'Active Clamp Forward':  'activeClampForwardConverter',
      };
      if (!topologyMap[this.converterName]) {
        throw new Error(`ForwardWizard: unknown converterName '${this.converterName}'`);
      }
      return topologyMap[this.converterName];
    },
    getIsolationSides() {
      const sides = [IsolationSide.Primary];
      // Single-Switch Forward resets through a tertiary demagnetization winding,
      // which the engine returns as excitation index 1. It sits on the PRIMARY
      // side (same reference as the main primary), so it needs its own entry —
      // otherwise every side below it shifts by one and the demag winding is
      // labelled `secondary` while the real secondary falls off the end.
      // Two-Switch (clamp diodes) and Active Clamp have no such winding.
      if (this.converterName === 'Single-Switch Forward') sides.push(IsolationSide.Primary);
      for (let i = 0; i < this.localData.outputsParameters.length; i++) sides.push(IsolationSide.Secondary);
      return sides;
    },
    getInsulationType() { return this.localData.insulationType; },

            applyResetLimitTurnsRatio() {
                this.localData.outputsParameters[0].turnsRatio = this.resetLimitOffer.turnsRatio;
                // The output rows keep their own copy of the value they show: re-render them so the field shows
                // the applied ratio, not the refused one.
                this.outputsRenderKey += 1;
                this.waveformError = '';
                this.updateErrorMessage();
            },
            updateErrorMessage() {
            this.errorMessage = "";
            // A duty typed for an input voltage the user did not enter belongs to no operating point.
            if (this.localData.designLevel == 'I know the design I want') {
                const dutyMessage = dutyCycleWithoutInputVoltageMessage(this.localData.inputVoltage, this.localData.dutyCycle);
                if (dutyMessage) { this.errorMessage = dutyMessage; return; }
            }
        },
        updateNumberOutputs(newNumber) {
            if (newNumber > this.localData.outputsParameters.length) {
                const diff = newNumber - this.localData.outputsParameters.length;
                for (let i = 0; i < diff; i++) {
                    var newOutput;
                    if (this.localData.outputsParameters.length == 0) {
                        newOutput = {
                            voltage: defaultForwardWizardInputs.outputsParameters[0].voltage,
                            current: defaultForwardWizardInputs.outputsParameters[0].current,
                            turnsRatio: defaultForwardWizardInputs.outputsParameters[0].turnsRatio,
                        }
                    }
                    else {
                        newOutput = {
                            voltage: this.localData.outputsParameters[this.localData.outputsParameters.length - 1].voltage,
                            current: this.localData.outputsParameters[this.localData.outputsParameters.length - 1].current,
                            turnsRatio: this.localData.outputsParameters[this.localData.outputsParameters.length - 1].turnsRatio,
                        }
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

        buildConverterWaveformsFromInputs(operatingPoints) {
            const converterWaveforms = [];
            
            for (let opIdx = 0; opIdx < operatingPoints.length; opIdx++) {
                const op = operatingPoints[opIdx];
                
                const opWaveforms = {
                    frequency: op.excitationsPerWinding?.[0]?.frequency || this.localData.switchingFrequency,
                    operatingPointName: op.name || `Operating Point ${opIdx + 1}`,
                    waveforms: []
                };
                
                // Add output voltages/currents from backend data
                if (op.outputVoltages && op.outputVoltages.length > 0) {
                    for (let outIdx = 0; outIdx < op.outputVoltages.length; outIdx++) {
                        if (op.outputVoltages[outIdx].waveform) {
                            const label = op.outputVoltages.length === 1 ? 'Output Voltage' : `Output ${outIdx + 1} Voltage`;
                            opWaveforms.waveforms.push({
                                label: label,
                                x: op.outputVoltages[outIdx].waveform.time,
                                y: op.outputVoltages[outIdx].waveform.data,
                                type: 'voltage',
                                unit: 'V'
                            });
                        }
                    }
                }
                
                // Get secondary currents from excitationsPerWinding
                // For Single-Switch Forward: index 0=Primary, 1=Demagnetization, 2+=Output secondaries
                // For Two-Switch/Active Clamp: index 0=Primary, 1+=Output secondaries
                const excitations = op.excitationsPerWinding || [];
                const isSingleSwitch = this.converterName === "Single-Switch Forward";
                const firstOutputIndex = isSingleSwitch ? 2 : 1; // Skip demagnetization winding for Single-Switch
                
                let outputCurrentIdx = 0;
                for (let windingIdx = firstOutputIndex; windingIdx < excitations.length; windingIdx++) {
                    const excitation = excitations[windingIdx];
                    if (excitation.current?.waveform?.time && excitation.current?.waveform?.data) {
                        // Label as Output Current to match Output Voltage for pairing
                        const numOutputs = excitations.length - firstOutputIndex;
                        const label = numOutputs === 1 ? 'Output Current' : `Output ${outputCurrentIdx + 1} Current`;
                        opWaveforms.waveforms.push({
                            label: label,
                            x: excitation.current.waveform.time,
                            y: excitation.current.waveform.data,
                            type: 'current',
                            unit: 'A'
                        });
                        outputCurrentIdx++;
                    }
                }
                
                // Fallback: if no secondary currents found in excitations, use outputCurrents
                if (op.outputCurrents && op.outputCurrents.length > 0) {
                    const hasSecondaryCurrent = opWaveforms.waveforms.some(wf => wf.type === 'current');
                    if (!hasSecondaryCurrent) {
                        for (let outIdx = 0; outIdx < op.outputCurrents.length; outIdx++) {
                            if (op.outputCurrents[outIdx].waveform) {
                                const label = op.outputCurrents.length === 1 ? 'Output Current' : `Output ${outIdx + 1} Current`;
                                opWaveforms.waveforms.push({
                                    label: label,
                                    x: op.outputCurrents[outIdx].waveform.time,
                                    y: op.outputCurrents[outIdx].waveform.data,
                                    type: 'current',
                                    unit: 'A'
                                });
                            }
                        }
                    }
                }
                
                converterWaveforms.push(opWaveforms);
            }
            return converterWaveforms;
        },
                                                }
}

</script>

<template>
  <ConverterWizardBase
    ref="base"
    :title="converterName + ' Wizard'"
    titleIcon="pi pi-bolt"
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
      <div v-if="localData.designLevel == 'I know the design I want'" class="compact-header"><i class="pi pi-cog-wide-connected mr-1"></i>Design Params</div>
    </template>

    <template #design-or-switch-parameters>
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
        <DimensionWithTolerance :name="'dutyCycle'" :tooltip="tooltipsConverterWizards['dutyCycle']" :replaceTitle="'Duty Cycle'" :unit="null"
          :allowAllNull="true" :allowUnsorted="true"
          :dataTestLabel="dataTestLabel + '-DutyCycle'"
          :min="0.01" :max="0.99"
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
        <div v-if="resetLimitOffer" class="mt-2" :data-cy="dataTestLabel + '-ResetLimitOffer'"
          :style="{ fontSize: $styleStore.wizard.inputLabelFontSize, color: $styleStore.wizard.inputTextColor }">
          This Np/Ns needs a duty of {{ resetLimitOffer.required.toFixed(3) }}, above the {{ resetLimitOffer.limit.toFixed(3) }}
          the demagnetizing winding can reset.
          <button type="button" class="btn btn-sm ml-1" :style="$styleStore.wizard.addButton"
            :data-cy="dataTestLabel + '-ResetLimitOffer-apply'" @click="applyResetLimitTurnsRatio">
            Use Np/Ns {{ resetLimitOffer.turnsRatio }}
          </button>
        </div>
      </div>
    </template>

    <template #conditions>
      <Dimension :name="'switchingFrequency'" :tooltip="tooltipsConverterWizards['switchingFrequency']" :replaceTitle="'Switching frequency'" unit="Hz"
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
        :dataTestLabel="dataTestLabel + '-DiodeVoltageDrop'" :min="0" :max="10"
        v-model="localData"
        :labelWidthProportionClass="'col-5'" :valueWidthProportionClass="'col-7'"
        :valueFontSize="$styleStore.wizard.inputFontSize"
        :labelFontSize="$styleStore.wizard.inputLabelFontSize"
        :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor"
        :textColor="$styleStore.wizard.inputTextColor"
        @update="updateErrorMessage"
      />
      <Dimension :name="'efficiency'" :tooltip="tooltipsConverterWizards['efficiency']" :replaceTitle="'Efficiency'" unit="%" :visualScale="100"
        :dataTestLabel="dataTestLabel + '-Efficiency'" :min="0.5" :max="1"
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
      <div v-for="(datum, index) in localData.outputsParameters" :key="'output-' + outputsRenderKey + '-' + index" class="mb-2">
        <template v-if="localData.designLevel == 'I know the design I want'">
          <PairOfDimensions
            :names="['voltage', 'current']"
            :replaceTitle="['Voltage', 'Current']"
            :units="['V', 'A']"
            :mins="[minimumMaximumScalePerParameter['voltage']['min'], minimumMaximumScalePerParameter['current']['min']]"
            :maxs="[minimumMaximumScalePerParameter['voltage']['max'], minimumMaximumScalePerParameter['current']['max']]"
            :allowNegatives="[supportsNegativeRails, false]"
            v-model="localData.outputsParameters[index]"
            :dataTestLabel="dataTestLabel + '-OutputsParameters'"
            :labelWidthProportionClass="'col-2'"
            :valueWidthProportionClass="'col-10'"
            :valueFontSize="$styleStore.wizard.inputFontSize"
            :labelFontSize="$styleStore.wizard.inputLabelFontSize"
            :labelBgColor="'transparent'"
            :valueBgColor="$styleStore.wizard.inputValueBgColor"
            :textColor="$styleStore.wizard.inputTextColor"
            @update="updateErrorMessage"
          />
          <Dimension :name="'turnsRatio'" :tooltip="tooltipsConverterWizards['turnsRatio']"
            :replaceTitle="outputTurnsRatioTitle(index)" :unit="null" :min="0.01" :max="100"
            v-model="localData.outputsParameters[index]"
            :dataTestLabel="dataTestLabel + '-OutputsParameters' + ' turnsRatio'"
            :labelWidthProportionClass="'col-5'" :valueWidthProportionClass="'col-7'"
            :valueFontSize="$styleStore.wizard.inputFontSize" :labelFontSize="$styleStore.wizard.inputLabelFontSize"
            :labelBgColor="'transparent'" :valueBgColor="$styleStore.wizard.inputValueBgColor" :textColor="$styleStore.wizard.inputTextColor"
            @update="updateErrorMessage"
          />
        </template>
        <PairOfDimensions v-else
          :names="['voltage', 'current']"
          :replaceTitle="['Voltage', 'Current']"
          :units="['V', 'A']"
          :mins="[minimumMaximumScalePerParameter['voltage']['min'], minimumMaximumScalePerParameter['current']['min']]"
          :maxs="[minimumMaximumScalePerParameter['voltage']['max'], minimumMaximumScalePerParameter['current']['max']]"
          :allowNegatives="[supportsNegativeRails, false]"
          v-model="localData.outputsParameters[index]"
          :dataTestLabel="dataTestLabel + '-OutputsParameters'"
          :labelWidthProportionClass="'col-2'"
          :valueWidthProportionClass="'col-10'"
          :valueFontSize="$styleStore.wizard.inputFontSize"
          :labelFontSize="$styleStore.wizard.inputLabelFontSize"
          :labelBgColor="'transparent'"
          :valueBgColor="$styleStore.wizard.inputValueBgColor"
          :textColor="$styleStore.wizard.inputTextColor"
          @update="updateErrorMessage"
        />
      </div>
    </template>
    <template v-if="forwardDiagnostics" #diagnostics>
      <!-- KH is the master of diagnostics: render its universal envelope directly. -->
      <KhDiagnosticsPanel :diagnostics="forwardDiagnostics" :dataTestLabel="dataTestLabel + '-KhDiagnostics'" />
    </template>
  </ConverterWizardBase>
</template>
