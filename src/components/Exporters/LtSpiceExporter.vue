<script setup>
import { clean, download, deepCopy } from 'WebSharedComponents/assets/js/utils.js'
import { useTaskQueueStore } from '../../stores/taskQueue'

</script>
<script>

export default {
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
        const taskQueueStore = useTaskQueueStore();
        const exported = false;

        return {
            taskQueueStore,
            exported,
        }
    },
    computed: {
    },
    methods: {
        async onClick() {
            // The export can take several seconds: the button stays disabled, with a spinner,
            // until the file has been produced (ABT #2582).
            this.exported = true
            try {
                if (this.isSymbol) {
                    await this.createLtSpiceSymbol();
                }
                else {
                    await this.createLtSpiceSubcircuit();
                }
            } finally {
                this.exported = false
            }
        },
        async createLtSpiceSubcircuit() {
            try {
                const magnetic = deepCopy(this.magnetic);
                magnetic.manufacturerInfo.reference = magnetic.manufacturerInfo.reference.replaceAll(" ", "_").replaceAll("-", "_").replaceAll(".", "_").replaceAll(",", "_").replaceAll(":", "_").replaceAll("___", "_").replaceAll("__", "_");
                var subcircuit = await this.taskQueueStore.exportMagneticAsSubcircuit(magnetic, this.temperature, "LtSpice", "");
                var blob = new Blob([subcircuit], {
                    type: 'text/csv; charset=utf-8'
                });
                const filename = magnetic.manufacturerInfo.reference;
                download(blob, filename + ".cir", "text/csv; charset=utf-8");

            } catch (error) {
                console.error(error);
            }
        },
        async createLtSpiceSymbol() {
            try {
                const magnetic = deepCopy(this.magnetic);
                magnetic.manufacturerInfo.reference = magnetic.manufacturerInfo.reference.replaceAll(" ", "_").replaceAll("-", "_").replaceAll(".", "_").replaceAll(",", "_").replaceAll(":", "_").replaceAll("___", "_").replaceAll("__", "_");
                var subcircuit = await this.taskQueueStore.exportMagneticAsSymbol(magnetic, "LtSpice", "");
                var blob = new Blob([subcircuit], {
                    type: 'text/csv; charset=utf-8'
                });
                const filename = magnetic.manufacturerInfo.reference;
                download(blob, filename + ".asy", "text/csv; charset=utf-8");

            } catch (error) {
                console.error(error);
            }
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
    </div>
</template>