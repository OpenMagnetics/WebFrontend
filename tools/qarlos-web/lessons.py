#!/usr/bin/env python3
"""Lessons: the operating rules Qarlos Web has PAID FOR, in a form its judge and harness read.

Same format and the same contract as Kelvin's tools/qarlos/lessons.py: every lesson names the
incident behind it, so a future reader can judge whether it still applies instead of obeying
it on faith. A rule with no incident behind it does not belong here.

render("judge") is appended to the judge's and the verifier's system prompts. The "harness"
lessons are for whoever edits qarlos_web.py / driver.mjs; several of them are enforced in
guards.py, and say so.

WHEN TO ADD ONE. After a round whose outcome was wrong in a way these rules did not prevent:
a false finding that got confirmed, a real one that got refuted, a round that lied about
what it ran. Write what a reader has to BELIEVE to make the mistake, with the numbers.
"""
from dataclasses import dataclass, field
from typing import List


@dataclass(frozen=True)
class Lesson:
    id: str
    audience: str          # "judge" | "harness" | "both"
    rule: str              # the imperative, one or two sentences
    incident: str          # what actually happened, with numbers
    apply: str             # what to do differently, concretely
    enforced_by: str = ""  # guards.py function, if this is checked rather than trusted
    tags: List[str] = field(default_factory=list)


LESSONS: List[Lesson] = [

    Lesson(
        id="mas-drift-blocks-plain-vite",
        audience="both",
        rule="In the shared WebFrontend checkout a plain `vite` may refuse to start because the "
             "generated MAS types do not match the engine. That is another session's work in "
             "progress, not something Qarlos Web may repair, and findings from a server started "
             "around it carry a caveat.",
        incident="2026-12-08. `npm run dev` refused: '[mas-regen] the generated MAS files do not "
                 "match the engine' (WebSharedComponents MAS.ts / masSchemas.json generated from "
                 "MAS 85130cf9; the staged engineManifest.json named MAS 658355e0 / MKF 426ec505, "
                 "another session's uncommitted engine swap). The only ways to make plain vite "
                 "start were to regenerate those files, i.e. to edit that session's work.",
        apply="Try plain vite first, with OM_MAS_SCHEMAS_DIR / OM_PEAS_SCHEMAS_DIR pointed at an "
              "empty directory so the plugin can CHECK but never regenerate. If it refuses, the "
              "round is BLOCKED unless --no-mas-check was given; then the wrapper config runs "
              "and every finding is labelled 'MAS types may lag the engine'. Judge: a finding that "
              "smells of schema drift (a field the engine writes that the page ignores or "
              "mis-types) is suspect in such a round.",
        enforced_by="guards.generated_files_untouched",
        tags=["environment", "server"],
    ),
    Lesson(
        id="warm-up-before-judging",
        audience="harness",
        rule="The first navigation of a cold browser against a cold vite is not a test of the "
             "app. Do one unjudged warm-up navigation per round.",
        incident="2026-12-08, the first live driver test. Cold vite + engine took more than 150 s "
                 "and the first openWizard bounced to '/' instead of /wizards; the same command "
                 "warm took 6-9 s and landed correctly every time after.",
        apply="qarlos_web.py opens the Buck wizard once (two attempts) before the first "
              "scenario and does not judge it. A round whose warm-up fails is reported as an "
              "environment failure, not as a finding.",
        tags=["environment"],
    ),
    Lesson(
        id="backend-offline-is-environment",
        audience="judge",
        rule="A failed request to the Python backend host is the local environment, not a bug "
             "in the page. The harness marks each such request `backendOffline: true`.",
        incident="2026-12-08. The local stack has no backend on localhost:8000: telemetry, "
                 "stats and load_external_core_materials fail for every local user. The "
                 "Playwright suite mocks exactly these (tests/_coverage.js); the driver does the "
                 "same for the fire-and-forget ones and labels the rest.",
        apply="Never report a request with backendOffline true, or a feature that needs the "
              "backend (sign-in, My Designs, sharing, server PDF), as a defect.",
        tags=["environment", "triage"],
    ),
    Lesson(
        id="harness-labels-must-not-lie",
        audience="both",
        rule="Name every field the judge sees for exactly what it is. A label that claims more "
             "than the value means manufactures a contradiction on every case.",
        incident="Inherited from Kelvin's Qarlos, which this tool copies: its harness sent a "
                 "flag under the name 'specs fully known' that only meant 'the hard-gate specs "
                 "are known'; the judge then reported a contradiction on EVERY case (true next to "
                 "a spec block with nulls), and later read 'false with an empty missing-list' as "
                 "a contradiction too (Qarlos r26, Vishay RGF1K). That was the harness lying, not "
                 "the tool.",
        apply="Harness: each evidence field carries its literal meaning (e.g. a step's "
              "`failure_kind: no_element` means 'the target never appeared', which is a stale "
              "selector OR an app that did not render it, not 'the app is broken'). Judge: when "
              "a harness field and the page disagree, trust the page text and say which field "
              "misled you, rather than reporting it as an app defect.",
        tags=["harness", "evidence"],
    ),
    Lesson(
        id="the-launcher-pid-is-not-the-server",
        audience="harness",
        rule="Kill only what you started, by the pid group you started; do not trust a "
             "launcher's pid to be the server's.",
        incident="2026-12-08. `setsid vite ... &` from a bash job: setsid forked (a job is already "
                 "a group leader), $! named the setsid parent, which exited at once, and vite "
                 "kept running under a different pid (1259885). Killing $! would have killed "
                 "nothing, and a cleanup by pattern would have hit other sessions' vite servers "
                 "on 5180-5188.",
        apply="Start vite with subprocess.Popen(start_new_session=True): the child IS the "
              "session and group leader, so its pid is the pgid to kill. Before killing, check "
              "that the group still owns port 5191 and that /proc/<pid>/cwd is WebFrontend.",
        enforced_by="guards.owns_port",
        tags=["harness", "processes"],
    ),
]


def _fmt(l: Lesson) -> str:
    s = f"[{l.id}] {l.rule}\n    WHY: {l.incident}\n    DO: {l.apply}"
    if l.enforced_by:
        s += f"\n    ENFORCED: checked mechanically by {l.enforced_by}."
    return s


def render(audience: str) -> str:
    """The prompt block for 'judge' (judge + verifier) or 'harness'."""
    picked = [l for l in LESSONS if l.audience in (audience, "both")]
    if not picked:
        return ""
    head = ("LESSONS PAID FOR IN PREVIOUS RUNS. Each names the incident behind it so you can "
            "judge it rather than obey it on faith.\n")
    return head + "\n\n".join(_fmt(l) for l in picked)


def ids() -> List[str]:
    return [l.id for l in LESSONS]


if __name__ == "__main__":
    import sys
    who = sys.argv[1] if len(sys.argv) > 1 else "judge"
    print(render(who))
    print(f"\n--- {len([l for l in LESSONS if l.audience in (who, 'both')])} lessons for "
          f"{who}, {len(LESSONS)} total ---")
