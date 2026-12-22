// The ways to start or reopen a design in the design flow (design-flow P15), shared by the header's New and
// Continue menus and the home page, so they do the same thing. `ctx`: { router, stateStore, userStore, masStore,
// taskQueueStore, localDesigns }.
import { loadMasIntoApp } from '/src/services/loadMasIntoApp'

const STAGE_ROUTES = Object.freeze({
    Specify: { name: 'SpecifyStage', query: { view: 'requirements' } },
    Build: { name: 'BuildBench' },
    Explore: { name: 'ExploreStage' },
    Verify: { name: 'VerifyStage' },
    Release: { name: 'ReleaseStage' },
});

/** A new, empty design of an application ('Power' or 'CommonModeChoke'); the one open now stays kept. */
function newDesign(ctx, application) {
    if (!(application in ctx.stateStore.SupportedApplications)) throw new Error(`Unknown application '${application}'`);
    ctx.localDesigns.startNew();
    ctx.masStore.resetMas('power');
    ctx.stateStore.resetMagneticTool();
    ctx.stateStore.selectWorkflow('design');
    ctx.stateStore.selectTool('agnosticTool');
    ctx.stateStore.selectApplication(ctx.stateStore.SupportedApplications[application]);
    ctx.stateStore.designLoaded();
}

export async function startFromConverter(ctx, wizardStore = null) {
    ctx.localDesigns.startNew();
    ctx.stateStore.resetMagneticTool();
    if (wizardStore != null) {
        if (!(wizardStore in ctx.stateStore.Wizards)) throw new Error(`Unknown converter wizard '${wizardStore}'`);
        ctx.stateStore.selectWorkflow('design');
        ctx.stateStore.selectWizard(ctx.stateStore.Wizards[wizardStore]);
        await ctx.router.push({ name: 'SpecifyStage', query: { view: 'converter', wizard: wizardStore } });
        return;
    }
    await ctx.router.push({ name: 'SpecifyStage', query: { view: 'converter' } });
}

export async function startFromRequirements(ctx, application) {
    newDesign(ctx, application);
    await ctx.router.push({ name: 'SpecifyStage', query: { view: 'requirements' } });
}

export async function startEmptyBench(ctx) {
    newDesign(ctx, 'Power');
    await ctx.router.push({ name: 'BuildBench' });
}

export async function startFromFile(ctx) {
    await ctx.router.push({ name: 'SpecifyStage', query: { view: 'file' } });
}

/** Opens a design kept in this browser, on the stage it was left on. */
export async function continueDesign(ctx, id) {
    const kept = ctx.localDesigns.find(id);
    if (!(kept.stage in STAGE_ROUTES)) throw new Error(`The kept design was left on an unknown stage '${kept.stage}'`);
    // The load goes through the engine loader, which then opens the tool: the router sends it to this stage instead.
    ctx.localDesigns.pendingStage = STAGE_ROUTES[kept.stage];
    try {
        await loadMasIntoApp(JSON.parse(JSON.stringify(kept.mas)), {
            masStore: ctx.masStore,
            stateStore: ctx.stateStore,
            userStore: ctx.userStore,
            taskQueueStore: ctx.taskQueueStore,
            router: ctx.router,
            route: ctx.router.currentRoute.value,
            // Until then the open design is still the one being kept: were the kept one current already, a
            // load that fails would leave the open design saving over it (ABT #3857).
            beforeReplace: () => ctx.localDesigns.open(id),
        });
    } catch (error) {
        ctx.localDesigns.pendingStage = null;
        throw error;
    }
}

export function whenSaved(time) {
    const minutes = Math.round((Date.now() - time) / 60000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} h ago`;
    return new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
