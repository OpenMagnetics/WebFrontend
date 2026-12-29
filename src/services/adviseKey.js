/**
 * What an adviser's answer depends on, as a string: two equal keys, the same question (ABT #3860). The adviser pages
 * keep their last results; these are current only while the key they were found for is the design's.
 *
 * Choosing a result puts the engine's copy of the inputs in the design: the same ones, with what the engine derives
 * from them (harmonics, rms) and recomputed to within rounding. The key holds what a user states, and numbers to six
 * significant digits, so those are the same question.
 */
const significant = (key, value) => {
    if (value === null) return undefined;
    return typeof value === 'number' ? Number(value.toPrecision(6)) : value;
};

function signal(descriptor) {
    if (descriptor == null) return null;
    const { processed, waveform, harmonics } = descriptor;
    const drawn = processed == null || processed.label == null || processed.label === 'Custom';
    return {
        shape: processed == null ? null : [processed.label, processed.dutyCycle, processed.offset, processed.peakToPeak],
        waveform: drawn && waveform != null ? [waveform.time, waveform.data] : null,
        harmonics: processed == null && waveform == null ? harmonics : null,
    };
}

export function adviseKey(inputs, settings) {
    if (inputs?.designRequirements == null || !Array.isArray(inputs.operatingPoints)) {
        throw new Error('The adviser was asked about a design without requirements or operating points');
    }
    return JSON.stringify({
        requirements: inputs.designRequirements,
        operatingPoints: inputs.operatingPoints.map((point) => ({
            conditions: point.conditions,
            windings: (point.excitationsPerWinding ?? []).map((excitation) => [excitation?.frequency, signal(excitation?.current), signal(excitation?.voltage)]),
        })),
        settings,
    }, significant);
}

/** The question the magnetic adviser is asked, on its own page and in Explore. */
export function magneticAdviseKey(inputs, settingsStore) {
    return adviseKey(inputs, [settingsStore.magneticAdviserSettings, settingsStore.adviserSettings]);
}
