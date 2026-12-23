<script setup>
import Dialog from 'primevue/dialog'
import { useMagneticBuilderSettingsStore } from '/MagneticBuilder/src/stores/magneticBuilderSettings'
import { useModelSettingsStore } from '/MagneticBuilder/src/stores/modelSettings'
import { useMasStore } from '/src/stores/mas'
import { useEngineDiagnosticsStore, ENGINE_LOG_LEVELS } from '/src/stores/engineDiagnostics'
import ElementFromList from 'WebSharedComponents/DataInput/ElementFromList.vue'
import UserPreferencesSettings from 'WebSharedComponents/Common/UserPreferencesSettings.vue'
import { designFlow, DesignFlow } from '/src/assets/js/designFlow.js'
import { waitForMkf, applyRealWindingGeometrySetting } from 'WebSharedComponents/assets/js/mkfRuntime'
</script>

<script>
// In the plain block, not <script setup>: data() and methods below use these,
// and an Options API member cannot see a <script setup> binding.
import { BUILDER_LAYOUTS, layoutLabels, isKnownLayout } from '/MagneticBuilder/src/components/MagneticBuilder/layouts/index.js'
import { PreviewFeature, isPreviewFeatureOn, setPreviewFeature } from '../../../assets/js/previewFeatures.js'
import { isBench } from '../../../assets/js/designFlow.js'


export default {
    components: { Dialog },
    emits: ["onSettingsUpdated", "update:visible"],
    props: {
        dataTestLabel: {
            type: String,
            default: '',
        },
        modalName: {
            type: String,
            default: 'SettingsModal',
        },
        labelWidthProportionClass: {
            type: String,
            default: 'col-7'
        },
        valueWidthProportionClass: {
            type: String,
            default: 'col-5'
        },
        visible: { type: Boolean, default: false },
    },
    data() {
        const layoutOptions = layoutLabels();
        const layoutDescriptions = Object.fromEntries(
            Object.entries(BUILDER_LAYOUTS).map(([key, layout]) => [key, layout.description]),
        );
        const magneticBuilderSettingsStore = useMagneticBuilderSettingsStore();
        const modelSettingsStore = useModelSettingsStore();
        const masStore = useMasStore();
        const engineDiagnosticsStore = useEngineDiagnosticsStore();
        const settingsChanged = false;
        const localData = {
            autoRedraw: this.$settingsStore.magneticBuilderSettings.autoRedraw,
            advancedMode: this.$settingsStore.magneticBuilderSettings.advancedMode,
            useOnlyCoresInStock: this.$settingsStore.magneticBuilderSettings.useOnlyCoresInStock,
            allowDistributedGaps: this.$settingsStore.magneticBuilderSettings.allowDistributedGaps,
            allowStacks: this.$settingsStore.magneticBuilderSettings.allowStacks,
            allowToroidalCores: this.$settingsStore.magneticBuilderSettings.allowToroidalCores,
            enableVisualizers: magneticBuilderSettingsStore.enableVisualizers,
            useRealWindingGeometry: this.$settingsStore.magneticBuilderSettings.useRealWindingGeometry,
            // Shown from the store the builder actually honours (magneticBuilderSettings); the
            // global copy could disagree, so the switch said "on" while the builder did not simulate.
            enableSimulation: magneticBuilderSettingsStore.enableSimulation,
            enableAutoSimulation: magneticBuilderSettingsStore.enableAutoSimulation,
            enableSubmenu: magneticBuilderSettingsStore.enableSubmenu,
            enableGraphs: magneticBuilderSettingsStore.enableGraphs,
            enableDebugConsole: this.$settingsStore.magneticBuilderSettings.enableDebugConsole,
            showEngineLog: this.$settingsStore.engineLogSettings.showEngineLog,
            engineLogLevel: this.$settingsStore.engineLogSettings.level,
        }
        return {
            magneticBuilderSettingsStore,
            modelSettingsStore,
            masStore,
            engineDiagnosticsStore,
            engineLogLevels: ENGINE_LOG_LEVELS,
            engineSettingError: null,
            settingsChanged,
            localData,
            layoutOptions,
            layoutDescriptions,
        }
    },
    methods: {
        /** The builder's arrangement (ABT #1121); roams with the profile. */
        layoutChanged(event) {
            const chosen = event.target.value;
            if (!isKnownLayout(chosen)) {
                throw new Error(`Unknown builder layout "${chosen}"`);
            }
            this.magneticBuilderSettingsStore.layout = chosen;
            this.settingsChanged = true;
        },
        onPinsScreenToggled() {
            setPreviewFeature(PreviewFeature.BobbinPins, !this.pinsScreenOn);
            this.settingsChanged = true;
        },
        onSettingChanged(setting) {
            this.localData[setting] = !this.localData[setting];
            this.$settingsStore.magneticBuilderSettings[setting] = this.localData[setting];
            this.settingsChanged = true;
            if (setting === 'useRealWindingGeometry') {
                this.rewindForRealWindingGeometry(this.localData[setting]);
            }
        },
        // The flag decides how the coil is WOUND. The engine gets it here; the re-wind
        // itself is the builder's (its coil selector watches this setting and re-winds
        // through the normal wind path, which re-reads the flag), so the user's sections,
        // pattern and drawn rectangles are kept and a misfit is reported where the coil is
        // shown (ABT #1420). Re-winding here through mas_autocomplete kept the ideal turns.
        async rewindForRealWindingGeometry(useRealWindingGeometry) {
            const mkf = await waitForMkf();
            await applyRealWindingGeometrySetting(mkf, useRealWindingGeometry);
        },
        // Engine-backed settings: written to the engine and read back from it, so the switches
        // always show what the engine holds. A failure is shown under the section, never hidden.
        async runEngineSettingChange(change) {
            try {
                await change();
                this.engineSettingError = null;
                this.settingsChanged = true;
            } catch (error) {
                this.engineSettingError = String(error?.message ?? error);
                console.error('[Settings] engine setting could not be changed:', error);
            }
        },
        onTemperatureFilterToggled() {
            return this.runEngineSettingChange(() => this.engineDiagnosticsStore.setTemperatureFilter(
                !this.engineDiagnosticsStore.coreAdviserEnableTemperatureFilter, undefined));
        },
        onMaxTemperatureChanged(value) {
            return this.runEngineSettingChange(() => this.engineDiagnosticsStore.setTemperatureFilter(
                undefined, parseFloat(value)));
        },
        onAllowMaterialDataExtrapolationToggled() {
            const allow = !this.engineDiagnosticsStore.allowMaterialDataExtrapolation;
            return this.runEngineSettingChange(async () => {
                await this.engineDiagnosticsStore.setAllowMaterialDataExtrapolation(allow);
                // Every extrapolation is reported as a warning: switching it on opens the log
                // panel that shows them (it can be switched off again below).
                if (allow && !this.localData.showEngineLog) {
                    await this.setShowEngineLog(true);
                }
                // The switch changes what the engine computes, not the design, so nothing the
                // builder watches moves: with auto-simulation on, the results and the log kept the
                // previous run (refused or extrapolated) until the next design change (ABT #1708).
                // With it off, the Resimulate button is there for the user to press.
                if (this.magneticBuilderSettingsStore.enableAutoSimulation) {
                    this.$stateStore.resimulate();
                }
            });
        },
        async setShowEngineLog(show) {
            this.localData.showEngineLog = show;
            this.$settingsStore.engineLogSettings.showEngineLog = show;
            if (show) {
                await this.engineDiagnosticsStore.startCollection(this.localData.engineLogLevel);
            } else {
                await this.engineDiagnosticsStore.stopCollection();
            }
        },
        onShowEngineLogToggled() {
            return this.runEngineSettingChange(() => this.setShowEngineLog(!this.localData.showEngineLog));
        },
        onEngineLogLevelChanged(level) {
            this.localData.engineLogLevel = level;
            this.$settingsStore.engineLogSettings.level = level;
            if (!this.localData.showEngineLog) return;
            return this.runEngineSettingChange(() => this.engineDiagnosticsStore.startCollection(level));
        },
        onMagneticBuilderSettingChanged(setting) {
            this.localData[setting] = !this.localData[setting];
            this.magneticBuilderSettingsStore[setting] = this.localData[setting];
            // Also update global settings store for settings that are read from there
            if (setting === 'enableSimulation' || setting === 'enableAutoSimulation') {
                this.$settingsStore.magneticBuilderSettings[setting] = this.localData[setting];
            }
            this.settingsChanged = true;
        },
        onSettingsUpdated(event) {
            this.$emit('update:visible', false);
            this.$emit('onSettingsUpdated');
        },
        onModelChanged(modelType, value) {
            // Handle automatic mode for winding losses ("Automatic" means don't change)
            if (value === 'Automatic') {
                return;
            }
            // All model values are now display name strings
            this.modelSettingsStore[modelType] = value;
            this.settingsChanged = true;
            
            // Note: Resimulation will be triggered by modelSettings store watcher after WASM sync
        },
        async initializeModels() {
            // Always load from WASM to get fresh defaults
            // (isInitialized persists to localStorage, so we can't rely on it alone)
            await this.modelSettingsStore.loadFromWASM();
            
            // Fetch available core losses methods
            if (this.masStore?.mas?.magnetic) {
                await this.modelSettingsStore.fetchAvailableCoreLossesMethods(this.masStore.mas.magnetic);
            }
        },
        async resetToDefaults() {
            console.log('[MagneticBuilderSettings] Resetting all models to MKF defaults...');
            await this.modelSettingsStore.reset();
            this.settingsChanged = true;
            console.log('[MagneticBuilderSettings] Models reset to defaults, winding losses set to automatic');
        }
    },
    computed: {
        // The previews belong to the new design flow; the classic builder does not list them.
        inDesignFlow() {
            return isBench();
        },
        pinsScreenOn() {
            return isPreviewFeatureOn(PreviewFeature.BobbinPins);
        },
        // Helper to add "Automatic" option for winding losses when manual mode is off
        skinEffectOptions() {
            if (!this.modelSettingsStore.coilEnableUserWindingLossesModels) {
                return { 'Automatic': 'Automatic' };
            }
            return this.modelSettingsStore.availableWindingSkinEffectModels;
        },
        proximityEffectOptions() {
            if (!this.modelSettingsStore.coilEnableUserWindingLossesModels) {
                return { 'Automatic': 'Automatic' };
            }
            return this.modelSettingsStore.availableWindingProximityEffectModels;
        },
        // Core losses options with loading/error states
        coreLossesOptions() {
            if (this.modelSettingsStore.availableCoreLossesMethodsLoading) {
                return { 'Loading...': 'Loading...' };
            }
            if (this.modelSettingsStore.availableCoreLossesMethodsError || this.modelSettingsStore.availableCoreLossesMethods.length === 0) {
                return { 'No material selected': 'No material selected' };
            }
            const options = {};
            this.modelSettingsStore.availableCoreLossesMethods.forEach(m => {
                options[m.displayName] = m.displayName;
            });
            return options;
        },
        isCoreLossesDisabled() {
            return this.modelSettingsStore.availableCoreLossesMethodsLoading || 
                   this.modelSettingsStore.availableCoreLossesMethods.length === 0 ||
                   !this.masStore?.mas?.magnetic?.core;
        }
    },
    watch: {
        'masStore.mas.magnetic.core': {
            immediate: true,
            handler(newCore, oldCore) {
                if (newCore !== oldCore && this.modelSettingsStore.isInitialized) {
                    this.modelSettingsStore.fetchAvailableCoreLossesMethods(this.masStore?.mas?.magnetic);
                }
            }
        }
    },
    mounted() {
        this.initializeModels();
        this.engineDiagnosticsStore.loadFromEngine().catch((error) => {
            console.error('[Settings] engine settings could not be read:', error);
        });
    },
    created() {
    }
}
</script>


<template>
    <Dialog
        :visible="visible"
        @update:visible="(v) => $emit('update:visible', v)"
        :modal="true"
        :draggable="false"
        :data-cy="modalName"
        :style="{ width: 'min(90vw, 720px)' }"
        :pt="{ root: { class: 'settings' } }">
        <template #header>
            <div class="d-flex align-items-center">
                <i class="pi pi-cog text-primary mr-2 text-xl"></i>
                <h5 data-cy="settingsModal-notification-text" class="modal-title text-white mb-0">Settings</h5>
            </div>
        </template>
        <div class="modal-body px-4 py-3">
                    <!-- Core Selection Section -->
                    <div class="mb-3">
                        <h6 class="settings-quiet text-uppercase small font-bold mb-3">Core Selection</h6>
                        
                        <div class="setting-item d-flex justify-content-between align-items-center py-2 border-bottom border-secondary">
                            <div>
                                <span class="text-white">Only cores in stock</span>
                            </div>
                            <div class="form-check form-switch">
                                <input 
                                    data-cy="Settings-Modal-with-without-stock-button"
                                    class="form-check-input custom-switch" 
                                    type="checkbox" 
                                    role="switch"
                                    :checked="localData.useOnlyCoresInStock"
                                    @change="onSettingChanged('useOnlyCoresInStock')"
                                >
                            </div>
                        </div>

                        <div class="setting-item d-flex justify-content-between align-items-center py-2 border-bottom border-secondary">
                            <div>
                                <span class="text-white">Allow distributed gaps</span>
                            </div>
                            <div class="form-check form-switch">
                                <input 
                                    class="form-check-input custom-switch" 
                                    type="checkbox" 
                                    role="switch"
                                    :checked="localData.allowDistributedGaps"
                                    @change="onSettingChanged('allowDistributedGaps')"
                                >
                            </div>
                        </div>

                        <div class="setting-item d-flex justify-content-between align-items-center py-2 border-bottom border-secondary">
                            <div>
                                <span class="text-white">Allow core stacking</span>
                            </div>
                            <div class="form-check form-switch">
                                <input 
                                    class="form-check-input custom-switch" 
                                    type="checkbox" 
                                    role="switch"
                                    :checked="localData.allowStacks"
                                    @change="onSettingChanged('allowStacks')"
                                >
                            </div>
                        </div>

                        <div class="setting-item d-flex justify-content-between align-items-center py-2">
                            <div>
                                <span class="text-white">Allow toroidal cores</span>
                            </div>
                            <div class="form-check form-switch">
                                <input 
                                    class="form-check-input custom-switch" 
                                    type="checkbox" 
                                    role="switch"
                                    :checked="localData.allowToroidalCores"
                                    @change="onSettingChanged('allowToroidalCores')"
                                >
                            </div>
                        </div>
                    </div>

                    <!-- Core Adviser Section -->
                    <div class="mb-3">
                        <h6 class="settings-quiet text-uppercase small font-bold mb-3">Core Adviser</h6>

                        <div class="setting-item d-flex justify-content-between align-items-center py-2" :class="engineDiagnosticsStore.coreAdviserEnableTemperatureFilter ? 'border-bottom border-secondary' : ''">
                            <div>
                                <span class="text-white">Enable temperature filter</span>
                            </div>
                            <div class="form-check form-switch">
                                <input
                                    data-cy="Settings-Modal-temperature-filter-switch"
                                    class="form-check-input custom-switch"
                                    type="checkbox"
                                    role="switch"
                                    :disabled="engineDiagnosticsStore.coreAdviserEnableTemperatureFilter === null"
                                    :checked="engineDiagnosticsStore.coreAdviserEnableTemperatureFilter === true"
                                    @change="onTemperatureFilterToggled()"
                                >
                            </div>
                        </div>

                        <div v-if="engineDiagnosticsStore.coreAdviserEnableTemperatureFilter" class="setting-item d-flex justify-content-between align-items-center py-2">
                            <div>
                                <span class="text-white">Maximum temperature (°C)</span>
                            </div>
                            <input
                                type="number"
                                class="form-control form-control-sm bg-dark text-white border-secondary"
                                style="width: 80px"
                                data-cy="Settings-Modal-maximum-temperature-input"
                                :value="engineDiagnosticsStore.coreAdviserMaximumTemperature"
                                :min="25" :max="300" :step="5"
                                @change="onMaxTemperatureChanged($event.target.value)"
                            >
                        </div>
                    </div>

                    <!-- Layout (ABT #1121): the same choice MagneticBuilder's own dialog offers. The bench has one layout. -->
                    <div v-if="designFlow !== DesignFlow.Bench" class="setting-item d-flex justify-content-between align-items-center py-3 border-bottom border-secondary">
                        <div>
                            <h6 class="text-white mb-1">Layout</h6>
                            <small class="settings-quiet">{{ layoutDescriptions[magneticBuilderSettingsStore.layout] }}</small>
                        </div>
                        <select
                            data-cy="MagneticBuilderSettingsModal-layout-select"
                            class="builder-layout-select"
                            :value="magneticBuilderSettingsStore.layout"
                            @change="layoutChanged"
                        >
                            <option v-for="(label, key) in layoutOptions" :key="key" :value="key">{{ label }}</option>
                        </select>
                    </div>

                    <!-- Preferences (profile, ABT #1099) -->
                    <div class="mb-3">
                        <UserPreferencesSettings dataTestLabel="MagneticBuilderSettingsModal" @changed="settingsChanged = true" />
                    </div>

                    <!-- Display Section -->
                    <div class="mb-3">
                        <h6 class="settings-quiet text-uppercase small font-bold mb-3">Display</h6>
                        
                        <div class="setting-item d-flex justify-content-between align-items-center py-2 border-bottom border-secondary">
                            <div>
                                <span class="text-white">Advanced mode</span>
                            </div>
                            <div class="form-check form-switch">
                                <input 
                                    data-cy="Settings-Modal-bar-spider-button"
                                    class="form-check-input custom-switch" 
                                    type="checkbox" 
                                    role="switch"
                                    :checked="localData.advancedMode"
                                    @change="onSettingChanged('advancedMode')"
                                >
                            </div>
                        </div>

                        <div class="setting-item d-flex justify-content-between align-items-center py-2 border-bottom border-secondary">
                            <div>
                                <span class="text-white">Auto re-draw</span>
                            </div>
                            <div class="form-check form-switch">
                                <input 
                                    class="form-check-input custom-switch" 
                                    type="checkbox" 
                                    role="switch"
                                    :checked="localData.autoRedraw"
                                    @change="onSettingChanged('autoRedraw')"
                                >
                            </div>
                        </div>

                        <div class="setting-item d-flex justify-content-between align-items-center py-2 border-bottom border-secondary">
                            <div>
                                <span class="text-white">3D Visualization</span>
                            </div>
                            <div class="form-check form-switch">
                                <input
                                    :data-cy="dataTestLabel + '-Settings-Modal-enable-visualization-button'"
                                    class="form-check-input custom-switch"
                                    type="checkbox"
                                    role="switch"
                                    :checked="localData.enableVisualizers"
                                    @change="onMagneticBuilderSettingChanged('enableVisualizers')"
                                >
                            </div>
                        </div>

                        <div class="setting-item d-flex justify-content-between align-items-center py-2 border-bottom border-secondary">
                            <div>
                                <span class="text-white">Real winding</span>
                                <small class="d-block settings-quiet">
                                    Draw the coil as it is actually wound — continuous conductor with leads,
                                    pitch and dragbacks — in both the 2D and 3D views. Slower to build.
                                </small>
                            </div>
                            <div class="form-check form-switch">
                                <input
                                    :data-cy="dataTestLabel + '-Settings-Modal-real-winding-button'"
                                    class="form-check-input custom-switch"
                                    type="checkbox"
                                    role="switch"
                                    :checked="localData.useRealWindingGeometry"
                                    @change="onSettingChanged('useRealWindingGeometry')"
                                >
                            </div>
                        </div>

                        <div class="setting-item d-flex justify-content-between align-items-center py-2 border-bottom border-secondary">
                            <div>
                                <span class="text-white">Interactive graphs</span>
                            </div>
                            <div class="form-check form-switch">
                                <input 
                                    class="form-check-input custom-switch" 
                                    type="checkbox" 
                                    role="switch"
                                    :checked="localData.enableGraphs"
                                    @change="onMagneticBuilderSettingChanged('enableGraphs')"
                                >
                            </div>
                        </div>

                        <div v-if="designFlow !== DesignFlow.Bench" class="setting-item d-flex justify-content-between align-items-center py-2">
                            <div>
                                <span class="text-white">Sidebar menu</span>
                            </div>
                            <div class="form-check form-switch">
                                <input 
                                    class="form-check-input custom-switch" 
                                    type="checkbox" 
                                    role="switch"
                                    :checked="localData.enableSubmenu"
                                    @change="onMagneticBuilderSettingChanged('enableSubmenu')"
                                >
                            </div>
                        </div>
                    </div>

                    <!-- Simulation Section -->
                    <div class="mb-2">
                        <h6 class="settings-quiet text-uppercase small font-bold mb-3">Simulation</h6>
                        
                        <div class="setting-item d-flex justify-content-between align-items-center py-2 border-bottom border-secondary">
                            <div>
                                <span class="text-white">Enable simulation</span>
                            </div>
                            <div class="form-check form-switch">
                                <input 
                                    data-cy="Settings-Modal-enable-simulation-button"
                                    class="form-check-input custom-switch" 
                                    type="checkbox" 
                                    role="switch"
                                    :checked="localData.enableSimulation"
                                    @change="onMagneticBuilderSettingChanged('enableSimulation')"
                                >
                            </div>
                        </div>

                        <div v-if="localData.enableSimulation" class="setting-item d-flex justify-content-between align-items-center py-2">
                            <div>
                                <span class="text-white">Auto simulation</span>
                            </div>
                            <div class="form-check form-switch">
                                <input 
                                    class="form-check-input custom-switch" 
                                    type="checkbox" 
                                    role="switch"
                                    :checked="localData.enableAutoSimulation"
                                    @change="onMagneticBuilderSettingChanged('enableAutoSimulation')"
                                >
                            </div>
                        </div>
                    </div>

                    <!-- Simulation Models Section -->
                    <div class="mb-2" v-if="modelSettingsStore.isInitialized">
                        <h6 class="settings-quiet text-uppercase small font-bold mb-3">Simulation Models</h6>
                        
                        <!-- Magnetic Field Strength Model -->
                        <div class="setting-item py-2 border-bottom border-secondary">
                            <label class="text-white mb-1 d-block small">Magnetic Field Strength Model</label>
                            <ElementFromList
                                :name="'magneticFieldStrengthModel'"
                                :replaceTitle="''"
                                :options="modelSettingsStore.availableMagneticFieldStrengthModels"
                                :titleSameRow="false"
                                v-model="modelSettingsStore"
                                :labelWidthProportionClass="'col-0'"
                                :valueWidthProportionClass="'col-12'"
                                :valueBgColor="'transparent'"
                                :textColor="'var(--p-white)'"
                                @update="(name, value) => onModelChanged(name, value)"
                            />
                        </div>

                        <!-- Fringing Effect Model -->
                        <div class="setting-item py-2 border-bottom border-secondary">
                            <label class="text-white mb-1 d-block small">Fringing Effect Model</label>
                            <ElementFromList
                                :name="'magneticFieldStrengthFringingEffectModel'"
                                :replaceTitle="''"
                                :options="modelSettingsStore.availableFringingEffectModels"
                                :titleSameRow="false"
                                v-model="modelSettingsStore"
                                :labelWidthProportionClass="'col-0'"
                                :valueWidthProportionClass="'col-12'"
                                :valueBgColor="'transparent'"
                                :textColor="'var(--p-white)'"
                                @update="(name, value) => onModelChanged(name, value)"
                            />
                        </div>

                        <!-- Reluctance Model -->
                        <div class="setting-item py-2 border-bottom border-secondary">
                            <label class="text-white mb-1 d-block small">Reluctance Model</label>
                            <ElementFromList
                                :name="'reluctanceModel'"
                                :replaceTitle="''"
                                :options="modelSettingsStore.availableReluctanceModels"
                                :titleSameRow="false"
                                v-model="modelSettingsStore"
                                :labelWidthProportionClass="'col-0'"
                                :valueWidthProportionClass="'col-12'"
                                :valueBgColor="'transparent'"
                                :textColor="'var(--p-white)'"
                                @update="(name, value) => onModelChanged(name, value)"
                            />
                        </div>

                        <!-- Manual Winding Losses Model Selection Toggle -->
                        <div class="setting-item d-flex justify-content-between align-items-center py-2 border-bottom border-secondary">
                            <div>
                                <span class="text-white">Manual wire losses models</span>
                                <small class="settings-quiet d-block">Override automatic model selection</small>
                            </div>
                            <div class="form-check form-switch">
                                <input 
                                    class="form-check-input custom-switch" 
                                    type="checkbox" 
                                    role="switch"
                                    :checked="modelSettingsStore.coilEnableUserWindingLossesModels"
                                    @change="onModelChanged('coilEnableUserWindingLossesModels', $event.target.checked)"
                                >
                            </div>
                        </div>

                        <!-- Skin Effect Losses Model -->
                        <div class="setting-item py-2 border-bottom border-secondary">
                            <label class="text-white mb-1 d-block small">Skin Effect Model</label>
                            <ElementFromList
                                :name="'windingSkinEffectLossesModel'"
                                :replaceTitle="''"
                                :options="skinEffectOptions"
                                :titleSameRow="false"
                                v-model="modelSettingsStore"
                                :labelWidthProportionClass="'col-0'"
                                :valueWidthProportionClass="'col-12'"
                                :valueBgColor="'transparent'"
                                :textColor="modelSettingsStore.coilEnableUserWindingLossesModels ? 'var(--p-white)' : 'var(--p-secondary)'"
                                :disabled="!modelSettingsStore.coilEnableUserWindingLossesModels"
                                @update="(name, value) => onModelChanged(name, modelSettingsStore.coilEnableUserWindingLossesModels ? value : modelSettingsStore.windingSkinEffectLossesModel)"
                            />
                        </div>

                        <!-- Proximity Effect Losses Model -->
                        <div class="setting-item py-2 border-bottom border-secondary">
                            <label class="text-white mb-1 d-block small">Proximity Effect Model</label>
                            <ElementFromList
                                :name="'windingProximityEffectLossesModel'"
                                :replaceTitle="''"
                                :options="proximityEffectOptions"
                                :titleSameRow="false"
                                v-model="modelSettingsStore"
                                :labelWidthProportionClass="'col-0'"
                                :valueWidthProportionClass="'col-12'"
                                :valueBgColor="'transparent'"
                                :textColor="modelSettingsStore.coilEnableUserWindingLossesModels ? 'var(--p-white)' : 'var(--p-secondary)'"
                                :disabled="!modelSettingsStore.coilEnableUserWindingLossesModels"
                                @update="(name, value) => onModelChanged(name, modelSettingsStore.coilEnableUserWindingLossesModels ? value : modelSettingsStore.windingProximityEffectLossesModel)"
                            />
                        </div>

                        <!-- Core Losses Model -->
                        <div class="setting-item py-2 border-bottom border-secondary">
                            <label class="text-white mb-1 d-block small">Core Losses Model</label>
                            <ElementFromList
                                :name="'coreLossesModel'"
                                :replaceTitle="''"
                                :options="coreLossesOptions"
                                :titleSameRow="false"
                                v-model="modelSettingsStore"
                                :labelWidthProportionClass="'col-0'"
                                :valueWidthProportionClass="'col-12'"
                                :valueBgColor="'transparent'"
                                :textColor="isCoreLossesDisabled ? 'var(--p-secondary)' : 'var(--p-white)'"
                                :disabled="isCoreLossesDisabled"
                                @update="(name, value) => onModelChanged(name, value)"
                            />
                            <small class="settings-quiet" v-if="modelSettingsStore.availableCoreLossesMethodsError">
                                {{ modelSettingsStore.availableCoreLossesMethodsError }}
                            </small>
                        </div>

                        <!-- DC bias in core losses (ABT #2208): shown only when the engine reports the setting -->
                        <div class="setting-item py-2 border-bottom border-secondary d-flex justify-content-between align-items-center"
                             v-if="modelSettingsStore.coreLossesDcBiasEnabled !== null">
                            <div>
                                <span class="text-white">Core Losses Under DC Bias</span>
                                <small class="settings-quiet d-block">Scale core losses by the material's permeability drop under the DC field, where its data has one</small>
                            </div>
                            <div class="form-check form-switch">
                                <input
                                    class="form-check-input custom-switch"
                                    type="checkbox"
                                    role="switch"
                                    :data-cy="dataTestLabel + '-Settings-Modal-core-losses-dc-bias-switch'"
                                    :checked="modelSettingsStore.coreLossesDcBiasEnabled"
                                    @change="onModelChanged('coreLossesDcBiasEnabled', $event.target.checked)"
                                >
                            </div>
                        </div>

                        <!-- Core losses from the core's flux density map (ABT #2534): shown only when the engine reports the setting -->
                        <div class="setting-item py-2 border-bottom border-secondary d-flex justify-content-between align-items-center"
                             v-if="modelSettingsStore.coreLossesFluxDensityDistribution !== null">
                            <div>
                                <span class="text-white">Core Losses From Distributed Flux Density</span>
                                <small class="settings-quiet d-block">Price every piece of the core at its own flux density (corners, flanges, the field across a toroid) instead of one effective value. Slower: about 10x per simulation</small>
                            </div>
                            <div class="form-check form-switch">
                                <input
                                    class="form-check-input custom-switch"
                                    type="checkbox"
                                    role="switch"
                                    :data-cy="dataTestLabel + '-Settings-Modal-core-losses-distributed-flux-density-switch'"
                                    :checked="modelSettingsStore.coreLossesFluxDensityDistribution === 'DISTRIBUTED'"
                                    @change="onModelChanged('coreLossesFluxDensityDistribution', $event.target.checked ? 'DISTRIBUTED' : 'EFFECTIVE_PARAMETERS')"
                                >
                            </div>
                        </div>

                        <!-- Stray Capacitance Model -->
                        <div class="setting-item py-2 border-bottom border-secondary">
                            <label class="text-white mb-1 d-block small">Stray Capacitance Model</label>
                            <ElementFromList
                                :name="'strayCapacitanceModel'"
                                :replaceTitle="''"
                                :options="modelSettingsStore.availableStrayCapacitanceModels"
                                :titleSameRow="false"
                                v-model="modelSettingsStore"
                                :labelWidthProportionClass="'col-0'"
                                :valueWidthProportionClass="'col-12'"
                                :valueBgColor="'transparent'"
                                :textColor="'var(--p-white)'"
                                @update="(name, value) => onModelChanged(name, value)"
                            />
                        </div>

                        <!-- Field Plot Resolution -->
                        <div class="setting-item py-2">
                            <label class="text-white mb-1 d-block small">Field Plot Resolution</label>
                            <div class="d-flex justify-content-between align-items-center mb-1">
                                <small class="settings-quiet">Horizontal (X)</small>
                                <span class="text-primary font-bold small">{{ modelSettingsStore.painterNumberPointsX }}</span>
                            </div>
                            <input
                                type="range"
                                class="form-range mb-2"
                                min="10"
                                max="200"
                                step="5"
                                v-model.number="modelSettingsStore.painterNumberPointsX"
                            >
                            <div class="d-flex justify-content-between align-items-center mb-1">
                                <small class="settings-quiet">Vertical (Y)</small>
                                <span class="text-primary font-bold small">{{ modelSettingsStore.painterNumberPointsY }}</span>
                            </div>
                            <input
                                type="range"
                                class="form-range"
                                min="10"
                                max="200"
                                step="5"
                                v-model.number="modelSettingsStore.painterNumberPointsY"
                            >
                            <small class="text-white d-block mt-1" style="opacity: 0.7">Higher values = finer plots but slower rendering</small>
                        </div>
                    </div>

                    <!-- Advanced Section: explicit opt-ins for debugging and prospecting -->
                    <div class="mb-3">
                        <h6 class="settings-quiet text-uppercase small font-bold mb-3">Advanced</h6>

                        <div class="setting-item d-flex justify-content-between align-items-center py-2 border-bottom border-secondary">
                            <div v-tooltip.top="'Off by default. When on, MKF evaluates a core material where its data does not reach: core losses at a frequency outside the fitted Steinmetz range (or between its ranges), or at a temperature at or above the material\'s Curie point. The same loss model is extrapolated, so the numbers are not backed by data. Every such use is reported as a warning in the Engine log panel. It applies to the analyses and simulations you run by hand only: the advisers (core, wire, coil, magnetic and the cross-referencers) never extrapolate, whatever this switch says. Use it for debugging and prospecting, not for design decisions. Not kept after a reload.'">
                                <span class="text-white">Allow use outside material data range (extrapolate, with warnings)</span>
                                <small class="text-white d-block" style="opacity: 0.7">Off: MKF refuses such materials. On: extrapolated analysis and simulation results, each one logged as a warning; advisers never extrapolate</small>
                            </div>
                            <div class="form-check form-switch">
                                <input
                                    data-cy="Settings-Modal-allow-material-data-extrapolation-switch"
                                    class="form-check-input custom-switch"
                                    type="checkbox"
                                    role="switch"
                                    :checked="engineDiagnosticsStore.allowMaterialDataExtrapolation"
                                    @change="onAllowMaterialDataExtrapolationToggled()"
                                >
                            </div>
                        </div>

                        <div class="setting-item d-flex justify-content-between align-items-center py-2" :class="localData.showEngineLog ? 'border-bottom border-secondary' : ''">
                            <div v-tooltip.top="'Shows the warnings and log lines MKF itself records during engine calls (for example each material-data extrapolation), in a collapsible panel at the bottom left.'">
                                <span class="text-white">Engine log panel</span>
                                <small class="text-white d-block" style="opacity: 0.7">MKF warnings and log after each engine call, for advanced users</small>
                            </div>
                            <div class="form-check form-switch">
                                <input
                                    data-cy="Settings-Modal-engine-log-switch"
                                    class="form-check-input custom-switch"
                                    type="checkbox"
                                    role="switch"
                                    :checked="localData.showEngineLog"
                                    @change="onShowEngineLogToggled()"
                                >
                            </div>
                        </div>

                        <div v-if="localData.showEngineLog" class="setting-item d-flex justify-content-between align-items-center py-2">
                            <div>
                                <span class="text-white">Lowest level shown</span>
                            </div>
                            <select
                                data-cy="Settings-Modal-engine-log-level-select"
                                class="builder-layout-select"
                                :value="localData.engineLogLevel"
                                @change="onEngineLogLevelChanged($event.target.value)"
                            >
                                <option v-for="level in engineLogLevels" :key="level" :value="level">{{ level }}</option>
                            </select>
                        </div>

                        <small v-if="engineSettingError || engineDiagnosticsStore.settingsError" data-cy="Settings-Modal-engine-setting-error" class="text-danger d-block mt-1">
                            {{ engineSettingError || engineDiagnosticsStore.settingsError }}
                        </small>
                    </div>

                    <!-- Previews: features released behind a switch while they are tried (Alf, 2026-12-19). -->
                    <div v-if="inDesignFlow" class="mb-3">
                        <h6 class="settings-quiet text-uppercase small font-bold mb-3">Previews</h6>

                        <div class="setting-item d-flex justify-content-between align-items-center py-2">
                            <div>
                                <span class="text-white">Pin screen</span>
                                <small class="text-white d-block" style="opacity: 0.7">The pins of the bobbin and the pin of each winding end, from Verify and from the bench's Arrangement. Kept in this browser</small>
                            </div>
                            <div class="form-check form-switch">
                                <input
                                    :data-cy="dataTestLabel + '-Settings-Modal-pins-screen-switch'"
                                    class="form-check-input custom-switch"
                                    type="checkbox"
                                    role="switch"
                                    :checked="pinsScreenOn"
                                    @change="onPinsScreenToggled()"
                                >
                            </div>
                        </div>
                    </div>

                    <!-- Developer Section -->
                    <div class="mb-2">
                        <h6 class="settings-quiet text-uppercase small font-bold mb-3">Developer</h6>

                        <div class="setting-item d-flex justify-content-between align-items-center py-2">
                            <div>
                                <span class="text-white">Debug console</span>
                                <small class="text-white d-block" style="opacity: 0.7">Show floating console for MKF logs</small>
                            </div>
                            <div class="form-check form-switch">
                                <input
                                    class="form-check-input custom-switch"
                                    type="checkbox"
                                    role="switch"
                                    :checked="localData.enableDebugConsole"
                                    @change="onSettingChanged('enableDebugConsole')"
                                >
                            </div>
                        </div>
                    </div>
                </div>
        <template #footer>
            <button
                data-cy="Settings-Modal-reset-defaults-button"
                class="settings-reset p-button p-button-outlined p-button-secondary px-4 mr-2"
                @click="resetToDefaults"
            >
                Reset to Defaults
            </button>
            <button
                data-cy="Settings-Modal-update-settings-button"
                class="p-button p-button-primary px-4"
                @click="onSettingsUpdated"
            >
                Done
            </button>
        </template>
    </Dialog>
</template>

<style scoped>
.builder-layout-select {
    flex: 0 0 auto;
    max-width: 15rem;
    padding: 0.3rem 0.5rem;
    background-color: var(--p-gray-800);
    color: var(--p-gray-100);
    border: 1px solid var(--p-secondary);
    border-radius: var(--p-border-radius);
    font-size: 0.85rem;
}

.builder-layout-select:focus {
    outline: none;
    border-color: var(--p-primary);
}

.settings {
    z-index: 9999;
}

.custom-switch {
    width: 2.5em;
    height: 1.25em;
    cursor: pointer;
}

.custom-switch:checked {
    background-color: var(--p-primary);
    border-color: var(--p-primary);
}

.custom-switch:focus {
    box-shadow: 0 0 0 0.25rem rgba(var(--p-primary-rgb), 0.25);
}

.setting-item:hover {
    background-color: rgba(var(--p-white-rgb), 0.03);
    margin-left: -0.5rem;
    margin-right: -0.5rem;
    padding-left: 0.5rem;
    padding-right: 0.5rem;
    border-radius: 0.375rem;
}

/* Headings and help: the theme's secondary colour is a background colour, too dark to read here (ABT #3926). */
.settings-quiet {
    color: var(--p-gray-400);
}

.p-button-primary {
    color: var(--p-dark) !important;
}

.settings-reset {
    color: var(--p-gray-400) !important;
    border-color: var(--p-gray-600) !important;
}

.settings-modal-bg {
    background: var(--p-dark);
}
</style>