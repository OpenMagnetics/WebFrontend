<script setup>
import { Chart, registerables } from 'chart.js'
import { toTitleCase, removeTrailingZeroes, formatPower, formatPowerDensity, formatInductance, formatTemperature, magnetizingInductanceOutputOf } from 'WebSharedComponents/assets/js/utils.js'
import { useTaskQueueStore } from '../../../stores/taskQueue'
</script>

<script>
var options = {};
var chart = null;
export default {
    emits: ["adviseReady", "selectedMas", "openDetails"],
    props: {
        adviseIndex: {
            type: Number,
            required: true
        },
        masData: {
            type: Object,
            required: true
        },
        scoring: {
            type: Object,
            required: true
        },
        selected: {
            type: Boolean,
            default: false,
        },
        /** Shown, but not to be opened or chosen: a core found for other inputs (ABT #3860). */
        disabled: {
            type: Boolean,
            default: false,
        },
        graphType: {
            type: String,
            default: 'radar',
        },
        dataTestLabel: {
            type: String,
            default: '',
        },
    },
    data() {
        const style = getComputedStyle(document.body);
        const theme = {
          primary: style.getPropertyValue('--p-primary'),
          secondary: style.getPropertyValue('--p-secondary'),
          success: style.getPropertyValue('--p-success'),
          info: style.getPropertyValue('--p-info'),
          warning: style.getPropertyValue('--p-warning'),
          danger: style.getPropertyValue('--p-danger'),
          light: style.getPropertyValue('--p-light'),
          dark: style.getPropertyValue('--p-dark'),
          white: style.getPropertyValue('--p-white'),
        };
        const data = {};
        const taskQueueStore = useTaskQueueStore();
        const localTexts = {
            coreLosses: null,
            powerDensity: null,
            magnetizingInductance: null,
            coreTemperature: null,
        };
        return {
            data,
            theme,
            localTexts,
            masScore: null,
            taskQueueStore,
        }
    },
    computed: {
        brokenLinedFilters() {
            const titledFilters = [];
            for (let [key, _] of Object.entries(this.scoring)) {
                var aux = toTitleCase(key.toLowerCase().replaceAll("_", " "));
                // titledFilters.push(aux.split(' ').map(item => item.length <= 8? item + ' ' : item.slice(0, 6) + '. ').map(item => toTitleCase(item)).join());
                // titledFilters.push(aux.split(' ').map(item => item.length <= 8? item + ' ' : item.slice(0, 6) + '. ').map(item => toTitleCase(item)));
                titledFilters.push(aux);
            }
            return titledFilters;
        },
        fixedMagneticName() {
            if (this.masData.magnetic.manufacturerInfo.reference.split("Gapped ").length > 1) {
                var gapLength = null;
                var extraForStacks = '';
                if (this.masData.magnetic.manufacturerInfo.reference.split("Gapped ")[1].split(" mm").length > 0) {
                    gapLength =  removeTrailingZeroes(Number(this.masData.magnetic.manufacturerInfo.reference.split("Gapped ")[1].split(" mm")[0]));
                    if (this.masData.magnetic.manufacturerInfo.reference.split("Gapped ")[1].split(" mm").length > 1) {
                        extraForStacks = this.masData.magnetic.manufacturerInfo.reference.split("Gapped ")[1].split(" mm")[1];
                    }
                }
                this.masData.magnetic.manufacturerInfo.reference = this.masData.magnetic.manufacturerInfo.reference.split("Gapped ")[0] + gapLength + " mm" + extraForStacks;
            }
            else {
                // this.masData.magnetic.manufacturerInfo.reference = this.masData.magnetic.manufacturerInfo.reference.replaceAll("Ungapped", "Ung.");
            }
            return this.masData.magnetic.manufacturerInfo.reference;
        },
    },
    mounted () {
        options = {
            scales: {
                r: {
                    pointLabels: {
                        display: true,
                        font: {
                            size: 12
                        }
                    },
                    ticks: {
                        display: false
                    },
                    grid: {
                        color: "var(--p-secondary)",
                        display: true
                    },
                    max: 1,
                    min: 0,
                },
                y: {
                    beginAtZero: true,
                    display: this.graphType == "bar",
                }
            },
            plugins:{
                legend:{
                    display: false,
                }
            },
            elements: {
                line: {
                    borderWidth: 3
                }
            }
        }

        this.data = {
            labels: this.brokenLinedFilters,
            datasets: [{
                label: '',
                data: Object.values(this.scoring),
                fill: true,
                backgroundColor: this.theme.primary,
                borderColor: this.theme.primary,
                pointBackgroundColor: this.theme.success,
                pointBorderColor: this.theme.success,
                pointHoverBackgroundColor: this.theme.info,
                pointHoverBorderColor: this.theme.info
            }]
        }

        this.processLocalTexts();

        Chart.register(...registerables)
        this.createChart('chartSpiderAdvise-' + this.adviseIndex, options)
        this.$emit("adviseReady")
    },
    methods: {
        createChart(chartId, options) {
            const ctx = document.getElementById(chartId)
            if (ctx != null) {
                chart = new Chart(ctx, {
                    type: this.graphType,
                    data: this.data,
                    options: options,
                })
                chart.update()
            }
        },
        async processLocalTexts() {
            if (this.masData.outputs[0].coreLosses == null) {
                this.localTexts = {}
                return
            }

            {
                const rawLoss = this.masData.outputs[0].coreLosses.coreLosses;
                if (rawLoss < 0) {
                    console.error('[MagneticCoreAdviser] Negative core losses received from MKF:', rawLoss, 'methodUsed:', this.masData.outputs[0].coreLosses.methodUsed);
                }
                const aux = formatPower(rawLoss);
                this.localTexts.coreLosses = `Core losses: ${removeTrailingZeroes(aux.label, 2)} ${aux.unit}`
            }

            try {
                // hardcoded operation point
                const rmsPower = await this.taskQueueStore.calculateRmsPower(this.masData.inputs.operatingPoints[0].excitationsPerWinding[0]);
                if (rmsPower == null) {
                    throw new Error('RMS power could not be calculated: excitation waveform data is missing');
                }
                const volume = this.masData.magnetic.core.processedDescription.width *
                               this.masData.magnetic.core.processedDescription.depth * 
                               this.masData.magnetic.core.processedDescription.height;
                const aux = formatPowerDensity(rmsPower / volume);
                this.localTexts.powerDensity = `P. dens.: ${removeTrailingZeroes(aux.label, 1)} ${aux.unit}`;
            } catch (error) {
                console.error('Error calculating power density:', error);
            }
            {
                var masScore = 0;
                for (let [key, value] of Object.entries(this.scoring)) {
                    masScore += value;
                }
                masScore /= 3;
                masScore *= 100;
                this.masScore = `${removeTrailingZeroes(masScore, 1)}`
            }   
            {
                const aux = formatInductance(magnetizingInductanceOutputOf(this.masData.outputs[0]).magnetizingInductance.nominal);
                this.localTexts.magnetizingInductance = `Mag. Ind.: ${removeTrailingZeroes(aux.label, 1)} ${aux.unit}`
            }  
            {
                const aux = formatTemperature(this.masData.outputs[0].coreLosses.temperature);
                this.localTexts.coreTemperature = `Core Temp.: ${removeTrailingZeroes(aux.label, 1)} ${aux.unit}`
            }
        }
    }
}
</script>

<template>
    <div class="container">
        <div class="advise-option" :class="{ 'advise-option-selected': selected }">
            <div class="advise-option-header">
                <span class="advise-option-title col-10 px-1">{{fixedMagneticName}}</span>
                <span class="advise-option-score col-2">{{masScore}}</span>
            </div>
            <div class="advise-option-body">
                <canvas :id="'chartSpiderAdvise-' + adviseIndex" style="max-height: 50%"></canvas>
                <div class="row mx-1 advise-option-metrics">
                    <div class="col-6 p-0 m-0">{{localTexts.coreLosses}}</div>
                    <div class="col-6 p-0 m-0">{{localTexts.coreTemperature}}</div>
                    <div class="col-6 p-0 m-0">{{localTexts.powerDensity}}</div>
                    <div class="col-6 p-0 m-0">{{localTexts.magnetizingInductance}}</div>
                </div>
                <div class="row g-2 mt-2">
                    <div class="col-6">
                        <button
                            :data-cy="dataTestLabel + '-advise-' + adviseIndex + '-details-button'"
                            :disabled="disabled"
                            class="advise-btn advise-btn-outline w-100"
                            @click="$emit('selectedMas'); $emit('openDetails')"
                        >
                            Details
                        </button>
                    </div>
                    <div class="col-6">
                        <button
                            :data-cy="dataTestLabel + '-advise-' + adviseIndex + '-select-button'"
                            :disabled="disabled"
                            class="advise-btn w-100"
                            :class="selected ? 'advise-btn-success' : 'advise-btn-primary'"
                            @click="$emit('selectedMas')"
                        >
                            {{selected ? 'Selected' : 'Select'}}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>

<style scoped>
.advise-option {
    display: flex;
    flex-direction: column;
    background: linear-gradient(180deg,
        rgba(var(--p-dark-rgb), 0.75) 0%,
        rgba(var(--p-dark-rgb), 0.55) 100%);
    border: 1px solid rgba(var(--p-white-rgb), 0.08);
    border-left: 3px solid rgba(var(--p-primary-rgb), 0.8);
    border-radius: 14px;
    box-shadow:
        0 6px 24px rgba(var(--p-dark-rgb), 0.45),
        inset 0 1px 0 rgba(var(--p-white-rgb), 0.04);
    overflow: hidden;
    transition: all 0.25s ease;
}

.advise-option-selected {
    border-color: rgba(var(--p-primary-rgb), 0.55);
    background: linear-gradient(180deg,
        rgba(var(--p-primary-rgb), 0.1) 0%,
        rgba(var(--p-dark-rgb), 0.55) 100%);
    box-shadow:
        0 2px 12px rgba(var(--p-primary-rgb), 0.2),
        inset 0 1px 0 rgba(var(--p-white-rgb), 0.05);
}

.advise-option-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.6rem 0.9rem;
    background: rgba(var(--p-white-rgb), 0.04);
    border-bottom: 1px solid rgba(var(--p-white-rgb), 0.08);
    color: var(--p-primary);
    font-weight: 600;
}

.advise-option-title {
    color: var(--p-white);
    font-size: 1rem;
    font-weight: 600;
}

.advise-option-score {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.15rem 0.6rem;
    border-radius: 999px;
    font-size: 0.8rem;
    font-weight: 700;
    background: rgba(var(--p-primary-rgb), 0.2);
    color: var(--p-primary);
    border: 1px solid rgba(var(--p-primary-rgb), 0.45);
}

.advise-option-body {
    padding: 0.6rem 0.75rem;
}

.advise-option-metrics {
    color: rgba(var(--p-white-rgb), 0.85);
    font-size: 0.82rem;
}

.advise-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    padding: 0.4rem 0.85rem;
    border-radius: 999px;
    font-size: 0.78rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    border: 1px solid transparent;
    cursor: pointer;
    transition: filter 0.15s, box-shadow 0.2s, transform 0.1s, background 0.15s, color 0.15s;
    white-space: nowrap;
}

.advise-btn:hover:not(:disabled) {
    filter: brightness(1.12);
    transform: translateY(-1px);
}

.advise-btn-primary {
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

.advise-btn-success {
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

.advise-btn-outline {
    background: rgba(var(--p-white-rgb), 0.08);
    border: 1px solid rgba(var(--p-white-rgb), 0.22);
    color: var(--p-white);
}

.advise-btn-outline:hover:not(:disabled) {
    background: rgba(var(--p-white-rgb), 0.14);
    border-color: rgba(var(--p-white-rgb), 0.35);
    color: var(--p-white);
}
</style>

