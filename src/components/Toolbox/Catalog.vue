<script setup>
import DataTable from 'datatables.net-vue3';
import DataTablesCore from 'datatables.net';
import { useMasStore } from '../../stores/mas'
import { useAuthStore } from '../../stores/auth'
import { fetchCmcCatalogLines, CatalogSignInRequired } from '../../services/cmcCatalog'
import CatalogSignIn from './CatalogSignIn.vue'
import { escapeHtml } from '../../assets/js/escapeHtml.js'

</script>

<script>
// DataTables writes a cell, and the text it searches, with innerHTML: a catalogue name is text, never markup
// (ABT #3867).
const textCell = (data, type) => ((type === 'display' || type === 'filter') && typeof data === 'string' ? escapeHtml(data) : data);

export default {
    props: {
        name: {
            type: String,
            required: true,
        },
        dataTestLabel: {
            type: String,
            default: '',
        },
    },
    data() {
        const masStore = useMasStore();
        const authStore = useAuthStore();
        DataTable.use(DataTablesCore);
        const catalogColumns = [
          { data: 'reference', render: textCell },
          { data: 'core', render: textCell },
        ];

        return {
            masStore,
            authStore,
            catalogColumns,
            catalogData: [],
            // 'loading' | 'ready' | 'signedOut' | 'error'
            catalogState: 'loading',
            catalogError: '',
        }
    },
    computed: {
        tableHeight() {
            return screen.height / 2;
        }
    },
    watch: {
        // Signing in from this page (or the header) loads the catalogue.
        'authStore.isLoggedIn'(loggedIn) {
            if (loggedIn && this.catalogState === 'signedOut') {
                this.loadCatalog();
            }
        },
    },
    mounted () {
        this.loadCatalog();
    },
    methods: {
        async loadCatalog() {
            this.catalogState = 'loading';
            this.catalogError = '';
            try {
                const lines = await fetchCmcCatalogLines();
                this.catalogData = lines.map((line, index) => {
                    let magnetic;
                    try {
                        magnetic = JSON.parse(line);
                    } catch (parseError) {
                        throw new Error(`Catalogue line ${index + 1} is not valid JSON: ${parseError.message}`);
                    }
                    return {
                        reference: magnetic.manufacturerInfo.reference,
                        core: magnetic.core.name,
                        magnetic: magnetic,
                    };
                });
                this.catalogState = 'ready';
            } catch (error) {
                if (error instanceof CatalogSignInRequired) {
                    this.catalogState = 'signedOut';
                    return;
                }
                console.error('Failed to load the common-mode choke catalogue:', error);
                this.catalogError = error?.message ?? String(error);
                this.catalogState = 'error';
            }
        },
        async viewMagnetic(row) {
            this.masStore.mas.magnetic = row.magnetic;
            this.$stateStore.selectWorkflow("magneticViewer");
            this.$stateStore.selectTool("magneticViewer");
            this.$stateStore.setCurrentToolSubsection("magneticBuilder");
            this.$stateStore.setCurrentToolSubsectionStatus("operatingPoints", true);
            await this.$nextTick();
            await this.$router.push('/magnetic_viewer');
        }
    }
}
</script>

<template>
    <div class="container">
        <div class="row pb-5 my-5 text-left align-items-start text-white">
            <div class="col-offset-1 col-10 row">
                <h3>Catalog</h3>
                <p v-if="catalogState === 'loading'" :data-cy="dataTestLabel + '-loading'" class="text-color-secondary">Loading the catalogue…</p>
                <CatalogSignIn v-else-if="catalogState === 'signedOut'" :dataTestLabel="dataTestLabel" action="see"/>
                <div v-else-if="catalogState === 'error'" :data-cy="dataTestLabel + '-error'" class="alert alert-warning">
                    {{ catalogError }}
                    <button type="button" class="p-button p-button-outlined p-button-sm ml-2" @click="loadCatalog">Retry</button>
                </div>
                <DataTable
                    v-else
                    class="table text-white bg-light"
                    :columns="catalogColumns"
                    :data="catalogData"
                    :options="{ select: true, filter: true, lengthChange: true, info: false, paginate: false}"
                    width="100%"
                    ref="table"
                >
                    <thead>
                        <tr>
                            <th>Reference</th>
                            <th>Core</th>
                        </tr>
                    </thead>
                    <template #column-2="props">
                        <button
                            class="p-button p-button-primary"
                            @click="viewMagnetic(props.rowData)"
                        >View</button>
                    </template>
                </DataTable>
            </div>
        </div>
    </div>
</template>
<style type="text/css">
    
.dt-input {
   background-color: var(--p-light);
   color: var(--p-white);
   padding: 5px;
   margin: 10px;
}
</style>