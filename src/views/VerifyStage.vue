<script setup>
import Header from '../components/Header.vue'
import Footer from '../components/Footer.vue'
import DesignFlowStages from '../components/DesignFlowStages.vue'
import ResultsStrip from '/MagneticBuilder/src/components/MagneticBuilder/layouts/ResultsStrip.vue'
import SpecSheet from '/MagneticBuilder/src/components/MagneticBuilder/layouts/SpecSheet.vue'
import CoilInfo from '/MagneticBuilder/src/components/MagneticBuilder/Coil/CoilInfo.vue'
import ManufacturabilityReport from '../components/ManufacturabilityReport.vue'
</script>

<script>
import { designNameOf } from '../assets/js/designName.js'
import { useMasStore } from '/MagneticBuilder/src/stores/mas'
import { useTaskQueueStore } from '/MagneticBuilder/src/stores/taskQueue'
import { Verdict, failsSentence } from '/MagneticBuilder/src/components/MagneticBuilder/layouts/specSheet.js'
import { Destination } from '../assets/js/manufacturability.js'

/**
 * The Verify stage of the design flow (design-flow plan 1, P13): the design checked whole. The results strip on top,
 * then the spec sheet open in full: every requirement judged by MKF's check_requirement and every finding of MKF's
 * analyze_results with its message, each with a "Go to" that opens its part on the bench. The simulation is the
 * builder's own (Coil Info, kept out of sight here as on the bench), so Verify shows the design as it is now. Under
 * the sheet, MKF's manufacturability report (rules R1..R22).
 */
export default {
    data() {
        return {
            masStore: useMasStore(),
            taskQueueStore: useTaskQueueStore(),
            // Verify shows the whole sheet; it folds like the bench's when asked.
            sheetFolded: false,
            sheetRows: [],
        };
    },
    computed: {
        designOpen() {
            return this.$stateStore.isAnyDesignLoaded() && this.masStore.mas?.magnetic != null;
        },
        wound() {
            return this.masStore.mas?.magnetic?.coil?.turnsDescription != null;
        },
        designName() {
            return this.designOpen ? designNameOf(this.masStore.mas) : '';
        },
        /** The stage's one line and its button (ABT #3920): the first failing part, or Release. */
        nextStep() {
            const fail = this.sheetRows.find((row) => row.verdict === Verdict.Fail);
            if (fail != null) {
                return { text: failsSentence(this.sheetRows), button: fail.part == null ? null : `Go to ${fail.part}`, run: () => this.goTo(fail.part, fail.view) };
            }
            const looks = this.sheetRows.filter((row) => row.verdict === Verdict.Model).length;
            return {
                text: looks === 0 ? 'Nothing fails' : `Nothing fails; ${looks} ${looks === 1 ? 'needs' : 'need'} a look`,
                button: 'Next: Release',
                run: () => this.$router.push({ name: 'ReleaseStage' }),
            };
        },
        operatingPointIndex() {
            return this.$stateStore.currentOperatingPoint ?? 0;
        },
    },
    methods: {
        async goTo(part, view) {
            this.taskQueueStore.benchPartRequested(part, view);
            await this.$router.push({ name: 'BuildBench' });
        },
        // A button of the manufacturing report: the part on the bench, the requirements, the insulation coordinator or the pins.
        async goToRulePlace({ destination, part }) {
            if (destination === Destination.Bench) await this.goTo(part, null);
            else if (destination === Destination.Requirements) await this.$router.push({ name: 'SpecifyStage', query: { view: 'requirements' } });
            else if (destination === Destination.InsulationCoordinator) await this.$router.push({ name: 'InsulationAdviser' });
            else if (destination === Destination.Pins) await this.$router.push({ name: 'BobbinPins' });
            else throw new Error(`Verify: unknown destination '${destination}'`);
        },
    },
}
</script>

<template>
    <div class="flow-page">
        <Header />
        <DesignFlowStages current="verify" :designName="designName" />
        <main class="verify" data-cy="Verify">
            <div v-if="!designOpen || !wound" class="verify-empty" data-cy="Verify-not-ready">
                <p>{{ designOpen ? 'The design is not wound yet: finish its core, windings and arrangement on the bench, then verify it.' : 'No design is open: start one in Specify.' }}</p>
                <button v-if="designOpen" type="button" class="verify-btn verify-btn-main" @click="$router.push({ name: 'BuildBench' })">Open the bench</button>
            </div>
            <template v-else>
                <ResultsStrip :masStore="masStore" :operatingPointIndex="operatingPointIndex" dataTestLabel="Verify" />
                <div v-if="sheetRows.length > 0" class="verify-next" data-cy="Verify-Next">
                    <span>{{ nextStep.text }}</span>
                    <button v-if="nextStep.button != null" type="button" class="verify-btn verify-btn-main" data-cy="Verify-Next-button" @click="nextStep.run()">{{ nextStep.button }}</button>
                </div>
                <SpecSheet
                    @rows="sheetRows = $event"
                    class="verify-sheet"
                    v-model:folded="sheetFolded"
                    :masStore="masStore"
                    :operatingPointIndex="operatingPointIndex"
                    dataTestLabel="Verify"
                    @goTo="goTo"
                />
                <ManufacturabilityReport :mas="masStore.mas" dataTestLabel="Verify-Manufacturability" @goTo="goToRulePlace" />
                <!-- The builder's simulation of this design, as on the bench; its panel is not shown here. -->
                <div v-show="false">
                    <CoilInfo
                        dataTestLabel="Verify-CoilInfo"
                        :advancedMode="false"
                        :masStore="masStore"
                        :operatingPointIndex="operatingPointIndex"
                        :enableAutoSimulation="true"
                        :fillingFactors="null"
                    />
                </div>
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
.verify {
    flex: 1;
    display: flex;
    flex-direction: column;
    max-width: 70rem;
    width: 100%;
    margin: 0 auto;
    padding: 0.75rem 1rem 1.5rem;
    gap: 0.75rem;
}
.verify-next {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 0.6rem;
    font-size: 0.9rem;
}
.verify-sheet {
    border: 1px solid var(--p-gray-800);
}
.verify-empty {
    padding: 1.5rem 0;
    color: var(--p-gray-500);
}
.verify-btn {
    font: inherit;
    font-size: 0.85rem;
    border-radius: 5px;
    padding: 0.25rem 0.75rem;
    cursor: pointer;
}
.verify-btn-main {
    background: var(--p-primary);
    border: 1px solid var(--p-primary);
    color: var(--p-dark);
    font-weight: 650;
}
</style>
