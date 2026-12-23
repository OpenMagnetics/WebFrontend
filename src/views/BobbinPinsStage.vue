<script setup>
import Header from '../components/Header.vue'
import Footer from '../components/Footer.vue'
import DesignFlowStages from '../components/DesignFlowStages.vue'
</script>

<script>
import { waitForMkf } from '/WebSharedComponents/assets/js/mkfRuntime.js'
import { deepCopy } from '/WebSharedComponents/assets/js/utils.js'
import { designNameOf } from '../assets/js/designName.js'
import { useMasStore } from '/MagneticBuilder/src/stores/mas'
import { useTaskQueueStore } from '/MagneticBuilder/src/stores/taskQueue'
import { BenchPart } from '/MagneticBuilder/src/components/MagneticBuilder/layouts/benchStructure.js'
import { windingColor } from '/MagneticBuilder/src/components/MagneticBuilder/WindingStudio/geometry.js'
import {
    WindingEnd, coreShapeName, singleBobbin, bobbinName, placedPins, pinView, pinRows, catalogueRow,
    endPin, endsPerStrand, setEndPin, clearEndPins, takeAssignedConnections, readEngineAnswer,
} from '../assets/js/bobbinPins.js'

/**
 * The pins of the bobbin (ABT #3611; drawing approved 2026-12-13, design_proposals/2026-12-13-phone-and-pins, section
 * 2). Opens from "Add pins" in Verify and from Arrangement on the bench. A catalogue bobbin made for the core can be
 * taken whole (its winding space too, so the coil is wound again), or the design's own bobbin gets the pins typed
 * here; then each winding end is put on a pin, by pressing it or in the table, or MKF assigns them all in the usual
 * order. MKF lists the bobbins, places the pins and assigns them; this page only shows and writes the design.
 */
const SHOWN_AT_FIRST = 5;
const ORIENTATIONS = Object.freeze([
    { value: 'vertical', label: 'Upright (pins under the bottom flange)' },
    { value: 'horizontal', label: 'Lying (pins under the end flanges)' },
]);

const mm = (metres) => (metres == null ? '' : `${Math.round(metres * 1e5) / 100} mm`);

export default {
    data() {
        return {
            masStore: useMasStore(),
            taskQueueStore: useTaskQueueStore(),
            catalogue: null,
            catalogueError: null,
            showAll: false,
            own: { rows: '', pinsPerRow: '', pitch: '', rowDistance: '', pinDiameter: '', pinLength: '', orientation: '' },
            ownError: null,
            assignError: null,
            // The winding end a pressed pin goes to: { windingIndex, end }.
            activeEnd: null,
            rewindNeeded: false,
            working: false,
            ORIENTATIONS,
            WindingEnd,
        };
    },
    computed: {
        designOpen() {
            return this.$stateStore.isAnyDesignLoaded() && this.masStore.mas?.magnetic?.coil != null;
        },
        designName() {
            return this.designOpen ? designNameOf(this.masStore.mas) : '';
        },
        magnetic() {
            return this.masStore.mas.magnetic;
        },
        shapeName() {
            return coreShapeName(this.magnetic);
        },
        bobbin() {
            return singleBobbin(this.magnetic);
        },
        // MKF assigns pins after winding (Coil::assign_pins reads the turns).
        wound() {
            return this.magnetic.coil.turnsDescription != null;
        },
        perColumnBobbins() {
            return Array.isArray(this.magnetic.coil.bobbin);
        },
        bobbinInUse() {
            return bobbinName(this.magnetic.coil.bobbin);
        },
        catalogueRows() {
            return this.catalogue == null ? [] : this.catalogue.bobbins.map(catalogueRow);
        },
        shownRows() {
            return this.showAll ? this.catalogueRows : this.catalogueRows.slice(0, SHOWN_AT_FIRST);
        },
        pins() {
            return placedPins(this.bobbin);
        },
        windings() {
            return this.magnetic.coil.functionalDescription;
        },
        windingNames() {
            return this.windings.map((winding) => winding.name);
        },
        // The pins seen from below, with the core's outline: x to the right, the first row at the bottom.
        drawing() {
            if (this.pins.length === 0) return null;
            const view = pinView(this.pins);
            const rows = pinRows(this.pins, view.across);
            const processed = this.magnetic.core.processedDescription;
            if (processed == null) throw new Error('The core is not processed, so its outline cannot be drawn under the pins');
            const coreAcross = view.across === 'z' ? processed.depth : processed.height;
            const xs = this.pins.map((pin) => pin.x);
            const halfX = Math.max(processed.width / 2, ...xs.map(Math.abs));
            const halfAcross = Math.max(coreAcross / 2, ...rows.map((row) => Math.abs(row.at)));
            const width = 400;
            const scale = (width - 120) / (2 * halfX);
            const height = Math.max(160, 2 * halfAcross * scale + 120);
            const cx = width / 2;
            const cy = height / 2;
            const usedBy = new Map();
            this.windings.forEach((winding, windingIndex) => {
                for (const end of Object.values(WindingEnd)) {
                    const pinName = endPin(winding, end);
                    if (pinName != null) usedBy.set(pinName, { windingIndex, end, name: winding.name });
                }
            });
            const pinRadius = 10;
            // The sizes to check against the board: the pitch between two neighbours of the first row, and the rows apart.
            const first = [...rows[0].pins].sort((a, b) => a.x - b.x);
            const outer = rows.map((row) => row.at).sort((a, b) => a - b);
            const pitch = first.length < 2 ? null : {
                x1: cx + first[0].x * scale, x2: cx + first[1].x * scale, y: cy - rows[0].at * scale + (rows[0].at <= 0 ? 4.6 : -4.2) * pinRadius,
                text: mm(first[1].x - first[0].x),
            };
            const rowsApart = rows.length < 2 ? null : {
                x: cx + halfX * scale + 2.2 * pinRadius, y1: cy - outer[0] * scale, y2: cy - outer[outer.length - 1] * scale,
                text: mm(outer[outer.length - 1] - outer[0]),
            };
            return {
                width,
                height,
                pitch,
                rowsApart,
                core: { x: cx - (processed.width / 2) * scale, y: cy - (coreAcross / 2) * scale, w: processed.width * scale, h: coreAcross * scale },
                pins: this.pins.map((pin) => {
                    const user = usedBy.get(pin.name) ?? null;
                    const below = pin[view.across] <= 0;
                    // Neighbouring pins' labels take turns at two distances, so two used pins side by side stay legible.
                    const row = rows.find((candidate) => candidate.pins.includes(pin));
                    const far = row.pins.indexOf(pin) % 2 === 1 ? 1.5 : 0;
                    return {
                        name: pin.name,
                        cx: cx + pin.x * scale,
                        cy: cy - pin[view.across] * scale,
                        r: pinRadius,
                        colour: user == null ? null : windingColor(this.windingNames, user.name),
                        label: user == null ? null : `${user.name} ${user.end === WindingEnd.Start ? 'start' : 'end'}`,
                        labelY: cy - pin[view.across] * scale + (below ? 2.6 + far : -1.9 - far) * pinRadius,
                    };
                }),
            };
        },
    },
    watch: {
        shapeName: { handler: 'loadCatalogue', immediate: true },
    },
    methods: {
        mm,
        endPin,
        endsPerStrand,
        windingColour(name) {
            return windingColor(this.windingNames, name);
        },
        pinsText(row) {
            return row.pinsPerRow.length > 1 ? `${row.numberPins} (${row.pinsPerRow.join(' + ')})` : String(row.numberPins);
        },
        async loadCatalogue(shapeName) {
            this.catalogue = null;
            this.catalogueError = null;
            const mkf = await waitForMkf();
            if (typeof mkf.get_catalogue_bobbins_with_pins !== 'function') {
                this.catalogueError = 'This engine cannot list the catalogue bobbins with pins (get_catalogue_bobbins_with_pins): it needs a newer engine';
                return;
            }
            try {
                const answer = readEngineAnswer(await mkf.get_catalogue_bobbins_with_pins(shapeName), 'the catalogue bobbins');
                if (shapeName === this.shapeName) this.catalogue = answer;
            }
            catch (error) {
                if (shapeName === this.shapeName) this.catalogueError = error.message;
            }
        },
        // A catalogue bobbin replaces the design's: its winding space is another, so the coil is wound again, and the
        // pins the winding ends were on are not its pins.
        useBobbin(row) {
            const coil = this.magnetic.coil;
            coil.bobbin = deepCopy(row.bobbin);
            delete coil.sectionsDescription;
            delete coil.layersDescription;
            delete coil.turnsDescription;
            clearEndPins(coil.functionalDescription);
            this.activeEnd = null;
            this.rewindNeeded = true;
        },
        async openBench() {
            this.taskQueueStore.benchPartRequested(BenchPart.Arrangement, null);
            await this.$router.push({ name: 'BuildBench' });
        },
        async addOwnPins() {
            this.ownError = null;
            const numbers = ['rows', 'pinsPerRow', 'pitch', 'rowDistance', 'pinDiameter', 'pinLength'].map((key) => Number(this.own[key]));
            const [rows, pinsPerRow, pitch, rowDistance, pinDiameter, pinLength] = numbers;
            if (!Number.isInteger(rows) || rows < 1 || !Number.isInteger(pinsPerRow) || pinsPerRow < 1) {
                this.ownError = 'Rows and pins per row are whole numbers, at least 1.';
                return;
            }
            if (!(pitch > 0) || !(pinDiameter > 0) || !(pinLength > 0) || (rows > 1 && !(rowDistance > 0))) {
                this.ownError = 'Spacing, pin diameter, pin length and (with two rows) the distance between rows must be above zero.';
                return;
            }
            if (this.own.orientation === '') {
                this.ownError = 'Say how the bobbin stands on the board.';
                return;
            }
            const mkf = await waitForMkf();
            if (typeof mkf.add_pins_to_bobbin !== 'function') {
                this.ownError = 'This engine cannot add pins to a bobbin (add_pins_to_bobbin): it needs a newer engine';
                return;
            }
            this.working = true;
            try {
                const bobbin = readEngineAnswer(await mkf.add_pins_to_bobbin(JSON.stringify(this.magnetic), rows, pinsPerRow, pitch / 1000,
                    rows > 1 ? rowDistance / 1000 : 0, pinDiameter / 1000, pinLength / 1000, this.own.orientation), 'adding the pins');
                this.magnetic.coil.bobbin = bobbin;
                clearEndPins(this.windings);
                this.activeEnd = null;
            }
            catch (error) {
                this.ownError = error.message;
            }
            finally {
                this.working = false;
            }
        },
        chooseEnd(windingIndex, end) {
            this.activeEnd = { windingIndex, end };
        },
        isActive(windingIndex, end) {
            return this.activeEnd?.windingIndex === windingIndex && this.activeEnd?.end === end;
        },
        setPin(windingIndex, end, pinName) {
            this.assignError = null;
            // A pin holds one winding end: the end that had it lets it go.
            if (pinName !== '') {
                this.windings.forEach((winding, otherIndex) => {
                    for (const otherEnd of Object.values(WindingEnd)) {
                        if ((otherIndex !== windingIndex || otherEnd !== end) && endPin(winding, otherEnd) === pinName && !endsPerStrand(winding)) {
                            setEndPin(winding, otherEnd, null);
                        }
                    }
                });
            }
            setEndPin(this.windings[windingIndex], end, pinName);
        },
        // A pressed pin goes to the chosen end, and the next end without a pin is chosen.
        pressPin(pinName) {
            if (this.activeEnd == null) {
                this.assignError = 'Choose a winding end in the table first, then press its pin.';
                return;
            }
            this.setPin(this.activeEnd.windingIndex, this.activeEnd.end, pinName);
            this.activeEnd = this.nextEndWithoutPin();
        },
        nextEndWithoutPin() {
            for (let windingIndex = 0; windingIndex < this.windings.length; windingIndex++) {
                if (endsPerStrand(this.windings[windingIndex])) continue;
                for (const end of Object.values(WindingEnd)) {
                    if (endPin(this.windings[windingIndex], end) == null) return { windingIndex, end };
                }
            }
            return null;
        },
        async assignUsualOrder() {
            this.assignError = null;
            const mkf = await waitForMkf();
            if (typeof mkf.assign_pins_in_usual_order !== 'function') {
                this.assignError = 'This engine cannot assign the pins (assign_pins_in_usual_order): it needs a newer engine';
                return;
            }
            this.working = true;
            try {
                const assigned = readEngineAnswer(await mkf.assign_pins_in_usual_order(JSON.stringify(this.masStore.mas)), 'the pin assignment');
                takeAssignedConnections(this.windings, assigned);
                this.activeEnd = null;
            }
            catch (error) {
                this.assignError = error.message;
            }
            finally {
                this.working = false;
            }
        },
    },
}
</script>

<template>
    <div class="flow-page">
        <Header />
        <DesignFlowStages current="build" :designName="designName" />
        <main class="pins" data-cy="Pins">
            <div v-if="!designOpen" class="pins-empty" data-cy="Pins-not-ready">
                <p>No design is open: start one in Specify.</p>
            </div>
            <div v-else class="pins-columns">
                <div>
                    <h2>Bobbins for {{ shapeName }}</h2>
                    <p v-if="catalogueError" class="pins-error" role="alert" data-cy="Pins-catalogue-error">The engine could not list them: {{ catalogueError }}</p>
                    <p v-else-if="catalogue == null" class="pins-lead">Looking for them in the catalogue...</p>
                    <template v-else>
                        <p class="pins-lead" data-cy="Pins-catalogue-count">
                            <template v-if="catalogueRows.length === 0">No bobbin in the catalogue for this core states its pins.</template>
                            <template v-else>{{ catalogueRows.length }} in the catalogue {{ catalogueRows.length === 1 ? 'states its' : 'state their' }} pins. Using one also takes its winding space, so the coil is wound again.</template>
                            <template v-if="catalogue.bobbinsWithoutPins > 0">{{ ' ' + catalogue.bobbinsWithoutPins }} more {{ catalogue.bobbinsWithoutPins === 1 ? 'does' : 'do' }} not state {{ catalogue.bobbinsWithoutPins === 1 ? 'its' : 'their' }} pins.</template>
                        </p>
                        <p v-for="refused in catalogue.bobbinsRefused" :key="refused.name" class="pins-error" data-cy="Pins-catalogue-refused">{{ refused.name }} could not be read: {{ refused.reason }}</p>
                        <table v-if="catalogueRows.length > 0" class="pins-table pins-catalogue" data-cy="Pins-catalogue">
                            <thead>
                                <tr>
                                    <th>Bobbin</th>
                                    <th>Pins</th>
                                    <th class="pins-number">Spacing</th>
                                    <th class="pins-number">Between rows</th>
                                    <th class="pins-number">Chambers</th>
                                    <th class="pins-go"></th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="row in shownRows" :key="row.name" :class="{ 'pins-in-use': row.name === bobbinInUse }" :data-cy="'Pins-catalogue-' + row.name">
                                    <td>{{ row.name }}<small v-if="row.manufacturer">{{ row.manufacturer }}</small></td>
                                    <td>{{ pinsText(row) }}</td>
                                    <td class="pins-number">{{ row.pitches.map(mm).join(', ') }}</td>
                                    <td class="pins-number">{{ mm(row.rowDistance) }}</td>
                                    <td class="pins-number">{{ row.chambers }}</td>
                                    <td class="pins-go">
                                        <span v-if="row.name === bobbinInUse" class="pins-btn pins-btn-main">In use</span>
                                        <button v-else type="button" class="pins-btn" :data-cy="'Pins-use-' + row.name" @click="useBobbin(row)">Use</button>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                        <p v-if="catalogueRows.length > shownRows.length || showAll" class="pins-lead">
                            <template v-if="!showAll">Showing {{ shownRows.length }} of {{ catalogueRows.length }}. </template>
                            <button type="button" class="pins-btn" data-cy="Pins-show-all" @click="showAll = !showAll">{{ showAll ? 'Show fewer' : 'Show all' }}</button>
                        </p>
                    </template>

                    <h2>My bobbin is not listed</h2>
                    <p v-if="perColumnBobbins" class="pins-lead">This design has one bobbin per core column; pins can be added only to a single bobbin.</p>
                    <template v-else>
                        <p class="pins-lead">Keeps the bobbin as it is and adds these pins to it. The pins start where MKF starts them on its own bobbins for this core.</p>
                        <form class="pins-own" data-cy="Pins-own" @submit.prevent="addOwnPins">
                            <label>Rows <input v-model="own.rows" type="number" min="1" max="2" step="1" data-cy="Pins-own-rows" /></label>
                            <label>Pins per row <input v-model="own.pinsPerRow" type="number" min="1" step="1" data-cy="Pins-own-pins-per-row" /></label>
                            <label>Spacing <span class="pins-unit"><input v-model="own.pitch" type="number" min="0" step="any" data-cy="Pins-own-pitch" /> mm</span></label>
                            <label>Between rows <span class="pins-unit"><input v-model="own.rowDistance" type="number" min="0" step="any" :disabled="Number(own.rows) === 1" data-cy="Pins-own-row-distance" /> mm</span></label>
                            <label>Pin diameter <span class="pins-unit"><input v-model="own.pinDiameter" type="number" min="0" step="any" data-cy="Pins-own-diameter" /> mm</span></label>
                            <label>Pin length <span class="pins-unit"><input v-model="own.pinLength" type="number" min="0" step="any" data-cy="Pins-own-length" /> mm</span></label>
                            <label class="pins-wide">On the board
                                <select v-model="own.orientation" data-cy="Pins-own-orientation">
                                    <option value="" disabled>Choose</option>
                                    <option v-for="option in ORIENTATIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
                                </select>
                            </label>
                            <button type="submit" class="pins-btn" :disabled="working" data-cy="Pins-own-add">Add these pins</button>
                        </form>
                        <p v-if="ownError" class="pins-error" role="alert" data-cy="Pins-own-error">{{ ownError }}</p>
                    </template>
                </div>

                <div>
                    <h2>Which pin each winding uses</h2>
                    <p v-if="rewindNeeded" class="pins-notice" role="status" data-cy="Pins-rewind">
                        The bobbin changed, so the coil is not wound yet.
                        <button type="button" class="pins-btn pins-btn-main" data-cy="Pins-open-bench" @click="openBench">Wind it on the bench</button>
                    </p>
                    <p v-if="drawing == null" class="pins-lead" data-cy="Pins-none">The bobbin has no pins yet: choose a catalogue bobbin or add your own.</p>
                    <template v-else>
                        <p class="pins-lead">Choose a winding end, then press its pin, or choose it in the table.</p>
                        <svg :viewBox="`0 0 ${drawing.width} ${drawing.height}`" class="pins-drawing" data-cy="Pins-drawing" role="img" :aria-label="`${shapeName}, seen from the pins`">
                            <rect :x="drawing.core.x" :y="drawing.core.y" :width="drawing.core.w" :height="drawing.core.h" class="pins-core" />
                            <text :x="drawing.width / 2" :y="drawing.height / 2 + 4" text-anchor="middle" class="pins-core-text">{{ shapeName }}, seen from the pins</text>
                            <g v-for="pin in drawing.pins" :key="pin.name" class="pins-pin" :data-cy="'Pins-pin-' + pin.name" @click="pressPin(pin.name)">
                                <circle :cx="pin.cx" :cy="pin.cy" :r="pin.r" :style="pin.colour ? { fill: pin.colour, stroke: pin.colour } : null" :class="{ 'pins-pin-free': pin.colour == null }" />
                                <text :x="pin.cx" :y="pin.cy + 4" text-anchor="middle" :class="pin.colour ? 'pins-pin-text-used' : 'pins-pin-text'">{{ pin.name }}</text>
                                <text v-if="pin.label" :x="pin.cx" :y="pin.labelY" text-anchor="middle" class="pins-pin-label" :style="{ fill: pin.colour }">{{ pin.label }}</text>
                            </g>
                            <g v-if="drawing.pitch" class="pins-size" data-cy="Pins-size-pitch">
                                <path :d="`M${drawing.pitch.x1} ${drawing.pitch.y - 5}v10M${drawing.pitch.x1} ${drawing.pitch.y}H${drawing.pitch.x2}M${drawing.pitch.x2} ${drawing.pitch.y - 5}v10`" />
                                <text :x="drawing.pitch.x2 + 6" :y="drawing.pitch.y + 4">{{ drawing.pitch.text }} between pins</text>
                            </g>
                            <g v-if="drawing.rowsApart" class="pins-size" data-cy="Pins-size-rows">
                                <path :d="`M${drawing.rowsApart.x - 5} ${drawing.rowsApart.y1}h10M${drawing.rowsApart.x} ${drawing.rowsApart.y1}V${drawing.rowsApart.y2}M${drawing.rowsApart.x - 5} ${drawing.rowsApart.y2}h10`" />
                                <text :transform="`translate(${drawing.rowsApart.x + 14} ${(drawing.rowsApart.y1 + drawing.rowsApart.y2) / 2}) rotate(-90)`" text-anchor="middle">{{ drawing.rowsApart.text }} between rows</text>
                            </g>
                        </svg>
                        <table class="pins-table" data-cy="Pins-assignment">
                            <thead>
                                <tr><th>Winding</th><th>Start</th><th>End</th></tr>
                            </thead>
                            <tbody>
                                <tr v-for="(winding, windingIndex) in windings" :key="winding.name" :data-cy="'Pins-winding-' + windingIndex">
                                    <td><span class="pins-swatch" :style="{ background: windingColour(winding.name) }"></span>{{ winding.name }}</td>
                                    <td v-if="endsPerStrand(winding)" colspan="2" class="pins-muted">Ends per strand: set them on the bench.</td>
                                    <template v-else>
                                        <td v-for="end in [WindingEnd.Start, WindingEnd.Finish]" :key="end">
                                            <select
                                                :value="endPin(winding, end) ?? ''"
                                                :class="{ 'pins-active': isActive(windingIndex, end) }"
                                                :data-cy="`Pins-winding-${windingIndex}-${end}`"
                                                @focus="chooseEnd(windingIndex, end)"
                                                @change="setPin(windingIndex, end, $event.target.value)"
                                            >
                                                <option value="">No pin</option>
                                                <option v-for="pin in pins" :key="pin.name" :value="pin.name">Pin {{ pin.name }}</option>
                                            </select>
                                        </td>
                                    </template>
                                </tr>
                            </tbody>
                        </table>
                        <p class="pins-lead">
                            <button type="button" class="pins-btn" :disabled="working || !wound" data-cy="Pins-assign-usual" @click="assignUsualOrder">Assign in the usual order</button>
                            <template v-if="!wound">{{ " MKF assigns the pins of a wound coil: wind it first." }}</template>
                        </p>
                        <p v-if="assignError" class="pins-error" role="alert" data-cy="Pins-assign-error">{{ assignError }}</p>
                    </template>
                </div>
            </div>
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
.pins {
    flex: 1;
    width: 100%;
    max-width: 90rem;
    margin: 0 auto;
    padding: 1rem 2rem 1.5rem;
}
.pins-columns {
    display: grid;
    grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
    gap: 2.5rem;
}
.pins h2 {
    font-size: 1rem;
    font-weight: 700;
    margin: 0.75rem 0 0;
}
.pins-lead,
.pins-empty {
    margin: 0.2rem 0 0.6rem;
    font-size: 0.85rem;
    color: var(--p-gray-400);
}
.pins-error {
    margin: 0.2rem 0 0.6rem;
    font-size: 0.85rem;
    color: var(--p-danger);
}
.pins-notice {
    margin: 0.6rem 0;
    font-size: 0.85rem;
    color: var(--p-warning);
}
.pins-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.85rem;
}
.pins-table td,
.pins-table th {
    padding: 0.4rem 0.5rem;
    border-bottom: 1px solid var(--p-gray-800);
    text-align: left;
    vertical-align: top;
}
.pins-table th {
    font-weight: 600;
    color: var(--p-gray-500);
}
.pins-table small {
    display: block;
    color: var(--p-gray-400);
}
.pins-table .pins-number {
    text-align: right;
    white-space: nowrap;
}
.pins-table .pins-go {
    text-align: right;
    width: 6rem;
}
.pins-in-use td {
    background: color-mix(in srgb, var(--p-primary) 14%, transparent);
}
.pins-muted {
    color: var(--p-gray-500);
}
.pins-btn {
    font: inherit;
    font-size: 0.8rem;
    color: var(--p-white);
    background: transparent;
    border: 1px solid var(--p-gray-700);
    border-radius: 5px;
    padding: 0.15rem 0.6rem;
    cursor: pointer;
}
.pins-btn:hover {
    border-color: var(--p-primary);
}
.pins-btn:disabled {
    cursor: default;
    opacity: 0.6;
}
.pins-btn-main {
    display: inline-block;
    background: var(--p-primary);
    border-color: var(--p-primary);
    color: var(--p-dark);
    font-weight: 650;
}
.pins-own {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr));
    gap: 0.5rem 1rem;
    align-items: end;
    font-size: 0.85rem;
}
.pins-own label {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.15rem;
}
.pins-own .pins-wide {
    grid-column: span 2;
}
.pins-own input,
.pins-own select,
.pins-table select {
    font: inherit;
    font-size: 0.85rem;
    color: var(--p-white);
    background: var(--p-gray-900, transparent);
    border: 1px solid var(--p-gray-700);
    border-radius: 4px;
    padding: 0.15rem 0.35rem;
    min-width: 0;
}
.pins-own input {
    width: 5rem;
}
.pins-unit {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
}
.pins-table select.pins-active {
    border-color: var(--p-primary);
    outline: 1px solid var(--p-primary);
}
.pins-drawing {
    width: 100%;
    max-width: 30rem;
    display: block;
    margin: 0.25rem 0 0.75rem;
    font-size: 13px;
}
.pins-core {
    fill: var(--p-gray-800);
    stroke: var(--p-gray-600);
}
.pins-size path {
    fill: none;
    stroke: var(--p-gray-400);
}
.pins-size text {
    fill: var(--p-gray-400);
    font-size: 12px;
}
.pins-core-text {
    fill: var(--p-gray-400);
}
.pins-pin {
    cursor: pointer;
}
.pins-pin-free {
    fill: var(--p-dark);
    stroke: var(--p-gray-400);
    stroke-width: 1.5;
}
.pins-pin-text {
    fill: var(--p-white);
    font-size: 12px;
}
.pins-pin-text-used {
    fill: var(--p-dark);
    font-size: 12px;
}
.pins-pin-label {
    font-size: 12px;
}
.pins-swatch {
    display: inline-block;
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 2px;
    margin-right: 0.4rem;
    vertical-align: -0.05rem;
}
@media (max-width: 991.98px) {
    .pins-columns {
        grid-template-columns: minmax(0, 1fr);
        gap: 1rem;
    }
    .pins {
        padding: 0.75rem 1rem 1.5rem;
    }
}
/* A phone: each bobbin takes two lines, its name with the button and its four numbers under them (ABT #3922). */
@media (max-width: 767.98px) {
    .pins-catalogue,
    .pins-catalogue thead,
    .pins-catalogue tbody {
        display: block;
    }
    .pins-catalogue tr {
        display: grid;
        grid-template-columns: 1fr 1fr 1.2fr 1fr;
        border-bottom: 1px solid var(--p-gray-800);
    }
    .pins-catalogue td,
    .pins-catalogue th {
        border-bottom: 0;
    }
    .pins-catalogue :is(td, th):first-child {
        grid-area: 1 / 1 / 2 / 4;
    }
    .pins-catalogue :is(td, th).pins-go {
        grid-area: 1 / 4;
        width: auto;
    }
}
</style>
