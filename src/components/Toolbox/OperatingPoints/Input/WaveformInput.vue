<script setup>
import Dimension from 'WebSharedComponents/DataInput/Dimension.vue'
import ElementFromList from 'WebSharedComponents/DataInput/ElementFromList.vue'
import { minimumMaximumScalePerParameter } from 'WebSharedComponents/assets/js/defaults.js'
import { WaveformLabel } from 'WebSharedComponents/assets/ts/MAS.ts'
import { toTitleCase, combinedStyle } from 'WebSharedComponents/assets/js/utils.js'

</script>

<script>
export default {
    emits: ["peakToPeakChanged", "offsetChanged", "labelChanged"],
    props: {
        // Non-empty: the induce button is shown disabled, with this as its explanation
        // (an inductor derives the other signal by itself; see OperatingPointManual).
        induceDisabledReason: {
            type: String,
            default: '',
        },
        modelValue:{
            type: Object,
            required: true
        },
        signalDescriptor: {
            type: String,
            required: false,
            default: "current",
        },
        defaultValue:{
            type: Object,
            default: () => ({})
        },
        dataTestLabel: {
            type: String,
            default: '',
        },
    },
    data() {
        const errorMessages = '';
        const forceUpdate = 0;
        const processed = this.modelValue?.[this.signalDescriptor]?.processed;
        // The values last shown in the inputs, from the signal or typed. The inputs answer every forceUpdate (a winding
        // selected, the view opened) with an 'update' carrying the value they were just given: that is a re-read, not an
        // edit, and must not rebuild the signal (it replaced a typed harmonics list with a re-synthesised waveform's).
        const shown = { peakToPeak: processed?.peakToPeak, offset: processed?.offset, label: processed?.label };
        return {
            errorMessages,
            forceUpdate,
            shown,
        }
    },
    computed: {
        waveformLabelOptions() {
            const result = {};
            Object.values(WaveformLabel).forEach(v => { result[v] = toTitleCase(v); });
            // toTitleCase inserts a space before every capital, so the DCM
            // acronym renders as "Rectangular D C M". Keep it intact.
            result[WaveformLabel.RectangularDCM] = 'Rectangular DCM';
            return result;
        },
        disableOffset() {
            return this.modelValue[this.signalDescriptor].processed.label === "rectangular";
        },
        induceableSignal() {
            if (this.signalDescriptor == 'current') {
                return true;
            }
            else {
                return this.modelValue.current.processed.label != "rectangular" && this.modelValue.current.processed.label != "bipolarRectangular" && this.modelValue.current.processed.label != "unipolarRectangular";
            }
        }
    },
    watch: {
        'modelValue.current.processed'(newValue, oldValue) {
            if (this.signalDescriptor == 'current'){
                this.rememberShown(newValue);
                this.forceUpdate += 1
            }
        },
        'modelValue.voltage.processed'(newValue, oldValue) {
            if (this.signalDescriptor == 'voltage'){
                this.rememberShown(newValue);
                this.forceUpdate += 1
            }
        },
        'modelValue'(newValue, oldValue) {
            this.rememberShown(newValue?.[this.signalDescriptor]?.processed);
        },
    },
    methods: {
        rememberShown(processed) {
            this.shown = { peakToPeak: processed?.peakToPeak, offset: processed?.offset, label: processed?.label };
        },
        peakToPeakChanged(value) {
            if (value == this.shown.peakToPeak) {
                return;
            }
            this.shown.peakToPeak = value;
            this.$emit("peakToPeakChanged");
        },
        offsetChanged(value) {
            if (value == this.shown.offset) {
                return;
            }
            this.shown.offset = value;
            this.$emit("offsetChanged");
        },
        labelChanged(value) {
            if (value == this.shown.label) {
                return;
            }
            this.shown.label = value;
            this.$emit("labelChanged");
        },
    }
}
</script>

<template>
    <div class="container-flex ">
        <div class="row">

            <ElementFromList class="pb-2 mb-1 col-12"
                :name="'label'"
                :dataTestLabel="dataTestLabel + '-Label'"
                :options="Object.values(WaveformLabel)"
                :optionLabels="waveformLabelOptions"
                :titleSameRow="true"
                :replaceTitle="'Waveform'"
                v-model="modelValue[signalDescriptor].processed"
                @update="labelChanged"
                :labelWidthProportionClass="'col-12 md:col-7'"
                :valueWidthProportionClass="'col-12 md:col-5'"
                :valueFontSize="$styleStore.operatingPoints.inputFontSize"
                :labelFontSize="$styleStore.operatingPoints.inputTitleFontSize"
                :labelBgColor="$styleStore.operatingPoints.inputLabelBgColor"
                :valueBgColor="$styleStore.operatingPoints.inputValueBgColor"
                :textColor="$styleStore.operatingPoints.inputTextColor"
            />

            <Dimension class="col-12"
                :name="'peakToPeak'"
                :unit="signalDescriptor == 'current'? 'A' : 'V'"
                :unitMin="0.001"
                :unitMax="1000"
                :dataTestLabel="dataTestLabel + '-PeakToPeak'"
                :min="minimumMaximumScalePerParameter[signalDescriptor]['min']"
                :max="minimumMaximumScalePerParameter[signalDescriptor]['max']"
                :defaultValue="defaultValue[signalDescriptor].processed.peakToPeak"
                :forceUpdate="forceUpdate"
                v-model="modelValue[signalDescriptor].processed"
                @update="peakToPeakChanged"
                :labelWidthProportionClass="'col-12 md:col-7'"
                :valueWidthProportionClass="'col-12 md:col-5'"
                :valueFontSize="$styleStore.operatingPoints.inputFontSize"
                :labelFontSize="$styleStore.operatingPoints.inputTitleFontSize"
                :labelBgColor="$styleStore.operatingPoints.inputLabelBgColor"
                :valueBgColor="$styleStore.operatingPoints.inputValueBgColor"
                :textColor="$styleStore.operatingPoints.inputTextColor"
            />

            <Dimension class="col-12"
                v-if="!disableOffset"
                :name="'offset'"
                :unit="signalDescriptor == 'current'? 'A' : 'V'"
                :unitMin="0.001"
                :unitMax="1000"
                :dataTestLabel="dataTestLabel + '-Offset'"
                :min="minimumMaximumScalePerParameter[signalDescriptor]['min']"
                :max="minimumMaximumScalePerParameter[signalDescriptor]['max']"
                :defaultValue="defaultValue[signalDescriptor].processed.offset"
                :allowNegative="true"
                :allowZero="true"
                :forceUpdate="forceUpdate"
                v-model="modelValue[signalDescriptor].processed"
                @update="offsetChanged"
                :labelWidthProportionClass="'col-12 md:col-7'"
                :valueWidthProportionClass="'col-12 md:col-5'"
                :valueFontSize="$styleStore.operatingPoints.inputFontSize"
                :labelFontSize="$styleStore.operatingPoints.inputTitleFontSize"
                :labelBgColor="$styleStore.operatingPoints.inputLabelBgColor"
                :valueBgColor="$styleStore.operatingPoints.inputValueBgColor"
                :textColor="$styleStore.operatingPoints.inputTextColor"
            />
            <button
                v-if="induceableSignal"
                type="button"
                :data-cy="`${dataTestLabel}-induce-button`"
                class="op-induce"
                :disabled="induceDisabledReason !== ''"
                :title="induceDisabledReason !== '' ? induceDisabledReason : null"
                @click="$emit('induce')"
            >
                <i class="pi pi-bolt"></i>
                {{'Induce from ' + (signalDescriptor == 'current'? 'voltage' : 'current')}}
            </button>

        </div>
        <div class="row">
            <label :data-cy="dataTestLabel + '-error-text'" class="text-danger text-center col-12 pt-1" style="font-size: 0.9em; white-space: pre-wrap;">{{errorMessages}}</label>
        </div>
    </div>
</template>

