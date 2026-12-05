<script>
import { useMasStore } from '/MagneticBuilder/src/stores/mas'
import { useTaskQueueStore } from '../stores/taskQueue'
import { useLocalDesignsStore } from '../stores/localDesigns'
import { loadMasIntoApp } from '../services/loadMasIntoApp'

/**
 * The design flow's New and Continue menus in the header (design-flow plan 1, P15). New starts a design one of the
 * ways Specify offers, or on an empty bench; the design open now stays kept and is the first line of Continue.
 * Continue lists the designs kept in this browser (src/stores/localDesigns.js), the last one first.
 */
const STAGE_ROUTES = Object.freeze({ Specify: { name: 'SpecifyStage', query: { view: 'requirements' } }, Explore: { name: 'ExploreStage' }, Verify: { name: 'VerifyStage' }, Release: { name: 'ReleaseStage' } });

function whenSaved(time) {
    const minutes = Math.round((Date.now() - time) / 60000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} h ago`;
    return new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export default {
    props: {
        dataTestLabel: { type: String, required: true },
    },
    data() {
        return {
            masStore: useMasStore(),
            taskQueueStore: useTaskQueueStore(),
            localDesigns: useLocalDesignsStore(),
            open: null,
            error: null,
        };
    },
    computed: {
        kept() {
            return this.localDesigns.designs.map((design) => ({ ...design, when: whenSaved(design.savedAt) }));
        },
    },
    methods: {
        toggle(menu) {
            this.open = this.open === menu ? null : menu;
        },
        /** A new, empty design of an application ('Power' or 'CommonModeChoke'), kept apart from the one open now. */
        newDesign(application) {
            this.localDesigns.startNew();
            this.masStore.resetMas('power');
            this.$stateStore.resetMagneticTool();
            this.$stateStore.selectWorkflow('design');
            this.$stateStore.selectTool('agnosticTool');
            this.$stateStore.selectApplication(this.$stateStore.SupportedApplications[application]);
            this.$stateStore.designLoaded();
        },
        async fromConverter() {
            this.open = null;
            this.localDesigns.startNew();
            this.$stateStore.resetMagneticTool();
            await this.$router.push({ name: 'SpecifyStage', query: { view: 'converter' } });
        },
        async fromRequirements(application) {
            this.open = null;
            this.newDesign(application);
            await this.$router.push({ name: 'SpecifyStage', query: { view: 'requirements' } });
        },
        async emptyBench() {
            this.open = null;
            this.newDesign('Power');
            await this.$router.push({ name: 'BuildBench' });
        },
        async fromFile() {
            this.open = null;
            await this.$router.push({ name: 'SpecifyStage', query: { view: 'file' } });
        },
        async continueWith(design) {
            this.open = null;
            this.error = null;
            try {
                const kept = this.localDesigns.open(design.id);
                await loadMasIntoApp(JSON.parse(JSON.stringify(kept.mas)), {
                    masStore: this.masStore,
                    stateStore: this.$stateStore,
                    userStore: this.$userStore,
                    taskQueueStore: this.taskQueueStore,
                    router: this.$router,
                    route: this.$router.currentRoute.value,
                });
                if (kept.stage in STAGE_ROUTES) await this.$router.push(STAGE_ROUTES[kept.stage]);
            } catch (error) {
                this.error = `Could not open "${design.name}": ${error?.message ?? String(error)}`;
            }
        },
    },
}
</script>

<template>
    <span class="fdm" :data-cy="dataTestLabel + '-DesignMenus'">
        <span class="fdm-menu">
            <button type="button" class="fdm-btn fdm-btn-main" :aria-expanded="open === 'new'" :data-cy="dataTestLabel + '-New'" @click="toggle('new')">
                <i class="pi pi-plus-circle"></i> New
            </button>
            <div v-if="open === 'new'" class="fdm-pop" :data-cy="dataTestLabel + '-New-menu'">
                <div class="fdm-pop-title">Start a new design</div>
                <button type="button" class="fdm-item" :data-cy="dataTestLabel + '-New-converter'" @click="fromConverter">
                    <b>From a converter</b><span>Choose the topology; the engine works out what the magnetic must do.</span>
                </button>
                <button type="button" class="fdm-item" :data-cy="dataTestLabel + '-New-requirements'" @click="fromRequirements('Power')">
                    <b>From requirements</b><span>Inductor or transformer: inductance, turns ratios, insulation and the waveforms.</span>
                </button>
                <button type="button" class="fdm-item" :data-cy="dataTestLabel + '-New-cmc'" @click="fromRequirements('CommonModeChoke')">
                    <b>Common-mode choke from requirements</b><span>Impedance against frequency, number of lines, rated current.</span>
                </button>
                <button type="button" class="fdm-item" :data-cy="dataTestLabel + '-New-empty'" @click="emptyBench">
                    <b>An empty bench</b><span>Straight to Build, no specification.</span>
                </button>
                <button type="button" class="fdm-item" :data-cy="dataTestLabel + '-New-file'" @click="fromFile">
                    <b>From a part or a file</b><span>A MAS file of a design or a part.</span>
                </button>
                <p class="fdm-note">The design open now stays kept, as the first line of Continue.</p>
            </div>
        </span>
        <span class="fdm-menu">
            <button type="button" class="fdm-btn" :aria-expanded="open === 'continue'" :data-cy="dataTestLabel + '-Continue'" @click="toggle('continue')">
                <i class="pi pi-box"></i> Continue
            </button>
            <div v-if="open === 'continue'" class="fdm-pop" :data-cy="dataTestLabel + '-Continue-menu'">
                <div class="fdm-pop-title">Continue where you left off</div>
                <p v-if="kept.length === 0" class="fdm-note">No design is kept in this browser yet.</p>
                <div v-for="design in kept" :key="design.id" class="fdm-kept">
                    <button type="button" class="fdm-item" :data-cy="dataTestLabel + '-Continue-design'" @click="continueWith(design)">
                        <b>{{ design.name }}<span v-if="design.id === localDesigns.currentId" class="fdm-open"> (open now)</span></b>
                        <span>{{ design.stage }}, {{ design.when }}</span>
                    </button>
                    <button type="button" class="fdm-btn" title="Forget this design in this browser" @click="localDesigns.forget(design.id)">Forget</button>
                </div>
                <p v-if="localDesigns.saveError" class="fdm-note fdm-error" role="alert">{{ localDesigns.saveError }}</p>
                <p class="fdm-note">Kept in this browser without an account.</p>
            </div>
        </span>
        <span v-if="error" class="fdm-error-line" role="alert">{{ error }}</span>
    </span>
</template>

<style scoped>
.fdm {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
}
.fdm-menu {
    position: relative;
}
.fdm-btn {
    font: inherit;
    font-size: 0.85rem;
    color: var(--p-white);
    background: transparent;
    border: 1px solid var(--p-gray-700);
    border-radius: 5px;
    padding: 0.2rem 0.6rem;
    cursor: pointer;
    white-space: nowrap;
}
.fdm-btn-main {
    background: var(--p-primary);
    border-color: var(--p-primary);
    color: var(--p-dark);
    font-weight: 650;
}
.fdm-pop {
    position: absolute;
    top: 2.1rem;
    left: 0;
    z-index: 60;
    width: 24rem;
    max-height: 70vh;
    overflow-y: auto;
    background: var(--p-gray-900);
    border: 1px solid var(--p-gray-700);
    border-radius: 6px;
    box-shadow: 0 18px 40px rgba(var(--p-black-rgb), 0.6);
    padding: 0.3rem 0;
    text-align: left;
}
.fdm-pop-title {
    font-weight: 650;
    padding: 0.35rem 0.8rem;
}
.fdm-item {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    width: 100%;
    text-align: left;
    padding: 0.4rem 0.8rem;
    background: transparent;
    color: var(--p-white);
    border: 0;
    cursor: pointer;
}
.fdm-item:hover {
    background: var(--p-light);
}
.fdm-item span {
    font-size: 0.8rem;
    color: var(--p-gray-500);
}
.fdm-kept {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding-right: 0.6rem;
}
.fdm-open {
    font-weight: 400;
    color: var(--p-gray-500);
}
.fdm-note {
    margin: 0;
    padding: 0.35rem 0.8rem;
    font-size: 0.8rem;
    color: var(--p-gray-500);
}
.fdm-error,
.fdm-error-line {
    color: var(--p-danger);
}
.fdm-error-line {
    font-size: 0.8rem;
}
</style>
