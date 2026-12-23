<script setup>
import { designNameOf } from '../assets/js/designName.js'
import { useMasStore } from '/MagneticBuilder/src/stores/mas'
import Header from '../components/Header.vue'
import Footer from '../components/Footer.vue'
import MagneticBuilder from '/MagneticBuilder/src/components/MagneticBuilder.vue'
import DesignFlowStages from '../components/DesignFlowStages.vue'
</script>

<script>
import { useTaskQueueStore } from '../stores/taskQueue'
import { useLocalDesignsStore } from '../stores/localDesigns'
import { startFromRequirements } from '../assets/js/designStarts.js'
import { PreviewFeature, isPreviewFeatureOn } from '../assets/js/previewFeatures.js'

/**
 * The Build stage of the design-flow redesign, on the design open in this browser (the same MAS the
 * classic builder edits, so the two can be switched at any time). Reached only through the footer's
 * easter egg (router guard on /build).
 *
 * The stage bar is the flow's (DesignFlowStages).
 */

export default {
    data() {
        return {
            masStore: useMasStore(),
        };
    },
    computed: {
        designOpen() {
            return this.$stateStore.isAnyDesignLoaded() && this.masStore.mas?.magnetic != null;
        },
        designName() {
            return designNameOf(this.masStore.mas);
        },
        // The pin screen is a preview, on only when switched on in Settings (Alf, 2026-12-19).
        pinsScreenOn() {
            return isPreviewFeatureOn(PreviewFeature.BobbinPins);
        },
    },
    methods: {
        // A new design from requirements, as the header's New does: Specify's requirements view only edits an open design.
        async newFromRequirements() {
            await startFromRequirements({
                router: this.$router, stateStore: this.$stateStore, userStore: this.$userStore,
                masStore: this.masStore, taskQueueStore: useTaskQueueStore(), localDesigns: useLocalDesignsStore(),
            }, 'Power');
        },
    },
}
</script>

<template>
    <div class="bench-page">
        <Header />
        <DesignFlowStages current="build" :designName="designOpen ? designName : ''" />

        <main class="bench-main">
            <MagneticBuilder
                v-if="designOpen"
                layout="bench"
                :masStore="masStore"
                :operatingPointIndex="$stateStore.currentOperatingPoint"
                dataTestLabel="BuildBench-MagneticBuilder"
                :enablePinsScreen="pinsScreenOn"
                @editPins="$router.push({ name: 'BobbinPins' })"
                :useVisualizers="true"
                :enableCoil="true"
                :readOnly="false"
                :enableGraphs="$settingsStore.magneticBuilderSettings.enableGraphs"
                :enableAdvisers="true"
                :enableSimulation="true"
            />
            <div v-else class="bench-empty" data-cy="BuildBench-no-design">
                <h1>No design is open</h1>
                <p>The bench works on the design open in this browser. Start one from a converter or from its requirements, then come back here.</p>
                <div class="bench-empty-actions">
                    <router-link class="bench-empty-btn bench-empty-btn-main" :to="{ name: 'SpecifyStage', query: { view: 'converter' } }" data-cy="BuildBench-start-converter">Start from a converter</router-link>
                    <button type="button" class="bench-empty-btn" data-cy="BuildBench-start-requirements" @click="newFromRequirements">Start from requirements</button>
                </div>
            </div>
        </main>
        <Footer />
    </div>
</template>

<style scoped>
.bench-page {
    display: flex;
    flex-direction: column;
    /* One screen: the header is fixed above the page, the bench takes what is left and scrolls inside. */
    height: 100vh;
    padding-top: var(--om-header-height, 60px);
    overflow: hidden;
    background: var(--p-dark);
    color: var(--p-white);
}


.bench-main {
    flex: 1;
    min-height: 0;
    display: flex;
}
/* The builder's own wrapper passes the height on to the bench. */
.bench-main > :deep(div) {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
}

.bench-empty {
    margin: 4rem auto;
    max-width: 36rem;
    padding: 0 1rem;
}
.bench-empty h1 {
    font-size: 1.4rem;
    font-weight: 700;
}
.bench-empty p {
    color: var(--p-gray-500);
    line-height: 1.5;
}
.bench-empty-actions {
    display: flex;
    gap: 0.5rem;
    margin-top: 1rem;
}
.bench-empty-btn {
    font: inherit;
    color: var(--p-white);
    background: transparent;
    border: 1px solid var(--p-gray-700);
    border-radius: 5px;
    padding: 0.35rem 0.9rem;
    text-decoration: none;
    cursor: pointer;
}
.bench-empty-btn-main {
    background: var(--p-primary);
    border-color: var(--p-primary);
    color: var(--p-dark);
    font-weight: 650;
}

/* A phone: the bench is one page that scrolls, not one screen (ABT #3605). */
@media (max-width: 767.98px) {
    .bench-page {
        height: auto;
        min-height: 100vh;
        overflow: visible;
    }
}
</style>
