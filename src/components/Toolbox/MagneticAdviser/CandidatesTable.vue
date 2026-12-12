<script setup>
import { useTaskQueueStore } from '../../../stores/taskQueue'
import { formatPower, formatTemperature, removeTrailingZeroes } from 'WebSharedComponents/assets/js/utils.js'
import { resultCells, ResultCell } from '/MagneticBuilder/src/components/MagneticBuilder/layouts/resultsStrip.js'
import { coreSummary, windingsSummary } from '/MagneticBuilder/src/components/MagneticBuilder/layouts/benchStructure.js'
</script>

<script>
/**
 * The adviser's candidates as a table (the Explore stage, ABT #3582): per candidate the numbers it was simulated
 * with at its first operating point, the same the bench's results strip shows, and MKF's box of the finished part.
 */
export default {
    emits: ['open', 'details', 'sendToKirchhoff'],
    props: {
        advises: { type: Array, required: true },
        /** Whether the candidates are the answer to the preferences shown. */
        current: { type: Boolean, required: true },
        kirchhoffActive: { type: Boolean, default: false },
        dataTestLabel: { type: String, required: true },
    },
    data() {
        return { taskQueueStore: useTaskQueueStore(), boxes: [] };
    },
    computed: {
        rows() {
            const shown = (value, format) => {
                if (value == null) return '–';
                const { label, unit } = format(value);
                return `${label} ${unit}`;
            };
            return this.advises.map(({ mas }, index) => {
                const cells = Object.fromEntries(resultCells(mas, 0, [], null, 'current').map((cell) => [cell.key, cell]));
                const losses = cells[ResultCell.TotalLosses];
                return {
                    index,
                    core: coreSummary(mas, true).lines[0],
                    windings: windingsSummary(mas).lines,
                    losses: shown(losses.value, formatPower),
                    danger: losses.danger,
                    hottest: shown(cells[ResultCell.HottestPoint].value, formatTemperature),
                };
            });
        },
    },
    watch: {
        advises: { immediate: true, handler: 'readBoxes' },
    },
    methods: {
        async readBoxes(advises) {
            this.boxes = advises.map(() => '');
            for (const [index, { mas }] of advises.entries()) {
                let text;
                try {
                    const [width, height, depth] = await this.taskQueueStore.getMaximumDimensions(mas.magnetic);
                    text = `${[width, depth, height].map((side) => removeTrailingZeroes(side * 1000, 1)).join(' × ')} mm`;
                }
                catch (error) {
                    console.error(`[CandidatesTable] the engine gave no box for candidate ${index + 1}:`, error);
                    text = 'not available';
                }
                if (advises !== this.advises) return;
                this.boxes[index] = text;
            }
        },
    },
}
</script>

<template>
    <div class="candidates" :data-cy="dataTestLabel + '-candidates-table'">
        <p v-if="!current" class="candidates-note" role="status">These are for the preferences before: find candidates again to open one.</p>
        <table :class="{ 'candidates-old': !current }">
            <thead>
                <tr>
                    <th>Core</th>
                    <th>Windings</th>
                    <th class="candidates-number">Total losses</th>
                    <th class="candidates-number">Hottest point</th>
                    <th class="candidates-number">Width × depth × height</th>
                    <th></th>
                </tr>
            </thead>
            <tbody>
                <tr v-for="row in rows" :key="row.index" :data-cy="dataTestLabel + '-candidate-' + row.index">
                    <td>{{ row.core }}</td>
                    <td class="candidates-windings"><span v-for="line in row.windings" :key="line">{{ line }}</span></td>
                    <td class="candidates-number" :class="{ 'candidates-danger': row.danger }" :title="row.danger">{{ row.losses }}</td>
                    <td class="candidates-number">{{ row.hottest }}</td>
                    <td class="candidates-number">{{ boxes[row.index] }}</td>
                    <td class="candidates-actions">
                        <button type="button" class="explore-button" :data-cy="dataTestLabel + '-advise-' + row.index + '-details-button'" @click="$emit('details', row.index)">Details</button>
                        <button v-if="kirchhoffActive" type="button" class="explore-button" :disabled="!current" :data-cy="dataTestLabel + '-advise-' + row.index + '-send-to-kirchhoff-button'" @click="$emit('sendToKirchhoff', row.index)">Send to Kirchhoff</button>
                        <button type="button" class="explore-button" :class="{ 'explore-button-main': row.index === 0 }" :disabled="!current" :data-cy="dataTestLabel + '-advise-' + row.index + '-select-button'" @click="$emit('open', row.index)">Open in Build</button>
                    </td>
                </tr>
            </tbody>
        </table>
        <p class="candidates-note">Best first. Each candidate's numbers are the ones the adviser simulated it with, at its first operating point.</p>
    </div>
</template>

<style scoped>
.candidates {
    overflow-x: auto;
}
.candidates table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.875rem;
}
.candidates-old {
    opacity: 0.5;
}
.candidates th,
.candidates td {
    padding: 0.4rem 0.6rem;
    border-bottom: 1px solid var(--p-gray-800);
    text-align: left;
    vertical-align: top;
}
.candidates th {
    font-weight: 400;
    font-size: 0.8rem;
    color: var(--p-gray-500);
}
.candidates-windings span {
    display: block;
    color: var(--p-gray-500);
}
.candidates .candidates-number {
    text-align: right;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
}
.candidates-danger {
    color: var(--p-danger);
}
.candidates .candidates-actions {
    text-align: right;
    white-space: nowrap;
}
.candidates-actions .explore-button + .explore-button {
    margin-left: 0.4rem;
}
.candidates-note {
    margin: 0.6rem 0;
    font-size: 0.85rem;
    color: var(--p-gray-500);
}
</style>
<style>
.explore-button {
    font: inherit;
    font-size: 0.85rem;
    color: var(--p-white);
    background: transparent;
    border: 1px solid var(--p-gray-700);
    border-radius: 5px;
    padding: 0.2rem 0.7rem;
    cursor: pointer;
}
.explore-button-main {
    color: var(--p-dark);
    background: var(--p-primary);
    border-color: var(--p-primary);
    font-weight: 700;
}
.explore-button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
}
</style>
