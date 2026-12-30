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
        attachToFile: {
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
        readSimbaFile() {
            const input = this.$refs.simbaFileReader;
            const file = input.files.item(0);
            if (file == null) return undefined; // the user closed the file window
            return this.exportCircuit(async () => {
                const jsimba = await file.text();
                input.value = ''; // the same file can be chosen again
                const content = await this.taskQueueStore.exportMagneticAsSubcircuit(this.magnetic, this.temperature, "SIMBA", jsimba);
                return { content, fileName: file.name.split(".")[0] + "_with_OM_library.jsimba", type: "text/plain;charset=UTF-8" };
            });
        },
        onClick() {
            if (this.attachToFile) {
                this.$refs.simbaFileReader.click();
                return undefined;
            }
            return this.exportCircuit(async () => {
                const fileName = this.circuitName() + ".jsimba";
                const content = await this.taskQueueStore.exportMagneticAsSubcircuit(this.magnetic, this.temperature, "SIMBA", "");
                return { content, fileName, type: "text/csv; charset=utf-8" };
            });
        },
    }
}
</script>

<template>
    <div class="container">
        <input data-cy="CoreImport-MAS-file-button" type="file" ref="simbaFileReader" @change="readSimbaFile()" class="p-button p-button-primary mt-1 rounded-3" hidden />
        <button
            :style="$styleStore.magneticBuilder.main"
            :disabled="exported"
            :data-cy="dataTestLabel + '-download-button'"
            class="btn p-2"
            :class="classProp"
            @click="onClick"
        >
            <i v-if="exported" class="pi pi-spin pi-spinner mr-2" aria-hidden="true"></i>
            {{ label ?? (attachToFile? 'Attach magnetic subcircuit to Simba simulation' : 'Download magnetic subcircuit for Simba') }} 
        </button>
        <ExportFailure :message="exportError" :detail="exportErrorDetail" :dataTestLabel="dataTestLabel" />
    </div>
</template>
