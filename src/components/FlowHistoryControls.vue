<script>
import { escapeCloses } from 'WebSharedComponents/assets/js/escapeCloses.js'
import { useFlowHistoryStore, StepKind } from '/src/stores/flowHistory.js'

/**
 * Undo, Redo and History of the design flow (design-flow plan 1, P6): one list of screens visited and changes to
 * the design. Undo and Redo walk it; a step in the list goes straight to it; "Keep this screen" keeps the screen
 * the user is on, to open again from the list. A short notice says what a move undid or redid.
 */
const NOTICE_MS = 5000;

export default {
    inject: ['flowHistory'],
    mixins: [escapeCloses((vm) => vm.open, (vm) => { vm.open = false; })],
    props: {
        dataTestLabel: { type: String, required: true },
    },
    data() {
        return {
            flow: useFlowHistoryStore(),
            StepKind,
            open: false,
            error: null,
        };
    },
    computed: {
        /** Newest first, each with its index in the list. */
        shownSteps() {
            return this.flow.steps.map((step, index) => ({ ...step, index })).reverse();
        },
        here() {
            const screen = this.flowHistory.screenLabelHere();
            return { key: this.flowHistory.screenKey(screen), label: screen.label };
        },
        isKept() {
            return this.flow.kept.some((k) => k.path === this.here.key);
        },
        undoTitle() {
            return this.flow.canUndo ? `Undo: ${this.flow.steps[this.flow.position].label}` : 'Nothing to undo';
        },
        redoTitle() {
            return this.flow.canRedo ? `Redo: ${this.flow.steps[this.flow.position + 1].label}` : 'Nothing to redo';
        },
    },
    methods: {
        async go(index) {
            const from = this.flow.position;
            if (index === from) return;
            const back = index < from;
            const moved = back ? this.flow.steps.slice(index + 1, from + 1) : this.flow.steps.slice(from + 1, index + 1);
            const edits = moved.filter((step) => step.kind === StepKind.Edit).map((step) => step.label);
            this.open = false;
            try {
                await this.flowHistory.goTo(index);
                this.error = null;
            } catch (error) {
                this.error = `The history could not go to that step: ${error?.message ?? String(error)}`;
                return;
            }
            const screen = this.flow.screenAt(index);
            this.flow.say(edits.length > 0
                ? `${back ? 'Undone' : 'Redone'}: ${edits.join('; ')}`
                : `${back ? 'Back to' : 'Forward to'} ${screen?.label ?? 'the start'}`, NOTICE_MS);
        },
        keepHere() {
            this.flow.keepScreen(this.here.key, this.here.label);
        },
        async openKept(key) {
            this.open = false;
            await this.flowHistory.openScreen(key);
        },
    },
}
</script>

<template>
    <span class="fh" :data-cy="dataTestLabel + '-History'">
        <button
            type="button"
            class="fh-btn"
            :disabled="!flow.canUndo"
            :title="undoTitle"
            :aria-label="undoTitle"
            :data-cy="dataTestLabel + '-History-undo'"
            @click="go(flow.position - 1)"
        ><i class="pi pi-undo"></i></button>
        <button
            type="button"
            class="fh-btn"
            :disabled="!flow.canRedo"
            :title="redoTitle"
            :aria-label="redoTitle"
            :data-cy="dataTestLabel + '-History-redo'"
            @click="go(flow.position + 1)"
        ><i class="pi pi-undo fh-mirror"></i></button>
        <button
            type="button"
            class="fh-btn"
            :class="{ 'fh-btn-on': open }"
            title="History: every screen and change"
            :aria-expanded="open"
            :data-cy="dataTestLabel + '-History-open'"
            @click="open = !open"
        ><i class="pi pi-history"></i></button>

        <div v-if="open" class="fh-pop" :data-cy="dataTestLabel + '-History-list'">
            <div class="fh-pop-bar">
                <span class="fh-pop-title">History</span>
                <button
                    type="button"
                    class="fh-btn fh-keep"
                    :class="{ 'fh-btn-on': isKept }"
                    :disabled="isKept"
                    :data-cy="dataTestLabel + '-History-keep'"
                    @click="keepHere"
                >{{ isKept ? 'Kept' : 'Keep this screen' }}</button>
            </div>
            <p class="fh-hint">Screens and changes in one list. Undo and Redo walk it; choose a step to go straight to it.</p>
            <p v-if="flow.steps.length === 0" class="fh-hint">Nothing yet.</p>
            <button
                v-for="step in shownSteps"
                :key="step.index"
                type="button"
                class="fh-step"
                :class="{ 'fh-step-on': step.index === flow.position, 'fh-step-future': step.index > flow.position }"
                :data-cy="dataTestLabel + '-History-step-' + step.index"
                :data-kind="step.kind"
                @click="go(step.index)"
            >
                <i class="pi" :class="step.kind === StepKind.Edit ? 'pi-pencil' : 'pi-desktop'" :title="step.kind === StepKind.Edit ? 'A change to the design' : 'A screen'"></i>
                <span>{{ step.label }}</span>
            </button>
            <div class="fh-pop-bar fh-pop-sub"><span class="fh-pop-title">Kept screens</span></div>
            <p v-if="flow.kept.length === 0" class="fh-hint">None yet.</p>
            <div v-for="k in flow.kept" :key="k.path" class="fh-kept" :data-cy="dataTestLabel + '-History-kept'">
                <button type="button" class="fh-kept-open" @click="openKept(k.path)">{{ k.label }}</button>
                <button type="button" class="fh-btn" @click="flow.dropKept(k.path)">Remove</button>
            </div>
        </div>

        <span v-if="flow.notice" class="fh-notice" role="status" :data-cy="dataTestLabel + '-History-notice'">{{ flow.notice }}</span>
        <span v-if="error" class="fh-notice fh-error" role="alert">{{ error }}</span>
    </span>
</template>

<style scoped>
.fh {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
}
.fh-btn {
    font: inherit;
    font-size: 0.8rem;
    color: var(--p-white);
    background: transparent;
    border: 1px solid var(--p-gray-700);
    border-radius: 5px;
    padding: 0.15rem 0.5rem;
    cursor: pointer;
    white-space: nowrap;
}
.fh-btn:disabled {
    opacity: 0.4;
    cursor: default;
}
.fh-btn-on {
    border-color: var(--p-primary);
    background: rgba(var(--p-primary-rgb), 0.2);
}
.fh-mirror {
    display: inline-block;
    transform: scaleX(-1);
}
.fh-pop {
    position: absolute;
    top: 2rem;
    right: 0;
    z-index: 50;
    width: 26rem;
    max-height: 70vh;
    overflow-y: auto;
    background: var(--p-gray-900);
    border: 1px solid var(--p-gray-700);
    border-radius: 6px;
    box-shadow: 0 18px 40px rgba(var(--p-black-rgb), 0.6);
    padding-bottom: 0.4rem;
}
.fh-pop-bar {
    display: flex;
    align-items: center;
    padding: 0.4rem 0.7rem;
}
.fh-pop-sub {
    border-top: 1px solid var(--p-gray-800);
    margin-top: 0.3rem;
}
.fh-pop-title {
    flex: 1;
    font-weight: 650;
}
.fh-hint {
    margin: 0;
    padding: 0 0.7rem 0.4rem;
    font-size: 0.8rem;
    color: var(--p-gray-500);
}
.fh-step {
    display: grid;
    grid-template-columns: 1.3rem 1fr;
    gap: 0.4rem;
    align-items: start;
    width: 100%;
    text-align: left;
    padding: 0.3rem 0.7rem;
    background: transparent;
    color: var(--p-white);
    border: 0;
    font-size: 0.85rem;
    cursor: pointer;
}
.fh-step:hover {
    background: var(--p-light);
}
.fh-step .pi {
    color: var(--p-gray-500);
    padding-top: 0.15rem;
}
.fh-step-on {
    background: rgba(var(--p-primary-rgb), 0.2);
}
.fh-step-future {
    opacity: 0.55;
}
.fh-kept {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.2rem 0.7rem;
}
.fh-kept-open {
    flex: 1;
    text-align: left;
    background: transparent;
    border: 0;
    color: var(--p-white);
    font-size: 0.85rem;
    cursor: pointer;
}
.fh-notice {
    position: absolute;
    top: 2.1rem;
    right: 0;
    z-index: 45;
    max-width: 30rem;
    padding: 0.4rem 0.8rem;
    font-size: 0.85rem;
    background: var(--p-gray-900);
    border: 1px solid var(--p-primary);
    border-radius: 6px;
    white-space: normal;
}
.fh-error {
    border-color: var(--p-danger);
}
</style>
