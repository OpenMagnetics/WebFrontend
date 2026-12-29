<script setup>
import Header from '../components/Header.vue'
import Footer from '../components/Footer.vue'
import DesignFlowStages from '../components/DesignFlowStages.vue'
import MagneticAdviser from '../components/Toolbox/MagneticAdviser.vue'
import CoreCrossReferencer from '../components/Toolbox/CoreCrossReferencer.vue'
</script>

<script>
import { designNameOf } from '../assets/js/designName.js'
import { useMasStore } from '/MagneticBuilder/src/stores/mas'
import { useAdviseCacheStore } from '../stores/adviseCache'
import { magneticAdviseKey } from '../services/adviseKey.js'
import { useCrossReferencerStore } from '../stores/crossReferencer'
import { deepCopy, formatInductance, formatMagneticFluxDensity, formatPower, formatTemperature } from 'WebSharedComponents/assets/js/utils.js'
import { resultCells, ResultQuantity } from '/MagneticBuilder/src/components/MagneticBuilder/layouts/resultsStrip.js'
import { coreSummary, windingsSummary } from '/MagneticBuilder/src/components/MagneticBuilder/layouts/benchStructure.js'

/**
 * The Explore stage of the design flow (design-flow plan 1, P12): candidate magnetics for the specification,
 * two of them side by side, and cores like the design's own. The candidates are today's magnetic adviser, the
 * equivalents today's core cross-referencer; Compare reads the numbers each candidate was simulated with, the
 * same cells the bench's results strip shows. Explore is optional: Specify can go straight to Build.
 */
export const ExploreView = Object.freeze({
    Candidates: 'candidates',
    Compare: 'compare',
    Like: 'like',
});

const VIEWS = Object.freeze([
    { key: ExploreView.Candidates, label: 'Candidates' },
    { key: ExploreView.Compare, label: 'Compare' },
    { key: ExploreView.Like, label: 'Like this part' },
]);

function formatQuantity(value, quantity) {
    if (value == null) return '–';
    if (quantity === ResultQuantity.PowerDensity) return `${Number(value.toPrecision(3))} W/cm³`;
    const shown = { [ResultQuantity.Inductance]: formatInductance, [ResultQuantity.FluxDensity]: formatMagneticFluxDensity, [ResultQuantity.Power]: formatPower, [ResultQuantity.Temperature]: formatTemperature }[quantity](value);
    return `${shown.label} ${shown.unit}`;
}

export default {
    data() {
        return {
            masStore: useMasStore(),
            adviseCacheStore: useAdviseCacheStore(),
            crossReferencerStore: useCrossReferencerStore(),
            VIEWS,
            ExploreView,
            compared: [0, 1],
            referenceError: null,
        };
    },
    computed: {
        view() {
            const asked = this.$route.query.view ?? ExploreView.Candidates;
            if (!Object.values(ExploreView).includes(asked)) throw new Error(`Unknown Explore view '${asked}'`);
            return asked;
        },
        designOpen() {
            return this.$stateStore.isAnyDesignLoaded() && this.masStore.mas?.inputs != null;
        },
        designName() {
            return this.designOpen ? designNameOf(this.masStore.mas) : '';
        },
        subsection() {
            return this.$stateStore.getCurrentToolState()?.subsection ?? null;
        },
        candidates() {
            return (this.adviseCacheStore.currentMasAdvises ?? []).map((advise, index) => ({
                index,
                mas: advise.mas,
                core: coreSummary(advise.mas, true).lines[0],
                windings: windingsSummary(advise.mas).lines.join('; '),
            }));
        },
        /** Whether the candidates are for these inputs and preferences: only then can one be opened (ABT #3860). */
        candidatesCurrent() {
            return this.designOpen && this.adviseCacheStore.masAdvisesAnswer(magneticAdviseKey(this.masStore.mas.inputs, this.$settingsStore));
        },
        /** The two compared candidates, each with the strip's cells (the numbers it was simulated with). */
        comparison() {
            return this.compared
                .map((index) => this.candidates[index])
                .filter((candidate) => candidate != null)
                .map((candidate) => ({
                    ...candidate,
                    cells: resultCells(candidate.mas, 0, [], null, 'current').filter((cell) => cell.key !== 'lossDensity'),
                }));
        },
        /** Row per cell, a value per candidate, and the difference of the second from the first. */
        comparisonRows() {
            if (this.comparison.length < 2) return [];
            const [a, b] = this.comparison;
            return a.cells.map((cell, i) => {
                const other = b.cells[i];
                if (other == null || other.key !== cell.key) throw new Error('The compared candidates do not have the same results');
                const difference = cell.value != null && other.value != null ? other.value - cell.value : null;
                return {
                    key: cell.key,
                    title: cell.title,
                    a: formatQuantity(cell.value, cell.quantity),
                    b: formatQuantity(other.value, other.quantity),
                    difference: difference == null ? '–' : `${difference > 0 ? '+' : ''}${formatQuantity(difference, cell.quantity)}`,
                };
            });
        },
    },
    watch: {
        // The adviser's "load and go to the builder" switches the tool to its builder step; in the flow that is the bench.
        subsection(now, before) {
            if (now === 'magneticBuilder' && before === 'magneticAdviser') this.$router.push({ name: 'BuildBench' });
        },
        view: {
            immediate: true,
            handler(view) {
                if (view === ExploreView.Like) this.referenceTheDesign();
            },
        },
    },
    created() {
        this.$stateStore.selectWorkflow('design');
        this.$stateStore.selectTool('magneticBuilder');
        this.$stateStore.setCurrentToolSubsection('magneticAdviser');
    },
    methods: {
        async chooseView(key) {
            await this.$router.replace({ query: { ...this.$route.query, view: key } });
        },
        /** "Like this part": the cross-referencer starts from the design's own core. */
        referenceTheDesign() {
            this.referenceError = null;
            const core = this.masStore.mas?.magnetic?.core?.functionalDescription;
            const shape = core?.shape;
            if (shape == null || (typeof shape === 'object' && shape.name == null)) {
                this.referenceError = 'The design has no core yet: choose one in Build, or pick a candidate, then look for cores like it.';
                return;
            }
            const material = typeof core.material === 'string' ? core.material : Array.isArray(core.material) ? core.material[0]?.name : core.material?.name;
            if (material == null) {
                this.referenceError = 'The design\'s core has no material: choose one in Build first.';
                return;
            }
            const turns = this.masStore.mas.magnetic.coil?.functionalDescription?.[0]?.numberTurns;
            const ambient = this.masStore.mas.inputs?.operatingPoints?.[0]?.conditions?.ambientTemperature;
            if (turns == null || ambient == null) {
                this.referenceError = 'The design needs its turns and an operating point with its ambient temperature to compare cores.';
                return;
            }
            const reference = this.crossReferencerStore.coreReferenceInputs;
            reference.core.functionalDescription = {
                type: core.type,
                material,
                shape: typeof shape === 'string' ? shape : shape.name,
                gapping: deepCopy(core.gapping ?? []),
                numberStacks: core.numberStacks ?? 1,
            };
            reference.numberTurns = turns;
            reference.temperature = ambient;
        },
        openInBuild(candidate) {
            this.masStore.setMas(deepCopy(candidate.mas));
            this.adviseCacheStore.masAdvisesKeys.push(magneticAdviseKey(this.masStore.mas.inputs, this.$settingsStore));
            this.$router.push({ name: 'BuildBench' });
        },
    },
}
</script>

<template>
    <div class="flow-page">
        <Header />
        <DesignFlowStages current="explore" :designName="designName" />
        <nav class="explore-tabs" aria-label="Explore views" data-cy="Explore-views">
            <button
                v-for="item in VIEWS"
                :key="item.key"
                type="button"
                class="explore-tab"
                :class="{ 'explore-tab-on': view === item.key }"
                :aria-current="view === item.key ? 'page' : null"
                :data-cy="'Explore-view-' + item.key"
                @click="chooseView(item.key)"
            >{{ item.label }}</button>
            <span class="explore-hint">Explore is optional: Specify can go straight to Build.</span>
        </nav>

        <main class="explore-main" :data-cy="'Explore-main-' + view">
            <p v-if="!designOpen" class="explore-note" data-cy="Explore-no-design">
                No design is open: start one in Specify, then look at candidates here.
            </p>
            <template v-else>
                <MagneticAdviser v-if="view === ExploreView.Candidates" dataTestLabel="MagneticBuilder-MagneticAdviser" asStage />

                <section v-else-if="view === ExploreView.Compare" class="explore-compare" data-cy="Explore-compare">
                    <p v-if="candidates.length < 2" class="explore-note" data-cy="Explore-compare-empty">
                        Compare needs two candidates: run the adviser under Candidates first.
                    </p>
                    <template v-else>
                        <div class="explore-pickers">
                            <label v-for="(chosen, slot) in compared" :key="slot" class="explore-picker">
                                <span>Candidate {{ slot + 1 }}</span>
                                <select v-model.number="compared[slot]" :data-cy="'Explore-compare-pick-' + slot">
                                    <option v-for="candidate in candidates" :key="candidate.index" :value="candidate.index">{{ candidate.index + 1 }}: {{ candidate.core }}</option>
                                </select>
                            </label>
                        </div>
                        <p v-if="!candidatesCurrent" class="explore-note" role="status" data-cy="Explore-compare-outdated">These are for the inputs or preferences before: find candidates again to open one.</p>
                        <table class="explore-table" data-cy="Explore-compare-table">
                            <thead>
                                <tr>
                                    <th></th>
                                    <th v-for="candidate in comparison" :key="candidate.index">{{ candidate.core }}<small>{{ candidate.windings }}</small></th>
                                    <th>Second minus first</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="row in comparisonRows" :key="row.key" :data-cy="'Explore-compare-row-' + row.key">
                                    <th>{{ row.title }}</th>
                                    <td>{{ row.a }}</td>
                                    <td>{{ row.b }}</td>
                                    <td class="explore-diff">{{ row.difference }}</td>
                                </tr>
                                <tr>
                                    <th></th>
                                    <td v-for="candidate in comparison" :key="candidate.index">
                                        <button type="button" class="explore-btn" :disabled="!candidatesCurrent" :data-cy="'Explore-compare-open-' + candidate.index" @click="openInBuild(candidate)">Open in Build</button>
                                    </td>
                                    <td></td>
                                </tr>
                            </tbody>
                        </table>
                        <p class="explore-note">Each candidate's numbers are the ones the adviser simulated it with, at its first operating point.</p>
                    </template>
                </section>

                <section v-else class="explore-like" data-cy="Explore-like">
                    <p v-if="referenceError" class="explore-note explore-error" data-cy="Explore-like-error">{{ referenceError }}</p>
                    <CoreCrossReferencer v-else dataTestLabel="Explore-CoreCrossReferencer" />
                </section>
            </template>
        </main>
        <Footer />
    </div>
</template>

<style scoped>
.flow-page {
    display: flex;
    flex-direction: column;
    min-height: 100vh;
    padding-top: var(--om-header-height, 60px);
    background: var(--p-dark);
    color: var(--p-white);
}
.explore-tabs {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.3rem 1rem;
    border-bottom: 1px solid var(--p-gray-800);
}
.explore-tab {
    font: inherit;
    font-size: 0.9rem;
    font-weight: 600;
    color: var(--p-gray-500);
    background: transparent;
    border: 0;
    border-bottom: 2px solid transparent;
    padding: 0.25rem 0.75rem;
    cursor: pointer;
}
.explore-tab-on {
    color: var(--p-white);
    border-bottom-color: var(--p-primary);
}
.explore-hint {
    margin-left: auto;
    font-size: 0.8rem;
    color: var(--p-gray-500);
}
.explore-main {
    flex: 1;
    padding: 0.5rem 1rem 1.5rem;
}
.explore-note {
    color: var(--p-gray-500);
    font-size: 0.9rem;
}
.explore-error {
    color: var(--p-warning);
}
.explore-pickers {
    display: flex;
    gap: 1.5rem;
    margin: 0.5rem 0 0.75rem;
}
.explore-picker {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    font-size: 0.85rem;
    color: var(--p-gray-500);
}
.explore-picker select {
    background: var(--p-light);
    color: var(--p-white);
    border: 1px solid var(--p-gray-700);
    border-radius: 5px;
    padding: 0.25rem 0.5rem;
}
.explore-table {
    border-collapse: collapse;
    min-width: 40rem;
}
.explore-table th,
.explore-table td {
    padding: 0.35rem 0.75rem;
    border-bottom: 1px solid var(--p-gray-800);
    text-align: left;
}
.explore-table thead th {
    font-weight: 650;
    vertical-align: bottom;
}
.explore-table thead small {
    display: block;
    font-weight: 400;
    color: var(--p-gray-500);
}
.explore-table tbody th {
    font-weight: 400;
    color: var(--p-gray-500);
}
.explore-diff {
    color: var(--p-gray-500);
}
.explore-btn {
    font: inherit;
    font-size: 0.85rem;
    color: var(--p-white);
    background: transparent;
    border: 1px solid var(--p-gray-700);
    border-radius: 5px;
    padding: 0.2rem 0.6rem;
    cursor: pointer;
}
</style>
