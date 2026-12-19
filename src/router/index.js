import { createRouter, createWebHistory } from 'vue-router'
import { isBench } from '../assets/js/designFlow.js'
import { PreviewFeature, isPreviewFeatureOn } from '../assets/js/previewFeatures.js'
import { useStateStore } from '../stores/state'
import { useLocalDesignsStore } from '../stores/localDesigns'

const routes = [
    {
        path: '/',
        name: 'Home',
        component: () => import('../views/Home.vue')
    },
    {
        path: '/engine_loader',
        name: 'EngineLoader',
        component: () => import('../views/EngineLoader.vue')
    },
    {
        path: '/cookie_policy',
        name: 'CookiePolicy',
        component: () => import('../views/CookiePolicy.vue')
    },
    {
        path: '/legal_notice',
        name: 'LegalNotice',
        component: () => import('../views/LegalNotice.vue')
    },
    {
        path: '/terms',
        name: 'TermsOfService',
        component: () => import('../views/TermsOfService.vue')
    },
    {
        path: '/magnetic_tool',
        name: 'MagneticTool',
        component: () => import('../views/MagneticTool.vue')
    },
    {
        // The Build bench of the design-flow redesign. Reached only when the easter egg in the footer
        // switched this browser to the bench; otherwise the classic builder opens.
        path: '/build',
        name: 'BuildBench',
        component: () => import('../views/BuildBench.vue'),
        beforeEnter: () => (isBench() ? true : { path: '/magnetic_tool' }),
    },
    {
        // The pins of the bobbin (ABT #3611), part of Build: from Verify's "Add pins" and the bench's Arrangement.
        path: '/build/pins',
        name: 'BobbinPins',
        component: () => import('../views/BobbinPinsStage.vue'),
        // A preview behind a switch in Settings (Alf, 2026-12-19): switched off, Build opens instead.
        beforeEnter: () => {
            if (!isBench()) return { path: '/magnetic_tool' };
            return isPreviewFeatureOn(PreviewFeature.BobbinPins) ? true : { name: 'BuildBench' };
        },
    },
    {
        // The Specify stage of the design-flow redesign (P11), on the same switch as the bench.
        path: '/specify',
        name: 'SpecifyStage',
        component: () => import('../views/SpecifyStage.vue'),
        beforeEnter: () => (isBench() ? true : { path: '/wizards_landing' }),
    },
    {
        // The Library of the design-flow redesign (P15): shapes, materials, wires and catalogue parts.
        path: '/library',
        name: 'LibraryPage',
        component: () => import('../views/LibraryPage.vue'),
        beforeEnter: () => (isBench() ? true : { path: '/catalog' }),
    },
    {
        // The Release stage of the design-flow redesign (P14): every download in one place.
        path: '/release',
        name: 'ReleaseStage',
        component: () => import('../views/ReleaseStage.vue'),
        beforeEnter: () => (isBench() ? true : { path: '/magnetic_tool' }),
    },
    {
        // The Verify stage of the design-flow redesign (P13): the design checked whole.
        path: '/verify',
        name: 'VerifyStage',
        component: () => import('../views/VerifyStage.vue'),
        beforeEnter: () => (isBench() ? true : { path: '/magnetic_tool' }),
    },
    {
        // The Explore stage of the design-flow redesign (P12): candidates, compare, cores like the design's.
        path: '/explore',
        name: 'ExploreStage',
        component: () => import('../views/ExploreStage.vue'),
        beforeEnter: () => (isBench() ? true : { path: '/magnetic_tool' }),
    },
    {
        // Winding Studio dev harness (winding-studio feature branch): mounts
        // the studio without the builder machinery, for development + e2e.
        path: '/winding_studio_dev',
        name: 'WindingStudioDev',
        component: () => import('../views/WindingStudioDev.vue')
    },
    {
        path: '/insulation_adviser',
        name: 'InsulationAdviser',
        component: () => import('../views/InsulationAdviser.vue')
    },
    {
        path: '/core_studio',
        name: 'CoreStudio',
        component: () => import('../views/CoreStudio.vue')
    },


    {
        path: '/catalog_tool',
        name: 'CatalogTool',
        component: () => import('../views/CatalogTool.vue')
    },
    {
        path: '/catalog',
        name: 'Catalog',
        component: () => import('../views/Catalog.vue')
    },
    {
        path: '/magnetic_viewer',
        name: 'MagneticViewer',
        component: () => import('../views/MagneticViewer.vue')
    },

    {
        path: '/wizards',
        name: 'Wizards',
        component: () => import('../views/Wizards.vue')
    },
    {
        path: '/wizards_landing',
        name: 'WizardsLanding',
        component: () => import('../views/WizardsLanding.vue')
    },


    // {
    //     path: '/dune',
    //     name: 'Dune',
    //     component: () => import('../views/Dune.vue')
    // },
    {
        path: '/cross_referencer_selection',
        name: 'CrossReferencerSelection',
        component: () => import('../views/CrossReferencerSelections/CrossReferencerSelectionFairRite.vue')
    },
    {
        path: '/core_cross_referencer_fair_rite',
        name: 'CoreCrossReferencerFairRite',
        component: () => import('../views/CrossReferencers/CrossReferencerFairRite.vue')
    },
    {
        path: '/core_material_cross_referencer_fair_rite',
        name: 'CoreMaterialCrossReferencerFairRite',
        component: () => import('../views/CrossReferencers/CrossReferencerFairRite.vue')
    },
    {
        path: '/core_shape_cross_referencer_fair_rite',
        name: 'CoreShapeCrossReferencerFairRite',
        component: () => import('../views/CrossReferencers/CrossReferencerFairRite.vue')
    },
    {
        path: '/core_cross_referencer',
        name: 'CoreCrossReferencer',
        component: () => import('../views/CrossReferencers/CrossReferencer.vue')
    },
    {
        path: '/core_material_cross_referencer',
        name: 'CoreMaterialCrossReferencer',
        component: () => import('../views/CrossReferencers/CrossReferencer.vue')
    },
    {
        path: '/core_shape_cross_referencer',
        name: 'CoreShapeCrossReferencer',
        component: () => import('../views/CrossReferencers/CrossReferencer.vue')
    },
    {
        path: '/designs',
        name: 'MyDesigns',
        component: () => import('../views/MyDesigns.vue')
    },
    {
        path: '/account',
        name: 'Account',
        component: () => import('../views/Account.vue')
    },
    {
        path: '/inventory',
        name: 'MyInventory',
        component: () => import('../views/MyInventory.vue')
    },
    {
        path: '/share/d/:token',
        name: 'SharedDesign',
        component: () => import('../views/SharedDesign.vue')
    },
    {
        path: '/share/i/:token',
        name: 'SharedInventory',
        component: () => import('../views/SharedInventory.vue')
    },
    {
        path: '/orgs',
        name: 'Organizations',
        component: () => import('../views/Organizations.vue')
    },
    {
        path: '/accept_invite',
        name: 'AcceptInvite',
        component: () => import('../views/AcceptInvite.vue')
    },
    {
        path: '/verify_email',
        name: 'VerifyEmail',
        component: () => import('../views/EmailAction.vue')
    },
    {
        path: '/reset_password',
        name: 'ResetPassword',
        component: () => import('../views/EmailAction.vue')
    },
    {
        // Catch-all: unknown paths render a blank page otherwise (vue-router
        // mounts nothing without a matching route). Send the user home.
        path: '/:pathMatch(.*)*',
        name: 'NotFound',
        redirect: '/',
    },

]
const router = createRouter({
    history: createWebHistory(),
    routes,
});

// Design flow (P11): a converter wizard opened in Specify hands its design to the magnetic tool, as it does in
// the classic app. In the flow, "Design Magnetic" (the tool opens on the builder) goes to the bench, and "Review
// Specs" (the tool opens on the requirements) comes back to Specify's requirements.
router.beforeEach((to, from) => {
    // A design loaded from a file or a kept design comes through the engine loader to the tool's builder step.
    if (!isBench() || to.name !== 'MagneticTool' || !['SpecifyStage', 'EngineLoader'].includes(from.name)) return true;
    // A design reopened from Continue goes back to the stage it was left on.
    const localDesigns = useLocalDesignsStore();
    if (from.name === 'EngineLoader' && localDesigns.pendingStage != null) {
        const stage = localDesigns.pendingStage;
        localDesigns.pendingStage = null;
        return stage;
    }
    const subsection = useStateStore().getCurrentToolState()?.subsection;
    if (subsection === 'magneticBuilder') return { name: 'BuildBench' };
    if (subsection === 'designRequirements' || subsection === 'operatingPoints') return { name: 'SpecifyStage', query: { view: 'requirements' } };
    return true;
});


export default router
