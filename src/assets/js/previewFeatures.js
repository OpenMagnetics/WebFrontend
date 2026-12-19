// Features released behind a switch in Settings while they are previewed (Alf, 2026-12-19: the pin screen of
// ABT #3611 "release it under a flag in settings for now"). Each is off until the user turns it on; the choice is
// kept in this browser, like the design-flow switch (designFlow.js).
import { reactive } from 'vue';

export const PreviewFeature = Object.freeze({
    // The pins of the bobbin (BobbinPinsStage.vue): Verify's "Add pins"/"Assign pins" and the bench's Arrangement
    // button open it. Off: Verify's pin rules go where they went before it, and the screen's route is closed.
    BobbinPins: 'bobbinPins',
});

const STORAGE_PREFIX = 'om.preview.';
const On = 'on';
const Off = 'off';

function requireFeature(feature) {
    if (!Object.values(PreviewFeature).includes(feature)) {
        throw new Error(`Unknown preview feature '${feature}'; expected one of ${Object.values(PreviewFeature).join(', ')}.`);
    }
}

function read(feature) {
    const stored = localStorage.getItem(STORAGE_PREFIX + feature);
    if (stored == null) return false;
    if (stored !== On && stored !== Off) {
        throw new Error(`Unknown value '${stored}' stored under ${STORAGE_PREFIX + feature}; expected '${On}' or '${Off}'.`);
    }
    return stored === On;
}

const state = reactive(Object.fromEntries(Object.values(PreviewFeature).map((feature) => [feature, read(feature)])));

export function isPreviewFeatureOn(feature) {
    requireFeature(feature);
    return state[feature];
}

export function setPreviewFeature(feature, on) {
    requireFeature(feature);
    if (typeof on !== 'boolean') throw new Error(`Preview feature '${feature}' takes true or false, got ${JSON.stringify(on)}`);
    localStorage.setItem(STORAGE_PREFIX + feature, on ? On : Off);
    state[feature] = on;
}
