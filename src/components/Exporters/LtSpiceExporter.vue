<script setup>
import { circuitExport } from './circuitExport.js'
import ExportFailure from './ExportFailure.vue'
import { useTaskQueueStore } from '../../stores/taskQueue'

</script>
<script>

export default {
    mixins: [circuitExport],
    props: {
        // The button's text where the page already says what the file is (Release).
        label: { type: String, default: null },
        dataTestLabel: {
            type: String,
            default: '',
        },
        magnetic: {
            type: Object,
            required: true,
        },
        temperature: {
            type: Number,
            required: true,
        },
        isSymbol: {
            type: Boolean,
            default: false,
        },
        classProp: {
            type: String,
            default: "btn-primary m-0 p-0",
        },
    },
    data() {
        return { taskQueueStore: useTaskQueueStore() };
    },
    methods: {
        onClick() {
            return this.exportCircuit(async () => {
                const { magnetic, fileName } = this.circuitMagnetic();
                const type = "text/csv; charset=utf-8";
                if (this.isSymbol) {
                    const content = await this.taskQueueStore.exportMagneticAsSymbol(magnetic, "LtSpice", "");
                    return { content, fileName: fileName + ".asy", type };
                }
                const content = await this.taskQueueStore.exportMagneticAsSubcircuit(magnetic, this.temperature, "LtSpice", "");
                return { content, fileName: fileName + ".cir", type };
            });
        },
    }
}
</script>

<template>
    <div class="container">
        <button
            :style="$styleStore.magneticBuilder.main"
            :disabled="exported"
            :data-cy="dataTestLabel + '-download-button'"
            class="btn p-2"
            :class="classProp"
            @click="onClick"
        >
            <i v-if="exported" class="pi pi-spin pi-spinner mr-2" aria-hidden="true"></i>
            {{ label ?? (isSymbol? 'Download magnetic symbol for LtSpice' : 'Download magnetic subcircuit for LtSpice') }}
        </button>
        <ExportFailure :message="exportError" :detail="exportErrorDetail" :dataTestLabel="dataTestLabel" />
    </div>
</template>
