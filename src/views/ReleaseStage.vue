<script setup>
import Header from '../components/Header.vue'
import Footer from '../components/Footer.vue'
import DesignFlowStages from '../components/DesignFlowStages.vue'
import MASFileExporter from '../components/Exporters/MASFileExporter.vue'
import CoreSTPExporter from '../components/Exporters/CoreSTPExporter.vue'
import CoreStlExporter from '../components/Exporters/CoreStlExporter.vue'
import MagneticFemStepExporter from '../components/Exporters/MagneticFemStepExporter.vue'
import CoilWindingExporter from '../components/Exporters/CoilWindingExporter.vue'
import CoreTechnicalDrawingExporter from '../components/Exporters/CoreTechnicalDrawingExporter.vue'
import LtSpiceExporter from '../components/Exporters/LtSpiceExporter.vue'
import NgSpiceExporter from '../components/Exporters/NgSpiceExporter.vue'
import NL5Exporter from '../components/Exporters/NL5Exporter.vue'
import PlecsExporter from '../components/Exporters/PlecsExporter.vue'
import SimbaExporter from '../components/Exporters/SimbaExporter.vue'
</script>

<script>
import { useMasStore } from '/MagneticBuilder/src/stores/mas'

/**
 * The Release stage of the design flow (design-flow plan 1, P14): every download of the design in one place, grouped
 * by what it is for. The exporters are today's (the ones the classic control panel opens in its windows); the
 * circuit models are made at the ambient temperature of the operating point shown.
 */
export default {
    data() {
        return { masStore: useMasStore() };
    },
    computed: {
        designOpen() {
            return this.$stateStore.isAnyDesignLoaded() && this.masStore.mas?.magnetic != null;
        },
        wound() {
            return this.masStore.mas?.magnetic?.coil?.turnsDescription != null;
        },
        designName() {
            return this.designOpen ? (this.masStore.mas?.magnetic?.manufacturerInfo?.reference ?? 'Design in this browser') : '';
        },
        ambient() {
            const point = this.masStore.mas?.inputs?.operatingPoints?.[this.$stateStore.currentOperatingPoint ?? 0];
            const ambient = point?.conditions?.ambientTemperature;
            if (typeof ambient !== 'number') throw new Error('The operating point shown states no ambient temperature, which the circuit models are made at');
            return ambient;
        },
    },
}
</script>

<template>
    <div class="flow-page">
        <Header />
        <DesignFlowStages current="release" :designName="designName" />
        <main class="release" data-cy="Release">
            <div v-if="!designOpen || !wound" class="release-empty" data-cy="Release-not-ready">
                <p>{{ designOpen ? 'The design is not wound yet: finish it on the bench, then download it here.' : 'No design is open: start one in Specify.' }}</p>
            </div>
            <template v-else>
                <section class="release-group" data-cy="Release-design">
                    <h2>The design</h2>
                    <p>The MAS file opens again in OpenMagnetics and in any tool that reads MAS.</p>
                    <div class="release-items">
                        <MASFileExporter class="btn" data-cy="Release-MAS-magnetic" :mas="masStore.mas" :includeInputs="false" />
                        <MASFileExporter class="btn" data-cy="Release-MAS-with-excitations" :mas="masStore.mas" :includeInputs="true" />
                    </div>
                </section>
                <section class="release-group" data-cy="Release-models">
                    <h2>3D models</h2>
                    <p>For mechanical CAD and for field simulation.</p>
                    <div class="release-items">
                        <CoreSTPExporter class="btn" data-cy="Release-STEP" :core="masStore.mas.magnetic.core" :coil="masStore.mas.magnetic.coil" :fullCoreModel="true" />
                        <CoreStlExporter class="btn" data-cy="Release-STL" :core="masStore.mas.magnetic.core" :coil="masStore.mas.magnetic.coil" :fullCoreModel="true" />
                        <MagneticFemStepExporter class="btn" dataTestLabel="Release-FEM-STEP" :magnetic="masStore.mas.magnetic" />
                    </div>
                </section>
                <section class="release-group" data-cy="Release-drawings">
                    <h2>Drawings</h2>
                    <p>The engine's drawings of the section and of the core.</p>
                    <div class="release-items">
                        <CoilWindingExporter class="btn" data-cy="Release-section" :mas="masStore.mas" :includeHField="false" :includeFringing="false" />
                        <CoilWindingExporter class="btn" data-cy="Release-section-H-field" :mas="masStore.mas" :includeHField="true" :includeFringing="false" />
                        <CoreTechnicalDrawingExporter dataTestLabel="Release-core-drawing" :core="masStore.mas.magnetic.core" :fullCoreModel="true" />
                    </div>
                </section>
                <section class="release-group" data-cy="Release-circuits">
                    <h2>Circuit models</h2>
                    <p>Subcircuits of this magnetic for circuit simulators, at {{ ambient }} °C ambient.</p>
                    <div class="release-items">
                        <LtSpiceExporter class="btn" data-cy="Release-LTspice" :magnetic="masStore.mas.magnetic" :temperature="ambient" :isSymbol="false" />
                        <LtSpiceExporter class="btn" data-cy="Release-LTspice-symbol" :magnetic="masStore.mas.magnetic" :temperature="ambient" :isSymbol="true" />
                        <NgSpiceExporter class="btn" data-cy="Release-ngspice" :magnetic="masStore.mas.magnetic" :temperature="ambient" />
                        <NL5Exporter class="btn" data-cy="Release-NL5" :magnetic="masStore.mas.magnetic" :temperature="ambient" />
                        <PlecsExporter class="btn" data-cy="Release-PLECS" :magnetic="masStore.mas.magnetic" :temperature="ambient" />
                        <SimbaExporter class="btn" data-cy="Release-SIMBA" :magnetic="masStore.mas.magnetic" :temperature="ambient" :attachToFile="false" />
                    </div>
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
.release {
    flex: 1;
    max-width: 70rem;
    width: 100%;
    margin: 0 auto;
    padding: 0.75rem 1rem 1.5rem;
}
.release-group {
    border-bottom: 1px solid var(--p-gray-800);
    padding: 0.75rem 0 1rem;
}
.release-group h2 {
    font-size: 1rem;
    font-weight: 700;
    margin: 0;
}
.release-group p {
    margin: 0.2rem 0 0.6rem;
    font-size: 0.85rem;
    color: var(--p-gray-500);
}
.release-items {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
}
.release-empty {
    padding: 1.5rem 0;
    color: var(--p-gray-500);
}
</style>
