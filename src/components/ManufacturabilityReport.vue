<script>
import { waitForMkf } from '/WebSharedComponents/assets/js/mkfRuntime.js'
import { ManufacturabilityStatus, readManufacturabilityReport } from '../assets/js/manufacturability.js'

/**
 * MKF's design-for-manufacturing report of the design, for Verify (design-flow plan 1, P13; worded for people in
 * ABT #3579). MKF judges the rules R1..R22 (Manufacturability::calculate_report); here the ones that fail or warn come
 * first, each with MKF's sentence, its value and limit and a button to its place; the rules that could not be checked
 * are grouped by what is missing; the ones that pass fold into one line. R22 reads the simulation outputs, so the
 * report follows the whole MAS.
 */
const STATUS_WORDS = Object.freeze({
    [ManufacturabilityStatus.Fail]: 'Fails',
    [ManufacturabilityStatus.Warning]: 'Look at it',
    [ManufacturabilityStatus.Informational]: 'For information',
});

export default {
    emits: ['goTo'],
    props: {
        mas: { type: Object, required: true },
        dataTestLabel: { type: String, required: true },
    },
    data() {
        return { report: null, error: null, working: false, passesOpen: false, STATUS_WORDS, ManufacturabilityStatus };
    },
    computed: {
        signature() {
            return JSON.stringify(this.mas);
        },
        shown() {
            return this.report == null ? null : readManufacturabilityReport(this.report);
        },
    },
    watch: {
        signature: { handler: 'calculate', immediate: true },
    },
    methods: {
        async calculate(signature) {
            this.working = true;
            this.error = null;
            const mkf = await waitForMkf();
            let answer;
            let error = null;
            if (typeof mkf.calculate_manufacturability_report !== 'function') {
                error = 'This engine has no manufacturability report (calculate_manufacturability_report): it needs a newer engine';
            } else {
                const result = await mkf.calculate_manufacturability_report(signature);
                if (typeof result === 'string' && result.startsWith('Exception')) error = result.replace(/^Exception:\s*/, '');
                else answer = JSON.parse(result);
            }
            if (signature !== this.signature) return;
            this.working = false;
            this.error = error;
            this.report = error == null ? answer : null;
        },
    },
}
</script>

<template>
    <section class="mfr" :data-cy="dataTestLabel">
        <h2>Can it be made</h2>
        <p class="mfr-lead">MKF's manufacturing rules, applied to the design as it is.</p>
        <p v-if="error" class="mfr-error" role="alert" :data-cy="dataTestLabel + '-error'">The engine could not check it: {{ error }}</p>
        <p v-else-if="report == null" class="mfr-note">Checking the design against the rules...</p>
        <template v-else>
            <p class="mfr-counts" :data-cy="dataTestLabel + '-counts'">
                {{ report.numberFails }} fail, {{ report.numberWarnings }} to look at, {{ report.numberPass }} pass<template v-if="report.numberNotEvaluated > 0">, {{ report.numberNotEvaluated }} could not be checked</template>.
                <template v-if="shown.notApplicable > 0"> {{ shown.notApplicable }} {{ shown.notApplicable === 1 ? 'rule does' : 'rules do' }} not apply to this design.</template>
            </p>
            <table class="mfr-table">
                <thead>
                    <tr>
                        <th class="mfr-status"></th>
                        <th>Rule</th>
                        <th class="mfr-number">This design</th>
                        <th class="mfr-number">Limit</th>
                        <th class="mfr-go"></th>
                    </tr>
                </thead>
                <tbody>
                    <tr
                        v-for="row in [...shown.problems, ...shown.information]"
                        :key="row.ruleId"
                        :class="'mfr-' + row.status.toLowerCase()"
                        :data-cy="dataTestLabel + '-rule-' + row.ruleId"
                        :data-status="row.status"
                    >
                        <td class="mfr-status">{{ STATUS_WORDS[row.status] }}</td>
                        <td>{{ row.headline }}<small>{{ row.detail }}</small></td>
                        <td class="mfr-number" data-label="This design">{{ row.measured }}</td>
                        <td class="mfr-number" data-label="Limit">{{ row.limit }}</td>
                        <td class="mfr-go"><button v-if="row.goTo" type="button" class="mfr-button" @click="$emit('goTo', row.goTo)">{{ row.goTo.label }}</button></td>
                    </tr>
                    <tr v-for="group in shown.unchecked" :key="group.missing" :data-cy="dataTestLabel + '-missing-' + group.missing">
                        <td class="mfr-status mfr-muted">Not checked</td>
                        <td>
                            {{ group.headline }}
                            <small>{{ group.detail }}</small>
                            <span v-for="ruleId in group.ruleIds" :key="ruleId" hidden :data-cy="dataTestLabel + '-rule-' + ruleId" :data-status="ManufacturabilityStatus.NotEvaluated"></span>
                        </td>
                        <td class="mfr-number mfr-muted">{{ group.state }}</td>
                        <td></td>
                        <td class="mfr-go"><button v-if="group.goTo" type="button" class="mfr-button" @click="$emit('goTo', group.goTo)">{{ group.goTo.label }}</button></td>
                    </tr>
                    <tr v-if="shown.passes.length > 0" class="mfr-pass" :data-cy="dataTestLabel + '-passes'">
                        <td class="mfr-status">Passes</td>
                        <td>{{ shown.passes.length === 1 ? '1 rule' : shown.passes.length + ' rules' }}<small>{{ shown.passesNamed }}</small></td>
                        <td></td>
                        <td></td>
                        <td class="mfr-go">
                            <button type="button" class="mfr-button" :aria-expanded="passesOpen" :data-cy="dataTestLabel + '-passes-button'" @click="passesOpen = !passesOpen">{{ passesOpen ? 'Hide them' : 'Show them' }}</button>
                        </td>
                    </tr>
                    <tr
                        v-for="row in shown.passes"
                        v-show="passesOpen"
                        :key="row.ruleId"
                        class="mfr-pass"
                        :data-cy="dataTestLabel + '-rule-' + row.ruleId"
                        :data-status="row.status"
                    >
                        <td></td>
                        <td>{{ row.headline }}<small>{{ row.detail }}</small></td>
                        <td class="mfr-number" data-label="This design">{{ row.measured }}</td>
                        <td class="mfr-number" data-label="Limit">{{ row.limit }}</td>
                        <td></td>
                    </tr>
                </tbody>
            </table>
        </template>
    </section>
</template>

<style scoped>
.mfr {
    padding: 0.75rem 0 1rem;
    border-top: 1px solid var(--p-gray-800);
}
.mfr h2 {
    font-size: 1rem;
    font-weight: 700;
    margin: 0;
}
.mfr-lead,
.mfr-note,
.mfr-counts {
    margin: 0.2rem 0 0.6rem;
    font-size: 0.85rem;
    color: var(--p-gray-500);
}
.mfr-error {
    color: var(--p-danger);
}
.mfr-table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    font-size: 0.85rem;
}
.mfr-table td,
.mfr-table th {
    padding: 0.4rem 0.5rem;
    border-bottom: 1px solid var(--p-gray-800);
    text-align: left;
    vertical-align: top;
}
.mfr-table th {
    font-weight: 600;
    color: var(--p-gray-500);
}
.mfr-table small {
    display: block;
    color: var(--p-gray-400);
}
.mfr-table .mfr-status {
    width: 8rem;
    font-weight: 600;
}
.mfr-table .mfr-number {
    width: 8.5rem;
    text-align: right;
}
.mfr-table .mfr-go {
    width: 9.5rem;
    text-align: right;
}
.mfr-button {
    font: inherit;
    font-size: 0.8rem;
    color: var(--p-white);
    background: transparent;
    border: 1px solid var(--p-gray-700);
    border-radius: 5px;
    padding: 0.15rem 0.6rem;
    cursor: pointer;
}
.mfr-button:hover {
    border-color: var(--p-primary);
}
.mfr-fail .mfr-status {
    color: var(--p-danger);
}
.mfr-warning .mfr-status {
    color: var(--p-warning);
}
.mfr-pass .mfr-status {
    color: var(--p-primary);
}
.mfr-informational .mfr-status,
.mfr-table .mfr-muted {
    color: var(--p-gray-500);
}
/* A phone has no room for five columns: each rule is a block, with its two numbers named and its button below. */
@media (max-width: 767.98px) {
    .mfr-table thead {
        display: none;
    }
    .mfr-table,
    .mfr-table tbody,
    .mfr-table tr,
    .mfr-table td {
        display: block;
    }
    .mfr-table tr {
        padding: 0.6rem 0;
        border-bottom: 1px solid var(--p-gray-800);
    }
    .mfr-table td,
    .mfr-table .mfr-status,
    .mfr-table .mfr-number,
    .mfr-table .mfr-go {
        width: auto;
        padding: 0.1rem 0;
        border: 0;
        text-align: left;
    }
    .mfr-table td:empty {
        display: none;
    }
    .mfr-table td[data-label]::before {
        content: attr(data-label) ': ';
        color: var(--p-gray-500);
    }
    .mfr-button {
        margin-top: 0.3rem;
        padding: 0.4rem 0.8rem;
    }
}
</style>
