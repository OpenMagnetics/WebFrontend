<script setup>
import { useMasStore } from '../../stores/mas'
import { useAdviseCacheStore } from '../../stores/adviseCache'
import { magneticAdviseKey } from '../../services/adviseKey.js'
import { useTaskQueueStore } from '../../stores/taskQueue'
import { nextTick } from 'vue'
import Slider from '@vueform/slider'
import { removeTrailingZeroes, toTitleCase, deepCopy } from 'WebSharedComponents/assets/js/utils.js'
import { useCandidateSearchStore } from '../../stores/candidateSearch'
import { engineAbortMessage, MkfCallAbortedError } from 'WebSharedComponents/assets/js/mkfRuntime'
import { magneticAdviserWeights } from 'WebSharedComponents/assets/js/defaults.js'
import { currentSignRefusalOf, CurrentSignCalculation } from 'WebSharedComponents/assets/js/currentSignRefusal.js'
import CurrentSignOffer from 'WebSharedComponents/Common/CurrentSignOffer.vue'
import Advise from './MagneticAdviser/Advise.vue'
import AdviseDetails from './MagneticAdviser/AdviseDetails.vue'
import CandidatesTable from './MagneticAdviser/CandidatesTable.vue'
import { kirchhoffHandoff, sendMagneticToKirchhoff, sendMagneticListToKirchhoff, masIsBuildable } from '/src/composables/kirchhoffHandoff'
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

/** 75 -> "1 min 15 s". */
function secondsText(seconds) {
    const minutes = Math.floor(seconds / 60);
    return minutes === 0 ? `${seconds} s` : `${minutes} min ${seconds % 60} s`;
}

export default {
    emits: ["canContinue"],
    components: {
        Slider,
    },
    props: {
        dataTestLabel: {
            type: String,
            default: '',
        },
        loadingGif: {
            type: String,
            default: "/images/loading.gif",
        },
        /** The Explore stage's layout (ABT #3582): the same adviser, its candidates in a table. */
        asStage: {
            type: Boolean,
            default: false,
        },
    },
    data() {
        const adviseCacheStore = useAdviseCacheStore();
        const masStore = useMasStore();
        const taskQueueStore = useTaskQueueStore();

        if (this.$settingsStore.magneticAdviserSettings.weights == null) {
            this.$settingsStore.magneticAdviserSettings.weights = magneticAdviserWeights;
        }

        return {
            adviseCacheStore,
            masStore,
            taskQueueStore,
            // What a run leaves on the page. Explore's lives in a store: its search goes on while the user is on
            // another page.
            // adviserError: why the last run produced nothing, shown where the results go. An adviser run the
            // engine watchdog aborted (or lost to an engine restart) used to leave only
            // "No Results Yet" on the page and the reason in the console.
            // currentSignRefusal: set instead of adviserError when the engine refused a winding's current for its
            // sign: the page offers to invert it (ABT #3527).
            run: this.asStage ? useCandidateSearchStore()
                : { loading: false, dataUptoDate: false, droppedInvalidAdvises: 0, adviserError: null, currentSignRefusal: null },
            now: Date.now(),
            currentAdviseToShow: 0,
            detailMas: null,
            adviseDetailsVisible: false,
        }
    },
    computed: {
        titledFilters() {
            const titledFilters = {};
            for (let [key, _] of Object.entries(this.$settingsStore.magneticAdviserSettings.weights)) {
                titledFilters[key] = toTitleCase(key.toLowerCase().replaceAll("_", " "));
            }
            return titledFilters;
        },
        /** How long Explore's search has been running. */
        waited() {
            return secondsText(Math.max(0, Math.round((this.now - this.run.startedAt) / 1000)));
        },
        // Active only when Kirchhoff opened us to design a magnetic (?handoff=kirchhoff).
        kirchhoffActive() { return kirchhoffHandoff.value != null; },
    },
    mounted () {
        if (this.asStage) this.clock = setInterval(() => { this.now = Date.now(); }, 1000);
        // Came from Kirchhoff and no advises yet → run the adviser immediately so the user just sees
        // "Analyzing…" then the results, with no manual clicks.
        if (this.kirchhoffActive && !this.run.loading && this.adviseCacheStore.noMasAdvises()) {
            this.calculateAdvises();
        }
        // The advises already found, current when they are for these inputs and settings (ABT #3860)
        if (!this.run.loading && !this.adviseCacheStore.noMasAdvises()) {
            // ABT #260: the advise cache is persisted — a cache written before the validity
            // filter existed may still hold INVALID (failed-validity-filter) rows. Drop them.
            const cached = this.adviseCacheStore.currentMasAdvises.filter((a) => masIsBuildable(a.mas));
            this.run.droppedInvalidAdvises = this.adviseCacheStore.currentMasAdvises.length - cached.length;
            if (this.run.droppedInvalidAdvises > 0) {
                this.adviseCacheStore.currentMasAdvises = cached;
                if (this.$userStore.magneticAdviserSelectedAdvise >= cached.length) {
                    this.$userStore.magneticAdviserSelectedAdvise = cached.length > 0 ? 0 : null;
                }
            }
            this.run.dataUptoDate = this.adviseCacheStore.masAdvisesAnswer(this.question());
            this.currentAdviseToShow = this.adviseCacheStore.currentMasAdvises.length - 1;
        }
        // Otherwise, don't auto-launch - let user click the button
        if (this.adviseCacheStore.noMasAdvises()) {
            this.$emit("canContinue", false, ["Run the adviser and pick one of the designs it proposes."]);
        }
    },
    beforeUnmount() {
        clearInterval(this.clock);
    },
    methods: {
        secondsText,
        question() {
            return magneticAdviseKey(this.masStore.mas.inputs, this.$settingsStore);
        },
        /** Explore's search runs on an engine of its own (ABT #3924): the bench keeps working, and it can be cancelled. */
        searchSignal() {
            if (!this.asStage) return null;
            const controller = new AbortController();
            this.run.cancel = () => controller.abort();
            return controller.signal;
        },
        async calculateAdvisedMagnetics() {
            this.currentAdviseToShow = 0;
            this.run.adviserError = null;
            this.run.currentSignRefusal = null;

            const signal = this.searchSignal();
            const searchedFor = this.question();
            // Timeout to give time to gif to load
            setTimeout(async () => {
                try {
                    if (this.masStore.mas.inputs.operatingPoints.length > 0) {
                        await this.taskQueueStore.updateSettings((settings) => {
                            settings["coreIncludeDistributedGaps"] = this.$settingsStore.adviserSettings.allowDistributedGaps;
                            settings["coreIncludeStacks"] = this.$settingsStore.adviserSettings.allowStacks;
                            settings["useToroidalCores"] = this.$settingsStore.adviserSettings.allowToroidalCores;
                            settings["useOnlyCoresInStock"] = this.$settingsStore.adviserSettings.useOnlyCoresInStock;
                        });

                        // calculateAdvisedMagnetics throws on an invalid mode (ABT #1417).
                        const coreAdviseMode = this.$settingsStore.adviserSettings.coreAdviseMode;
                        
                        const aux = await this.taskQueueStore.calculateAdvisedMagnetics(
                            this.masStore.mas.inputs,
                            this.$settingsStore.magneticAdviserSettings.weights,
                            this.$settingsStore.magneticAdviserSettings.maximumNumberResults,
                            coreAdviseMode,
                            signal
                        );

                        const data = aux["data"];

                        // ABT #260: MKF keeps designs whose coil failed its validity filters in the
                        // result list (reference prefixed 'INVALID (failed validity filters): ').
                        // They are not buildable — never render them as selectable designs. The
                        // dropped count stays visible in the UI so an empty/short list explains
                        // itself instead of silently shrinking.
                        const buildable = data.filter((datum) => masIsBuildable(datum.mas));
                        this.run.droppedInvalidAdvises = data.length - buildable.length;
                        if (this.run.droppedInvalidAdvises > 0) {
                            console.warn(`Magnetic adviser: hiding ${this.run.droppedInvalidAdvises} design(s) that failed MKF coil validity filters:`,
                                         data.filter((datum) => !masIsBuildable(datum.mas))
                                             .map((datum) => datum.mas?.magnetic?.manufacturerInfo?.reference));
                        }

                        this.adviseCacheStore.currentMasAdvises = [];
                        this.adviseCacheStore.masAdvisesKeys = [searchedFor];
                        buildable.forEach((datum) => {
                            this.adviseCacheStore.currentMasAdvises.push(datum);
                        })
                        this.$userStore.magneticAdviserSelectedAdvise = 0;
                        if (this.adviseCacheStore.currentMasAdvises.length > 0) {
                            this.$emit("canContinue", true);
                        }
                        else {
                            this.$emit("canContinue", false, ["The adviser found no design that meets the requirements. Relax the requirements or the filters and advise again."]);
                        }

                        this.run.loading = false;
                        // The inputs may have changed on another page meanwhile: these are then for the ones before.
                        this.run.dataUptoDate = this.question() === searchedFor;
                        if (this.asStage) {
                            this.run.lastSeconds = Math.round((Date.now() - this.run.startedAt) / 1000);
                        }

                        // Kirchhoff 'advise' handoff: this tab exists only to run the adviser —
                        // post the whole list back (each with its NGSPICE subcircuit attached) and
                        // close; Kirchhoff shows the advises as a candidate table and binds the
                        // row the user picks there. Post the RAW list: sendMagneticListToKirchhoff
                        // drops the INVALID rows itself and reports droppedInvalid, so Kirchhoff
                        // can explain a short (or empty) candidate table.
                        if (kirchhoffHandoff.value?.mode === 'advise' && data.length > 0) {
                            await sendMagneticListToKirchhoff(data);
                            window.close();
                        }

                    }
                    else {
                        console.error("No operating points found")
                        this.run.adviserError = "The adviser needs at least one operating point \u2014 add one in the operating points step.";
                        this.$emit("canContinue", false, [this.run.adviserError]);
                        this.run.loading = false;
                    }
                } catch (error) {
                    if (error instanceof MkfCallAbortedError && error.kind === 'cancelled') {
                        this.run.loading = false;
                        return;
                    }
                    console.error("Error calculating advising magnetics");
                    console.error(error);
                    this.run.currentSignRefusal = currentSignRefusalOf(error);
                    if (this.run.currentSignRefusal != null) {
                        this.$emit("canContinue", false, ['At least one current has the wrong sign. Invert it on this page, or correct it in the operating points step.']);
                    }
                    else {
                        this.run.adviserError = engineAbortMessage(error, 'The adviser')
                            ?? `The adviser failed: ${error?.message ?? String(error)}`;
                        this.$emit("canContinue", false, [this.run.adviserError]);
                    }
                    this.run.loading = false;
                }
            }, 10);
        },
        changedInputValue(key, value) {
            this.run.dataUptoDate = false;
            this.$settingsStore.magneticAdviserSettings.weights[key] = value / 100;
        },
        maximumNumberResultsChangedInputValue(value) {
            this.run.dataUptoDate = false;
        },
        changedSliderValue(newkey, newValue) {
            this.run.dataUptoDate = false;
            const remainingValue = 100 - newValue;
            var valueInOthers = 0;
            for (let [key, value] of Object.entries(this.$settingsStore.magneticAdviserSettings.weights)) {
                if (isNaN(value)) {
                    value = 0;
                }
                if (key != newkey) {
                    valueInOthers += value;
                }
            }
            for (let [key, value] of Object.entries(this.$settingsStore.magneticAdviserSettings.weights)) {
                if (isNaN(value)) {
                    value = 0;
                }
                if (key != newkey) {
                    if (value == 0) {
                        this.$settingsStore.magneticAdviserSettings.weights[key] = remainingValue / 2;
                    }
                    else {
                        this.$settingsStore.magneticAdviserSettings.weights[key] = value / valueInOthers * remainingValue;
                    }
                }
            }
        },
        selectedMas(index) {
            this.$userStore.magneticAdviserSelectedAdvise = index;
            this.$emit("canContinue", true);
        },
        showDetails(index) {
            this.detailMas = deepCopy(this.adviseCacheStore.currentMasAdvises[index].mas);
            this.adviseDetailsVisible = true;
        },
        adviseReady(index) {
            if (this.currentAdviseToShow < this.adviseCacheStore.currentMasAdvises.length - 1) {
                setTimeout(() => {this.currentAdviseToShow = this.currentAdviseToShow + 1}, 100);
            }
        },
        calculateAdvises(event) {
            this.run.loading = true;
            if (this.asStage) {
                this.run.startedAt = Date.now();
                this.now = this.run.startedAt;
                this.run.cancel = null;
            }
            setTimeout(() => {this.calculateAdvisedMagnetics();}, 200);
        },
        loadAndGoToBuilder() {
            // Load the selected advise into masStore.mas
            if (this.adviseCacheStore.currentMasAdvises.length > 0 && this.$userStore.magneticAdviserSelectedAdvise != null) {
                // Snapshot wound_with groups by winding name from the current
                // (pre-advise) coil so we can re-apply them after setMas. The
                // adviser regenerates functionalDescription from scratch and
                // strips woundWith; without re-applying, center-tap wizards
                // (AHB-CT, Push-Pull, Forward-CT) lose the section-sharing
                // hint and a subsequent BasicCoilSelector.wind() throws
                // "Number of slots cannot be less than 1".
                const woundWithByName = {};
                const fdBefore = this.masStore.mas?.magnetic?.coil?.functionalDescription;
                if (Array.isArray(fdBefore)) {
                    for (const w of fdBefore) {
                        if (w?.name && Array.isArray(w.woundWith) && w.woundWith.length > 0) {
                            woundWithByName[w.name] = [...w.woundWith];
                        }
                    }
                }
                this.masStore.setMas(deepCopy(this.adviseCacheStore.currentMasAdvises[this.$userStore.magneticAdviserSelectedAdvise].mas));
                const fdAfter = this.masStore.mas?.magnetic?.coil?.functionalDescription;
                if (Array.isArray(fdAfter) && Object.keys(woundWithByName).length > 0) {
                    for (const w of fdAfter) {
                        if (w?.name && woundWithByName[w.name]) {
                            w.woundWith = woundWithByName[w.name];
                        }
                    }
                }
                this.adviseCacheStore.masAdvisesKeys.push(this.question());
            }
            // Navigate back to magneticBuilder
            this.$stateStore.getCurrentToolState().subsection = 'magneticBuilder';
        },
        openCandidate(index) {
            this.selectedMas(index);
            this.loadAndGoToBuilder();
        },
        goBackToBuilder() {
            // Go back to magneticBuilder without selecting any new design
            this.$stateStore.getCurrentToolState().subsection = 'magneticBuilder';
        },
        // Send the selected advised design back to the Kirchhoff converter that opened us (cross-origin
        // handoff); Kirchhoff binds it into the converter and re-simulates.
        sendToKirchhoff() {
            this.sendAdviseToKirchhoff(this.$userStore.magneticAdviserSelectedAdvise);
        },
        // Send a specific advised design straight back to the Kirchhoff converter that opened us.
        sendAdviseToKirchhoff(index) {
            const advises = this.adviseCacheStore.currentMasAdvises;
            if (advises == null || index == null || advises[index] == null) return;
            this.$userStore.magneticAdviserSelectedAdvise = index;
            sendMagneticToKirchhoff(deepCopy(advises[index].mas));
        },

    }
}
</script>

<template>
    <AdviseDetails v-if="detailMas" v-model:visible="adviseDetailsVisible" :modelValue="detailMas"/>
    <div v-if="asStage" class="adviser-stage">
        <aside class="adviser-stage-side">
            <h2>What matters most</h2>
            <label v-for="(value, key) in $settingsStore.magneticAdviserSettings.weights" :key="key" class="adviser-stage-knob">
                <span>{{ key === 'Dimensions' ? 'Size' : titledFilters[key] }}<b>{{ removeTrailingZeroes(value) }} %</b></span>
                <Slider
                    v-model="$settingsStore.magneticAdviserSettings.weights[key]"
                    :disabled="run.loading"
                    class="slider-primary"
                    :height="6"
                    :min="10"
                    :max="80"
                    :step="10"
                    :tooltips="false"
                    :aria="{ 'aria-label': key === 'Dimensions' ? 'Size' : titledFilters[key] }"
                    @change="changedSliderValue(key, $event)"
                />
            </label>
            <label class="adviser-stage-knob">
                <span>Candidates to show<b>{{ $settingsStore.magneticAdviserSettings.maximumNumberResults }}</b></span>
                <Slider
                    v-model="$settingsStore.magneticAdviserSettings.maximumNumberResults"
                    :disabled="run.loading"
                    class="slider-primary"
                    :height="6"
                    :min="2"
                    :max="20"
                    :step="1"
                    :tooltips="false"
                    :aria="{ 'aria-label': 'Candidates to show' }"
                />
            </label>
            <button type="button" class="explore-button explore-button-main" :disabled="run.loading" :data-cy="dataTestLabel + '-calculate-mas-advises-button'" @click="calculateAdvises">Find candidates</button>
        </aside>
        <section class="adviser-stage-results">
            <p v-if="run.loading" class="adviser-stage-note" role="status" data-cy="magneticAdviser-loading"><i class="pi pi-spin pi-spinner mr-2" aria-hidden="true"></i>Looking for candidates: {{ waited }}. {{ run.lastSeconds == null ? 'This can take some minutes' : `The last search took ${secondsText(run.lastSeconds)}` }}; you can go on in Build meanwhile.
                <button type="button" class="explore-button ml-2" :disabled="run.cancel == null" :data-cy="dataTestLabel + '-cancel-button'" @click="run.cancel()">Cancel</button>
            </p>
            <template v-else>
                <p v-if="run.adviserError" class="adviser-stage-note adviser-stage-error" role="alert" :data-cy="dataTestLabel + '-adviser-error'">{{ run.adviserError }}</p>
                <p v-if="run.droppedInvalidAdvises > 0" class="adviser-stage-note" :data-cy="dataTestLabel + '-dropped-invalid-advises'">{{ run.droppedInvalidAdvises }} more could not be wound as designed, so {{ run.droppedInvalidAdvises > 1 ? 'they are' : 'it is' }} not shown.</p>
                <CurrentSignOffer
                    v-if="run.currentSignRefusal != null"
                    :dataTestLabel="dataTestLabel"
                    :refusal="run.currentSignRefusal"
                    :calculation="CurrentSignCalculation.inputsAdviser"
                    :masStore="masStore"
                    :taskQueueStore="taskQueueStore"
                    @inverted="calculateAdvises"
                    @outdated="run.currentSignRefusal = null"
                />
                <CandidatesTable
                    v-if="!adviseCacheStore.noMasAdvises()"
                    :advises="adviseCacheStore.currentMasAdvises"
                    :current="run.dataUptoDate"
                    :kirchhoffActive="kirchhoffActive"
                    :dataTestLabel="dataTestLabel"
                    @open="openCandidate"
                    @details="showDetails"
                    @sendToKirchhoff="sendAdviseToKirchhoff"
                />
                <p v-else-if="!run.adviserError && run.currentSignRefusal == null" class="adviser-stage-note" :data-cy="dataTestLabel + '-no-candidates'">{{ run.dataUptoDate ? 'The adviser found no design that meets the requirements. Relax the requirements in Specify, or the adviser settings, and find candidates again.' : 'No candidates yet. Set what matters most, then Find candidates.' }}</p>
            </template>
        </section>
    </div>
    <div v-else class="container-fluid py-3">
        <div class="row g-3">
            <!-- Sidebar Panel -->
            <aside class="col-12 lg:col-3">
                <div class="optim-panel h-100">
                    <div class="optim-header">
                        <i class="pi pi-sliders-h"></i>
                        <span>Optimization Weights</span>
                    </div>
                    <div class="optim-body">
                        <!-- Weight sliders -->
                        <div v-for="(value, key) in $settingsStore.magneticAdviserSettings.weights" :key="key"
                             class="optim-item">
                            <div class="optim-item-header">
                                <span class="optim-item-title">{{ titledFilters[key] }}</span>
                                <span class="optim-item-badge">{{ removeTrailingZeroes($settingsStore.magneticAdviserSettings.weights[key]) }}%</span>
                            </div>
                            <Slider
                                v-model="$settingsStore.magneticAdviserSettings.weights[key]"
                                :disabled="run.loading"
                                class="slider-primary"
                                :height="6"
                                :min="10"
                                :max="80"
                                :step="10"
                                :tooltips="false"
                                @change="changedSliderValue(key, $event)"
                            />
                        </div>

                        <!-- Max Results -->
                        <div class="optim-item optim-item-last">
                            <div class="optim-item-header">
                                <div class="d-flex flex-column">
                                    <span class="optim-item-title">Max Results</span>
                                    <small class="optim-item-sub">Number of designs to show</small>
                                </div>
                                <span class="optim-item-badge">{{ $settingsStore.magneticAdviserSettings.maximumNumberResults }}</span>
                            </div>
                            <Slider
                                v-model="$settingsStore.magneticAdviserSettings.maximumNumberResults"
                                :disabled="run.loading"
                                class="slider-primary"
                                :height="6"
                                :min="2"
                                :max="20"
                                :step="1"
                                :tooltips="false"
                            />
                        </div>
                    </div>
                    <div class="optim-footer">
                        <button
                            :disabled="run.loading"
                            :data-cy="dataTestLabel + '-calculate-mas-advises-button'"
                            class="optim-btn optim-btn-primary"
                            @click="calculateAdvises"
                        >
                            <i class="pi pi-send"></i>
                            <span>Get Advised Magnetics</span>
                        </button>
                        <button
                            :disabled="run.loading || !run.dataUptoDate || adviseCacheStore.currentMasAdvises == null || adviseCacheStore.currentMasAdvises.length == 0"
                            :data-cy="dataTestLabel + '-load-and-go-to-builder-button'"
                            class="optim-btn optim-btn-success"
                            @click="loadAndGoToBuilder"
                        >
                            <i class="pi pi-check"></i>
                            <span>Load Selected</span>
                        </button>
                        <button
                            v-if="kirchhoffActive"
                            :disabled="run.loading || !run.dataUptoDate || adviseCacheStore.currentMasAdvises == null || adviseCacheStore.currentMasAdvises.length == 0"
                            :data-cy="dataTestLabel + '-send-to-kirchhoff-button'"
                            class="optim-btn optim-btn-success"
                            @click="sendToKirchhoff"
                        >
                            <i class="pi pi-arrow-right-arrow-left"></i>
                            <span>Send to Kirchhoff</span>
                        </button>
                        <button
                            :disabled="run.loading"
                            :data-cy="dataTestLabel + '-go-back-to-builder-button'"
                            class="optim-btn optim-btn-outline-danger"
                            @click="goBackToBuilder"
                        >
                            <i class="pi pi-arrow-left"></i>
                            <span>Go Back</span>
                        </button>
                    </div>
                </div>
            </aside>

            <!-- Main Content Area -->
            <main class="col-12 lg:col-9">
                <!-- Loading State -->
                <div v-if="run.loading" data-cy="magneticAdviser-loading" class="d-flex flex-column align-items-center justify-content-center" style="min-height: 400px;">
                    <img :src="loadingGif" alt="Calculating..." class="rounded mb-3" style="width: 200px;" />
                    <p class="text-white-50">Analyzing magnetic designs...</p>
                </div>

                <!-- Results Grid -->
                <div v-else class="row g-3" style="max-height: calc(100vh - 220px); overflow-y: auto;">
                    <!-- ABT #260: unbuildable (failed-validity-filter) designs are excluded from the
                         pick list; say so instead of letting the list silently shrink. -->
                    <div v-if="run.droppedInvalidAdvises > 0" class="col-12">
                        <div class="dropped-invalid-note" :data-cy="dataTestLabel + '-dropped-invalid-advises'">
                            <i class="pi pi-exclamation-triangle"></i>
                            <span>{{ run.droppedInvalidAdvises }} advised design{{ run.droppedInvalidAdvises > 1 ? 's' : '' }} failed the coil validity filters (not buildable) and {{ run.droppedInvalidAdvises > 1 ? 'are' : 'is' }} not shown.</span>
                        </div>
                    </div>
                    <div v-if="run.currentSignRefusal != null" class="col-12">
                        <CurrentSignOffer
                            :dataTestLabel="dataTestLabel"
                            :refusal="run.currentSignRefusal"
                            :calculation="CurrentSignCalculation.inputsAdviser"
                            :masStore="masStore"
                            :taskQueueStore="taskQueueStore"
                            @inverted="calculateAdvises"
                            @outdated="run.currentSignRefusal = null"
                        />
                    </div>
                    <div v-if="run.adviserError" class="col-12">
                        <div class="adviser-error-note" role="alert" :data-cy="dataTestLabel + '-adviser-error'">
                            <i class="pi pi-times-circle"></i>
                            <span>{{ run.adviserError }}</span>
                        </div>
                    </div>
                    <TransitionGroup name="card-fade">
                        <div
                            v-for="(advise, adviseIndex) in adviseCacheStore.currentMasAdvises"
                            :key="advise.mas.magnetic.manufacturerInfo.reference + '-' + adviseIndex"
                            class="col-12 md:col-6 xl:col-4"
                            :class="{ 'opacity-25': !run.dataUptoDate }"
                        >
                            <Advise
                                v-if="Object.values(titledFilters).length > 0 && currentAdviseToShow >= adviseIndex"
                                :adviseIndex="adviseIndex"
                                :masData="advise.mas"
                                :scoring="advise.scoringPerFilter"
                                :weightedTotalScoring="advise.weightedTotalScoring"
                                :selected="$userStore.magneticAdviserSelectedAdvise === adviseIndex"
                                graphType="bar"
                                :kirchhoffActive="kirchhoffActive"
                                @selectedMas="selectedMas(adviseIndex)"
                                @showDetails="showDetails(adviseIndex)"
                                @adviseReady="adviseReady(adviseIndex)"
                                @sendToKirchhoff="sendAdviseToKirchhoff(adviseIndex)"
                            />
                        </div>
                    </TransitionGroup>

                    <!-- Empty State -->
                    <div v-if="!run.adviserError && run.currentSignRefusal == null && (!adviseCacheStore.currentMasAdvises || adviseCacheStore.currentMasAdvises.length === 0)" class="col-12">
                        <div class="d-flex flex-column align-items-center justify-content-center text-center py-5">
                            <div style="font-size: 4rem; opacity: 0.5;">🧲</div>
                            <h4 class="text-white-50 mt-3">No Results Yet</h4>
                            <p class="text-color-secondary">Configure your preferences and click "Get Advised Magnetics" to start</p>
                        </div>
                    </div>
                </div>
            </main>
        </div>
    </div>
</template>

<style scoped>
.adviser-stage {
    display: grid;
    grid-template-columns: 17rem minmax(0, 1fr);
    gap: 1.5rem;
    padding-top: 0.5rem;
}
@media (max-width: 991.98px) {
    .adviser-stage {
        grid-template-columns: minmax(0, 1fr);
    }
}
.adviser-stage h2 {
    font-size: 1rem;
    font-weight: 700;
    margin: 0 0 0.75rem;
}
.adviser-stage-knob {
    display: block;
    margin-bottom: 1.1rem;
    font-size: 0.875rem;
}
.adviser-stage-knob > span {
    display: flex;
    justify-content: space-between;
    margin-bottom: 0.5rem;
}
.adviser-stage-knob b {
    font-weight: 400;
}
.adviser-stage-note {
    margin: 0 0 0.6rem;
    font-size: 0.9rem;
    color: var(--p-gray-500);
}
.adviser-stage-error {
    color: var(--p-danger);
}

/* Slider styling */
.slider-primary {
    --slider-connect-bg: var(--p-primary);
    --slider-handle-bg: var(--p-primary);
    --slider-bg: rgba(var(--p-white-rgb), 0.1);
}

/* Setting item hover effect */
.setting-item:hover {
    background-color: rgba(var(--p-white-rgb), 0.03);
    margin-left: -1rem;
    margin-right: -1rem;
    padding-left: 1rem;
    padding-right: 1rem;
    border-radius: 0.5rem;
}

/* ============ Optimization Weights panel ============ */
/* Theme shim: --p-light is actually #2a2a2a (dark) and --p-white is var(--p-light) in this app,
   so semantic "light text" tokens must be built from literal rgb white. */
.optim-panel {
    --op-panel-1: color-mix(in srgb, var(--p-light) 92%, var(--p-white) 8%);
    --op-panel-2: var(--p-light);
    --op-border: rgba(var(--p-white-rgb), 0.1);
    --op-border-strong: rgba(var(--p-white-rgb), 0.2);
    --op-text: var(--p-white);
    --op-text-color-secondary: rgba(var(--p-white-rgb), 0.7);

    display: flex;
    flex-direction: column;
    background: linear-gradient(180deg, var(--op-panel-1) 0%, var(--op-panel-2) 100%);
    border: 1px solid var(--op-border);
    border-left: 3px solid rgba(var(--p-primary-rgb), 0.8);
    border-radius: 14px;
    box-shadow:
        0 6px 20px rgba(var(--p-black-rgb), 0.5),
        inset 0 1px 0 rgba(var(--p-white-rgb), 0.06);
    overflow: hidden;
}

.optim-header {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    padding: 0.75rem 1rem;
    background: rgba(var(--p-white-rgb), 0.04);
    border-bottom: 1px solid var(--op-border);
    color: var(--p-primary);
    font-weight: 600;
    font-size: 0.95rem;
    letter-spacing: 0.01em;
}

.optim-header i {
    font-size: 1rem;
    filter: drop-shadow(0 0 4px rgba(var(--p-primary-rgb), 0.45));
}

.optim-body {
    padding: 0.35rem 0.95rem 0.5rem 0.95rem;
    flex: 1;
}

.optim-item {
    display: flex;
    flex-direction: column;
    padding: 0.75rem 0;
    border-bottom: 1px solid var(--op-border);
}

.optim-item.optim-item-last {
    border-bottom: 0;
}

.optim-item-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 0.55rem;
    gap: 0.5rem;
}

.optim-item-title {
    color: var(--op-text);
    font-size: 0.88rem;
    font-weight: 600;
    line-height: 1.2;
}

.optim-item-sub {
    color: var(--op-text-color-secondary);
    font-size: 0.7rem;
    line-height: 1.1;
}

.optim-item-badge {
    display: inline-flex;
    align-items: center;
    padding: 0.2rem 0.55rem;
    border-radius: 999px;
    font-size: 0.72rem;
    font-weight: 700;
    background: rgba(var(--p-primary-rgb), 0.22);
    color: var(--p-primary);
    border: 1px solid rgba(var(--p-primary-rgb), 0.5);
}

.optim-footer {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    padding: 0.85rem 0.95rem 0.95rem 0.95rem;
    border-top: 1px solid var(--op-border);
    background: rgba(var(--p-white-rgb), 0.03);
}

.optim-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    width: 100%;
    padding: 0.5rem 0.85rem;
    border-radius: 10px;
    font-size: 0.8rem;
    font-weight: 600;
    letter-spacing: 0.01em;
    cursor: pointer;
    border: 1px solid transparent;
    transition: filter 0.15s, box-shadow 0.2s, transform 0.1s, background 0.15s, color 0.15s;
    white-space: normal;
    line-height: 1.2;
}

.optim-btn:hover:not(:disabled) {
    filter: brightness(1.15);
    transform: translateY(-1px);
}

.optim-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
}

.optim-btn-primary {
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
    text-shadow: 0 1px 1px rgba(var(--p-black-rgb), 0.25);
}

.optim-btn-success {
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
    text-shadow: 0 1px 1px rgba(var(--p-black-rgb), 0.25);
}

.optim-btn-outline-danger {
    background: rgb(var(--p-danger-rgb) / 0.15);
    border: 1px solid rgb(var(--p-danger-rgb) / 0.55);
    color: var(--p-danger);
}

.optim-btn-outline-danger:hover:not(:disabled) {
    background: rgb(var(--p-danger-rgb) / 0.25);
    border-color: rgb(var(--p-danger-rgb) / 0.75);
}

/* ABT #260: note shown when failed-validity-filter designs are excluded from the pick list */
.dropped-invalid-note {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    padding: 0.6rem 0.9rem;
    border-radius: 10px;
    font-size: 0.85rem;
    color: var(--p-warning);
    background: rgba(var(--p-warning-rgb), 0.12);
    border: 1px solid rgba(var(--p-warning-rgb), 0.45);
}

.adviser-error-note {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    padding: 0.6rem 0.9rem;
    border-radius: 10px;
    font-size: 0.9rem;
    color: var(--p-danger);
    background: rgba(var(--p-danger-rgb), 0.12);
    border: 1px solid rgba(var(--p-danger-rgb), 0.45);
}

/* Transitions */
.card-fade-enter-active {
    transition: all 0.4s ease-out;
}

.card-fade-leave-active {
    transition: all 0.3s ease-in;
}

.card-fade-enter-from {
    opacity: 0;
    transform: translateY(20px) scale(0.95);
}

.card-fade-leave-to {
    opacity: 0;
    transform: scale(0.95);
}
</style>

<style src="@vueform/slider/themes/default.css"></style>