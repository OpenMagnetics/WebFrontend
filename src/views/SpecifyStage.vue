<script setup>
import Header from '../components/Header.vue'
import Footer from '../components/Footer.vue'
import DesignFlowStages from '../components/DesignFlowStages.vue'
import WizardHost from '../components/Wizards/WizardHost.vue'
import DesignRequirements from '../components/Toolbox/DesignRequirements.vue'
import OperatingPoints from '../components/Toolbox/OperatingPoints.vue'
</script>

<script>
import { designNameOf } from '../assets/js/designName.js'
import { useMasStore } from '/MagneticBuilder/src/stores/mas'
import { useTaskQueueStore } from '../stores/taskQueue'
import { WIZARD_GROUPS } from '../components/Wizards/wizardCatalog'
import { loadMasFile } from '../services/loadMasFile'
import { useLocalDesignsStore } from '../stores/localDesigns'
import { startFromRequirements } from '../assets/js/designStarts.js'

/**
 * The Specify stage of the design flow (design-flow plan 1, P11): what the magnetic must do, entered one of three
 * ways (from a converter, from requirements and operating points, from a part or a file). The converter wizards,
 * the requirement and operating-point editors and the file loader are today's; this page puts them in one place
 * of the flow. Explore can be skipped: the page offers both Explore and Build as the next step.
 */
export const SpecifyWay = Object.freeze({
    Converter: 'converter',
    Requirements: 'requirements',
    File: 'file',
});

const WAYS = Object.freeze([
    { key: SpecifyWay.Converter, label: 'From a converter', hint: 'Pick the converter; its operating points are computed for you.' },
    { key: SpecifyWay.Requirements, label: 'From requirements', hint: 'Inductance, turns ratios and limits, and the waveforms by shape, points, harmonics or a file.' },
    { key: SpecifyWay.File, label: 'From a part or file', hint: 'Open a MAS file of a design or a part.' },
]);

export default {
    data() {
        return {
            masStore: useMasStore(),
            taskQueueStore: useTaskQueueStore(),
            WAYS,
            SpecifyWay,
            WIZARD_GROUPS,
            choosingConverter: false,
            pickedHere: false,
            loadingFile: null,
            fileError: null,
        };
    },
    computed: {
        way() {
            const asked = this.$route.query.view;
            if (asked != null) {
                if (!Object.values(SpecifyWay).includes(asked)) throw new Error(`Unknown way into Specify '${asked}'`);
                return asked;
            }
            return this.designOpen ? SpecifyWay.Requirements : SpecifyWay.Converter;
        },
        designOpen() {
            return this.$stateStore.isAnyDesignLoaded() && this.masStore.mas?.inputs != null;
        },
        designName() {
            return this.designOpen ? designNameOf(this.masStore.mas) : '';
        },
        wizard() {
            return this.$stateStore.getCurrentWizard() ?? null;
        },
        // The state store always names a wizard (Flyback by default), so it says nothing on its own: the
        // wizard opens once it is picked here, or when the open design came from a converter.
        showWizardList() {
            if (this.choosingConverter) return true;
            return !(this.pickedHere || (this.designOpen && this.fromConverter));
        },
        fromConverter() {
            return this.masStore.mas?.inputs?.designRequirements?.topology != null;
        },
    },
    created() {
        // A converter chosen before arriving (the home's examples, New > From a converter > a topology).
        if (this.$route.query.wizard != null) {
            if (!(this.$route.query.wizard in this.$stateStore.Wizards)) throw new Error(`Unknown converter wizard '${this.$route.query.wizard}'`);
            this.pickedHere = true;
        }
    },
    methods: {
        async newFromRequirements() {
            await startFromRequirements({
                router: this.$router, stateStore: this.$stateStore, userStore: this.$userStore,
                masStore: this.masStore, taskQueueStore: this.taskQueueStore, localDesigns: useLocalDesignsStore(),
            }, 'Power');
        },
        async chooseWay(key) {
            await this.$router.replace({ query: { ...this.$route.query, view: key } });
        },
        chooseConverter(item) {
            if (!(item.store in this.$stateStore.Wizards)) throw new Error(`Unknown converter wizard '${item.store}'`);
            useLocalDesignsStore().startNew();
            this.$stateStore.resetMagneticTool();
            this.$stateStore.selectWorkflow('design');
            this.$stateStore.selectWizard(this.$stateStore.Wizards[item.store]);
            this.choosingConverter = false;
            this.pickedHere = true;
        },
        async openFile(event) {
            const input = event.target;
            const file = input.files.item(0);
            if (file == null) return;
            this.loadingFile = file.name;
            this.fileError = null;
            try {
                await loadMasFile(file, {
                    masStore: this.masStore,
                    stateStore: this.$stateStore,
                    userStore: this.$userStore,
                    taskQueueStore: this.taskQueueStore,
                    router: this.$router,
                    // The loaded design is a new one in Continue; the one open before stays kept.
                    beforeReplace: () => useLocalDesignsStore().startNew(),
                });
            } catch (error) {
                this.fileError = `Could not open this file: ${error?.message ?? String(error)}`;
            } finally {
                this.loadingFile = null;
                input.value = '';
            }
        },
        async goExplore() {
            await this.$router.push({ name: 'ExploreStage' });
        },
        async goBuild() {
            await this.$router.push(`${import.meta.env.BASE_URL}build`);
        },
    },
}
</script>

<template>
    <div class="flow-page">
        <Header />
        <DesignFlowStages current="specify" :designName="designName" />

        <div class="spec">
            <!-- The three ways in. -->
            <nav class="spec-ways" aria-label="Ways to specify the magnetic" data-cy="Specify-ways">
                <button
                    v-for="item in WAYS"
                    :key="item.key"
                    type="button"
                    class="spec-way"
                    :class="{ 'spec-way-on': way === item.key }"
                    :aria-current="way === item.key ? 'page' : null"
                    :data-cy="'Specify-way-' + item.key"
                    @click="chooseWay(item.key)"
                >
                    <span class="spec-way-label">{{ item.label }}</span>
                    <span class="spec-way-hint">{{ item.hint }}</span>
                </button>
            </nav>

            <main class="spec-main" :data-cy="'Specify-' + way">
                <!-- From a converter: its wizard, or the list to pick one. -->
                <template v-if="way === SpecifyWay.Converter">
                    <div v-if="showWizardList" class="spec-converters" data-cy="Specify-converter-list">
                        <section v-for="group in WIZARD_GROUPS" :key="group.label" class="spec-group">
                            <h2 class="spec-group-title">{{ group.label }}</h2>
                            <p class="spec-group-hint">{{ group.description }}</p>
                            <div class="spec-group-items">
                                <button
                                    v-for="item in group.items"
                                    :key="item.store"
                                    type="button"
                                    class="spec-converter"
                                    :data-cy="'Specify-converter-' + item.store"
                                    @click="chooseConverter(item)"
                                >
                                    <span class="spec-converter-title">{{ item.title }}</span>
                                    <span class="spec-converter-hint">{{ item.magnetic }}</span>
                                </button>
                            </div>
                        </section>
                    </div>
                    <template v-else>
                        <div class="spec-bar">
                            <span class="spec-bar-title">Converter</span>
                            <button type="button" class="spec-btn" data-cy="Specify-change-converter" @click="choosingConverter = true">Choose another converter</button>
                        </div>
                        <WizardHost />
                    </template>
                </template>

                <!-- From requirements: today's requirement and operating-point editors. -->
                <template v-else-if="way === SpecifyWay.Requirements">
                    <template v-if="designOpen">
                        <DesignRequirements dataTestLabel="Specify-DesignRequirements" />
                        <OperatingPoints dataTestLabel="Specify-OperatingPoints" />
                    </template>
                    <div v-else class="spec-empty" data-cy="Specify-no-design">
                        <p>No design is open yet. Start a new one from its requirements, from a converter, or open a file of a design.</p>
                        <button type="button" class="spec-btn spec-btn-main" data-cy="Specify-start-requirements" @click="newFromRequirements">Start a new design from requirements</button>
                        <button type="button" class="spec-btn" @click="chooseWay(SpecifyWay.Converter)">Start from a converter</button>
                    </div>
                </template>

                <!-- From a part or a file. -->
                <div v-else class="spec-file" data-cy="Specify-file">
                    <p>Open a MAS file: a design saved from OpenMagnetics, or a part exported by another tool in the MAS format.</p>
                    <label class="spec-btn spec-btn-main">
                        <input type="file" accept=".json,application/json" hidden data-cy="Specify-file-input" @change="openFile" />
                        {{ loadingFile ? `Opening ${loadingFile}...` : 'Open a MAS file' }}
                    </label>
                    <p v-if="fileError" class="spec-error" role="alert" data-cy="Specify-file-error">{{ fileError }}</p>
                </div>

                <!-- What comes next: Explore, which can be skipped. -->
                <div v-if="designOpen && way !== SpecifyWay.File" class="spec-next" data-cy="Specify-next">
                    <span><i class="pi pi-arrow-right"></i>Next: look at candidate magnetics, or go straight to the bench</span>
                    <button type="button" class="spec-btn spec-btn-main" data-cy="Specify-next-explore" @click="goExplore">Explore candidates</button>
                    <button type="button" class="spec-btn" data-cy="Specify-next-build" @click="goBuild">Skip to Build</button>
                </div>
            </main>
        </div>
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
.spec {
    flex: 1;
    display: grid;
    grid-template-columns: 17rem minmax(0, 1fr);
    min-height: 0;
}
.spec-ways {
    display: flex;
    flex-direction: column;
    border-right: 1px solid var(--p-gray-800);
    padding: 0.5rem 0;
}
.spec-way {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    text-align: left;
    gap: 0.15rem;
    padding: 0.6rem 0.9rem;
    background: transparent;
    color: var(--p-white);
    border: 0;
    cursor: pointer;
}
.spec-way:hover {
    background: var(--p-light);
}
.spec-way-on {
    background: rgba(var(--p-primary-rgb), 0.2);
}
.spec-way-label {
    font-weight: 650;
}
.spec-way-hint {
    font-size: 0.8rem;
    color: var(--p-gray-500);
}
.spec-main {
    min-width: 0;
    padding: 0.75rem 1rem 1.5rem;
    /* Not a scroll box: the page scrolls, and the converter's button bar sticks to the window's foot. */
    overflow-x: clip;
}
.spec-group {
    margin-bottom: 1.2rem;
}
.spec-group-title {
    font-size: 1rem;
    font-weight: 700;
    margin: 0;
}
.spec-group-hint {
    font-size: 0.85rem;
    color: var(--p-gray-500);
    margin: 0.15rem 0 0.5rem;
}
.spec-group-items {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
}
.spec-converter {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    min-width: 12rem;
    padding: 0.45rem 0.75rem;
    background: var(--p-light);
    color: var(--p-white);
    border: 1px solid var(--p-gray-800);
    border-radius: 5px;
    cursor: pointer;
    text-align: left;
}
.spec-converter:hover {
    border-color: var(--p-primary);
}
.spec-converter-title {
    font-weight: 650;
}
.spec-converter-hint {
    font-size: 0.8rem;
    color: var(--p-gray-500);
}
.spec-bar,
.spec-next {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.4rem 0;
}
.spec-bar-title {
    font-weight: 700;
    flex: 1;
}
.spec-next {
    margin-top: 1rem;
    border-top: 1px solid var(--p-gray-800);
    padding-top: 0.75rem;
}
.spec-next span {
    flex: 1;
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
}
.spec-next .pi {
    color: var(--p-primary);
    font-size: 0.75rem;
}
.spec-btn {
    font: inherit;
    font-size: 0.85rem;
    color: var(--p-white);
    background: transparent;
    border: 1px solid var(--p-gray-700);
    border-radius: 5px;
    padding: 0.25rem 0.75rem;
    cursor: pointer;
    white-space: nowrap;
}
.spec-btn-main {
    background: var(--p-primary);
    border-color: var(--p-primary);
    color: var(--p-dark);
    font-weight: 650;
}
.spec-empty,
.spec-file {
    max-width: 40rem;
    padding: 1rem 0;
}
.spec-error {
    color: var(--p-danger);
}

/* A phone (ABT #3605): the three ways are tabs on top, and the page takes the width. */
@media (max-width: 767.98px) {
    .spec {
        display: flex;
        flex-direction: column;
    }
    .spec-ways {
        flex-direction: row;
        padding: 0;
        border-right: 0;
        border-bottom: 1px solid var(--p-gray-800);
    }
    .spec-way {
        flex: 1 1 0;
        align-items: center;
        text-align: center;
        padding: 0.65rem 0.25rem;
        border-left: 0;
        border-bottom: 2px solid transparent;
        font-size: 0.9rem;
    }
    .spec-way-on {
        border-bottom-color: var(--p-primary);
    }
    .spec-way-hint {
        display: none;
    }
    .spec-main {
        padding: 0.75rem 0.75rem 1.5rem;
        overflow: visible;
    }
    .spec-next {
        flex-wrap: wrap;
    }
    .spec-next span {
        flex: 1 0 100%;
    }
}
/* The converter form's title, plain: no banner and no icon tile here (ABT #3926). */
.spec-main :deep(.wizard-header) {
    background: none !important;
    border-bottom: 1px solid var(--p-gray-800) !important;
    box-shadow: none;
    border-radius: 0;
    padding-left: 0;
}
/* Requirements and operating points: plain panels and a plain list, no bars, gradients or joined dots (ABT #3926). */
.spec-main :deep(:is(.dr-list-panel, .dr-detail-panel, .op-panel, .op-detail-panel)) {
    background: none;
    border: 1px solid var(--p-gray-800);
    border-radius: 6px;
    box-shadow: none;
}
.spec-main :deep(.dr-bus::before),
.spec-main :deep(.dr-cell-required::before) {
    display: none;
}
.spec-main :deep(.op-detail-body .op-cell::before) {
    display: none;
}
.spec-main :deep(:is(.wo-card, .wso-body .wso-tile, .wco-card)) {
    background: none;
    border: 1px solid var(--p-gray-800);
    border-radius: 6px;
}
.spec-main :deep(.wco-swatch) {
    display: none;
}
.spec-main :deep(:is(.wo-body, .wso-body) .dim-ro-label) {
    overflow: visible;
    white-space: normal;
}
.spec-main :deep(.kh-tile) {
    background: none;
    border-top: 0;
    border-radius: 0;
    padding: 4px 8px 4px 0;
}
.spec-main :deep(.wizard-icon-container) {
    display: none;
}
</style>
