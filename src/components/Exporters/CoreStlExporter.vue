<script setup>
import { download, deepCopy } from 'WebSharedComponents/assets/js/utils.js'
import { initMvbWorker, buildCoreSTL, buildMagneticSTL } from 'WebSharedComponents/assets/js/mvbRuntime.js'
</script>
<script>

export default {
    props: {
        // The button's text where the page already says what the file is (Release).
        label: { type: String, default: null },
        dataTestLabel: { type: String, default: '' },
        core: { type: Object, required: true },
        coil: { type: Object, default: null },
        fullCoreModel: { type: Boolean, default: true },
        classProp: { type: String, default: 'btn-primary m-0 p-0' },
    },
    data() {
        return { exported: false, exporting: false };
    },
    methods: {
        async onClick() {
            if (this.exporting) return;
            const coreName = this.core.name ?? 'Custom core';
            try {
                this.exporting = true;
                await initMvbWorker();

                const coreAux = deepCopy(this.core);
                coreAux.geometricalDescription = null;
                coreAux.processedDescription = null;
                if (coreAux.functionalDescription?.shape?.familySubtype != null) {
                    coreAux.functionalDescription.shape.familySubtype =
                        String(coreAux.functionalDescription.shape.familySubtype);
                }
                const magnetic = { core: coreAux };
                if (this.fullCoreModel && this.coil) {
                    magnetic.coil = deepCopy(this.coil);
                }
                // MVB++ meshes at its own tolerance and always writes binary STL; it
                // takes no tolerance options (ABT #1233).
                const buf = (this.fullCoreModel && this.coil)
                    ? await buildMagneticSTL(magnetic)
                    : await buildCoreSTL(magnetic);

                download(buf, coreName + '.stl', 'binary/octet-stream; charset=utf-8');
                this.$emit('export', coreName + '.stl');
                this.exported = true;
                setTimeout(() => this.exported = false, 2000);
            } catch (error) {
                console.error('[CoreStlExporter]', error);
            } finally {
                this.exporting = false;
            }
        },
    },
}
</script>

<template>
    <div class="container">
        <button
            :style="$styleStore.magneticBuilder.main"
            :disabled="exported || exporting"
            :data-cy="dataTestLabel + '-download-button'"
            class="btn p-2"
            :class="classProp"
            @click="onClick"
        >
            {{ exporting ? 'Building…' : (label ?? 'Download STL model') }}
        </button>
    </div>
</template>
