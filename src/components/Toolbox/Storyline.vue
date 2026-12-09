<script setup>
import { toDashCase, toPascalCase, toTitleCase } from 'WebSharedComponents/assets/js/utils.js'
import { useEngineDiagnosticsStore } from '../../stores/engineDiagnostics'
</script>

<script>
export default {
    emits: ["changeTool", "nextTool"],
    props: {
        selectedTool: {
            type: String,
            required: true
        },
        storyline: {
            type: Object,
            required: true
        },
        canContinue: {
            type: Object,
            required: false
        },
        forceUpdate: {
            type: Number,
            default: 0
        },
        showAvoidOption: {
            type: Boolean,
            default: false
        },
    },
    data() {

        var enabledAdventures = {};
        return {
            enabledAdventures,
            // The locked step the user last clicked: it says what it waits for (Hotjar 2026-12-09, users clicked
            // locked steps and saw nothing happen).
            lockedStep: null,
        }
    },
    computed: {
        basicStoryline() {
            const basicStoryline = {}

            for (var key in this.storyline) {
                var label = toTitleCase(this.storyline[key].title);
                if (this.storyline[key].basicTool == null){
                    basicStoryline[key] = this.storyline[key];
                }
            }
            return basicStoryline
        },
        // Untruncated step names, for the title attribute (web bug report #172: a
        // truncated label the user cannot expand is a label they cannot find).
        fullLabels() {
            const fullLabels = {}
            for (var key in this.storyline) {
                fullLabels[key] = toTitleCase(this.storyline[key].title).replace(/\s+/g, ' ').trim();
            }
            return fullLabels
        },
        shortenedLabels() {
            const shortenedLabels = {}

            for (var key in this.storyline) {
                var label = toTitleCase(this.storyline[key].title);
                if (window.innerWidth < 1450) {
                    // Floor of 5 characters. The old ladder bottomed out at ONE, which
                    // rendered the steps as "D. R.", "O. P.", "M. B." -- there is no
                    // window narrow enough for that to be more useful than a scrollbar.
                    var slice = 8
                    if (window.innerWidth < 1100)
                        slice = 7
                    if (window.innerWidth < 1000)
                        slice = 6
                    if (window.innerWidth < 900)
                        slice = 5
                    label = label.split(' ')
                        .map(item => item.length <= slice? item + ' ' : item.slice(0, slice) + '. ')
                        .join('');
                }
                shortenedLabels[key] =label;
            }

            return shortenedLabels
        },
    },
    watch: { 
        forceUpdate: function(newVal, oldVal) { // watch it
            this.calculateDisabled();
        },
        selectedTool: function(newVal, oldVal) { // watch it
            this.lockedStep = null;
            this.calculateDisabled();
        },
        'storyline': {
            handler(newValue, oldValue) {
                this.calculateDisabled();
            },
          deep: true
        },
    },
    mounted () {
        this.calculateDisabled();
    },
    methods: {
        calculateDisabled() {
            this.enabledAdventures = {}
            var enabled = true;
            const lastKey = Object.keys(this.storyline)[Object.keys(this.storyline).length - 1];
            const firstKey = Object.keys(this.storyline)[0];
            for (var key in this.storyline) {
                if (key == firstKey) {
                    this.enabledAdventures[key] = true
                    continue;
                }
                if (this.storyline[key].prevTool in this.canContinue) {
                    enabled &= this.canContinue[this.storyline[key].prevTool]
                }
                this.enabledAdventures[key] = Boolean(enabled)
            }

        },
        btn_class(index) {
            var btn_class = "";
            if (this.storyline[index].nextTool == null || this.storyline[index].prevTool == null) {
                btn_class += "rounded-4 "
            }
            else {
                btn_class += "rounded-0 "
            }
            var children = [index]

            if (this.storyline[index].nextTool != null) {
                btn_class += "col-9 col-9 md:col-12"
            }
            else {
                btn_class += "col-12"
            }

            return btn_class
        },
        isCompleted(index) {
            const keys = Object.keys(this.basicStoryline);
            const selectedIndex = keys.indexOf(this.selectedTool);
            const currentIndex = keys.indexOf(index);
            return currentIndex < selectedIndex;
        },
        nextTool(hideForever) {
            this.$emit("nextTool");
        },
        clickStep(index) {
            if (this.enabledAdventures[index]) {
                this.lockedStep = null;
                this.$emit('changeTool', index);
            }
            else {
                this.lockedStep = index;
            }
        },
        /** The first step before this one that is not complete: the one a locked step waits for. */
        blockingStep(index) {
            for (const key in this.storyline) {
                if (key == index) break;
                if (key in this.canContinue && !this.canContinue[key]) return key;
            }
            return null;
        },
        // The reasons are ERROR records of the "Design step" module in the Engine log; this opens it rather than
        // copying them here.
        showWhatIsMissing() {
            useEngineDiagnosticsStore().panelOpen = true;
        },
        getInnerWidth() {
            return window.innerWidth;
        },
    }
}
</script>

<template>
    <div class="storyline-panel">
        <div class="storyline-header">
            <div class="storyline-header-left">
                <i class="pi pi-directions"></i>
                <span>Steps</span>
            </div>
        </div>
        <div class="storyline-body">
            <div class="storyline-steps" :class="getInnerWidth() > 768 ? 'storyline-steps-vertical' : 'storyline-steps-horizontal'">
                <template v-for="(adventure, index) in basicStoryline" :key="index">
                    <button
                        v-if="adventure.enabled == null || adventure.enabled"
                        :data-cy="'storyline-' + toPascalCase(adventure.title) + '-button'"
                        class="storyline-step"
                        :class="{
                            'storyline-step-active': index == selectedTool,
                            'storyline-step-completed': index != selectedTool && enabledAdventures[index] && isCompleted(index),
                            'storyline-step-upcoming': index != selectedTool && enabledAdventures[index] && !isCompleted(index),
                            'storyline-step-pending': index != selectedTool && !enabledAdventures[index]
                        }"
                        :aria-disabled="enabledAdventures[index] ? null : 'true'"
                        :title="enabledAdventures[index] ? fullLabels[index] : `${fullLabels[index]}: complete the steps before it first`"
                        @click="clickStep(index)"
                    >
                        {{shortenedLabels[index]}}
                    </button>
                    <div
                        v-if="adventure.nextTool != null"
                        class="storyline-connector"
                        :class="getInnerWidth() > 768 ? 'storyline-connector-vertical' : 'storyline-connector-horizontal'"
                    >
                        <i class="bi" :class="getInnerWidth() > 768 ? 'bi-chevron-down' : 'bi-chevron-right'"></i>
                    </div>
                </template>
            </div>
            <div v-if="lockedStep != null && !enabledAdventures[lockedStep]" class="storyline-locked" role="status" data-cy="storyline-locked-reason">
                <i class="pi pi-lock mr-1"></i>
                <span v-if="blockingStep(lockedStep) != null">{{fullLabels[lockedStep]}} opens once {{fullLabels[blockingStep(lockedStep)]}} is complete.</span>
                <span v-else>{{fullLabels[lockedStep]}} opens once the steps before it are complete.</span>
                <button type="button" class="storyline-locked-btn" data-cy="storyline-show-missing-button" @click="showWhatIsMissing">Show what is missing</button>
            </div>
            <button
                v-if="storyline[selectedTool] != null && storyline[selectedTool].nextTool != null && !storyline[selectedTool].hideContinueButton"
                data-cy="magnetic-synthesis-next-tool-button"
                class="storyline-continue-btn storyline-continue-btn-bottom"
                :class="canContinue[selectedTool]? 'storyline-continue-btn-primary' : 'storyline-continue-btn-outline'"
                :aria-disabled="canContinue[selectedTool] ? null : 'true'"
                :title="canContinue[selectedTool] ? null : 'Shows what is missing in the Engine log'"
                @click="canContinue[selectedTool] ? nextTool() : showWhatIsMissing()"
            >
                {{canContinue[selectedTool]? 'Continue' : 'Fix Errors'}}
            </button>
        </div>
    </div>
</template>

<style scoped>
.storyline-panel {
    background: rgba(var(--p-dark-rgb), 0.55);
    border: 1px solid rgba(var(--p-white-rgb), 0.08);
    border-left: 3px solid rgba(var(--p-primary-rgb), 0.8);
    border-radius: 14px;
    padding: 0;
    margin: 0.15rem 0 0.5rem 0;
    box-shadow: 0 6px 24px rgba(var(--p-dark-rgb), 0.45), inset 0 1px 0 rgba(var(--p-white-rgb), 0.04);
    overflow: hidden;
}

.storyline-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.6rem 0.9rem;
    background: rgba(var(--p-white-rgb), 0.04);
    border-bottom: 1px solid rgba(var(--p-white-rgb), 0.08);
    font-weight: 600;
    font-size: 0.9rem;
    color: var(--p-primary);
    letter-spacing: 0.02em;
}

.storyline-header-left {
    display: flex;
    align-items: center;
    gap: 0.5rem;
}

.storyline-header-left i {
    font-size: 0.95rem;
    filter: drop-shadow(0 0 4px rgba(var(--p-primary-rgb), 0.45));
}

.storyline-continue-btn {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.35rem 0.7rem;
    border-radius: 999px;
    font-size: 0.75rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    cursor: pointer;
    border: 1px solid transparent;
    transition: filter 0.15s, box-shadow 0.2s, transform 0.1s, background 0.15s, color 0.15s;
    white-space: nowrap;
}

.storyline-continue-btn:hover:not(:disabled) {
    filter: brightness(1.12);
    transform: translateY(-1px);
}

.storyline-continue-btn-primary {
    background: linear-gradient(135deg,
        color-mix(in srgb, var(--p-success) 115%, transparent 0%) 0%,
        var(--p-success) 55%,
        rgb(var(--p-success-rgb) / 0.85) 100%);
    color: var(--p-white);
    border: 1px solid color-mix(in srgb, var(--p-success) 70%, var(--p-white) 30%);
    box-shadow:
        0 0 0 1px rgb(var(--p-success-rgb) / 0.35),
        0 2px 8px rgb(var(--p-success-rgb) / 0.4),
        inset 0 1px 0 rgba(var(--p-white-rgb), 0.3);
    text-shadow: 0 1px 1px rgba(var(--p-black-rgb), 0.25);
}

.storyline-continue-btn-outline {
    background: rgb(var(--p-danger-rgb) / 0.2);
    border: 1px solid rgb(var(--p-danger-rgb) / 0.55);
    color: var(--p-danger);
    box-shadow: 0 1px 4px rgba(var(--p-black-rgb), 0.25);
}

.storyline-continue-btn-outline:hover:not(:disabled) {
    background: rgb(var(--p-danger-rgb) / 0.3);
    border-color: rgb(var(--p-danger-rgb) / 0.75);
    box-shadow: 0 2px 6px rgb(var(--p-danger-rgb) / 0.25);
}

.storyline-body {
    padding: 0.6rem 0.5rem;
}

.storyline-steps {
    display: flex;
    gap: 0.35rem;
}

.storyline-steps-vertical {
    flex-direction: column;
}

.storyline-steps-horizontal {
    flex-direction: row;
    flex-wrap: wrap;
    justify-content: flex-start;
}

.storyline-step {
    appearance: none;
    border: 1px solid transparent;
    padding: 0.45rem 0.7rem;
    border-radius: 999px;
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.2s ease;
    white-space: normal;
    word-break: normal;
    overflow-wrap: break-word;
    line-height: 1.15;
    text-align: center;
    min-width: 0;
}

.storyline-step-active {
    background: linear-gradient(135deg, rgba(var(--p-primary-rgb), 0.9) 0%, rgba(var(--p-primary-rgb), 0.7) 100%);
    color: var(--p-white);
    border-color: rgba(var(--p-primary-rgb), 0.6);
    box-shadow: 0 2px 8px rgba(var(--p-primary-rgb), 0.35);
}

.storyline-step-completed {
    background: rgba(var(--p-white-rgb), 0.25);
    border-color: rgba(var(--p-white-rgb), 0.5);
    color: var(--p-white);
}

.storyline-step-completed:hover {
    background: rgba(var(--p-white-rgb), 0.4);
    border-color: rgba(var(--p-white-rgb), 0.65);
    color: var(--p-white);
}

.storyline-step-upcoming {
    background: rgba(var(--p-white-rgb), 0.06);
    border-color: rgba(var(--p-white-rgb), 0.12);
    color: rgba(var(--p-white-rgb), 0.65);
}

.storyline-step-upcoming:hover {
    background: rgba(var(--p-white-rgb), 0.12);
    border-color: rgba(var(--p-white-rgb), 0.25);
    color: var(--p-white);
}

.storyline-step-pending {
    background: rgba(var(--p-black-rgb), 0.4);
    border-color: rgba(var(--p-white-rgb), 0.06);
    color: rgba(var(--p-white-rgb), 0.4);
    cursor: not-allowed;
}

.storyline-locked {
    margin-top: 0.6rem;
    font-size: 0.75rem;
    color: var(--p-warning);
}

.storyline-locked-btn {
    display: block;
    margin-top: 0.3rem;
    padding: 0;
    font: inherit;
    color: var(--p-primary);
    background: none;
    border: 0;
    text-decoration: underline;
    cursor: pointer;
}

.storyline-connector {
    display: flex;
    align-items: center;
    justify-content: center;
    color: rgba(var(--p-primary-rgb), 0.55);
    font-size: 0.7rem;
}

.storyline-connector-vertical {
    height: 0.9rem;
}

.storyline-connector-horizontal {
    width: 0.6rem;
}

.storyline-continue-btn-bottom {
    display: flex;
    justify-content: center;
    width: 100%;
    margin-top: 0.75rem;
}
</style>

