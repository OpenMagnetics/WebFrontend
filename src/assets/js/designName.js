import { DEFAULT_MAGNETIC_REFERENCE } from '/MagneticBuilder/src/components/MagneticBuilder/defaultReference.js'

// Topologies whose first word is an abbreviation; the rest are words ("buckConverter" -> "Buck converter").
const ABBREVIATIONS = new Set(['llc', 'cllc', 'clllc', 'pfc', 'sepic', 'src', 'dab', 'ahb', 'psfb', 'pshb']);

function topologyInWords(topology) {
    const words = topology.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[\s_-]+/);
    words[0] = ABBREVIATIONS.has(words[0]) ? words[0].toUpperCase() : words[0][0].toUpperCase() + words[0].slice(1);
    return words.join(' ');
}

/** The one name a design goes by, in the stage bar and in the Continue menu: its reference, else what it was made for. */
export function designNameOf(mas) {
    const reference = mas?.magnetic?.manufacturerInfo?.reference;
    if (typeof reference === 'string' && reference.trim() !== '' && reference !== DEFAULT_MAGNETIC_REFERENCE) return reference;
    const topology = mas?.inputs?.designRequirements?.topology;
    if (topology != null) return `${topologyInWords(topology)} design`;
    const name = mas?.inputs?.designRequirements?.name;
    if (typeof name === 'string' && name.trim() !== '' && name !== 'My Design Requirements') return name;
    return 'Design without a name';
}
