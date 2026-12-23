<script>
import { useMasStore } from '/MagneticBuilder/src/stores/mas'
import { useTaskQueueStore } from '../stores/taskQueue'
import { useLocalDesignsStore } from '../stores/localDesigns'
import { useAuthStore } from '../stores/auth'
import { startFromConverter, startFromRequirements, startEmptyBench, startFromFile, continueDesign, whenSaved } from '../assets/js/designStarts.js'

/**
 * The home of the design flow (design-flow plan 1, P15; Alf, 2026-12-01: aimed at someone who "just wants a magnetic
 * design validated with simulation"). One sentence, one main button and one simulated example: the hero is MKF
 * Painter output of a real design (E 42/21/20 in N87, 1 mm gap, 60 turns, 100 kHz triangular current, 1.67 A mean
 * with 1.33 A ripple), with leaders to the engine's own numbers for it. Then the ways to start, and a column that
 * follows the visitor: a first visit gets examples, a visitor with designs in this browser gets them back, and a
 * signed-in visitor gets theirs. A first visit also gets "How it works" and the mission.
 */
export const VisitorState = Object.freeze({
    First: 'first',
    Local: 'local',
    SignedIn: 'signedIn',
});

// The leaders' targets in the hero picture (440 px high), and the engine's numbers they point at.
const NOTES = Object.freeze([
    { target: [373, 64], y: 34, label: 'Peak flux density', value: '409 mT, where the flux turns the corner' },
    { target: [250, 215], y: 150, label: 'Gap in the centre leg', value: '1 mm; the field fringes around it' },
    { target: [304, 300], y: 262, label: 'Winding', value: '60 turns in two layers' },
]);

// Converters whose wizard opens with a worked example already filled in (the wizards' own default values).
const EXAMPLES = Object.freeze([
    { wizard: 'Flyback', title: 'Flyback transformer', line: 'Two windings from a universal-input flyback' },
    { wizard: 'Pfc', title: 'Boost PFC inductor', line: 'An inductor that carries the line current' },
    { wizard: 'CommonModeChoke', title: 'Common-mode choke', line: 'Impedance against frequency for an EMI filter' },
    { wizard: 'Buck', title: 'Buck inductor', line: 'A step-down converter\'s output inductor' },
]);

const WAYS = Object.freeze([
    { key: 'converter', icon: 'pi-sitemap', label: 'From a converter', hint: 'Pick a topology; the engine works out what the magnetic must do.' },
    { key: 'requirements', icon: 'pi-sliders-h', label: 'From requirements', hint: 'Inductance, turns ratios, insulation, and the waveforms by shape, points, harmonics or a simulator file.' },
    { key: 'cmc', icon: 'pi-filter', label: 'Common-mode choke', hint: 'Impedance against frequency, lines and rated current.' },
    { key: 'file', icon: 'pi-file-import', label: 'From a part or a file', hint: 'A MAS file of a design or a part.' },
    { key: 'empty', icon: 'pi-wrench', label: 'An empty bench', hint: 'Straight to Build; add requirements when you want the sheet to judge.' },
]);

export default {
    data() {
        return {
            masStore: useMasStore(),
            taskQueueStore: useTaskQueueStore(),
            localDesigns: useLocalDesignsStore(),
            authStore: useAuthStore(),
            NOTES,
            EXAMPLES,
            WAYS,
            VisitorState,
            error: null,
        };
    },
    computed: {
        state() {
            if (this.authStore.isLoggedIn) return VisitorState.SignedIn;
            return this.localDesigns.designs.length > 0 ? VisitorState.Local : VisitorState.First;
        },
        kept() {
            return this.localDesigns.designs.map((design) => ({ ...design, when: whenSaved(design.savedAt) }));
        },
        leaders() {
            return NOTES.map((note) => `${note.target[0]},${note.target[1]} 470,${note.y + 9} 494,${note.y + 9}`);
        },
    },
    methods: {
        ctx() {
            return {
                router: this.$router, stateStore: this.$stateStore, userStore: this.$userStore,
                masStore: this.masStore, taskQueueStore: this.taskQueueStore, localDesigns: this.localDesigns,
            };
        },
        async run(action) {
            this.error = null;
            try {
                await action(this.ctx());
            } catch (error) {
                this.error = error?.message ?? String(error);
            }
        },
        startWay(key) {
            const actions = {
                converter: startFromConverter,
                requirements: (ctx) => startFromRequirements(ctx, 'Power'),
                cmc: (ctx) => startFromRequirements(ctx, 'CommonModeChoke'),
                file: startFromFile,
                empty: startEmptyBench,
            };
            if (!(key in actions)) throw new Error(`Unknown way to start '${key}'`);
            return this.run(actions[key]);
        },
        openExample(example) {
            return this.run((ctx) => startFromConverter(ctx, example.wizard));
        },
        continueWith(design) {
            return this.run((ctx) => continueDesign(ctx, design.id));
        },
    },
}
</script>

<template>
    <div class="fh-home" :data-cy="'FlowHome-' + state">
        <section class="fh-hero">
            <div class="fh-in">
                <div class="fh-left">
                    <div class="fh-brand"><img src="/images/newLogo.png" alt=""><span>OpenMagnetics</span></div>
                    <div class="fh-sub">The free open-source platform for magnetics design and simulation</div>
                    <h1>Design a magnetic.<br>See it simulated before you build it.</h1>
                    <p class="fh-what">Inductors, transformers and chokes for your converter. The engine picks the core and the winding from real catalogues, then computes losses, temperature and saturation for every operating point. Free, in your browser.</p>
                    <div class="fh-buttons">
                        <button type="button" class="fh-btn fh-btn-main" data-cy="FlowHome-design" @click="startWay('converter')"><i class="pi pi-plus-circle"></i>Design a magnetic</button>
                        <button v-if="kept.length > 0" type="button" class="fh-btn" data-cy="FlowHome-continue-last" @click="continueWith(kept[0])"><i class="pi pi-box"></i>Continue</button>
                        <button type="button" class="fh-btn" data-cy="FlowHome-open-file" @click="startWay('file')"><i class="pi pi-upload"></i>Open a MAS file</button>
                    </div>
                    <p v-if="error" class="fh-error" role="alert">{{ error }}</p>
                </div>
                <figure class="fh-fig" aria-label="A simulated design: flux density in the core and magnetic field in the window">
                    <img class="fh-picture" src="/images/design-flow/hero_flux_field_turns.svg" alt="MKF drawing of an E core with its winding, coloured by flux density and magnetic field">
                    <svg class="fh-leaders" viewBox="0 0 760 540" aria-hidden="true">
                        <template v-for="(points, i) in leaders" :key="i">
                            <polyline :points="points" />
                            <circle :cx="NOTES[i].target[0]" :cy="NOTES[i].target[1]" r="3.5" />
                        </template>
                    </svg>
                    <div v-for="note in NOTES" :key="note.label" class="fh-note" :style="{ top: note.y + 'px' }"><span>{{ note.label }}</span><b>{{ note.value }}</b></div>
                    <div class="fh-scale"><span>Flux density in the core, peak</span><i class="fh-colormap"></i><em><span>71 mT</span><span>240</span><span>409 mT</span></em></div>
                    <div class="fh-scale fh-scale-2"><span>Magnetic field in the window, log scale</span><i class="fh-colormap fh-colormap-field"></i><em><span>7 A/m</span><span>420</span><span>25 kA/m</span></em></div>
                    <div class="fh-result">
                        <div><i class="pi pi-check-circle"></i><span>Inductance</span><b>1.29 mH, fringing included</b></div>
                        <p>All of it from the engine: E 42/21/20 in N87, 100 kHz triangular current, 1.67 A mean with 1.33 A ripple. The pictures are MKF Painter output; the inductance is MKF's.</p>
                    </div>
                </figure>
            </div>
        </section>

        <section v-if="state === VisitorState.First" class="fh-how" data-cy="FlowHome-how">
            <h2>How it works</h2>
            <ol>
                <li><b>Describe the converter</b><span>Pick a topology and type its specification, or give the waveforms yourself: by shape, by points, by harmonics or from a simulator file.</span></li>
                <li><b>The engine builds the magnetic</b><span>It proposes cores, wires and windings from real catalogues, then computes inductance, saturation, losses, temperature, leakage and capacitance for every operating point.</span></li>
                <li><b>Check it and take it with you</b><span>One sheet says what passes and what needs a look. Take a SPICE model to LTspice, ngspice, PLECS or SIMBA, a drawing to your workshop, or the MAS file to your supplier.</span></li>
            </ol>
        </section>

        <section v-if="state === VisitorState.First" class="fh-mission" data-cy="FlowHome-mission">
            <div class="fh-in fh-mission-in">
                <blockquote>Access to knowledge and tools is a right, not a privilege.<small>That is why OpenMagnetics is free, and why all of it is open.</small></blockquote>
                <div class="fh-mission-text">
                    <p>The engine that computes every number (MKF) and the format your designs are saved in (MAS) are MIT-licensed on GitHub. Read how a result was found, run it on your own machine, or make it better.</p>
                    <p>It works with cores, materials and wires from Ferroxcube, TDK, Magnetics Inc., Fair-Rite, Micrometals, DMEGC, Cosmo Ferrites, MWS Wire, Elektrisola, Rubadue and New England Wire.</p>
                    <p>Engineers design with it. Researchers test their models against it. Manufacturers bring their parts and their stock into it.</p>
                    <div class="fh-links">
                        <a href="https://github.com/OpenMagnetics" target="_blank" rel="noopener noreferrer"><i class="pi pi-github"></i>OpenMagnetics on GitHub</a>
                    </div>
                </div>
            </div>
        </section>

        <section class="fh-columns">
            <div>
                <h2>Start a design</h2>
                <button v-for="way in WAYS" :key="way.key" type="button" class="fh-way" :data-cy="'FlowHome-way-' + way.key" @click="startWay(way.key)">
                    <i class="pi" :class="way.icon"></i><b>{{ way.label }}</b><span>{{ way.hint }}</span>
                </button>
            </div>
            <div data-cy="FlowHome-visitor">
                <template v-if="state === VisitorState.First">
                    <h2>Try an example</h2>
                    <p class="fh-hint">A converter with its example values filled in: run it, change it, break it. Nothing to install, no account.</p>
                    <button v-for="example in EXAMPLES" :key="example.wizard" type="button" class="fh-row" :data-cy="'FlowHome-example-' + example.wizard" @click="openExample(example)">
                        <b>{{ example.title }}</b><span>{{ example.line }}</span><em>Open</em>
                    </button>
                    <h2>Your designs</h2>
                    <p class="fh-hint">None yet. A design you start is kept in this browser straight away, with no account. Sign in to keep your designs on every device and share them.</p>
                </template>
                <template v-else>
                    <h2>Where you left off</h2>
                    <button type="button" class="fh-row fh-resume" data-cy="FlowHome-resume" @click="continueWith(kept[0])">
                        <b>{{ kept[0].name }}</b><span>{{ kept[0].stage }}, {{ kept[0].when }}</span><em>Continue</em>
                    </button>
                    <h2>{{ state === VisitorState.SignedIn ? 'Your designs' : 'In this browser' }}</h2>
                    <button v-for="design in kept.slice(1)" :key="design.id" type="button" class="fh-row" data-cy="FlowHome-kept" @click="continueWith(design)">
                        <b>{{ design.name }}</b><span>{{ design.stage }}</span><em>{{ design.when }}</em>
                    </button>
                    <p v-if="kept.length < 2" class="fh-hint">No other design yet.</p>
                    <p v-if="state === VisitorState.Local" class="fh-local"><i class="pi pi-info-circle"></i>These live only in this browser: clearing its data removes them. Sign in to keep them on your account.</p>
                    <router-link v-else class="fh-link" to="/designs">All your designs</router-link>
                </template>
            </div>
        </section>
    </div>
</template>

<style scoped>
.fh-home {
    color: var(--p-white);
    background: var(--p-dark);
}
.fh-in {
    position: relative;
    max-width: 1500px;
    padding: 40px 48px 36px;
}
.fh-hero {
    position: relative;
    background: var(--p-dark) url("/images/background_home.png") center / cover;
    border-bottom: 1px solid var(--p-gray-800);
}
.fh-hero::before,
.fh-mission::before {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, rgba(var(--p-dark-rgb), 0.96) 0%, rgba(var(--p-dark-rgb), 0.86) 45%, rgba(var(--p-dark-rgb), 0.62) 100%);
}
.fh-hero .fh-in {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 760px;
    gap: 40px;
    align-items: center;
}
.fh-brand {
    display: flex;
    align-items: center;
    gap: 12px;
    font-weight: 700;
    font-size: 30px;
}
.fh-brand img {
    width: 44px;
    height: 44px;
    border-radius: 9px;
}
.fh-sub {
    color: var(--p-info);
    font-size: 16px;
    font-weight: 300;
    margin: 6px 0 30px;
}
.fh-left h1 {
    font-weight: 700;
    font-size: 44px;
    line-height: 1.1;
    margin: 0 0 18px;
    max-width: 18ch;
}
.fh-what {
    color: var(--p-gray-300);
    font-size: 16px;
    line-height: 1.55;
    max-width: 52ch;
    margin: 0 0 26px;
}
.fh-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
}
.fh-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font: inherit;
    font-size: 0.95rem;
    color: var(--p-white);
    background: transparent;
    border: 1px solid var(--p-gray-600);
    border-radius: 6px;
    padding: 0.45rem 1rem;
    cursor: pointer;
}
.fh-btn-main {
    background: var(--p-primary);
    border-color: var(--p-primary);
    color: var(--p-dark);
    font-weight: 650;
    font-size: 1.05rem;
    padding: 0.55rem 1.2rem;
}
.fh-error {
    color: var(--p-danger);
}
.fh-fig {
    position: relative;
    width: 760px;
    height: 560px;
    margin: 0;
}
.fh-picture {
    position: absolute;
    left: 0;
    top: 0;
    height: 440px;
    width: auto;
}
.fh-leaders {
    position: absolute;
    inset: 0;
    width: 760px;
    height: 540px;
    overflow: visible;
    pointer-events: none;
}
.fh-leaders polyline {
    fill: none;
    stroke: var(--p-gray-300);
    stroke-width: 1;
    opacity: 0.75;
}
.fh-leaders circle {
    fill: var(--p-dark);
    stroke: var(--p-white);
    stroke-width: 1.5;
}
.fh-note {
    position: absolute;
    left: 502px;
    width: 258px;
    line-height: 1.3;
}
.fh-note span,
.fh-scale,
.fh-result span,
.fh-result p {
    color: var(--p-gray-500);
    font-size: 12.5px;
}
.fh-note span {
    display: block;
}
.fh-note b {
    display: block;
    font-size: 15px;
    font-weight: 600;
}
.fh-scale {
    position: absolute;
    left: 0;
    top: 452px;
    width: 436px;
}
.fh-scale-2 {
    top: 500px;
}
/* The Painter's colormap (data colours of the picture, not theme colours), so the scale reads the picture. */
.fh-colormap {
    display: block;
    height: 7px;
    margin: 4px 0 3px;
    background: linear-gradient(90deg, #000004, #1b0c41, #4a0c6b, #781c6d, #a52c60, #cf4446, #ed6925, #fb9b06, #f7d13d, #fcffa4);
    border: 1px solid var(--p-gray-700);
}
/* The Painter draws the window's field from this dark blue to this light one. */
.fh-colormap-field {
    background: linear-gradient(90deg, #0f233b, #086997, #00b6ff);
}
.fh-scale em {
    display: flex;
    justify-content: space-between;
    font-style: normal;
}
.fh-result {
    position: absolute;
    left: 502px;
    top: 352px;
    width: 258px;
}
.fh-result > div {
    display: grid;
    grid-template-columns: 18px 1fr;
    column-gap: 8px;
    padding: 5px 0;
    border-top: 1px solid var(--p-gray-800);
}
.fh-result .pi {
    grid-row: 1 / 3;
    margin-top: 3px;
    color: var(--p-primary);
}
.fh-result b {
    font-size: 14.5px;
    font-weight: 600;
}
.fh-result p {
    line-height: 1.45;
    margin: 10px 0 0;
}
.fh-how {
    max-width: 1500px;
    padding: 10px 48px 8px;
}
.fh-how h2,
.fh-columns h2 {
    font-weight: 700;
    font-size: 19px;
    margin: 26px 0 12px;
}
.fh-how ol {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 40px;
    counter-reset: step;
}
.fh-how li {
    counter-increment: step;
    display: grid;
    grid-template-columns: 44px 1fr;
    column-gap: 10px;
    padding-top: 14px;
    border-top: 2px solid var(--p-gray-800);
}
.fh-how li::before {
    content: counter(step);
    grid-row: 1 / 3;
    font-size: 40px;
    font-weight: 300;
    line-height: 0.9;
    color: var(--p-primary);
}
.fh-how li b {
    font-size: 16px;
    font-weight: 650;
    margin-bottom: 4px;
}
.fh-how li span {
    color: var(--p-gray-500);
    line-height: 1.55;
    max-width: 46ch;
}
.fh-mission {
    position: relative;
    margin-top: 40px;
    background: var(--p-dark) url("/images/background_home.png") center 70% / cover;
    border-top: 1px solid var(--p-gray-800);
    border-bottom: 1px solid var(--p-gray-800);
}
.fh-mission-in {
    display: grid;
    grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
    gap: 64px;
    align-items: center;
    padding: 56px 48px;
}
.fh-mission blockquote {
    margin: 0;
    font-weight: 300;
    font-size: 42px;
    line-height: 1.15;
    max-width: 17ch;
}
.fh-mission blockquote small {
    display: block;
    font-size: 17px;
    line-height: 1.5;
    color: var(--p-gray-300);
    margin-top: 20px;
    max-width: 40ch;
}
.fh-mission-text p {
    color: var(--p-gray-300);
    line-height: 1.6;
    margin: 0 0 14px;
    max-width: 62ch;
}
.fh-links a {
    color: var(--p-gray-300);
    font-size: 14px;
}
.fh-links a:hover {
    color: var(--p-primary);
}
.fh-links .pi {
    margin-right: 7px;
}
.fh-columns {
    display: grid;
    grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr);
    gap: 56px;
    padding: 6px 48px 40px;
    max-width: 1500px;
}
.fh-way {
    display: grid;
    grid-template-columns: 34px 210px 1fr;
    gap: 12px;
    align-items: baseline;
    width: 100%;
    text-align: left;
    padding: 10px 0;
    background: transparent;
    color: var(--p-white);
    border: 0;
    border-bottom: 1px solid var(--p-gray-800);
    cursor: pointer;
}
.fh-way .pi {
    font-size: 18px;
    color: var(--p-primary);
    align-self: center;
}
.fh-way b {
    font-weight: 650;
}
.fh-way:hover b {
    color: var(--p-primary);
}
.fh-way span,
.fh-hint {
    color: var(--p-gray-500);
    font-size: 0.9rem;
}
.fh-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: 12px;
    width: 100%;
    text-align: left;
    padding: 8px 0;
    background: transparent;
    color: var(--p-white);
    border: 0;
    border-bottom: 1px solid var(--p-gray-800);
    cursor: pointer;
}
.fh-row b {
    font-weight: 650;
}
.fh-row span {
    grid-column: 1;
    color: var(--p-gray-500);
    font-size: 0.85rem;
}
.fh-row em {
    grid-column: 2;
    grid-row: 1 / 3;
    align-self: center;
    font-style: normal;
    color: var(--p-primary);
    font-size: 0.85rem;
}
.fh-row:hover b {
    color: var(--p-primary);
}
.fh-local {
    display: flex;
    gap: 6px;
    margin-top: 10px;
    padding: 8px 10px;
    font-size: 0.85rem;
    color: var(--p-gray-300);
    border: 1px solid var(--p-gray-800);
    border-radius: 6px;
}
.fh-local .pi {
    color: var(--p-warning);
    padding-top: 2px;
}
.fh-link {
    color: var(--p-primary);
}

/* Less than a wide window (ABT #3922): the picture goes under the words. */
@media (max-width: 1199.98px) {
    .fh-hero .fh-in,
    .fh-mission-in,
    .fh-columns {
        grid-template-columns: minmax(0, 1fr);
    }
    .fh-mission-in,
    .fh-columns {
        gap: 24px;
    }
}
/* A phone or a narrow window: one column, the picture as wide as the page and its notes listed under it. */
@media (max-width: 859.98px) {
    .fh-in,
    .fh-mission-in {
        padding: 24px 16px;
    }
    .fh-how,
    .fh-columns {
        padding-inline: 16px;
    }
    .fh-left h1 {
        font-size: 32px;
    }
    .fh-mission blockquote {
        font-size: 30px;
    }
    .fh-how ol {
        grid-template-columns: minmax(0, 1fr);
        gap: 20px;
    }
    .fh-fig {
        width: auto;
        height: auto;
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 12px 16px;
    }
    .fh-leaders {
        display: none;
    }
    .fh-picture,
    .fh-note,
    .fh-scale,
    .fh-result {
        position: static;
        width: auto;
        min-width: 0;
    }
    .fh-picture {
        width: 100%;
        height: auto;
    }
    .fh-picture,
    .fh-scale,
    .fh-result {
        grid-column: 1 / -1;
    }
    .fh-scale {
        order: 1;
    }
    .fh-note {
        order: 2;
    }
    .fh-result {
        order: 3;
    }
    .fh-way {
        grid-template-columns: 34px minmax(0, 1fr);
    }
    .fh-way span {
        grid-column: 2;
    }
}
</style>
