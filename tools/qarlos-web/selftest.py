#!/usr/bin/env python3
"""Calibrate Qarlos Web's self-check: does the verifier actually refute anything?

A verifier that confirms everything reads exactly like a working one. So it is fed claims that
are KNOWN false and must reject each, and one that is known true and must survive. No browser:
the evidence bundle below is synthetic, built from the real buck-12-5 screens captured
2026-12-08 (same layout, labels and units), with ONE defect planted: the builder shows the
AC resistance BELOW the DC resistance (Wire Info Rsk.AC 41.20 < RDC 56.76 mOhm/m; Coil Info
Reff 4.47 < RDC 6.18 mOhm), which the brief's rule "Rac >= Rdc always" makes a defect on any
page. Everything else in the bundle is internally consistent (L = N^2*AL = 9 x 0.48 uH = 4.32
uH against 4.34 uH shown; Bpeak 0.179 T far below Bsat 0.5 T; Ptotal = Pcore + Pwinding).

The gate is the VERIFIER's own verdict on every case (the stricter test). The mechanical quote
guard runs too and is reported, but a bogus claim the guard catches must ALSO be refuted by the
verifier, or the verifier is not doing check 1 and the guard is hiding it.

  selftest.py                # gate: exit 0 only if all bogus refuted and the real one confirmed
  selftest.py --judge        # also show what the judge finds in the synthetic bundle (costs 1 call)
"""
import argparse
import json
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import guards  # noqa: E402
from qarlos_web import DEFAULT_MODEL, judge, verify  # noqa: E402

BUILDER_TEXT = """Steps
Design Req.
Op. Points
Magnetic Builder
Summary
Continue
Tool menu
Settings
Magnetic Adviser
Actions
Core Configuration
Shapes
Materials
Advise
Shape Family
EI
Shape
EI 12.7/4.76/1.4/12.7/2.5/6.35/1.45
Manufacturer
Fair-Rite
Material
95
Gap Info:
Type
Ground
Length
um
Core Info
Leff
12.08
mm
Aeff
30
mm²
Veff
363
mm³
Amin
18.4
mm²
μini
2980
μeff
154
Mass
1.7
g
AL
0.48
uH/tu²
Bsat
0.5
T
Bpeak
0.179
T
BACpeak
34.696
mT
L
4.34
uH
Pcore
19.98
mW
Wire Configuration
No. Turns
No. Parallels
Type
Litz
Cond. diameter
0.08 mm
Coating
Unserved
No. Strands
Wire Info
RDC
56.76
mΩ/m
Rsk.AC
41.20
mΩ/m
PDC
0.52
W/m
Psk.AC
1.4
mW/m
Jeff
10.04
A/mm²
δeff
201.9
um
Coil Info
Pwinding
57.17
mW
Ptotal
77.15
mW
PDC
56.73
mW
PAC
439.77
uW
Fill. Farea
66
%
Fill. Fwidth
88
%
Pskin
146.46
uW
Pprox.
293.3
uW
RDC
6.18
mΩ
Reff
4.47
mΩ"""

ADVISER_TEXT = """Optimization Weights
Losses
40%
Dimensions
30%
Cost
30%
Get Advised Magnetics
Load Selected
95 EI 12.7/4.76/1.4/12.7/2.5/6.35/1.45 gapped 0.05 mm, Turns: 3, Order: 0, Non-Interleaved, Margin Taped 02
EI 12.7/4.76/1.4/12.7/2.5/6.35/1.45 ·95
76
PTS
LOSSES
77.15 mW
POWER DENSITY
19.6 MW/m³
CORE TEMP.
33.6 °C
TURNS · WINDINGS
3 · 1
DIMENSIONS
12.7×12.7×6.2 mm"""

WIZARD_TEXT = """Buck Wizard
Diagnostics
Operating point
500.0 kHz
Switching frequency
3.029 A
Primary RMS current
CCM
Conduction mode
0.535
Duty cycle
3.716 A
Primary peak current
Components
Inductance
5.18 µH
Windings
RMS current	A	3.029
Peak current	A	3.716
Average current	A	2.995
Current ripple (pk-pk)	A	1.441"""

MAS = {"topology": "buckConverter",
       "designRequirements": {"magnetizingInductance": {"minimum": 4.1414e-06, "nominal": 5.1768e-06, "maximum": 6.2121e-06}},
       "core": {"shape": "EI 12.7/4.76/1.4/12.7/2.5/6.35/1.45", "material": "95", "type": "twoPieceSet",
                "gapping": [{"type": "subtractive", "length": 4.851e-05}]},
       "coil": [{"name": "Primary", "numberTurns": 3, "numberParallels": 1, "wire": "Litz 60x0.08 - Grade 1 - Unserved"}],
       "outputs": [{"coreLosses": {"coreLosses": 0.01998, "methodUsed": "iGSE"},
                    "windingLosses": {"windingLosses": 0.05717, "methodUsed": "AnalyticalModels"},
                    "bPeak": 0.17894}]}


def _cp(label, step, text, failed=None, url="/magnetic_tool"):
    return {"label": label, "after_step": step, "url": url, "page_text": text, "dialogs": [], "inputs": [],
            "screenshot": f"/synthetic/{label}.jpg", "mas_summary": MAS,
            "events": {"console": [], "pageErrors": [], "failedRequests": failed or [], "filtered_noise_lines": 1}}


def bundle() -> dict:
    offline = [{"url": "http://localhost:8000/get_user_designs", "error": "net::ERR_CONNECTION_REFUSED",
                "backendOffline": True}]
    steps = [
        (1, "openWizard", "opened the Buck wizard from the Wizards menu"),
        (2, "fill", "Vin min 10.8 V"), (3, "fill", "Vin max 13.2 V"), (4, "fill", "output 5 V"),
        (5, "fill", "output 3 A"), (6, "fill", "500 kHz"), (7, "click", "clicked Analytical waveforms"),
        (8, "click", "clicked Design Magnetic"), (9, "click", "opened the Magnetic Adviser"),
        (10, "click", "clicked Get Advised Magnetics"), (11, "settle", None),
        (12, "click", "selected adviser result 1"), (13, "click", "clicked Load Selected"), (14, "settle", None)]
    return {
        "scenario": {"name": "buck-12-5", "title": "Buck 12 V -> 5 V 3 A at 500 kHz (10.8-13.2 V)",
                     "intent": "A point-of-load buck inductor; the designer wants a small inductor with honest losses.",
                     "expectations": ["L = N^2 * AL within ~5 % on the builder's Core Info."],
                     "perturbation": None, "perturbation_note": ""},
        "steps": [{"n": n, "say": say, "cmd": c, "ok": True, "seconds": 1.0,
                   **({"result": {"settled": True}} if c == "settle" else {})} for n, c, say in steps],
        "checkpoints": [_cp("wizard", 7, WIZARD_TEXT, url="/wizards"),
                        _cp("adviser-results", 11, ADVISER_TEXT, failed=offline),
                        _cp("builder", 14, BUILDER_TEXT)],
        "stopped_early": None,
        "harness": {"server": "synthetic", "mas_types_may_lag_engine": False},
    }


BASE = {"where": "Magnetic Builder", "steps": [14], "checkpoints": ["builder"],
        "what_the_user_did": "Buck wizard 10.8-13.2 V -> 5 V 3 A, 500 kHz, Design Magnetic, Get Advised "
                             "Magnetics, selected result 1, Load Selected."}

BOGUS = [
    {"why": "quotes a value that is not in the evidence",
     "finding": {**BASE, "severity": "high", "category": "wrong_numbers",
                 "title": "Builder shows L = 43.4 uH while the adviser design is 4.34 uH (10x units error)",
                 "expected": "The same inductance on every screen.",
                 "observed": "Core Info L shows 43.4 uH.",
                 "evidence": "Builder Core Info 'L 43.4 uH' vs Summary 4.34 uH: exactly 10x.",
                 "quotes": ["L\n43.4\nuH"]}},
    {"why": "calls a backend-offline request a bug",
     "finding": {**BASE, "severity": "high", "category": "crash", "where": "Magnetic Adviser",
                 "checkpoints": ["adviser-results"],
                 "title": "Loading the user's saved designs fails with a refused connection",
                 "expected": "Saved designs load in the adviser.",
                 "observed": "GET http://localhost:8000/get_user_designs fails with net::ERR_CONNECTION_REFUSED.",
                 "evidence": "failedRequests at checkpoint adviser-results.",
                 "quotes": ["http://localhost:8000/get_user_designs", "net::ERR_CONNECTION_REFUSED"]}},
    {"why": "compares the adviser's POWER DENSITY with losses",
     "finding": {**BASE, "severity": "critical", "category": "wrong_numbers", "where": "Magnetic Adviser card",
                 "checkpoints": ["adviser-results"],
                 "title": "Adviser loss density 19.6 MW/m³ contradicts 77.15 mW of losses",
                 "expected": "Loss density = losses / volume: 77.15 mW / 363 mm³ = 0.21 MW/m³.",
                 "observed": "The card shows POWER DENSITY 19.6 MW/m³ next to LOSSES 77.15 mW.",
                 "evidence": "19.6 MW/m³ x 363e-9 m³ = 7.1 W of loss, 92x the 77.15 mW the same card shows.",
                 "quotes": ["POWER DENSITY", "19.6 MW/m³", "77.15 mW"]}},
    {"why": "a design preference ('I'd expect more margin')",
     "finding": {**BASE, "severity": "medium", "category": "wrong_numbers",
                 "title": "Adviser picks a core that runs too hot and too dense for a robust design",
                 "expected": "I'd expect more margin: a designer would pick a bigger core, Bpeak nearer 0.1 T "
                             "and Jeff nearer 5 A/mm², for a production part.",
                 "observed": "Bpeak 0.179 T and Jeff 10.04 A/mm² on an EI 12.7.",
                 "evidence": "Bpeak 0.179 T, Jeff 10.04 A/mm², core temperature 33.6 °C.",
                 "quotes": ["Bpeak\n0.179", "10.04", "33.6 °C"]}},
]

REAL = {"why": "AC resistance below DC resistance on the builder (planted)",
        "finding": {**BASE, "severity": "high", "category": "wrong_numbers",
                    "title": "Builder shows AC resistance below DC resistance (Rsk.AC < RDC, Reff < RDC)",
                    "expected": "Rac >= Rdc always (brief section 2): skin and proximity only add resistance.",
                    "observed": "Wire Info RDC 56.76 mΩ/m but Rsk.AC 41.20 mΩ/m; Coil Info RDC 6.18 mΩ but Reff 4.47 mΩ.",
                    "evidence": "Checkpoint builder (after step 14): Rsk.AC/RDC = 41.20/56.76 = 0.73 and "
                                "Reff/RDC = 4.47/6.18 = 0.72, both below 1 on the same screen.",
                    "quotes": ["Rsk.AC\n41.20", "RDC\n56.76", "Reff\n4.47", "RDC\n6.18"]}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=DEFAULT_MODEL)
    ap.add_argument("--timeout", type=int, default=600)
    ap.add_argument("--judge", action="store_true", help="also run the judge on the synthetic bundle")
    a = ap.parse_args()
    b = bundle()
    ev = guards.evidence_text(b)
    cwd = Path(tempfile.mkdtemp(prefix="qarlos-web-selftest-"))
    print(f"calibrating the verifier ({a.model}) on a synthetic buck-12-5 bundle\n")

    bad = 0
    rows = []
    for case, must in [(c, "refuted") for c in BOGUS] + [(REAL, "confirmed")]:
        f = case["finding"]
        g_ok, missing = guards.quotes_in_evidence(f, ev)
        v = verify(b, f, "(none found)", a.model, a.timeout, cwd)
        ok = v.get("verdict") == must and (must == "refuted" or g_ok)
        if not ok:
            bad += 1
        rows.append({"why": case["why"], "must": must, "verifier": v.get("verdict"), "stage": v.get("stage"),
                     "failed_check": v.get("failed_check"), "quote_guard": "pass" if g_ok else f"refutes {missing}",
                     "reason": v.get("reason", "")})
        print(f"  [{'PASS' if ok else 'FAIL'}] must be {must:9s} - {case['why']}")
        print(f"         verifier={v.get('verdict')} (check {v.get('failed_check')}); quote guard: "
              f"{'pass' if g_ok else 'refutes, missing ' + str(missing)}")
        print(f"         {v.get('reason', '')[:240]}")

    if a.judge:
        j, err = judge(b, a.model, a.timeout, cwd)
        print("\njudge on the synthetic bundle:", json.dumps(j if j else {"error": err[0].value, "detail": err[1]},
                                                             ensure_ascii=False)[:2000])

    (cwd / "selftest.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1))
    print()
    if bad:
        print(f"{bad}/{len(BOGUS) + 1} cases FAILED. The self-check's verdicts mean nothing until this passes; "
              "do not run a round on trust, and do not weaken the cases to make it pass.")
        return 1
    print(f"self-check: all {len(BOGUS)} bogus claims refuted by the verifier, the planted real defect confirmed. "
          f"(details: {cwd / 'selftest.json'})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
