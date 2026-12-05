<script setup>
import CmcWizard from './CmcWizard.vue'
import DmcWizard from './DmcWizard.vue'
import FlybackWizard from './FlybackWizard.vue'
import BuckBoostWizard from './BuckBoostWizard.vue'
import SepicWizard from './SepicWizard.vue'
import IsolatedBuckBoostWizard from './IsolatedBuckBoostWizard.vue'
import PushPullWizard from './PushPullWizard.vue'
import ForwardWizard from './ForwardWizard.vue'
import PfcWizard from './PfcWizard.vue'
import DabWizard from './DabWizard.vue'
import LlcWizard from './LlcWizard.vue'
import CllcWizard from './CllcWizard.vue'
import PsfbWizard from './PsfbWizard.vue'
import PshbWizard from './PshbWizard.vue'
import AhbWizard from './AhbWizard.vue'
import CukWizard from './CukWizard.vue'
import ZetaWizard from './ZetaWizard.vue'
import FourSwitchBuckBoostWizard from './FourSwitchBuckBoostWizard.vue'
import WeinbergWizard from './WeinbergWizard.vue'
import ClllcWizard from './ClllcWizard.vue'
import SrcWizard from './SrcWizard.vue'
import ViennaWizard from './ViennaWizard.vue'
import CurrentTransformerWizard from './CurrentTransformerWizard.vue'
</script>

<script>
/**
 * The converter wizard chosen in the state store ($stateStore.getCurrentWizard()), one of the 27. Shared by the
 * classic Wizards page and the design flow's Specify stage (design-flow P11), so both mount the same wizard with
 * the same data-cy labels.
 */
export default {}
</script>

<template>
    <div class="wizard-host">
            <CmcWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.CommonModeChoke"
                :dataTestLabel="'CmcWizard'"
            />
            <DmcWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.DifferentialModeChoke"
                :dataTestLabel="'DmcWizard'"
            />
            <FlybackWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.Flyback"
                :dataTestLabel="'FlybackWizard'"
            />
            <BuckBoostWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.Buck"
                :converterName="'Buck'"
                :dataTestLabel="'BuckWizard'"
            />
            <BuckBoostWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.Boost"
                :converterName="'Boost'"
                :dataTestLabel="'BoostWizard'"
            />
            <SepicWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.Sepic"
                :dataTestLabel="'SepicWizard'"
            />
            <IsolatedBuckBoostWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.IsolatedBuck"
                :converterName="'Isolated Buck'"
                :dataTestLabel="'IsolatedBuckWizard'"
            />
            <IsolatedBuckBoostWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.IsolatedBuckBoost"
                :converterName="'Isolated Buck-Boost'"
                :dataTestLabel="'IsolatedBuckBoostWizard'"
            />
            <PushPullWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.PushPull"
                :converterName="'Push-Pull'"
                :dataTestLabel="'PushPullWizard'"
            />
            <ForwardWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.SingleSwitchForward"
                :converterName="'Single-Switch Forward'"
                :dataTestLabel="'SingleSwitchForwardWizard'"
            />
            <ForwardWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.TwoSwitchForward"
                :converterName="'Two-Switch Forward'"
                :dataTestLabel="'TwoSwitchForwardWizard'"
            />
            <ForwardWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.ActiveClampForward"
                :converterName="'Active Clamp Forward'"
                :dataTestLabel="'ActiveClampForwardWizard'"
            />
            <PfcWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.Pfc"
                :dataTestLabel="'PfcWizard'"
            />
            <DabWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.DualActiveBridge"
                :dataTestLabel="'DabWizard'"
            />
            <LlcWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.LlcResonant"
                :dataTestLabel="'LlcWizard'"
            />
            <CllcWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.CllcResonant"
                :dataTestLabel="'CllcWizard'"
            />
            <PsfbWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.PhaseShiftFullBridge"
                :dataTestLabel="'PsfbWizard'"
            />
            <PshbWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.PhaseShiftHalfBridge"
                :dataTestLabel="'PshbWizard'"
            />
            <AhbWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.AsymmetricHalfBridge"
                :dataTestLabel="'AhbWizard'"
            />
            <CukWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.Cuk"
                :dataTestLabel="'CukWizard'"
            />
            <ZetaWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.Zeta"
                :dataTestLabel="'ZetaWizard'"
            />
            <FourSwitchBuckBoostWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.FourSwitchBuckBoost"
                :dataTestLabel="'FourSwitchBuckBoostWizard'"
            />
            <WeinbergWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.Weinberg"
                :dataTestLabel="'WeinbergWizard'"
            />
            <ClllcWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.Clllc"
                :dataTestLabel="'ClllcWizard'"
            />
            <SrcWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.SeriesResonant"
                :dataTestLabel="'SrcWizard'"
            />
            <ViennaWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.Vienna"
                :dataTestLabel="'ViennaWizard'"
            />
            <CurrentTransformerWizard
                v-if="$stateStore.getCurrentWizard() == $stateStore.Wizards.CurrentTransformer"
                :dataTestLabel="'CurrentTransformerWizard'"
            />
    </div>
</template>
