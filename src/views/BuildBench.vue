<script setup>
import { useMasStore } from '/MagneticBuilder/src/stores/mas'
import Header from '../components/Header.vue'
import Footer from '../components/Footer.vue'
import MagneticBuilder from '/MagneticBuilder/src/components/MagneticBuilder.vue'
</script>

<script>
/**
 * The Build stage of the design-flow redesign, on the design open in this browser (the same MAS the
 * classic builder edits, so the two can be switched at any time). Reached only through the footer's
 * easter egg (router guard on /build).
 *
 * The other four stages are not built yet: their steps open today's screens of the magnetic tool.
 */
const STAGES = [
    { key: 'specify', label: 'Specify', subsection: 'designRequirements', title: 'Design requirements and operating points, in the classic tool' },
    { key: 'explore', label: 'Explore', subsection: 'magneticAdviser', title: 'The magnetic adviser, in the classic tool' },
    { key: 'build', label: 'Build', subsection: null, title: 'This bench' },
    { key: 'verify', label: 'Verify', subsection: 'magneticSummary', title: 'The summary, in the classic tool' },
    { key: 'release', label: 'Release', subsection: 'magneticSummary', title: 'Exports are in the summary of the classic tool' },
];

export default {
    data() {
        return {
            masStore: useMasStore(),
            STAGES,
        };
    },
    computed: {
        designOpen() {
            return this.$stateStore.isAnyDesignLoaded() && this.masStore.mas?.magnetic != null;
        },
        designName() {
            return this.masStore.mas?.magnetic?.manufacturerInfo?.reference ?? 'Design in this browser';
        },
    },
    methods: {
        async openStage(stage) {
            if (stage.subsection == null) return;
            this.$stateStore.selectWorkflow('design');
            this.$stateStore.selectTool('magneticBuilder');
            this.$stateStore.setCurrentToolSubsection(stage.subsection);
            await this.$router.push(`${import.meta.env.BASE_URL}magnetic_tool`);
        },
    },
}
</script>

<template>
    <div class="bench-page">
        <Header />
        <nav class="bench-stages" aria-label="Design stages" data-cy="BuildBench-stages">
            <template v-for="(stage, index) in STAGES" :key="stage.key">
                <button
                    type="button"
                    class="bench-stage"
                    :class="{ 'bench-stage-on': stage.key === 'build' }"
                    :aria-current="stage.key === 'build' ? 'step' : null"
                    :title="stage.title"
                    :data-cy="'BuildBench-stage-' + stage.key"
                    @click="openStage(stage)"
                >
                    <span class="bench-stage-n">{{ index + 1 }}</span>{{ stage.label }}
                </button>
            </template>
            <span class="bench-design" data-cy="BuildBench-design-name">{{ designOpen ? designName : '' }}</span>
        </nav>

        <main class="bench-main">
            <MagneticBuilder
                v-if="designOpen"
                layout="bench"
                :masStore="masStore"
                :operatingPointIndex="$stateStore.currentOperatingPoint"
                dataTestLabel="BuildBench-MagneticBuilder"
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
                    <router-link class="bench-empty-btn bench-empty-btn-main" to="/wizards_landing" data-cy="BuildBench-start-converter">Start from a converter</router-link>
                    <button type="button" class="bench-empty-btn" data-cy="BuildBench-start-requirements" @click="openStage(STAGES[0])">Start from requirements</button>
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

.bench-stages {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.35rem 1rem;
    background: var(--p-dark);
    border-bottom: 1px solid var(--p-gray-800);
}
.bench-stage {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    font: inherit;
    font-size: 1rem;
    font-weight: 650;
    color: var(--p-gray-500);
    background: var(--p-light);
    border: 0;
    padding: 0.25rem 1.2rem 0.25rem 0.9rem;
    cursor: pointer;
    clip-path: polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%, 10px 50%);
}
.bench-stage:first-of-type {
    clip-path: polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%);
}
.bench-stage:hover {
    color: var(--p-white);
}
.bench-stage-on {
    background: var(--p-primary);
    color: var(--p-dark);
    cursor: default;
}
.bench-stage-on:hover {
    color: var(--p-dark);
}
.bench-stage-n {
    display: inline-grid;
    place-items: center;
    width: 1.1rem;
    height: 1.1rem;
    border-radius: 50%;
    font-size: 0.7rem;
    border: 1.5px solid currentColor;
}
.bench-design {
    margin-left: auto;
    color: var(--p-gray-500);
    font-size: 0.85rem;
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
    max-width: 34rem;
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
</style>
