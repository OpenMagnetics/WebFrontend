<script setup>
import Header from '../components/Header.vue'
import Footer from '../components/Footer.vue'
import CoreShapeTableModal from '/MagneticBuilder/src/components/MagneticBuilder/Core/CoreShapeTableModal.vue'
import CoreMaterialTableModal from '/MagneticBuilder/src/components/MagneticBuilder/Core/CoreMaterialTableModal.vue'
import WireTableModal from '/MagneticBuilder/src/components/MagneticBuilder/Wire/WireTableModal.vue'
</script>

<script>
import { useTaskQueueStore } from '/MagneticBuilder/src/stores/taskQueue'
import { buildShapeRow } from '/MagneticBuilder/src/components/MagneticBuilder/Core/CoreShapeSelector.vue'
import { buildMaterialRow } from '/MagneticBuilder/src/components/MagneticBuilder/Core/CoreMaterialTableModal.vue'
import { buildWireRow } from '/MagneticBuilder/src/components/MagneticBuilder/Wire/WireTableModal.vue'

/**
 * The Library of the design flow (design-flow plan 1, P15): the engine's core shapes, core materials and wires as
 * tables to browse, filter and export, and the catalogue of finished parts. The tables are the ones the builder's
 * editors open in a window (shown here on the page), filled by the same engine calls.
 */
export const LibraryView = Object.freeze({
    Shapes: 'shapes',
    Materials: 'materials',
    Wires: 'wires',
    Parts: 'parts',
});

const VIEWS = Object.freeze([
    { key: LibraryView.Shapes, label: 'Core shapes' },
    { key: LibraryView.Materials, label: 'Core materials' },
    { key: LibraryView.Wires, label: 'Wires' },
    { key: LibraryView.Parts, label: 'Catalogue parts' },
]);

export default {
    data() {
        return {
            taskQueueStore: useTaskQueueStore(),
            VIEWS,
            LibraryView,
            rows: { shapes: null, materials: null, wires: null },
            loading: false,
            error: null,
        };
    },
    computed: {
        view() {
            const asked = this.$route.query.view ?? LibraryView.Shapes;
            if (!Object.values(LibraryView).includes(asked)) throw new Error(`Unknown Library view '${asked}'`);
            return asked;
        },
    },
    watch: {
        view: { immediate: true, handler: 'load' },
    },
    methods: {
        async chooseView(key) {
            await this.$router.replace({ query: { view: key } });
        },
        async load(view) {
            if (view === LibraryView.Parts || this.rows[view] != null) return;
            this.loading = true;
            this.error = null;
            try {
                if (view === LibraryView.Shapes) {
                    // The engine lists a shape once per alias (ABT #924): one row per shape name.
                    const seen = new Set();
                    const rows = [];
                    for (const core of await this.taskQueueStore.processAllCoresFromShapes()) {
                        const row = buildShapeRow(core);
                        if (seen.has(row.name)) continue;
                        seen.add(row.name);
                        rows.push(row);
                    }
                    this.rows = { ...this.rows, shapes: rows };
                } else if (view === LibraryView.Materials) {
                    this.rows = { ...this.rows, materials: (await this.taskQueueStore.getCoreMaterialsSummary()).map(buildMaterialRow) };
                } else {
                    this.rows = { ...this.rows, wires: (await this.taskQueueStore.getWiresSummary()).map(buildWireRow) };
                }
            } catch (error) {
                this.error = `The engine could not list the ${VIEWS.find((v) => v.key === view).label.toLowerCase()}: ${error?.message ?? String(error)}`;
            } finally {
                this.loading = false;
            }
        },
    },
}
</script>

<template>
    <div class="flow-page">
        <Header />
        <nav class="library-tabs" aria-label="Library" data-cy="Library-views">
            <span class="library-title">Library</span>
            <button
                v-for="item in VIEWS"
                :key="item.key"
                type="button"
                class="library-tab"
                :class="{ 'library-tab-on': view === item.key }"
                :aria-current="view === item.key ? 'page' : null"
                :data-cy="'Library-view-' + item.key"
                @click="chooseView(item.key)"
            >{{ item.label }}</button>
        </nav>
        <main class="library-main" :data-cy="'Library-main-' + view">
            <p v-if="error" class="library-error" role="alert" data-cy="Library-error">{{ error }}</p>
            <p v-else-if="view === LibraryView.Shapes && loading" class="library-note" data-cy="Library-loading">Asking the engine for every core shape...</p>
            <CoreShapeTableModal
                v-else-if="view === LibraryView.Shapes"
                :inline="true"
                dataTestLabel="Library"
                :coreShapeData="rows.shapes ?? []"
                :loadError="null"
                :shapeFamily="null"
            />
            <CoreMaterialTableModal
                v-else-if="view === LibraryView.Materials"
                :inline="true"
                dataTestLabel="Library"
                :coreMaterialData="rows.materials ?? []"
                :loading="loading"
            />
            <WireTableModal
                v-else-if="view === LibraryView.Wires"
                :inline="true"
                dataTestLabel="Library"
                :wireData="rows.wires ?? []"
                :loading="loading"
            />
            <div v-else class="library-parts" data-cy="Library-parts">
                <p>Finished magnetics from the makers' catalogues, with their datasheet values and the engine's simulation of each.</p>
                <router-link class="library-btn" to="/catalog" data-cy="Library-open-catalogue">Open the catalogue</router-link>
            </div>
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
.library-tabs {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.35rem 1rem;
    border-bottom: 1px solid var(--p-gray-800);
}
.library-title {
    font-weight: 700;
    margin-right: 1rem;
}
.library-tab {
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
.library-tab-on {
    color: var(--p-white);
    border-bottom-color: var(--p-primary);
}
.library-main {
    flex: 1;
    padding: 0.5rem 1rem 1.5rem;
}
.library-note {
    color: var(--p-gray-500);
}
.library-error {
    color: var(--p-danger);
}
.library-parts p {
    color: var(--p-gray-500);
}
.library-btn {
    display: inline-block;
    background: var(--p-primary);
    color: var(--p-dark);
    font-weight: 650;
    border-radius: 5px;
    padding: 0.3rem 0.8rem;
    text-decoration: none;
}
</style>
