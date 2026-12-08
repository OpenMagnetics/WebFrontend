#!/usr/bin/env python3
"""Qarlos Web scenarios: what a power-magnetics designer does in the app, as driver steps.

A scenario is a REALISTIC design flow (a real converter spec, typed the way a designer would,
taken through wizard -> magnetic tool -> adviser -> builder -> summary) plus, chosen by the
seed, at most one CLUMSY perturbation a real user commits (an empty field and Tab, an absurd
value, a unit change, a reload or back/forward mid-flow, switching wizards mid-design, a
double click, a MAS export and re-load).

Every step is a plain driver command (see driver.mjs). Three extra keys are read by the runner
and never sent to the driver:
  say       the step in a designer's words (becomes "what the user did" in a finding)
  optional  True: a failure of this step is recorded but does not end the scenario
and one pseudo-command:
  {"cmd": "checkpoint", "label": ...}  observe + screenshot + MAS summary + console/page events

Selection is seeded (random.Random(seed)), so `--seed N --scenarios X` rebuilds the identical
step list. Selectors were verified live on 2026-12-08 (HANDOFF.md, "Verified selectors").
"""
from __future__ import annotations

import copy
import random
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional


@dataclass
class Scenario:
    name: str
    title: str
    intent: str                       # what the designer is trying to build, and why
    expectations: List[str]           # what a designer expects to see, with the rule behind it
    steps: List[dict]
    perturbation: Optional[str] = None
    perturbation_note: str = ""
    tags: List[str] = field(default_factory=list)

    def to_json(self) -> dict:
        return {"name": self.name, "title": self.title, "intent": self.intent,
                "expectations": self.expectations, "perturbation": self.perturbation,
                "perturbation_note": self.perturbation_note, "steps": self.steps}


# ---------------------------------------------------------------- building blocks
def fill(field_cy: str, value, say: str) -> dict:
    return {"cmd": "fill", "target": {"field": field_cy}, "value": str(value), "say": say}


def cp(label: str) -> dict:
    return {"cmd": "checkpoint", "label": label}


def analytical(say="clicked Analytical waveforms") -> List[dict]:
    # By class, not by role+name: the button's accessible name carries the PrimeIcons glyph
    # before "Analytical", so an exact name match finds nothing (demo round 2026-12-08, forward).
    return [{"cmd": "click", "target": {"css": ".sim-btn.analytical"}, "say": say},
            {"cmd": "settle", "timeoutMs": 60000}]


def design_magnetic() -> List[dict]:
    return [{"cmd": "click", "target": {"cy": "wizard-design-magnetic-button"}, "say": "clicked Design Magnetic"},
            {"cmd": "waitUrl", "contains": "magnetic_tool", "timeoutMs": 60000},
            {"cmd": "settle", "timeoutMs": 60000}]


def adviser_to_summary(pick: int = 0) -> List[dict]:
    """Magnetic Adviser -> Get Advised Magnetics -> select result `pick` -> Load -> builder -> Summary."""
    return [
        {"cmd": "click", "target": {"cy": "-magnetics-adviser-button"}, "say": "opened the Magnetic Adviser"},
        {"cmd": "settle", "timeoutMs": 30000},
        {"cmd": "click", "target": {"cy": "MagneticBuilder-MagneticAdviser-calculate-mas-advises-button"},
         "say": "clicked Get Advised Magnetics"},
        {"cmd": "settle", "timeoutMs": 240000},
        cp("adviser-results"),
        {"cmd": "click", "target": {"cy": f"-advise-{pick}-select-button"}, "say": f"selected adviser result {pick + 1}"},
        {"cmd": "click", "target": {"cy": "MagneticBuilder-MagneticAdviser-load-and-go-to-builder-button"},
         "say": "clicked Load Selected"},
        {"cmd": "settle", "timeoutMs": 90000},
        cp("builder"),
        {"cmd": "click", "target": {"cy": "storyline-Summary-button"}, "say": "opened the Summary"},
        {"cmd": "settle", "timeoutMs": 60000},
        cp("summary"),
    ]


# ---------------------------------------------------------------- realistic bases
# Each base returns (steps, fields, wizard_cy). `fields` names the inputs perturbations may hit;
# phase markers ("@wizard_filled", "@tool_landed", "@end") are where a perturbation may go.
WIZ = "@wizard_filled"
TOOL = "@tool_landed"
END = "@end"


def _wizard_flow(link: str, fills: List[dict], adviser: bool = True) -> List[dict]:
    steps = [{"cmd": "openWizard", "cy": link, "say": f"opened the {link[:-5]} wizard from the Wizards menu"},
             {"cmd": "settle", "timeoutMs": 60000}]
    steps += fills
    steps += [{"cmd": WIZ}]
    steps += analytical()
    steps += [cp("wizard")]
    steps += design_magnetic()
    steps += [{"cmd": TOOL}]
    if adviser:
        steps += adviser_to_summary()
    else:
        steps += [cp("magnetic-tool")]
    steps += [{"cmd": END}]
    return steps


def base_flyback_65w():
    p = "FlybackWizard"
    fills = [fill(f"{p}-InputVoltage-minimum-number-input", 100, "Vin min 100 V DC"),
             fill(f"{p}-InputVoltage-maximum-number-input", 375, "Vin max 375 V DC"),
             fill(f"{p}-OutputsParameters voltage-number-input", 19, "output 19 V"),
             fill(f"{p}-OutputsParameters current-number-input", 3.42, "output 3.42 A"),
             fill(f"{p}-SwitchingFrequency-number-input", 100, "100 kHz")]
    return (_wizard_flow("Flyback-link", fills),
            {"primary": f"{p}-OutputsParameters current-number-input",
             "frequency": f"{p}-SwitchingFrequency-number-input", "prefix": p})


def base_buck_12_5():
    p = "BuckWizard"
    fills = [fill(f"{p}-InputVoltage-minimum-number-input", 10.8, "Vin min 10.8 V"),
             fill(f"{p}-InputVoltage-maximum-number-input", 13.2, "Vin max 13.2 V"),
             fill(f"{p}-OutputVoltage-number-input", 5, "output 5 V"),
             fill(f"{p}-OutputCurrent-number-input", 3, "output 3 A"),
             fill(f"{p}-switchingFrequency-number-input", 500, "500 kHz")]
    return (_wizard_flow("Buck-link", fills),
            {"primary": f"{p}-OutputCurrent-number-input",
             "frequency": f"{p}-switchingFrequency-number-input", "prefix": p})


def base_boost_12_48():
    p = "BoostWizard"
    fills = [fill(f"{p}-InputVoltage-minimum-number-input", 10.8, "Vin min 10.8 V"),
             fill(f"{p}-InputVoltage-maximum-number-input", 13.2, "Vin max 13.2 V"),
             fill(f"{p}-OutputVoltage-number-input", 48, "output 48 V"),
             fill(f"{p}-OutputCurrent-number-input", 1, "output 1 A"),
             fill(f"{p}-switchingFrequency-number-input", 200, "200 kHz")]
    return (_wizard_flow("Boost-link", fills),
            {"primary": f"{p}-OutputCurrent-number-input",
             "frequency": f"{p}-switchingFrequency-number-input", "prefix": p})


def base_forward_48_12():
    p = "SingleSwitchForwardWizard"
    fills = [fill(f"{p}-InputVoltage-minimum-number-input", 36, "Vin min 36 V"),
             fill(f"{p}-InputVoltage-maximum-number-input", 72, "Vin max 72 V (48 V telecom bus)"),
             fill(f"{p}-OutputsParameters voltage-number-input", 12, "output 12 V"),
             fill(f"{p}-OutputsParameters current-number-input", 4, "output 4 A"),
             fill(f"{p}-SwitchingFrequency-number-input", 200, "200 kHz")]
    return (_wizard_flow("SingleSwitchForward-link", fills),
            {"primary": f"{p}-OutputsParameters current-number-input",
             "frequency": f"{p}-SwitchingFrequency-number-input", "prefix": p})


def base_llc_500w():
    p = "LlcWizard"
    # The wizard's defaults ARE the 500 W design (400 V in, 48 V out, 500 W, 80-120 kHz).
    return (_wizard_flow("Llc-link", []),
            {"primary": f"{p}-OutputsParameters-0 power-number-input",
             "frequency": f"{p}-ResonantFrequency-number-input", "prefix": p})


def base_cmc_10a():
    p = "CmcWizard"
    fills = [fill(f"{p}-OperatingCurrent-number-input", 10, "operating current 10 A"),
             fill(f"{p}-OperatingVoltage-nominal-number-input", 230, "230 V AC line")]
    return (_wizard_flow("Cmc-link", fills),
            {"primary": f"{p}-OperatingCurrent-number-input",
             "frequency": f"{p}-LineFrequency-number-input", "prefix": p})


def base_pq3230_handbuilt():
    """New Magnetic, 2 windings, 200 uH, manual operating point, hand-picked PQ 32/30 N97."""
    dr = "MagneticBuilder-DesignRequirements"
    steps = [
        {"cmd": "goto", "path": "/", "say": "opened the home page"},
        {"cmd": "click", "target": {"cy": "Header-new-magnetic-link"}, "say": "clicked New Magnetic"},
        {"cmd": "settle", "timeoutMs": 60000},
        {"cmd": "choose", "target": {"cy": f"{dr}-NumberWindings-select"}, "option": "2",
         "say": "set Number Windings to 2"},
        fill(f"{dr}-MagnetizingInductance-nominal-number-input", 200, "magnetizing inductance 200 uH"),
        {"cmd": WIZ},
        {"cmd": "click", "target": {"cy": "storyline-Op.Points-button"}, "say": "went to Op. Points"},
        {"cmd": "settle", "timeoutMs": 30000},
        {"cmd": "click", "target": {"text": "I will define it manually", "role": "button"},
         "say": "chose to define the operating point manually (defaults: 100 kHz, 10 A pk-pk triangular, 100 V pk-pk rectangular)"},
        {"cmd": "settle", "timeoutMs": 30000},
        {"cmd": "click", "target": {"cy": "MagneticBuilder-OperatingPoints-operating-point-0-winding-1-reflect-button"},
         "say": "reflected the primary excitation onto the secondary"},
        {"cmd": "settle", "timeoutMs": 30000},
        cp("operating-points"),
        {"cmd": TOOL},
        {"cmd": "click", "target": {"cy": "storyline-MagneticBuilder-button"}, "say": "went to the Magnetic Builder"},
        {"cmd": "settle", "timeoutMs": 30000},
        {"cmd": "choose", "target": {"cy": "-AdvancedCoreInfo-ShapeFamilies-select"}, "option": "PQ", "say": "shape family PQ"},
        {"cmd": "settle", "timeoutMs": 30000},
        {"cmd": "choose", "target": {"cy": "-AdvancedCoreInfo-ShapeNames-select"}, "option": "PQ 32/30", "say": "shape PQ 32/30"},
        {"cmd": "settle", "timeoutMs": 30000},
        {"cmd": "choose", "target": {"cy": "-MaterialManufacturers-select"}, "option": "TDK", "say": "material manufacturer TDK"},
        {"cmd": "choose", "target": {"cy": "-MaterialNames-select"}, "option": "N97", "say": "material N97"},
        {"cmd": "settle", "timeoutMs": 60000},
        cp("builder-core-chosen"),
        {"cmd": "click", "target": {"cy": "-BasicCoreSubmenu-Core-GapToInductance-button"},
         "say": "clicked Gap for inductance", "optional": True},
        {"cmd": "settle", "timeoutMs": 60000},
        cp("builder-gapped"),
        {"cmd": END},
    ]
    return steps, {"primary": f"{dr}-MagnetizingInductance-nominal-number-input", "prefix": dr}


BASES: Dict[str, dict] = {
    "flyback-65w": dict(build=base_flyback_65w, title="Flyback 65 W adapter, 100-375 V DC -> 19 V 3.42 A, 100 kHz",
        intent="A 65 W laptop-adapter flyback transformer; the designer wants the wizard's coupled-inductor "
               "spec, an adviser design, and a datasheet to send to the winder.",
        expectations=["Output power about 19 V x 3.42 A = 65 W; input power = 65 W / efficiency.",
                      "Flyback CCM duty D = n(Vout+Vd)/(Vin+n(Vout+Vd)) with the turns ratio the wizard shows.",
                      "Two windings (primary, secondary) all the way to the Summary.",
                      "Adviser card, builder and Summary describe the same core, material, turns and losses."],
        wizard="FlybackWizard"),
    "buck-12-5": dict(build=base_buck_12_5, title="Buck 12 V -> 5 V 3 A at 500 kHz (10.8-13.2 V)",
        intent="A point-of-load buck inductor; the designer wants a small inductor with honest losses.",
        expectations=["Duty cycle near Vout/Vin (about 0.38-0.46 across 10.8-13.2 V, a few % more with diode drop and efficiency).",
                      "Ripple dI = V*D/(L*f) consistent with the inductance shown.",
                      "L = N^2 * AL within ~5 % on the builder's Core Info.",
                      "Adviser card, builder and Summary describe the same design."],
        wizard="BuckWizard"),
    "boost-12-48": dict(build=base_boost_12_48, title="Boost 12 V -> 48 V 1 A at 200 kHz",
        intent="A boost inductor for a 48 W step-up; high duty cycle at low line.",
        expectations=["Duty near 1 - Vin/Vout (about 0.73-0.78).",
                      "Input current about Pout/(eta*Vin), i.e. roughly 4-5 A average in the inductor.",
                      "Adviser card, builder and Summary describe the same design."],
        wizard="BoostWizard"),
    "forward-48-12": dict(build=base_forward_48_12, title="Single-switch forward 36-72 V -> 12 V 4 A at 200 kHz",
        intent="A telecom-bus forward converter transformer (48 W).",
        expectations=["Forward transformer with a demagnetising path; duty below 0.5 for a single-switch forward.",
                      "Turns ratio consistent with Vout/(Vin_min*Dmax).",
                      "Adviser card, builder and Summary describe the same design."],
        wizard="SingleSwitchForwardWizard"),
    "llc-500w": dict(build=base_llc_500w, title="LLC 500 W, 400 V -> 48 V, wizard defaults",
        intent="A half-bridge LLC transformer at the wizard's defaults (400 V, 48 V, 500 W, 100 kHz resonance).",
        expectations=["Magnetizing inductance = Ln x Lr with the Ln ratio shown.",
                      "Turns ratio near Vin/(2*Vout) for a half bridge at resonance.",
                      "Adviser card, builder and Summary describe the same design."],
        wizard="LlcWizard"),
    "cmc-10a": dict(build=base_cmc_10a, title="Common-mode choke, 10 A on a 230 V AC line",
        intent="A single-phase CMC for a 2.3 kW mains input filter.",
        expectations=["Two identical windings.",
                      "A high-permeability MnZn (5k-15k) or nanocrystalline toroid, not a power ferrite.",
                      "Adviser card, builder and Summary describe the same design."],
        wizard="CmcWizard"),
    "pq3230-handbuilt": dict(build=base_pq3230_handbuilt, title="Hand-built 2-winding PQ 32/30 N97 via New Magnetic",
        intent="A designer who knows the core they want: 200 uH, two windings, PQ 32/30 in TDK N97, a manual operating point.",
        expectations=["Builder Core Info for PQ 32/30 N97 shows consistent Leff, Aeff, Veff, AL, L = N^2*AL.",
                      "Bpeak against Bsat: an ungapped core with few turns at 10 A pk-pk may saturate; the page "
                      "must then say so (warning/Fix Errors), not present it as fine.",
                      "Gap for inductance moves L toward 200 uH and lowers AL and mu_eff."],
        wizard=None),
}


# ---------------------------------------------------------------- clumsy perturbations
def _recompute(f, say):
    """In a wizard, Analytical recomputes; in the magnetic tool the field commits on Tab alone."""
    if f.get("prefix", "").endswith("Wizard"):
        return analytical(say)
    return [{"cmd": "settle", "timeoutMs": 30000}]


def _p_empty_field(f):
    return WIZ, [fill(f["primary"], "", "cleared a required field and pressed Tab"),
                 *_recompute(f, "clicked Analytical with the field empty"), cp("after-empty-field")], \
        "an empty required field committed with Tab"


def _p_absurd(f):
    return WIZ, [fill(f.get("frequency", f["primary"]), "1e9", "typed 1e9 into the field"),
                 *_recompute(f, "clicked Analytical with the absurd value"), cp("after-absurd-value")], \
        "an absurd value (1e9) typed into a field"


def _p_negative(f):
    return WIZ, [fill(f["primary"], "-3", "typed a negative value"),
                 *_recompute(f, "clicked Analytical with the negative value"), cp("after-negative-value")], \
        "a negative value typed into a field"


def _p_unit_change(f):
    if "frequency" not in f:
        return None
    return WIZ, [{"cmd": "click", "target": {"cy": f["frequency"].replace("-number-input", "-DimensionUnit-input")},
                  "say": "opened the switching-frequency unit dropdown"},
                 {"cmd": "click", "target": {"text": "MHz", "exact": True},
                  "say": "changed the unit from kHz to MHz"},
                 *analytical("clicked Analytical after the unit change"), cp("after-unit-change")], \
        "the frequency unit changed from kHz to MHz on a typed value"


def _p_reload(f):
    return TOOL, [{"cmd": "reload", "say": "reloaded the browser tab mid-design"},
                  {"cmd": "settle", "timeoutMs": 120000}, cp("after-reload")], \
        "a browser reload mid-flow"


def _p_back_forward(f):
    return TOOL, [{"cmd": "back", "say": "pressed the browser Back button"},
                  {"cmd": "settle", "timeoutMs": 60000}, cp("after-back"),
                  {"cmd": "forward", "say": "pressed the browser Forward button"},
                  {"cmd": "settle", "timeoutMs": 60000}, cp("after-forward")], \
        "browser Back then Forward mid-flow"


def _p_switch_wizard(f, wizard_link=None):
    if not f.get("prefix", "").endswith("Wizard"):
        return None
    other = "Boost-link" if not f["prefix"].startswith("Boost") else "Buck-link"
    mine = f["prefix"][:-len("Wizard")] + "-link"
    return WIZ, [{"cmd": "openWizard", "cy": other, "say": f"switched to the {other[:-5]} wizard mid-design"},
                 {"cmd": "settle", "timeoutMs": 60000}, cp("other-wizard"),
                 {"cmd": "openWizard", "cy": mine, "say": f"went back to the {mine[:-5]} wizard"},
                 {"cmd": "settle", "timeoutMs": 60000}, cp("back-to-own-wizard")], \
        "switching to another wizard mid-design and back"


def _p_double_analytical(f):
    if not f.get("prefix", "").endswith("Wizard"):
        return None
    return WIZ, [{"cmd": "click", "target": {"css": ".sim-btn.analytical"}, "say": "clicked Analytical"},
                 {"cmd": "click", "target": {"css": ".sim-btn.analytical"}, "say": "clicked Analytical again at once"},
                 {"cmd": "settle", "timeoutMs": 60000}, cp("after-double-click")], \
        "a double click on Analytical"


def _p_mas_roundtrip(f):
    if not f.get("prefix", "").endswith("Wizard"):
        return None   # the hand-built flow never completes a design, so the Summary has nothing to export
    return END, [
        {"cmd": "click", "target": {"cy": "storyline-Summary-button"}, "say": "opened the Summary", "optional": True},
        {"cmd": "settle", "timeoutMs": 60000},
        {"cmd": "click", "target": {"cy": "MagneticBuilder-MagneticSummary-download-MAS-File-button"}, "say": "clicked MAS export"},
        {"cmd": "clickDownload", "target": {"text": "Download MAS file with excitations and results", "role": "button"},
         "say": "downloaded the MAS file with excitations and results"},
        {"cmd": "press", "key": "Escape"},
        {"cmd": "resetState", "say": "started over as a fresh visitor"},
        {"cmd": "upload", "file": "@lastDownload", "say": "loaded the exported MAS file with Load MAS"},
        {"cmd": "settle", "timeoutMs": 120000},
        cp("after-mas-load"),
        {"cmd": "click", "target": {"cy": "storyline-Summary-button"}, "say": "opened the Summary of the loaded design", "optional": True},
        {"cmd": "settle", "timeoutMs": 60000},
        cp("summary-after-mas-load")], \
        "a MAS export from the Summary loaded back with Load MAS (must give the same design)"


PERTURBATIONS: Dict[str, Callable] = {
    "empty-field": _p_empty_field,
    "absurd-value": _p_absurd,
    "negative-value": _p_negative,
    "unit-change": _p_unit_change,
    "reload": _p_reload,
    "back-forward": _p_back_forward,
    "switch-wizard": _p_switch_wizard,
    "double-analytical": _p_double_analytical,
    "mas-roundtrip": _p_mas_roundtrip,
}


def build(name: str, perturbation: Optional[str]) -> Scenario:
    if name not in BASES:
        raise KeyError(f"unknown scenario {name!r}; known: {', '.join(BASES)}")
    b = BASES[name]
    steps, fields = b["build"]()
    steps = copy.deepcopy(steps)
    note = ""
    if perturbation:
        if perturbation not in PERTURBATIONS:
            raise KeyError(f"unknown perturbation {perturbation!r}; known: {', '.join(PERTURBATIONS)}")
        made = PERTURBATIONS[perturbation](fields)
        if made is None:
            raise ValueError(f"perturbation {perturbation!r} does not apply to {name!r}")
        where, extra, note = made
        idx = next(i for i, s in enumerate(steps) if s["cmd"] == where)
        steps[idx + 1:idx + 1] = extra
    steps = [s for s in steps if s["cmd"] not in (WIZ, TOOL, END)]
    return Scenario(name=name, title=b["title"], intent=b["intent"], expectations=list(b["expectations"]),
                    steps=steps, perturbation=perturbation, perturbation_note=note)


def applicable(name: str) -> List[str]:
    _, fields = BASES[name]["build"]()
    return [p for p, fn in PERTURBATIONS.items() if fn(fields) is not None]


def pick(seed: int, count: int, names: Optional[List[str]] = None, perturb: str = "seeded") -> List[Scenario]:
    """`count` scenarios chosen by `seed` (or exactly `names`), each with 0 or 1 perturbation.

    perturb: "seeded" (60 % chance each, by the seed), "always", "never", or a perturbation name.
    """
    pool = list(BASES)
    chosen = list(names) if names else random.Random(seed).sample(pool, k=min(count, len(pool)))
    out = []
    for n in chosen:
        # One stream per (seed, scenario): `--seed N --scenarios X` then rebuilds X's perturbation
        # exactly, whichever other scenarios the original round happened to draw.
        rng = random.Random(f"{seed}:{n}")
        opts = applicable(n)
        if perturb == "never":
            p = None
        elif perturb == "always":
            p = rng.choice(opts)
        elif perturb == "seeded":
            p = rng.choice(opts) if rng.random() < 0.6 else None
        else:
            if perturb not in opts:
                raise ValueError(f"perturbation {perturb!r} does not apply to {n!r} (applies: {opts})")
            p = perturb
        out.append(build(n, p))
    return out


if __name__ == "__main__":
    import json
    import sys
    seed = int(sys.argv[1]) if len(sys.argv) > 1 else 1
    for s in pick(seed, 3):
        print(json.dumps({"name": s.name, "perturbation": s.perturbation, "steps": len(s.steps)}))
