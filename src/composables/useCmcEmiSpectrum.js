/**
 * Closed-form EMI-spectrum models for CMC (common-mode) and DMC (differential-mode) wizards.
 *
 * Shared helpers: cisprLimitDbuV, sinc, toDbuV.
 * CMC path: voltage trapezoid → parasitic C coupling → CMC inductor (1st-order, 20 dB/dec).
 * DMC path: current triangle → LC low-pass filter (2nd-order, 40 dB/dec).
 */

const LIMIT_TABLES = {
    'CISPR 32 Class B': [
        { fLo: 150e3, fHi: 500e3, dBLo: 66, dBHi: 56 },
        { fLo: 500e3, fHi: 5e6,   dBLo: 56, dBHi: 56 },
        { fLo: 5e6,   fHi: 30e6,  dBLo: 60, dBHi: 60 },
    ],
    'CISPR 32 Class A': [
        { fLo: 150e3, fHi: 500e3, dBLo: 79, dBHi: 79 },
        { fLo: 500e3, fHi: 30e6,  dBLo: 73, dBHi: 73 },
    ],
    'FCC Part 15 Class B': [
        { fLo: 150e3, fHi: 500e3, dBLo: 66, dBHi: 56 },
        { fLo: 500e3, fHi: 5e6,   dBLo: 56, dBHi: 56 },
        { fLo: 5e6,   fHi: 30e6,  dBLo: 60, dBHi: 60 },
    ],
    'FCC Part 15 Class A': [
        { fLo: 150e3, fHi: 500e3, dBLo: 79, dBHi: 79 },
        { fLo: 500e3, fHi: 30e6,  dBLo: 73, dBHi: 73 },
    ],
};

export const EMI_F_MIN_HZ = 150e3;
export const EMI_F_MAX_HZ = 30e6;
const DBUV_REF = 1e-6;

/** The quasi-peak limit at `fHz`; at a boundary between two ranges the lower one applies (47 CFR 15.107, CISPR 32). */
export function cisprLimitDbuV(standard, fHz) {
    const table = LIMIT_TABLES[standard];
    if (table == null) throw new Error(`No conducted-emission limits for the standard '${standard}'`);
    const f = Math.min(Math.max(fHz, table[0].fLo), table[table.length - 1].fHi);
    const limits = table.filter((range) => f >= range.fLo && f <= range.fHi).map((range) => {
        const k = Math.log10(f / range.fLo) / Math.log10(range.fHi / range.fLo);
        return range.dBLo + k * (range.dBHi - range.dBLo);
    });
    return Math.min(...limits);
}

const sinc = (x) => (Math.abs(x) < 1e-12 ? 1.0 : Math.sin(x) / x);
const toDbuV = (v_rms) => 20 * Math.log10(Math.max(Math.abs(v_rms), 1e-12) / DBUV_REF);

/**
 * The noise only exists at the harmonics of the switching frequency, so the verdict is taken on those. The curves are the
 * envelope the harmonics touch, which has no gaps between them.
 */
function spectrumAgainstLimit({ switchingFrequency, regulatoryStandard, numPoints, harmonicVolts, envelopeVolts, attenuation }) {
    const logMin = Math.log10(EMI_F_MIN_HZ);
    const logMax = Math.log10(EMI_F_MAX_HZ);
    const frequencies = Array.from({ length: numPoints }, (_, i) => 10 ** (logMin + (logMax - logMin) * i / (numPoints - 1)));
    const source = frequencies.map((f) => toDbuV(envelopeVolts(Math.max(f / switchingFrequency, 1))));
    const filtered = frequencies.map((f) => toDbuV(envelopeVolts(Math.max(f / switchingFrequency, 1)) / attenuation(f)));
    const limit = frequencies.map((f) => cisprLimitDbuV(regulatoryStandard, f));

    let worstMarginDb = Infinity;
    for (let n = Math.ceil(EMI_F_MIN_HZ / switchingFrequency); n * switchingFrequency <= EMI_F_MAX_HZ; n++) {
        const f = n * switchingFrequency;
        worstMarginDb = Math.min(worstMarginDb, cisprLimitDbuV(regulatoryStandard, f) - toDbuV(harmonicVolts(n) / attenuation(f)));
    }
    return { frequencies, source, filtered, limit, passing: worstMarginDb >= 0, worstMarginDb };
}

// ======== Common-Mode helpers ========

/** RMS of harmonic n of a 0..V trapezoid of duty d and rise time tr. */
function trapezoidHarmonicVolts(n, V, d, tr, fSw) {
    return Math.SQRT2 * V * d * Math.abs(sinc(Math.PI * n * d)) * Math.abs(sinc(Math.PI * n * tr * fSw));
}

/** What those harmonics stay under: 1/n, then 1/n² above 1/(π·tr). */
function trapezoidEnvelopeVolts(n, V, d, tr, fSw) {
    return Math.SQRT2 * V * Math.min(d, 1 / (Math.PI * n)) * Math.min(1, 1 / (Math.PI * n * tr * fSw));
}

const couplingCurrent = (V_f, f, C_p) => V_f * 2 * Math.PI * f * C_p;

const lisnHalf = (Z_LISN) => Z_LISN / 2;

function cmcAttenuationLinear(f, L, Z_meas) {
    const omegaL = 2 * Math.PI * f * L;
    return Math.sqrt(1 + (omegaL / Z_meas) ** 2);
}

// ======== Differential-Mode helpers ========

/** RMS of what the harmonics of a triangle that rises for the fraction d of the period stay under. */
function triangleEnvelopeAmps(n, deltaIpp, d) {
    if (!(d > 0 && d < 1)) throw new Error(`The duty cycle of the ripple must be between 0 and 1, not ${d}`);
    return deltaIpp / (Math.SQRT2 * Math.PI ** 2 * n ** 2 * d * (1 - d));
}

/** RMS of harmonic n of that triangle. */
const triangleHarmonicAmps = (n, deltaIpp, d) => triangleEnvelopeAmps(n, deltaIpp, d) * Math.abs(Math.sin(Math.PI * n * d));

function lcAttenuationLinear(f, L, C, Z_LISN) {
    const w  = 2 * Math.PI * f;
    const re = 1 - w * w * L * C;
    const im = (w * L) / Z_LISN;
    return Math.sqrt(re * re + im * im);
}

// ======== Public: CMC spectrum ========

/**
 * CM path: trapezoid voltage → parasitic capacitance coupling → CMC inductor.
 */
export function computeEmiSpectrum(p) {
    const {
        switchingFrequency, voltageSwing,
        parasiticCap_pF, dvdt_V_ns,
        dutyRatio = 0.5,
        inductance, lineImpedance = 50,
        regulatoryStandard = 'CISPR 32 Class B',
        numPoints = 200,
    } = p;

    const C_p = parasiticCap_pF * 1e-12;
    const t_r = (dvdt_V_ns > 0 && voltageSwing > 0)
        ? (voltageSwing / (dvdt_V_ns * 1e9))
        : 10e-9;
    const Z_meas = lisnHalf(lineImpedance);

    const lisnVolts = (volts, n) => couplingCurrent(volts, n * switchingFrequency, C_p) * Z_meas;
    return spectrumAgainstLimit({
        switchingFrequency, regulatoryStandard, numPoints,
        harmonicVolts: (n) => lisnVolts(trapezoidHarmonicVolts(n, voltageSwing, dutyRatio, t_r, switchingFrequency), n),
        envelopeVolts: (n) => lisnVolts(trapezoidEnvelopeVolts(n, voltageSwing, dutyRatio, t_r, switchingFrequency), n),
        attenuation: (f) => cmcAttenuationLinear(f, inductance, Z_meas),
    });
}

// ======== Public: DMC spectrum ========

/**
 * DM path: triangle current source → LC low-pass filter → LISN.
 * Also returns cutoffFrequency for the LC corner.
 */
export function computeDmcEmiSpectrum(p) {
    const {
        switchingFrequency, ripplePeakToPeak,
        dutyCycle = 0.5,
        inductance, capacitance, lineImpedance = 50,
        regulatoryStandard = 'CISPR 32 Class B',
        numPoints = 200,
    } = p;

    const spectrum = spectrumAgainstLimit({
        switchingFrequency, regulatoryStandard, numPoints,
        harmonicVolts: (n) => triangleHarmonicAmps(n, ripplePeakToPeak, dutyCycle) * lineImpedance,
        envelopeVolts: (n) => triangleEnvelopeAmps(n, ripplePeakToPeak, dutyCycle) * lineImpedance,
        attenuation: (f) => Math.max(lcAttenuationLinear(f, inductance, capacitance, lineImpedance), 1e-9),
    });

    const fc = (inductance > 0 && capacitance > 0)
        ? 1 / (2 * Math.PI * Math.sqrt(inductance * capacitance))
        : null;

    return { ...spectrum, cutoffFrequency: fc };
}
