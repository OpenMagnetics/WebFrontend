<script setup>
import { useMasStore } from '../../stores/mas'
import { useAdviseCacheStore } from '../../stores/adviseCache'
import { adviseKey } from '../../services/adviseKey.js'
import { useTaskQueueStore } from '../../stores/taskQueue'
import Slider from '@vueform/slider'
import { removeTrailingZeroes, toTitleCase, toCamelCase, deepCopy } from 'WebSharedComponents/assets/js/utils.js'
import { coreAdviserWeights } from 'WebSharedComponents/assets/js/defaults.js'
import { currentSignRefusalOf, CurrentSignCalculation } from 'WebSharedComponents/assets/js/currentSignRefusal.js'
import CurrentSignOffer from 'WebSharedComponents/Common/CurrentSignOffer.vue'
import Advise from './MagneticCoreAdviser/Advise.vue'
import AdviseDetails from './MagneticCoreAdviser/AdviseDetails.vue'
</script>

<script>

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

export default {
    emits: ["canContinue"],
    components: {
        Slider
    },
    props: {
        dataTestLabel: {
            type: String,
            default: '',
        },
    },
    data() {
        const adviseCacheStore = useAdviseCacheStore();
        const masStore = useMasStore();
            const taskQueueStore = useTaskQueueStore();

        if (this.$settingsStore.coreAdviserSettings.weights == null) {
            this.$settingsStore.coreAdviserSettings.weights = coreAdviserWeights;
        }

        const loading = false;

        return {
            adviseCacheStore,
            masStore,
            taskQueueStore,
            loading,
            currentAdviseToShow: 0,
            adviseDetailsVisible: false,
            // Set when the engine refused a winding's current for its sign: the page offers to invert it (ABT #3527).
            currentSignRefusal: null,
        }
    },
    computed: {
        question() {
            return adviseKey(this.masStore.mas.inputs, [this.$settingsStore.coreAdviserSettings, this.$settingsStore.adviserSettings]);
        },
        // Cores found for other inputs or settings are shown, but not to be chosen: that put those inputs back (ABT #3860).
        outdated() {
            return !this.adviseCacheStore.noCoreAdvises() && !this.adviseCacheStore.coreAdvisesAnswer(this.question);
        },
        titledFilters() {
            const titledFilters = {};
            for (let [key, _] of Object.entries(this.$settingsStore.coreAdviserSettings.weights)) {
                titledFilters[key] = toTitleCase(key.toLowerCase().replaceAll("_", " "));
            }
            return titledFilters;
        },
        brokenLinedFilters() {
            const titledFilters = {};
            for (let [key, _] of Object.entries(this.$settingsStore.coreAdviserSettings.weights)) {
                titledFilters[key] = toTitleCase(key.toLowerCase().replaceAll("_", " "));
                titledFilters[key] = titledFilters[key].split(' ')
                .map(item => toTitleCase(item));
            }
            return titledFilters;
        },
    },
    created () {
    },
    mounted () {
        if (this.adviseCacheStore.noCoreAdvises()) {
            this.$emit("canContinue", false, ["Wait for the core adviser to finish and pick one of the cores it proposes."]);
            setTimeout(() => {this.calculateAdvisedCores();}, 200);
        }
    },
    methods: {
        getTopMagneticByFilter(data, filter) {
            data.sort(function(a, b) { 
                if (filter == null) {
                    return b.weightedTotalScoring - a.weightedTotalScoring;
                }
                else {
                   return b.scoringPerFilter[filter] - a.scoringPerFilter[filter];
               }
            })
            var topMas = deepCopy(data[0]);
            return topMas;
        },
        deleteMasElementFromArray(data, datum) {
            var index = -1;
            for (var i = data.length - 1; i >= 0; i--) {
                if (data[i].mas.magnetic.manufacturerInfo.name == datum.mas.magnetic.manufacturerInfo.name) {
                    index = i;
                    break;
                }
            }
            if (index > -1) { // only splice data when item is found
              data.splice(index, 1); // 2nd parameter means remove one item only
            }
        },
        async calculateAdvisedCores() {
            this.currentAdviseToShow = 0;
            this.currentSignRefusal = null;
            const askedFor = this.question;

            try {
                if (this.masStore.mas.inputs.operatingPoints.length > 0) {
                    await this.taskQueueStore.updateSettings((settings) => {
                        settings["coreIncludeDistributedGaps"] = this.$settingsStore.adviserSettings.allowDistributedGaps;
                        settings["coreIncludeStacks"] = this.$settingsStore.adviserSettings.allowStacks;
                        settings["useToroidalCores"] = this.$settingsStore.adviserSettings.allowToroidalCores;
                        settings["useOnlyCoresInStock"] = this.$settingsStore.adviserSettings.useOnlyCoresInStock;
                    });

                    // Ensure coreAdviseMode is a string, not an object
                    let coreAdviseMode = this.$settingsStore.adviserSettings.coreAdviseMode;
                    if (typeof coreAdviseMode === 'object') {
                        console.warn('[MagneticCoreAdviser] coreAdviseMode was an object, resetting to default');
                        coreAdviseMode = "standard cores";
                        this.$settingsStore.adviserSettings.coreAdviseMode = coreAdviseMode;
                    }
                    
                    var aux = await this.taskQueueStore.calculateAdvisedCores(this.masStore.mas.inputs, this.$settingsStore.coreAdviserSettings.weights, 20, coreAdviseMode);

                    var log = aux["log"];
                    var data = aux["data"];
                    data.forEach((datum) => {
                        datum.mas.inputs = deepCopy(this.masStore.mas.inputs);
                    })

                    var orderedWeights = [];
                    for (let [key, value] of Object.entries(this.$settingsStore.coreAdviserSettings.weights)) {
                        orderedWeights.push({
                            filter: key,
                            weight: value
                        })
                    }

                    this.adviseCacheStore.currentCoreAdvises = [];
                    this.adviseCacheStore.coreAdvisesKeys = [askedFor];
                    // orderedWeights.forEach((value) => {
                    //     const topMas = this.getTopMagneticByFilter(data, value.filter);
                    //     this.adviseCacheStore.currentCoreAdvises.push(topMas);
                    // })
                    this.adviseCacheStore.currentCoreAdvises.forEach((mas) => {
                        this.deleteMasElementFromArray(data, mas);
                    })
                    data.forEach((datum) => {
                        this.adviseCacheStore.currentCoreAdvises.push(datum);
                    })
                    this.$userStore.coreAdviserSelectedAdvise = 0;
                    if (this.adviseCacheStore.currentCoreAdvises.length > 0) {
                        this.masStore.mas = deepCopy(this.adviseCacheStore.currentCoreAdvises[this.$userStore.coreAdviserSelectedAdvise].mas);
                        this.$emit("canContinue", true);
                    }
                    else {
                        this.$emit("canContinue", false, ["The core adviser found no core that meets the requirements. Relax the requirements and advise again."]);
                    }

                    this.loading = false;

                }
                else {
                    console.error("No operating points found")
                    this.$emit("canContinue", false, ["The core adviser needs at least one operating point \u2014 add one in the operating points step."]);
                    this.loading = false;
                }
            } catch (error) {
                console.error("Error calculating advising cores");
                console.error(error);
                this.currentSignRefusal = currentSignRefusalOf(error);
                this.$emit("canContinue", false, this.currentSignRefusal != null
                    ? ['At least one current has the wrong sign. Invert it on this page, or correct it in the operating points step.']
                    : [`The core adviser failed: ${error?.message ?? String(error)}`]);
                this.loading = false;
            }
        },
        changedInputValue(key, value) {
            this.$settingsStore.coreAdviserSettings.weights[key] = value / 100;
        },
        changedSliderValue(newkey, newValue) {
            const remainingValue = 100 - newValue;
            var valueInOthers = 0;
            for (let [key, value] of Object.entries(this.$settingsStore.coreAdviserSettings.weights)) {
                if (isNaN(value)) {
                    value = 0;
                }
                if (key != newkey) {
                    valueInOthers += value;
                }
            }
            for (let [key, value] of Object.entries(this.$settingsStore.coreAdviserSettings.weights)) {
                if (isNaN(value)) {
                    value = 0;
                }
                if (key != newkey) {
                    if (value == 0) {
                        this.$settingsStore.coreAdviserSettings.weights[key] = remainingValue / 2;
                    }
                    else {
                        this.$settingsStore.coreAdviserSettings.weights[key] = value / valueInOthers * remainingValue;
                    }
                }
            }
        },
        selectedMas(index) {
            this.masStore.mas = deepCopy(this.adviseCacheStore.currentCoreAdvises[index].mas);
            this.$userStore.coreAdviserSelectedAdvise = index;
            this.$emit("canContinue", true);

        },
        adviseReady(index) {
            if (this.currentAdviseToShow < this.adviseCacheStore.currentCoreAdvises.length - 1) {
                setTimeout(() => {this.currentAdviseToShow = this.currentAdviseToShow + 1}, 100);
            }
        },
        calculateAdvises(event) {
            this.loading = true;
            setTimeout(() => {this.calculateAdvisedCores();}, 200);
        },

    }
}
</script>

<template>
    <AdviseDetails v-model:visible="adviseDetailsVisible" :modelValue="masStore.mas"/>
    <div class="container" >
        <div class="row">
            <div class="col-12 md:col-2 text-left border border-primary m-0 px-2 py-1 ">
                <div class="row" v-for="(value, key) in $settingsStore.coreAdviserSettings.weights" :key="key">
                    <label class="form-label col-12 py-0 my-0">{{titledFilters[key]}}</label>
                    <div class=" col-7 mr-2 pt-2">
                        <Slider v-model="$settingsStore.coreAdviserSettings.weights[key]" :disabled="loading" class="col-12 text-primary slider" :height="10" :min="10" :max="80" :step="10"  id="core-adviser-weight-area-product" :tooltips="false" @change="changedSliderValue(key, $event)"/>
                    </div>

                <input :disabled="loading" :data-cy="dataTestLabel + '-number-input'" type="number" class="m-0 mb-2 px-0 col-3 bg-light text-white" :min="10" :step="10" @change="changedInputValue(key, $event.target.value)" :value="removeTrailingZeroes($settingsStore.coreAdviserSettings.weights[key])" ref="inputRef">

                </div>
                <button :disabled="loading" :data-cy="dataTestLabel + '-calculate-mas-advises-button'" class="p-button p-button-success mx-auto d-block mt-4" @click="calculateAdvises" >Get advised cores!</button>
            </div>
            <div class="col-12 md:col-10 text-left pr-0 container-fluid"  style="height: 70vh">
                <div class="row" v-if="loading" >
                    <img data-cy="CoreAdviser-loading" class="mx-auto d-block col-12" alt="loading" style="width: 50%; height: auto;" :src="loadingGif">

                </div>
                <div class="row advises" v-else>
                    <CurrentSignOffer
                        v-if="currentSignRefusal != null"
                        class="col-12"
                        :dataTestLabel="dataTestLabel"
                        :refusal="currentSignRefusal"
                        :calculation="CurrentSignCalculation.inputsAdviser"
                        :masStore="masStore"
                        :taskQueueStore="taskQueueStore"
                        @inverted="calculateAdvises"
                        @outdated="currentSignRefusal = null"
                    />
                    <p v-if="outdated" class="col-12 text-white" role="status" :data-cy="dataTestLabel + '-outdated'">These cores are for the inputs or preferences before: get advised cores again to choose one.</p>
                    <div class="md:col-4 sm:col-12 m-0 p-0 mt-1" :class="{ 'opacity-25': outdated }" v-for="(advise, adviseIndex) in adviseCacheStore.currentCoreAdvises" :key="adviseIndex">
                        <Advise
                            v-if="(Object.values(titledFilters).length > 0) && (currentAdviseToShow >= adviseIndex)"
                            :adviseIndex="adviseIndex"
                            :masData="advise.mas"
                            :scoring="advise.scoringPerFilter"
                            :selected="$userStore.coreAdviserSelectedAdvise == adviseIndex"
                            :disabled="outdated"
                            graphType="bar"
                            @selectedMas="selectedMas(adviseIndex)"
                            @openDetails="adviseDetailsVisible = true"
                            @adviseReady="adviseReady(adviseIndex)"
                        />
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>

<style type="text/css">
.advises{
    position: relative;
    float: left;
    text-align: center;
    height:100%;
    overflow-y: auto; 
}
.control{
    position: relative;
    float: left;
    text-align: center;
    overflow-y: auto; 
}
.slider {
  --slider-connect-bg: var(--p-primary);
  --slider-handle-bg: var(--p-primary);
}

</style>