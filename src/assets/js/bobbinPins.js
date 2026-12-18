/**
 * The pin screen of the design flow (ABT #3611): what it reads from a MAS bobbin and how it writes the pin of each
 * winding end. MKF places the pins (processedDescription.pins) and assigns them; nothing here invents a pin, a pitch
 * or a row. The pins are read as MKF places them (Bobbin::expand_pinout): a vertical former's pins leave along -y with
 * the rows at +-z, a horizontal one's along -z with the rows at +-y; a row runs along x.
 */

/** MAS connection.end values of a winding's two ends. */
export const WindingEnd = Object.freeze({ Start: 'start', Finish: 'finish' });

/** The name of the core's shape, whether the MAS carries the shape by name or whole. */
export function coreShapeName(magnetic) {
    const shape = magnetic?.core?.functionalDescription?.shape;
    if (typeof shape === 'string' && shape !== '') return shape;
    if (shape != null && typeof shape.name === 'string' && shape.name !== '') return shape.name;
    throw new Error('The core states no shape, so its catalogue bobbins cannot be found');
}

/** The one bobbin of the coil as an object, or null when the coil names it, has none, or has one per column. */
export function singleBobbin(magnetic) {
    const bobbin = magnetic?.coil?.bobbin;
    if (bobbin == null || typeof bobbin === 'string' || Array.isArray(bobbin)) return null;
    return bobbin;
}

/** The bobbin's name as the catalogue knows it, or null when it is not a catalogue bobbin. */
export function bobbinName(bobbin) {
    if (typeof bobbin === 'string') return bobbin;
    return bobbin?.name ?? bobbin?.functionalDescription?.name ?? null;
}

/** The pins MKF placed on the bobbin, each with its name (MAS pin.name, else its place in the list, 1-based). */
export function placedPins(bobbin) {
    const pins = bobbin?.processedDescription?.pins;
    if (!Array.isArray(pins)) return [];
    return pins.map((pin, index) => {
        const coordinates = pin.coordinates;
        if (!Array.isArray(coordinates) || coordinates.length < 3) throw new Error(`Pin ${index + 1} of the bobbin has no coordinates`);
        return {
            name: pin.name != null && pin.name !== '' ? pin.name : String(index + 1),
            x: coordinates[0],
            y: coordinates[1],
            z: coordinates[2],
            diameter: pin.dimensions?.[0] ?? null,
        };
    });
}

const SAME = 1e-9;

/**
 * How to draw the pins seen from below: the axis the pins all share is the one they leave along (y for a vertical
 * former, z for a horizontal one); the other two are the drawing's. Throws when the pins share neither, as no view
 * from the pins shows them as rows.
 */
export function pinView(pins) {
    if (pins.length === 0) throw new Error('The bobbin has no pins to draw');
    const shared = (axis) => pins.every((pin) => Math.abs(pin[axis] - pins[0][axis]) < SAME);
    if (shared('y')) return { across: 'z', along: 'y' };
    if (shared('z')) return { across: 'y', along: 'z' };
    throw new Error('The pins of this bobbin do not stand in one plane, so they cannot be drawn seen from the pins');
}

/** Rows of the pins: the distinct places across, each with its pins along x. */
export function pinRows(pins, across) {
    const rows = [];
    for (const pin of pins) {
        let row = rows.find((candidate) => Math.abs(candidate.at - pin[across]) < SAME);
        if (row == null) {
            row = { at: pin[across], pins: [] };
            rows.push(row);
        }
        row.pins.push(pin);
    }
    rows.sort((a, b) => a.at - b.at);
    for (const row of rows) row.pins.sort((a, b) => a.x - b.x);
    return rows;
}

/**
 * A catalogue bobbin as a line of the table: pins and their split by row, the pitch and the row distance of its
 * pinout, and its chambers (the winding windows MKF made of it).
 */
export function catalogueRow(bobbin) {
    const pins = placedPins(bobbin);
    const pinout = bobbin.functionalDescription?.pinout ?? null;
    const view = pinView(pins);
    const rows = pinRows(pins, view.across);
    const pitch = pinout?.pitch;
    return {
        name: bobbinName(bobbin),
        manufacturer: bobbin.manufacturerInfo?.name ?? null,
        numberPins: pins.length,
        pinsPerRow: rows.map((row) => row.pins.length),
        pitches: pitch == null ? [] : (Array.isArray(pitch) ? pitch : [pitch]),
        rowDistance: rows.length > 1 ? rows[rows.length - 1].at - rows[0].at : null,
        chambers: bobbin.processedDescription?.windingWindows?.length ?? null,
        bobbin,
    };
}

/** The pin a winding end is on: the connection of that end for the whole winding (no `parallel`), or null. */
export function endPin(winding, end) {
    const connection = (winding.connections ?? []).find((c) => c.end === end && c.parallel == null);
    return connection?.pinName ?? null;
}

/** Whether a winding states its ends per parallel strand, which this screen does not edit. */
export function endsPerStrand(winding) {
    return (winding.connections ?? []).some((c) => c.parallel != null);
}

/**
 * Puts a winding end on a pin (null takes it off). A winding without connections gets its two ends, as MAS asks for
 * at least two; an end without a connection gets one.
 */
export function setEndPin(winding, end, pinName) {
    if (!Object.values(WindingEnd).includes(end)) throw new Error(`Unknown winding end '${end}'`);
    if (endsPerStrand(winding)) throw new Error(`Winding ${winding.name} ends per strand; set its pins on the bench`);
    if (!Array.isArray(winding.connections)) winding.connections = [{ end: WindingEnd.Start }, { end: WindingEnd.Finish }];
    let connection = winding.connections.find((c) => c.end === end && c.parallel == null);
    if (connection == null) {
        connection = { end };
        winding.connections.push(connection);
    }
    if (pinName == null || pinName === '') delete connection.pinName;
    else connection.pinName = pinName;
}

/** Takes every winding end off its pin, for a bobbin whose pins are not the ones the names meant. */
export function clearEndPins(windings) {
    for (const winding of windings) {
        for (const connection of winding.connections ?? []) delete connection.pinName;
    }
}

/** Writes the connections MKF assigned (its functionalDescription) into the design's windings, by name. */
export function takeAssignedConnections(windings, assigned) {
    for (const winding of windings) {
        const answer = assigned.find((candidate) => candidate.name === winding.name);
        if (answer == null) throw new Error(`MKF's pin assignment has no winding ${winding.name}`);
        if (!Array.isArray(answer.connections)) throw new Error(`MKF assigned no pins to winding ${winding.name}`);
        winding.connections = answer.connections.map((connection) => Object.fromEntries(Object.entries(connection).filter(([, value]) => value != null)));
    }
}

/** The engine's answer: its JSON, or the error it returned as "Exception: ..." text. */
export function readEngineAnswer(answer, what) {
    if (typeof answer !== 'string') throw new Error(`The engine gave no answer to ${what}`);
    if (answer.startsWith('Exception')) throw new Error(answer.replace(/^Exception:\s*/, ''));
    return JSON.parse(answer);
}
