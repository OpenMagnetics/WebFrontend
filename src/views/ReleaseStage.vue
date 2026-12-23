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
import SpecSheet from '/MagneticBuilder/src/components/MagneticBuilder/layouts/SpecSheet.vue'
</script>

<script>
import { designNameOf } from '../assets/js/designName.js'
import { useMasStore } from '/MagneticBuilder/src/stores/mas'
import { useSimulationFindingsStore } from '/MagneticBuilder/src/stores/simulationFindings'
import { failsSentence } from '/MagneticBuilder/src/components/MagneticBuilder/layouts/specSheet.js'

/**
 * The Release stage of the design flow (design-flow plan 1, P14): every download of the design in one place, grouped
 * by what it is for. The exporters are today's (the ones the classic control panel opens in its windows); the
 * circuit models are made at the ambient temperature of the operating point shown.
 */
export default {
    data() {
        return { masStore: useMasStore(), findingsStore: useSimulationFindingsStore(), sheetRows: [] };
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
        /** What is open in the design being downloaded (ABT #3920), or null when Verify has nothing failing. */
        openFindings() {
            if (this.findingsStore.outputsState(this.masStore.$id, this.masStore.mas) !== 'current') return 'This design has not been checked since its last change.';
            return failsSentence(this.sheetRows);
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
                <p v-if="openFindings != null" class="release-open" role="status" data-cy="Release-open-findings">
                    {{ openFindings }}
                    <button type="button" @click="$router.push({ name: 'VerifyStage' })">See it in Verify</button>
                </p>
                <!-- The spec sheet's rows, for the line above; the sheet itself is on Verify. -->
                <SpecSheet v-show="false" :folded="true" :masStore="masStore" :operatingPointIndex="$stateStore.currentOperatingPoint ?? 0" dataTestLabel="Release" @rows="sheetRows = $event" />
                <div class="release-columns">
                <div>
                <section class="release-group" data-cy="Release-design">
                    <h2>The design</h2>
                    <table>
                        <tbody>
                            <tr class="release-main">
                                <td>Magnetic, inputs and results<small>Opens again in OpenMagnetics</small></td>
                                <td class="release-type">MAS</td>
                                <td class="release-get"><MASFileExporter label="Download" data-cy="Release-MAS-with-excitations" :mas="masStore.mas" :includeInputs="true" /></td>
                            </tr>
                            <tr>
                                <td>Magnetic only</td>
                                <td class="release-type">MAS</td>
                                <td class="release-get"><MASFileExporter label="Download" data-cy="Release-MAS-magnetic" :mas="masStore.mas" :includeInputs="false" /></td>
                            </tr>
                        </tbody>
                    </table>
                </section>
                <section class="release-group" data-cy="Release-models">
                    <h2>3D models</h2>
                    <table>
                        <tbody>
                            <tr>
                                <td>Solid model for mechanical CAD</td>
                                <td class="release-type">STEP</td>
                                <td class="release-get"><CoreSTPExporter label="Download" data-cy="Release-STEP" :core="masStore.mas.magnetic.core" :coil="masStore.mas.magnetic.coil" :fullCoreModel="true" /></td>
                            </tr>
                            <tr>
                                <td>Mesh for viewing and printing</td>
                                <td class="release-type">STL</td>
                                <td class="release-get"><CoreStlExporter label="Download" data-cy="Release-STL" :core="masStore.mas.magnetic.core" :coil="masStore.mas.magnetic.coil" :fullCoreModel="true" /></td>
                            </tr>
                            <tr>
                                <td>Field simulation in gmsh or OMFEM</td>
                                <td class="release-type">STEP</td>
                                <td class="release-get"><MagneticFemStepExporter label="Download" dataTestLabel="Release-FEM-STEP" :magnetic="masStore.mas.magnetic" /></td>
                            </tr>
                        </tbody>
                    </table>
                </section>
                <section class="release-group" data-cy="Release-drawings">
                    <h2>Drawings</h2>
                    <table>
                        <tbody>
                            <tr>
                                <td>Winding section</td>
                                <td class="release-type">SVG</td>
                                <td class="release-get"><CoilWindingExporter label="Download" data-cy="Release-section" :mas="masStore.mas" :includeHField="false" :includeFringing="false" /></td>
                            </tr>
                            <tr>
                                <td>Winding section with the H field<small>Without gap fringing</small></td>
                                <td class="release-type">SVG</td>
                                <td class="release-get"><CoilWindingExporter label="Download" data-cy="Release-section-H-field" :mas="masStore.mas" :includeHField="true" :includeFringing="false" /></td>
                            </tr>
                            <tr>
                                <td>Core technical drawing</td>
                                <td class="release-type">SVG</td>
                                <td class="release-get"><CoreTechnicalDrawingExporter label="Download" dataTestLabel="Release-core-drawing" :core="masStore.mas.magnetic.core" :fullCoreModel="true" /></td>
                            </tr>
                        </tbody>
                    </table>
                </section>
                </div>
                <div>
                <section class="release-group" data-cy="Release-circuits">
                    <h2>Circuit models</h2>
                    <p>Values at {{ ambient }} °C ambient.</p>
                    <table>
                        <tbody>
                            <tr>
                                <td>LTspice</td>
                                <td class="release-type">subcircuit</td>
                                <td class="release-get"><LtSpiceExporter label="Download" data-cy="Release-LTspice" :magnetic="masStore.mas.magnetic" :temperature="ambient" :isSymbol="false" /></td>
                            </tr>
                            <tr>
                                <td>LTspice</td>
                                <td class="release-type">symbol</td>
                                <td class="release-get"><LtSpiceExporter label="Download" data-cy="Release-LTspice-symbol" :magnetic="masStore.mas.magnetic" :temperature="ambient" :isSymbol="true" /></td>
                            </tr>
                            <tr>
                                <td>ngspice</td>
                                <td class="release-type">subcircuit</td>
                                <td class="release-get"><NgSpiceExporter label="Download" data-cy="Release-ngspice" :magnetic="masStore.mas.magnetic" :temperature="ambient" /></td>
                            </tr>
                            <tr>
                                <td>NL5</td>
                                <td class="release-type">subcircuit</td>
                                <td class="release-get"><NL5Exporter label="Download" data-cy="Release-NL5" :magnetic="masStore.mas.magnetic" :temperature="ambient" /></td>
                            </tr>
                            <tr>
                                <td>PLECS</td>
                                <td class="release-type">subcircuit</td>
                                <td class="release-get"><PlecsExporter label="Download" data-cy="Release-PLECS" :magnetic="masStore.mas.magnetic" :temperature="ambient" /></td>
                            </tr>
                            <tr>
                                <td>SIMBA</td>
                                <td class="release-type">subcircuit</td>
                                <td class="release-get"><SimbaExporter label="Download" data-cy="Release-SIMBA" :magnetic="masStore.mas.magnetic" :temperature="ambient" :attachToFile="false" /></td>
                            </tr>
                        </tbody>
                    </table>
                </section>
                </div>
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
.release {
    flex: 1;
    max-width: 70rem;
    width: 100%;
    margin: 0 auto;
    padding: 0.75rem 1rem 1.5rem;
}
.release-open {
    margin: 0 0 1rem;
    color: var(--p-warning);
}
.release-open button {
    font: inherit;
    font-size: 0.85rem;
    color: var(--p-white);
    background: transparent;
    border: 1px solid var(--p-gray-700);
    border-radius: 5px;
    padding: 0.15rem 0.55rem;
    margin-left: 0.5rem;
    cursor: pointer;
}
.release-columns {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr));
    gap: 0 2.5rem;
}
.release-group {
    padding-bottom: 1rem;
}
.release-group h2 {
    font-size: 1rem;
    font-weight: 700;
    margin: 0;
}
.release-group p {
    margin: 0.1rem 0 0;
    font-size: 0.85rem;
    color: var(--p-gray-500);
}
.release-group table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    font-size: 0.875rem;
}
.release-group td {
    padding: 0.3rem 0.5rem;
    border-bottom: 1px solid var(--p-gray-800);
    vertical-align: middle;
}
.release-group small {
    display: block;
    color: var(--p-gray-500);
}
.release-type {
    width: 6rem;
    color: var(--p-gray-500);
}
.release-get {
    width: 9rem;
    text-align: right;
}
/* The exporters bring their own centred container and large button. */
.release-get :deep(.container) {
    padding: 0;
    max-width: none;
}
.release-get :deep(button) {
    padding: 0.2rem 0.75rem !important;
    font-size: 0.85rem;
    color: var(--p-white) !important;
    background: transparent !important;
    border: 1px solid var(--p-gray-700) !important;
    border-radius: 5px;
}
.release-main .release-get :deep(button) {
    color: var(--p-dark) !important;
    background: var(--p-primary) !important;
    border-color: var(--p-primary) !important;
    font-weight: 700;
}
.release-empty {
    padding: 1.5rem 0;
    color: var(--p-gray-500);
}
</style>
