<script>
import { waitForMkf } from '/WebSharedComponents/assets/js/mkfRuntime.js'

/**
 * MKF's design-for-manufacturing report of the design, for Verify (design-flow plan 1, P13): one finding per rule R1..R22
 * (MKF Manufacturability::calculate_report), with its status, MKF's message and, where the rule measures something, the
 * value against its threshold. Nothing is judged here: the statuses are MKF's enum names. R22 reads the simulation
 * outputs, so the report follows the whole MAS.
 */
export const ManufacturabilityStatus = Object.freeze({
    Fail: 'FAIL',
    Warning: 'WARNING',
    Informational: 'INFORMATIONAL',
    Pass: 'PASS',
    NotEvaluated: 'NOT_EVALUATED',
    NotApplicable: 'NOT_APPLICABLE',
});

// The order a reader needs them in, and their words.
const STATUS_ORDER = [
    ManufacturabilityStatus.Fail,
    ManufacturabilityStatus.Warning,
    ManufacturabilityStatus.Informational,
    ManufacturabilityStatus.Pass,
    ManufacturabilityStatus.NotEvaluated,
    ManufacturabilityStatus.NotApplicable,
];
const STATUS_WORDS = Object.freeze({
    [ManufacturabilityStatus.Fail]: 'Fails',
    [ManufacturabilityStatus.Warning]: 'Look at it',
    [ManufacturabilityStatus.Informational]: 'For information',
    [ManufacturabilityStatus.Pass]: 'Passes',
    [ManufacturabilityStatus.NotEvaluated]: 'Not evaluated',
    [ManufacturabilityStatus.NotApplicable]: 'Does not apply',
});

function shownNumber(value, unit) {
    if (typeof value !== 'number') return null;
    return `${Number(value.toPrecision(3))}${unit ? ' ' + unit : ''}`;
}

export default {
    props: {
        mas: { type: Object, required: true },
        dataTestLabel: { type: String, required: true },
    },
    data() {
        return { report: null, error: null, working: false };
    },
    computed: {
        signature() {
            return JSON.stringify(this.mas);
        },
        rows() {
            if (this.report == null) return [];
            return this.report.findings
                .filter((finding) => finding.status !== ManufacturabilityStatus.NotApplicable)
                .map((finding) => {
                    if (!STATUS_ORDER.includes(finding.status)) throw new Error(`MKF gave rule ${finding.ruleId} an unknown status '${finding.status}'`);
                    const measured = shownNumber(finding.measuredValue, finding.unit);
                    const threshold = shownNumber(finding.thresholdValue, finding.unit);
                    return {
                        ...finding,
                        words: STATUS_WORDS[finding.status],
                        numbers: measured != null && threshold != null ? `${measured} against ${threshold}` : measured,
                        // MKF's message already says why a rule was not evaluated (its `reason` repeats it): only the scope is added.
                        detail: finding.scope,
                    };
                })
                .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
        },
        notApplicable() {
            return this.report == null ? 0 : this.report.findings.filter((finding) => finding.status === ManufacturabilityStatus.NotApplicable).length;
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
                {{ report.numberFails }} fail, {{ report.numberWarnings }} to look at, {{ report.numberPass }} pass<template v-if="report.numberNotEvaluated > 0">, {{ report.numberNotEvaluated }} not evaluated</template>.
                <template v-if="notApplicable > 0"> {{ notApplicable }} {{ notApplicable === 1 ? 'rule does' : 'rules do' }} not apply to this design.</template>
            </p>
            <table class="mfr-table">
                <tbody>
                    <tr
                        v-for="row in rows"
                        :key="row.ruleId"
                        :class="'mfr-' + row.status.toLowerCase()"
                        :data-cy="dataTestLabel + '-rule-' + row.ruleId"
                        :data-status="row.status"
                    >
                        <td class="mfr-rule">{{ row.ruleId }}</td>
                        <td class="mfr-status">{{ row.words }}</td>
                        <td>
                            <b>{{ row.title }}</b>
                            <span class="mfr-message">{{ row.message }}</span>
                            <span v-if="row.detail" class="mfr-detail">{{ row.detail }}</span>
                        </td>
                        <td class="mfr-numbers">{{ row.numbers }}</td>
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
.mfr-table td {
    padding: 0.35rem 0.5rem;
    border-bottom: 1px solid var(--p-gray-800);
    vertical-align: top;
}
.mfr-rule {
    width: 3rem;
    color: var(--p-gray-500);
}
.mfr-status {
    width: 8rem;
    font-weight: 600;
}
.mfr-message,
.mfr-detail {
    display: block;
    color: var(--p-gray-400);
}
.mfr-detail {
    color: var(--p-gray-500);
    font-size: 0.8rem;
}
.mfr-numbers {
    /* MKF's units can be whole phrases: they wrap, and leave the rule's text its width. */
    width: 16rem;
    text-align: right;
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
.mfr-not_evaluated .mfr-status,
.mfr-informational .mfr-status {
    color: var(--p-gray-500);
}
</style>
