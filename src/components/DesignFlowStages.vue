<script>
import { useCandidateSearchStore } from '../stores/candidateSearch'

/**
 * The design flow's stage bar (design-flow redesign): Specify, Explore, Build, Verify, Release, with the open
 * design's name. Each stage opens its own page. Shared by every page of the flow.
 */
export const Stage = Object.freeze({
    Specify: 'specify',
    Explore: 'explore',
    Build: 'build',
    Verify: 'verify',
    Release: 'release',
});

const STAGES = Object.freeze([
    { key: Stage.Specify, label: 'Specify', route: '/specify', title: 'What the magnetic must do: a converter, requirements and operating points, or a file' },
    { key: Stage.Explore, label: 'Explore', route: '/explore', title: 'Candidate designs, two side by side, and cores like the design\'s' },
    { key: Stage.Build, label: 'Build', route: '/build', title: 'The bench: core, windings and arrangement' },
    { key: Stage.Verify, label: 'Verify', route: '/verify', title: 'The design checked whole: results, requirements and the engine\'s findings' },
    { key: Stage.Release, label: 'Release', route: '/release', title: 'Every download of the design in one place' },
]);

export default {
    props: {
        current: { type: String, required: true, validator: (value) => Object.values(Stage).includes(value) },
        designName: { type: String, default: '' },
    },
    data() {
        return { STAGES, Stage, candidateSearch: useCandidateSearchStore() };
    },
    methods: {
        async open(stage) {
            // The stage's own page does nothing; a page within the stage (Build's pin screen) goes to the stage's page.
            if (stage.key === this.current && this.$route.path === stage.route) return;
            await this.$router.push(`${import.meta.env.BASE_URL}${stage.route.slice(1)}`);
        },
    },
}
</script>

<template>
    <nav class="flow-stages" aria-label="Design stages" data-cy="DesignFlow-stages">
        <button
            v-for="(stage, index) in STAGES"
            :key="stage.key"
            type="button"
            class="flow-stage"
            :class="{ 'flow-stage-on': stage.key === current }"
            :aria-current="stage.key === current ? 'step' : null"
            :title="stage.title"
            :data-cy="'DesignFlow-stage-' + stage.key"
            @click="open(stage)"
        ><span class="flow-stage-n">{{ index + 1 }}</span>{{ stage.label }}<i v-if="stage.key === Stage.Explore && candidateSearch.loading" class="pi pi-spin pi-spinner" role="img" aria-label="Looking for candidates" title="Looking for candidates" data-cy="DesignFlow-searching"></i></button>
        <span class="flow-design" data-cy="DesignFlow-design-name">{{ designName }}</span>
        <slot />
    </nav>
</template>

<style scoped>
.flow-stages {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.35rem 1rem;
    background: var(--p-dark);
    border-bottom: 1px solid var(--p-gray-800);
}
.flow-stage {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    font: inherit;
    font-size: 1rem;
    font-weight: 650;
    color: var(--p-gray-500);
    background: var(--p-light);
    border: 0;
    padding: 0.25rem 1.2rem 0.25rem 0.9rem;
    cursor: pointer;
    clip-path: polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%, 10px 50%);
}
.flow-stage:first-of-type {
    clip-path: polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%);
}
.flow-stage:hover {
    color: var(--p-white);
}
.flow-stage-on {
    background: var(--p-primary);
    color: var(--p-dark);
    cursor: default;
}
.flow-stage-on:hover {
    color: var(--p-dark);
}
.flow-stage-n {
    display: inline-grid;
    place-items: center;
    width: 1.1rem;
    height: 1.1rem;
    border-radius: 50%;
    border: 1px solid currentColor;
    font-size: 0.7rem;
}
.flow-design {
    margin-left: auto;
    color: var(--p-gray-500);
    font-size: 0.85rem;
}

/* A phone (ABT #3605): the five stages share the width, without numbers or arrows, and the design's name goes below. */
@media (max-width: 767.98px) {
    .flow-stages {
        flex-wrap: wrap;
        gap: 2px;
        padding: 0.35rem 0.5rem;
    }
    .flow-stage,
    .flow-stage:first-of-type {
        flex: 1 1 0;
        min-width: 0;
        justify-content: center;
        padding: 0.5rem 0;
        font-size: 0.82rem;
        clip-path: none;
    }
    .flow-stage-n {
        display: none;
    }
    .flow-design {
        flex: 1 0 100%;
        margin: 0;
        padding: 0.2rem 0.4rem 0;
    }
}
</style>
