#!/usr/bin/env python3
"""Qarlos Web: one round of a designer driving the OpenMagnetics web app, judged and verified.

Every round:
  1. waits for >= 6 GB of free RAM, finds or starts the local dev server on 5191 (headless
     Chromium only ever talks to that), and warms the engine up once, unjudged;
  2. runs a few SEEDED scenarios (scenarios.py): realistic converter designs taken through
     wizard -> magnetic tool -> adviser -> builder -> summary, each with at most one clumsy
     perturbation; every step goes on a tape so a finding can be replayed without a model;
  3. hands each scenario's evidence bundle (steps, page text, MAS summary, console and network
     events, screenshots) to an LLM JUDGE briefed as a power-magnetics engineer
     (designer_brief.md + the rules below + lessons.py);
  4. checks each claimed finding mechanically (guards.quotes_in_evidence: every quoted page
     string must really be in the bundle), then gives it to an adversarial VERIFIER that is
     told to refute it and defaults to refuted; it also sees related open ABT tickets and names
     a duplicate if there is one;
  5. reports. With --file (never by default) a confirmed, new, non-duplicate finding becomes an
     ABT ticket to webfrontend, recorded in ~/.qarlos-web/filed.json for loop.py to re-test.

Modelled on Kelvin's tools/qarlos/qarlos.py (same judge -> verify -> dedupe -> file shape).

  qarlos_web.py --count 2                          # report only
  qarlos_web.py --seed 4242 --scenarios buck-12-5  # reproduce a scenario selection exactly
  qarlos_web.py --tape ~/.qarlos-web/runs/<run>/<n>-<scenario>/tape.json   # replay, no planner
  qarlos_web.py --count 3 --no-mas-check           # when plain vite refuses (MAS drift); see lessons
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.request
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import guards      # noqa: E402
import lessons     # noqa: E402
import scenarios   # noqa: E402
from browser import Browser, DriverError  # noqa: E402

WF = HERE.parent.parent
STATE = Path.home() / ".qarlos-web"
RUNS = STATE / "runs"
SEEN = STATE / "reported.json"
FILED = STATE / "filed.json"
NO_SCHEMAS = STATE / "no-schemas"
KEEP_RUNS = 20
PORT = 5191
BASE_URL = f"http://127.0.0.1:{PORT}"
MEM_GB = 6

# Absolute paths: cron has neither the login shell's PATH nor its aliases.
CLAUDE = os.environ.get("QARLOS_WEB_CLAUDE") or str(Path.home() / ".local/bin/claude")
ABT = os.environ.get("QARLOS_WEB_ABT") or str(Path.home() / ".local/bin/abt")
ABT_DB = Path("/opt/abt/board.db")
VITE = WF / "node_modules" / ".bin" / "vite"
WRAPPER_CONFIG = HERE / "vite.qarlos.config.mjs"

# Sonnet, pinned (not inherited from ~/.claude/settings.json, which would silently change the
# judgement under a seed that claims to reproduce it). selftest.py is the gate: re-run it
# before changing this or either prompt, and do not trust a round whose selftest fails.
DEFAULT_MODEL = os.environ.get("QARLOS_WEB_MODEL", "sonnet")
MAS_CAVEAT = "MAS types may lag the engine"


def log(msg):
    print(f"[{datetime.now().strftime('%H:%M:%S')}] {msg}", flush=True)


# =============================================================== prompts
BRIEF = (HERE / "designer_brief.md").read_text()

JUDGE_RULES = """
## 5. Your task in this round

You receive ONE scenario's evidence bundle as JSON: what the designer intended, each step
the harness executed (with its result), and at each checkpoint the page's visible text, the
inputs and their values, a read-only summary of the app's MAS store, and the console errors,
page errors and failed requests since the previous checkpoint.

Harness fields mean exactly this and no more:
  - steps[].ok false with failure_kind:
      no_element      the target never appeared. Either the selector is stale (harness) or the
                      app did not render the control (app). Only the page text can tell which;
                      if the page shows the screen the step expected and the control simply has
                      another name, it is the harness, not a finding.
      timeout         the page did not reach the awaited state in time.
      option_missing  the dropdown did not offer the option (the page lists what it offered).
      no_download     the click produced no file.
      driver_dead     the browser process died or stopped answering (record it; a crash of the
                      page is a finding only if a page error or a blank page shows it).
  - steps[].result.settled false: a spinner was still visible when the wait ran out.
  - steps[].result.disabled true: the control was disabled when clicked; nothing happened.
  - failed requests carry backendOffline true when they went to the absent Python backend:
    environment, never a finding.
  - filtered_noise_lines: console lines the harness dropped as known noise; not evidence.
  - mas_types_may_lag_engine true: the dev server ran without the MAS drift check; a finding
    that could be schema drift (a field the engine writes that the page ignores) is suspect.

Report only DEFECTS as defined in section 3, and only what the bundle shows. For each one,
copy into `quotes` the exact page strings (or console/error strings) your claim rests on, as
they appear in the bundle, short (a label and its value, e.g. "Bpeak\\n0.803" is better given as
two quotes "Bpeak" and "0.803"). They are checked mechanically: a quote that is not in the
bundle refutes the whole finding. Put any number you DERIVE (N^2*AL, a sum, a ratio) in
`evidence`, showing the arithmetic, never in `quotes`.

Reply with STRICT JSON, no prose outside it:
{"ok": true}
or
{"ok": false, "findings": [{
  "severity": "critical|high|medium|low",
  "category": "crash|wrong_numbers|lost_or_leaked_state|bad_input_handling|misleading_presentation",
  "title": "<one line>",
  "where": "<screen/component>",
  "what_the_user_did": "<steps in a designer's words>",
  "expected": "<what a designer expects, and the rule from section 2>",
  "observed": "<what the page showed>",
  "evidence": "<step numbers, checkpoint labels, the numbers and the arithmetic>",
  "quotes": ["<exact string from the bundle>", "..."],
  "steps": [<step numbers>],
  "checkpoints": ["<checkpoint labels>"]}]}
"""

JUDGE_SYSTEM = BRIEF + "\n" + JUDGE_RULES + "\n" + lessons.render("judge")

VERIFY_SYSTEM = """You are verifying a claimed defect in the OpenMagnetics web app, and your job \
is to REFUTE it. Another reviewer saw the same evidence bundle and made the claim. Most claims \
that reach you are wrong in some detail, and a wrong ticket costs Alf a triage cycle and trust \
in the tool.

Work ONLY from the evidence bundle given. Check, in order:
  1. Do the values the claim quotes actually appear in the bundle, at the step/checkpoint it
     names, with the meaning it gives them (the right label, the right unit, the right screen)?
     A value that is absent, misquoted, or read off the wrong label: REFUTED.
  2. Is the rule it invokes real and applied correctly? Use the designer brief's section 2
     and redo any arithmetic yourself, units included (uH vs mH, mW vs W, kHz vs Hz,
     mOhm/m vs mOhm). The adviser's POWER DENSITY is power HANDLED per volume, not loss: a
     comparison of it with losses is REFUTED. A value that merely looks unusual, or a design
     the claimant would have made differently ("I'd expect more margin", "a bigger core"),
     with the page's numbers internally consistent: REFUTED.
  3. Is it the environment or the harness rather than the app? A request with
     backendOffline true, a feature that needs the backend, filtered console noise, a step
     that failed with no_element where the page shows the expected screen (a stale
     selector), a slow computation that did finish: REFUTED.
  4. Is it in the brief's "NOT defects" list? REFUTED.
  5. Is it already an open ticket? You are given related open ABT tickets; if one describes
     the SAME defect (same screen, same wrong behaviour), confirm it but set duplicate_of to
     that ticket number.

Confirm ONLY a claim that survives all of these. If the substance is right but a detail
(severity, where) is wrong, confirm it and correct the detail. When you cannot tell, REFUTE.

Reply with STRICT JSON, no prose outside it:
{"verdict": "confirmed|refuted", "reason": "<one or two sentences>",
 "failed_check": <1-5 for a refutation, null when confirmed>,
 "severity": "critical|high|medium|low", "where": "<screen/component>",
 "duplicate_of": <ticket number or null>,
 "corrected_evidence": "<the evidence restated accurately, quoting real values>"}

""" + BRIEF + "\n" + lessons.render("judge")

EXPLORE_SYSTEM = """You are a power-magnetics designer using the OpenMagnetics web app. You get \
the current screen (visible text and interactive elements, each with a `ref`) and what you were \
trying to do. Choose the next few actions a curious designer would take to check the design or \
poke at the app (open a detail, change a turn count, try another material, look at another \
step). Stay inside the app; never sign in or open Help.

Reply with STRICT JSON only:
{"steps": [{"cmd": "click|fill|choose|press|settle|back", "target": {"ref": "<ref>"},
            "value": "<for fill>", "option": "<for choose>", "key": "<for press>",
            "say": "<what you did, in a designer's words>"}]}"""


# =============================================================== the LLM
class AskError(str, Enum):
    TIMEOUT = "timeout"
    CLI_ERROR = "cli_error"
    NO_JSON = "no_json"
    BAD_JSON = "bad_json"


COST = {"usd": 0.0, "calls": 0}


def ask(system: str, prompt: str, model: str, timeout: int, cwd: Path):
    """One `claude -p` call. Returns (obj, None) or (None, (AskError, detail)).

    --tools "": the judge works from the evidence it is given, nothing else.
    --output-format json: the CLI's own envelope says whether the call failed (is_error) and
    what it cost; the decision is made on that field, not on the reply's wording.
    """
    cmd = [CLAUDE, "-p", "--model", model, "--tools", "", "--strict-mcp-config",
           "--no-session-persistence", "--output-format", "json",
           "--append-system-prompt", system]
    try:
        p = subprocess.run(cmd, input=prompt, capture_output=True, text=True, timeout=timeout, cwd=str(cwd))
    except subprocess.TimeoutExpired:
        return None, (AskError.TIMEOUT, f"claude timed out after {timeout}s")
    try:
        env = json.loads(p.stdout)
    except json.JSONDecodeError:
        return None, (AskError.CLI_ERROR, f"rc={p.returncode} {(p.stderr or p.stdout)[-400:]}")
    COST["calls"] += 1
    COST["usd"] += float(env.get("total_cost_usd") or 0)
    if p.returncode != 0 or env.get("is_error"):
        return None, (AskError.CLI_ERROR, f"rc={p.returncode} subtype={env.get('subtype')} {str(env.get('result'))[:300]}")
    txt = (env.get("result") or "").strip()
    m = re.search(r"\{.*\}", txt, re.S)
    if not m:
        return None, (AskError.NO_JSON, txt[:300])
    try:
        return json.loads(m.group(0)), None
    except json.JSONDecodeError as e:
        return None, (AskError.BAD_JSON, f"{e}: {txt[:300]}")


def judge(bundle: dict, model: str, timeout: int, cwd: Path):
    prompt = ("Judge this scenario.\n\n```json\n" + json.dumps(bundle, ensure_ascii=False, indent=1)
              + "\n```\n\nReply with the strict JSON described.")
    return ask(JUDGE_SYSTEM, prompt, model, timeout, cwd)


def verify(bundle: dict, finding: dict, related: str, model: str, timeout: int, cwd: Path) -> dict:
    """Adversarial re-check. Anything but a clean 'confirmed' is a refutation."""
    payload = {"claim": {k: v for k, v in finding.items() if not k.startswith("_")},
               "related_open_tickets": related or "(none found)",
               "evidence_bundle": bundle}
    prompt = ("A reviewer claims the following defect. Try to refute it.\n\n```json\n"
              + json.dumps(payload, ensure_ascii=False, indent=1) + "\n```\n\nReply with the strict JSON described.")
    v, err = ask(VERIFY_SYSTEM, prompt, model, timeout, cwd)
    if err:
        return {"verdict": "refuted", "reason": f"verifier unavailable ({err[0].value}): {err[1][:200]}",
                "stage": "verifier_error"}
    if v.get("verdict") != "confirmed":
        v["verdict"] = "refuted"
    v["stage"] = "verifier"
    return v


def check_and_verify(bundle: dict, finding: dict, related: str, model: str, timeout: int, cwd: Path) -> dict:
    """The full self-check a finding must survive: the quote guard, then the verifier."""
    ok, missing = guards.quotes_in_evidence(finding, guards.evidence_text(bundle))
    if not ok:
        return {"verdict": "refuted", "stage": "quote_guard", "failed_check": 1,
                "reason": f"quoted text not in the evidence: {missing[:4]}"}
    return verify(bundle, finding, related, model, timeout, cwd)


def related_tickets(title: str) -> str:
    try:
        p = subprocess.run([ABT, "relevant", title, "--to", "webfrontend", "--limit", "8"],
                           capture_output=True, text=True, timeout=180)
    except subprocess.TimeoutExpired:
        return "(abt relevant timed out: duplicates could not be checked)"
    if p.returncode != 0:
        return f"(abt relevant failed rc={p.returncode}: duplicates could not be checked)"
    return p.stdout.strip()


# =============================================================== dev server
class ServerStatus(str, Enum):
    REUSED_PLAIN = "reused_plain"            # someone's plain vite (MAS check passed) on 5191
    REUSED_WRAPPER = "reused_wrapper"        # a Qarlos wrapper vite on 5191 (needs --no-mas-check)
    STARTED_PLAIN = "started_plain"          # we started plain vite: the tree is consistent
    STARTED_WRAPPER = "started_wrapper"      # plain refused; we started the wrapper (--no-mas-check)
    BLOCKED_PLAIN_REFUSED = "blocked_plain_refused"   # plain refused and --no-mas-check not given
    BLOCKED_WRAPPER_RUNNING = "blocked_wrapper_running"  # a wrapper runs but --no-mas-check not given
    BLOCKED_PORT_TAKEN = "blocked_port_taken"  # 5191 is held by something that is not WebFrontend's vite
    FAILED = "failed"                        # vite neither served nor exited in time


class DevServer:
    def __init__(self, run_dir: Path):
        self.run_dir = run_dir
        self.proc = None          # only set when WE started it
        self.pid = None           # listener pid (ours or reused)
        self.status = None
        self.log_excerpt = ""
        self.mas_types_may_lag = False

    def _serving(self) -> bool:
        try:
            with urllib.request.urlopen(BASE_URL + "/", timeout=5) as r:
                return r.status == 200
        except Exception:  # noqa: BLE001  (not up yet: the caller polls)
            return False

    def _start(self, wrapper: bool, logname: str, wait_s: int = 120) -> bool:
        args = [str(VITE)]
        if wrapper:
            args += ["--config", str(WRAPPER_CONFIG.relative_to(WF))]
        args += ["--port", str(PORT), "--strictPort", "--host", "127.0.0.1"]
        env = dict(os.environ)
        # The MAS plugin may CHECK but must never regenerate: point it at an empty, non-git
        # directory so it cannot find schemas to regenerate from (lessons: mas-drift-blocks-plain-vite).
        NO_SCHEMAS.mkdir(parents=True, exist_ok=True)
        env["OM_MAS_SCHEMAS_DIR"] = str(NO_SCHEMAS)
        env["OM_PEAS_SCHEMAS_DIR"] = str(NO_SCHEMAS)
        logf = open(self.run_dir / logname, "w")
        # start_new_session: vite becomes its own session AND group leader, so proc.pid is the
        # pgid we kill at the end, and nothing else (lessons: the-launcher-pid-is-not-the-server).
        self.proc = subprocess.Popen(args, cwd=str(WF), env=env, stdin=subprocess.DEVNULL,
                                     stdout=logf, stderr=subprocess.STDOUT, start_new_session=True)
        t0 = time.time()
        while time.time() - t0 < wait_s:
            if self.proc.poll() is not None:
                logf.close()
                lines = (self.run_dir / logname).read_text(errors="replace").splitlines()
                self.log_excerpt = "\n".join(lines[:12])
                self.proc = None
                return False
            if self._serving():
                self.pid = guards.port_listener(PORT)
                return True
            time.sleep(1)
        self.stop()
        self.status = ServerStatus.FAILED
        self.log_excerpt = f"vite neither served nor exited within {wait_s}s"
        return False

    def ensure(self, no_mas_check: bool) -> ServerStatus:
        pid = guards.port_listener(PORT)
        if pid is not None:
            cmd = guards.proc_cmdline(pid) if pid > 0 else []
            if pid < 0 or guards.proc_cwd(pid) != str(WF) or not any("vite" in a for a in cmd):
                self.status = ServerStatus.BLOCKED_PORT_TAKEN
                self.log_excerpt = f"port {PORT}: pid {pid}, cwd {guards.proc_cwd(pid) if pid > 0 else '?'}, cmd {' '.join(cmd)[:200]}"
                return self.status
            self.pid = pid
            if any(WRAPPER_CONFIG.name in a for a in cmd):
                if not no_mas_check:
                    self.status = ServerStatus.BLOCKED_WRAPPER_RUNNING
                    self.log_excerpt = (f"a Qarlos wrapper vite (pid {pid}) serves {PORT}; reusing it means running "
                                        "without the MAS check, which needs --no-mas-check")
                    return self.status
                self.status, self.mas_types_may_lag = ServerStatus.REUSED_WRAPPER, True
            else:
                self.status = ServerStatus.REUSED_PLAIN
            return self.status

        before = guards.generated_fingerprint()
        ok = self._start(wrapper=False, logname="vite-plain.log")
        g_ok, g_msg = guards.generated_files_untouched(before)
        if not g_ok:
            self.stop()
            raise SystemExit(g_msg)
        if ok:
            self.status = ServerStatus.STARTED_PLAIN
            return self.status
        if self.status == ServerStatus.FAILED:
            return self.status
        if not no_mas_check:
            self.status = ServerStatus.BLOCKED_PLAIN_REFUSED
            return self.status
        plain_excerpt = self.log_excerpt
        log("BLOCKED: plain vite refused (log excerpt below); --no-mas-check given, starting the wrapper "
            f"config. Findings will be labelled '{MAS_CAVEAT}'.\n" + plain_excerpt)
        ok = self._start(wrapper=True, logname="vite-wrapper.log")
        g_ok, g_msg = guards.generated_files_untouched(before)
        if not g_ok:
            self.stop()
            raise SystemExit(g_msg)
        if not ok:
            if self.status != ServerStatus.FAILED:
                self.status = ServerStatus.FAILED
            self.log_excerpt = plain_excerpt + "\n--- wrapper ---\n" + self.log_excerpt
            return self.status
        self.log_excerpt = plain_excerpt
        self.status, self.mas_types_may_lag = ServerStatus.STARTED_WRAPPER, True
        return self.status

    def stop(self):
        """Kill ONLY the process group we started. A reused server is left alone."""
        if not self.proc:
            return
        if self.proc.poll() is None:
            ok, msg = guards.owns_port(self.proc.pid, PORT)
            if not ok:
                log(f"note: before stopping our vite: {msg}")
            try:
                os.killpg(self.proc.pid, signal.SIGTERM)
                self.proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                os.killpg(self.proc.pid, signal.SIGKILL)
                self.proc.wait(timeout=10)
            except ProcessLookupError:
                pass
        self.proc = None


# =============================================================== RAM sampling
class RamSampler(threading.Thread):
    """Peak RSS of the browser tree (driver + chromium) and of the vite tree, every 2 s, plus the
    cgroup's own memory.peak when the browser runs under .mkf-memrun.sh, plus min MemAvailable."""

    def __init__(self):
        super().__init__(daemon=True)
        self.roots = {}        # name -> pid
        self.peak = {"browser_mb": 0.0, "vite_mb": 0.0, "total_mb": 0.0, "cgroup_peak_mb": None,
                     "min_mem_available_gb": guards.mem_available_gb()}
        self._halt = threading.Event()  # not _stop: Thread.join() calls its own _stop()

    @staticmethod
    def _tree_rss_mb(root: int) -> float:
        kids, rss = {}, {}
        for d in Path("/proc").iterdir():
            if not d.name.isdigit():
                continue
            try:
                st = (d / "stat").read_text()
                ppid = int(st.rsplit(")", 1)[1].split()[1])
                kids.setdefault(ppid, []).append(int(d.name))
                for line in (d / "status").read_text().splitlines():
                    if line.startswith("VmRSS:"):
                        rss[int(d.name)] = int(line.split()[1]) / 1024
                        break
            except (OSError, ValueError, IndexError):
                continue
        total, todo = 0.0, [root]
        while todo:
            p = todo.pop()
            total += rss.get(p, 0.0)
            todo.extend(kids.get(p, []))
        return total

    @staticmethod
    def _cgroup_peak_mb(pid: int):
        try:
            rel = Path(f"/proc/{pid}/cgroup").read_text().strip().split("::", 1)[1]
            v = (Path("/sys/fs/cgroup") / rel.lstrip("/") / "memory.peak").read_text().strip()
            return int(v) / 1048576
        except (OSError, IndexError, ValueError):
            return None

    def run(self):
        while not self._halt.is_set():
            tot = 0.0
            for name, pid in list(self.roots.items()):
                if not pid:
                    continue
                mb = self._tree_rss_mb(pid)
                key = f"{name}_mb"
                self.peak[key] = max(self.peak.get(key, 0.0), mb)
                tot += mb
                if name == "browser":
                    c = self._cgroup_peak_mb(pid)
                    if c is not None:
                        self.peak["cgroup_peak_mb"] = max(self.peak["cgroup_peak_mb"] or 0.0, c)
            self.peak["total_mb"] = max(self.peak["total_mb"], tot)
            self.peak["min_mem_available_gb"] = min(self.peak["min_mem_available_gb"], guards.mem_available_gb())
            self._halt.wait(2)

    def stop(self):
        self._halt.set()


# =============================================================== running a scenario
STEP_RESULT_KEYS = ("settled", "ms", "stillBusy", "value", "clicked", "disabled", "url", "chosen", "file",
                    "bytes", "uploaded", "found")


def take_checkpoint(b: Browser, label: str, after_step: int) -> dict:
    o = b.send("observe", maxText=7000, maxElements=160)
    s = b.send("shot", name=label)
    m = b.send("mas")
    e = b.send("events")
    ev = e.get("events") or {}
    inputs = [{k: el[k] for k in ("field", "cy", "label", "value", "checked", "options", "disabled") if k in el}
              for el in (o.get("elements") or []) if el.get("tag") in ("input", "select", "textarea")]
    return {
        "label": label, "after_step": after_step,
        "url": o.get("url"), "observe_ok": o.get("ok"),
        "page_text": o.get("text"), "page_text_truncated": o.get("textTruncated"),
        "dialogs": o.get("dialogs"), "inputs": inputs,
        "buttons": [{k: el[k] for k in ("cy", "text", "disabled") if k in el}
                    for el in (o.get("elements") or []) if el.get("tag") in ("button", "a") and (el.get("cy") or el.get("text"))][:60],
        "screenshot": s.get("file"),
        "mas_summary": m.get("mas"),
        "events": {"console": ev.get("console", []), "pageErrors": ev.get("pageErrors", []),
                   "failedRequests": ev.get("failedRequests", []), "downloads": ev.get("downloads", []),
                   "filtered_noise_lines": ev.get("noise", 0)},
        "_elements": o.get("elements") or [],   # for the explore planner; stripped before judging
    }


def plan_explore(cp: dict, sc, n: int, model: str, timeout: int, cwd: Path):
    view = {"intent": sc.intent, "url": cp.get("url"), "page_text": (cp.get("page_text") or "")[:4000],
            "elements": [{k: v for k, v in el.items() if k in ("ref", "tag", "cy", "text", "label", "value", "options", "disabled")}
                         for el in cp.get("_elements", [])][:120]}
    prompt = (f"Choose up to {n} next actions.\n\n```json\n" + json.dumps(view, ensure_ascii=False, indent=1)
              + "\n```\n\nReply with the strict JSON described.")
    plan, err = ask(EXPLORE_SYSTEM, prompt, model, timeout, cwd)
    if err:
        return [], f"explore planner failed ({err[0].value}): {err[1][:200]}"
    allowed = {"click", "fill", "choose", "press", "settle", "back"}
    refs = {el.get("ref") for el in cp.get("_elements", [])}
    out = []
    for s in (plan.get("steps") or [])[:n]:
        if s.get("cmd") not in allowed:
            continue
        if s["cmd"] in ("click", "fill", "choose") and (s.get("target") or {}).get("ref") not in refs:
            continue
        step = {k: v for k, v in s.items() if k in ("cmd", "target", "value", "option", "key", "say")}
        if step["cmd"] == "settle":
            step["timeoutMs"] = 60000
        out.append(step)
    return out, None


def run_scenario(b: Browser, sc, sdir: Path, explore_steps: int, model: str, timeout: int):
    """Execute one scenario. Returns (bundle, tape, driver_alive)."""
    sdir.mkdir(parents=True, exist_ok=True)
    steps_out, cps, tape = [], [], []
    stopped = None
    alive = True
    plan = [{"cmd": "resetState", "say": "started as a fresh visitor (cleared the browser's saved state)"}] + list(sc.steps)
    i = 0
    n = 0
    explored = False
    while i < len(plan):
        step = plan[i]
        i += 1
        if step["cmd"] == "checkpoint":
            tape.append(step)
            try:
                cps.append(take_checkpoint(b, step["label"], n))
            except DriverError as e:
                alive = False
                stopped = {"at_step": n, "failure_kind": "driver_dead", "during": f"checkpoint {step['label']}: {e}"}
                break
            continue
        n += 1
        s = dict(step)
        say = s.pop("say", None)
        optional = s.pop("optional", False)
        if "target" in s:
            s["target"] = b.stable_target(s["target"])
        tape.append({**s, **({"say": say} if say else {}), **({"optional": True} if optional else {})})
        t0 = time.time()
        try:
            r = b.act(s)
        except DriverError as e:
            r = {"ok": False, "kind": "driver_dead", "error": str(e)}
            alive = False
        rec = {"n": n, "say": say, "cmd": s["cmd"],
               "args": {k: v for k, v in s.items() if k != "cmd"},
               "ok": bool(r.get("ok")), "seconds": round(time.time() - t0, 1)}
        if not r.get("ok"):
            rec["failure_kind"] = r.get("kind", "app_error")
            rec["error"] = (r.get("error") or "")[:500]
        res = {k: r[k] for k in STEP_RESULT_KEYS if k in r}
        if res:
            rec["result"] = res
        steps_out.append(rec)
        log(f"    {n:2d} {s['cmd']:13s} {'ok ' if rec['ok'] else 'FAIL'} {rec['seconds']:6.1f}s "
            f"{(say or '')[:60]}{'' if rec['ok'] else ' [' + rec['failure_kind'] + '] ' + rec['error'][:100]}")
        if not alive:
            stopped = {"at_step": n, "failure_kind": "driver_dead"}
            break
        if not rec["ok"] and not optional:
            stopped = {"at_step": n, "failure_kind": rec["failure_kind"]}
            try:
                cps.append(take_checkpoint(b, f"stopped-at-step-{n}", n))
            except DriverError:
                alive = False
            break
        if i == len(plan) and explore_steps and not explored and cps:
            explored = True
            extra, err = plan_explore(cps[-1], sc, explore_steps, model, timeout, sdir)
            if err:
                log(f"    explore: {err}")
            if extra:
                log(f"    explore: {len(extra)} planned step(s)")
                plan.extend(extra + [{"cmd": "checkpoint", "label": "after-explore"}])
    bundle = {
        "scenario": {"name": sc.name, "title": sc.title, "intent": sc.intent, "expectations": sc.expectations,
                     "perturbation": sc.perturbation, "perturbation_note": sc.perturbation_note},
        "steps": steps_out,
        "checkpoints": [{k: v for k, v in c.items() if not k.startswith("_")} for c in cps],
        "stopped_early": stopped,
    }
    return bundle, tape, alive


# =============================================================== bookkeeping
def signature(scenario: str, f: dict) -> str:
    return f"{scenario}|{f.get('where', '')}|{f.get('title', '')[:60]}"


def load_json(path: Path, default):
    if path.exists():
        try:
            return json.loads(path.read_text())
        except json.JSONDecodeError as e:
            raise SystemExit(f"{path} is not valid JSON ({e}); fix or move it, Qarlos Web will not guess")
    return default


def prune_runs():
    runs = sorted(d for d in RUNS.iterdir() if d.is_dir())
    for d in runs[:-KEEP_RUNS]:
        shutil.rmtree(d, ignore_errors=True)


def windows_path(p) -> str:
    try:
        return subprocess.run(["wslpath", "-w", str(p)], capture_output=True, text=True, timeout=10).stdout.strip() or str(p)
    except (OSError, subprocess.TimeoutExpired):
        return str(p)


SEV = {"critical", "high", "medium", "low"}


def file_abt(f: dict, verdict: dict, sc_json: dict, seed, tape_path: Path, labels, model: str):
    """abt post, then read the new id back from the board DB (a field), not from the CLI's prose."""
    sev = verdict.get("severity") if verdict.get("severity") in SEV else f.get("severity")
    if sev not in SEV:
        raise ValueError(f"finding has no valid severity: {sev!r}")
    title = f"Qarlos Web: {f.get('title')}"[:160]
    body = f"""Found by Qarlos Web, the automated designer-tester of the web app (headless Chromium
on the local dev server; judged by an LLM briefed as a power-magnetics engineer, then
re-checked by an independent pass told to refute it).
{('LABELS: ' + ', '.join(labels)) if labels else ''}

WHERE     {verdict.get('where') or f.get('where')}
SCENARIO  {sc_json['name']}: {sc_json['title']}
PERTURBATION  {sc_json.get('perturbation') or 'none'} {sc_json.get('perturbation_note') or ''}

WHAT THE USER DID
{f.get('what_the_user_did')}

EXPECTED
{f.get('expected')}

OBSERVED
{f.get('observed')}

EVIDENCE
{f.get('evidence')}
quotes: {json.dumps(f.get('quotes'), ensure_ascii=False)}
screenshots: {', '.join(f.get('_screenshots') or [])}

VERIFICATION
verdict {verdict.get('verdict')}: {verdict.get('reason', '')}
{('Corrected evidence: ' + verdict['corrected_evidence']) if verdict.get('corrected_evidence') else ''}

REPRODUCE (the tape replays the identical browser session, no model in the loop)
  cd WebFrontend/tools/qarlos-web && python3 qarlos_web.py --tape {tape_path}
  or: python3 qarlos_web.py --seed {seed} --scenarios {sc_json['name']} --perturb {sc_json.get('perturbation') or 'never'}
  judged and verified by: {model} (Claude Code)
"""
    tmp = tape_path.parent / "abt-handoff.tmp.txt"
    tmp.write_text(body)
    try:
        p = subprocess.run([ABT, "post", "--to", "webfrontend", "--from", "qarlos-web", "--title", title,
                            "--handoff", str(tmp), "--priority", sev], capture_output=True, text=True, timeout=120)
    finally:
        tmp.unlink(missing_ok=True)
    if p.returncode != 0:
        log(f"    ABT post FAILED rc={p.returncode}: {(p.stderr or p.stdout)[:200]}")
        return None
    con = sqlite3.connect(f"file:{ABT_DB}?mode=ro", uri=True)
    row = con.execute("SELECT id FROM issues WHERE from_repo='qarlos-web' AND title=? ORDER BY id DESC LIMIT 1",
                      (title,)).fetchone()
    con.close()
    if not row:
        log("    ABT post returned 0 but the issue is not on the board")
        return None
    return int(row[0])


# =============================================================== main
def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--seed", type=int, default=0, help="0 = time-based; the seed picks scenarios and perturbations")
    ap.add_argument("--count", type=int, default=2, help="scenarios this round")
    ap.add_argument("--scenarios", default="", help=f"comma list, overrides --count; known: {','.join(scenarios.BASES)}")
    ap.add_argument("--perturb", default="seeded",
                    help="seeded|always|never|<name> (" + ",".join(scenarios.PERTURBATIONS) + ")")
    ap.add_argument("--tape", default="", help="replay a saved tape.json exactly (no explore planner)")
    ap.add_argument("--explore-steps", type=int, default=0, help="model-planned steps after the scripted ones")
    ap.add_argument("--model", default=DEFAULT_MODEL)
    ap.add_argument("--timeout", type=int, default=600, help="seconds per LLM call")
    ap.add_argument("--url", default=BASE_URL, help="must be the 5191 dev server; anything else is refused")
    ap.add_argument("--no-mas-check", action="store_true",
                    help="if plain vite refuses (MAS drift), run the wrapper config; findings get the caveat label")
    ap.add_argument("--file", action="store_true", help="file confirmed findings as ABT tickets (default: report only)")
    ap.add_argument("--json", default="", help="also write the round result here (loop.py reads it)")
    a = ap.parse_args(argv)

    if a.tape and a.file:
        sys.exit("--tape is a re-test (loop.py); it never files. Drop --file.")
    if a.url.rstrip("/") != BASE_URL:
        sys.exit(f"--url {a.url}: Qarlos Web only drives its own dev server at {BASE_URL}")
    for tool, path in (("claude", CLAUDE), ("abt", ABT), ("vite", str(VITE))):
        if not Path(path).exists():
            sys.exit(f"{tool} not found at {path}")
    ok, msg = guards.driver_is_headless()
    if not ok:
        sys.exit(msg)

    seed = a.seed or int(time.time()) % 1000000
    if a.tape:
        t = json.loads(Path(a.tape).read_text())
        sc = scenarios.Scenario(name=t["name"], title=t["title"], intent=t["intent"],
                                expectations=t["expectations"], steps=[s for s in t["steps"] if s["cmd"] != "resetState"],
                                perturbation=t.get("perturbation"), perturbation_note=t.get("perturbation_note", ""))
        chosen = [sc]
        seed = t.get("seed", seed)
        a.explore_steps = 0
    else:
        names = [n.strip() for n in a.scenarios.split(",") if n.strip()] or None
        chosen = scenarios.pick(seed, a.count, names, a.perturb)

    RUNS.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    run_dir = RUNS / f"{stamp}-{seed}"
    run_dir.mkdir(parents=True)
    prune_runs()
    result = {"status": None, "seed": seed, "model": a.model, "run_dir": str(run_dir),
              "started": datetime.now(timezone.utc).isoformat(timespec="seconds"),
              "scenarios": [], "findings": []}

    def finish(code):
        result["cost_usd"] = round(COST["usd"], 4)
        result["llm_calls"] = COST["calls"]
        (run_dir / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=1))
        if a.json:
            Path(a.json).write_text(json.dumps(result, ensure_ascii=False, indent=1))
        return code

    log(f"qarlos-web: seed {seed}, {len(chosen)} scenario(s): "
        + ", ".join(f"{s.name}" + (f"+{s.perturbation}" if s.perturbation else "") for s in chosen))
    log(f"run dir {run_dir}  ({windows_path(run_dir)})")

    have = guards.wait_for_memory(MEM_GB, log)
    log(f"MemAvailable {have:.1f} GB")

    t_round = time.time()
    server = DevServer(run_dir)
    status = server.ensure(a.no_mas_check)
    result["server"] = status.value
    result["mas_types_may_lag_engine"] = server.mas_types_may_lag
    log(f"dev server: {status.value}" + (f" (pid {server.pid})" if server.pid else ""))
    if status in (ServerStatus.BLOCKED_PLAIN_REFUSED, ServerStatus.BLOCKED_WRAPPER_RUNNING,
                  ServerStatus.BLOCKED_PORT_TAKEN, ServerStatus.FAILED):
        result["status"] = "blocked"
        result["blocked_log_excerpt"] = server.log_excerpt
        log("ROUND BLOCKED. Server log excerpt:\n" + server.log_excerpt)
        if status == ServerStatus.BLOCKED_PLAIN_REFUSED:
            log("plain vite refused. If this is the MAS drift of another session's engine swap, re-run with "
                f"--no-mas-check (findings will be labelled '{MAS_CAVEAT}'). Never regenerate their files.")
        return finish(3)
    if server.log_excerpt and server.mas_types_may_lag:
        result["plain_vite_refusal"] = server.log_excerpt
    labels = [MAS_CAVEAT] if server.mas_types_may_lag else []

    sampler = RamSampler()
    sampler.roots["vite"] = server.pid
    sampler.start()
    seen = set(load_json(SEEN, []))
    filed = load_json(FILED, [])
    b = None
    code = 0
    try:
        def new_browser():
            nb = Browser(BASE_URL, run_dir / "browser", mem_gb=MEM_GB, use_memrun=True,
                         log=lambda m: log(f"    [browser] {m}"))
            sampler.roots["browser"] = nb.proc.pid
            return nb

        b = new_browser()
        log("warm-up (unjudged): opening the Buck wizard")
        warm = None
        for attempt in (1, 2):
            warm = b.act({"cmd": "openWizard", "cy": "Buck-link", "timeout": 420})
            if warm.get("ok"):
                break
            log(f"  warm-up attempt {attempt}: [{warm.get('kind')}] {warm.get('error', '')[:160]}")
        if not warm.get("ok"):
            result["status"] = "environment_failure"
            result["warmup_error"] = {"kind": warm.get("kind"), "error": warm.get("error")}
            log("warm-up failed twice: environment failure, nothing judged")
            return finish(4)
        b.send("events")

        for k, sc in enumerate(chosen, 1):
            sdir = run_dir / f"{k}-{sc.name}"
            log(f"--- scenario {k}/{len(chosen)}: {sc.name}" + (f" + {sc.perturbation}" if sc.perturbation else ""))
            t_sc = time.time()
            bundle, tape, alive = run_scenario(b, sc, sdir, a.explore_steps, a.model, a.timeout)
            bundle["harness"] = {"server": status.value, "mas_types_may_lag_engine": server.mas_types_may_lag,
                                 "base_url": BASE_URL}
            (sdir / "bundle.json").write_text(json.dumps(bundle, ensure_ascii=False, indent=1))
            tape_doc = {**sc.to_json(), "seed": seed, "steps": tape}
            tape_path = sdir / "tape.json"
            tape_path.write_text(json.dumps(tape_doc, ensure_ascii=False, indent=1))
            srec = {"name": sc.name, "perturbation": sc.perturbation, "seconds_browser": round(time.time() - t_sc),
                    "steps": len(bundle["steps"]), "steps_failed": sum(1 for s in bundle["steps"] if not s["ok"]),
                    "stopped_early": bundle["stopped_early"], "bundle": str(sdir / "bundle.json"),
                    "tape": str(tape_path)}
            if not alive:
                b.close()
                b = new_browser()
                b.act({"cmd": "openWizard", "cy": "Buck-link", "timeout": 420})

            log(f"  judging ({a.model})")
            v, err = judge(bundle, a.model, a.timeout, sdir)
            if err:
                srec["judge"] = "judge_error"
                srec["judge_error"] = {"kind": err[0].value, "detail": err[1][:300]}
                log(f"  JUDGE ERROR [{err[0].value}] {err[1][:160]}")
                code = 1
                result["scenarios"].append(srec)
                continue
            if v.get("ok"):
                srec["judge"] = "clean"
                log("  judge: clean")
                result["scenarios"].append(srec)
                continue
            srec["judge"] = "findings"
            shots = {c["label"]: c.get("screenshot") for c in bundle["checkpoints"]}
            for f in v.get("findings", []):
                sig = signature(sc.name, f)
                f["_screenshots"] = [shots[l] for l in (f.get("checkpoints") or []) if shots.get(l)] or \
                    [c.get("screenshot") for c in bundle["checkpoints"][-1:] if c.get("screenshot")]
                log(f"  claim [{f.get('severity')}] {f.get('title')}")
                entry = {"scenario": sc.name, "perturbation": sc.perturbation, "signature": sig,
                         "title": f.get("title"), "where": f.get("where"), "severity": f.get("severity"),
                         "category": f.get("category"), "labels": labels, "claim": {k: x for k, x in f.items() if not k.startswith("_")},
                         "evidence_screenshots": f["_screenshots"], "bundle": str(sdir / "bundle.json"),
                         "tape": str(tape_path), "seed": seed}
                # A --tape replay is loop.py's re-test: it must re-verify, never skip as already reported.
                if sig in seen and not a.tape:
                    entry["verdict"] = {"verdict": "skipped", "stage": "already_reported"}
                    log("    already reported (signature seen): not re-verified")
                    result["findings"].append(entry)
                    continue
                related = related_tickets(f.get("title", ""))
                vv = check_and_verify(bundle, f, related, a.model, a.timeout, sdir)
                entry["verdict"] = vv
                entry["related_tickets"] = related
                log(f"    {vv['verdict'].upper()} ({vv.get('stage')}): {vv.get('reason', '')[:200]}")
                if vv["verdict"] == "confirmed":
                    entry["severity"] = vv.get("severity") if vv.get("severity") in SEV else f.get("severity")
                    if vv.get("duplicate_of"):
                        entry["duplicate_of"] = vv["duplicate_of"]
                        log(f"    duplicate of ABT #{vv['duplicate_of']}: not filing")
                    elif a.file:
                        tid = file_abt(f, vv, tape_doc, seed, tape_path, labels, a.model)
                        entry["abt"] = tid
                        if tid:
                            log(f"    filed ABT #{tid}")
                            seen.add(sig)
                            filed.append({"abt": tid, "signature": sig, "seed": seed, "scenario": sc.name,
                                          "perturbation": sc.perturbation, "tape": str(tape_path),
                                          "title": f.get("title"), "severity": entry["severity"],
                                          "filed": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                                          "last_state": "reproduces"})
                    else:
                        log("    [report-only] would file to webfrontend")
                result["findings"].append(entry)
            result["scenarios"].append(srec)
        result["status"] = "ok"
    finally:
        if b:
            b.close()
        sampler.stop()
        sampler.join(timeout=5)
        server.stop()
        result["runtime_s"] = round(time.time() - t_round)
        result["ram"] = {k: (round(v, 1) if isinstance(v, float) else v) for k, v in sampler.peak.items()}
        if a.file:
            STATE.mkdir(parents=True, exist_ok=True)
            SEEN.write_text(json.dumps(sorted(seen), indent=1))
            FILED.write_text(json.dumps(filed, indent=1))

    conf = [f for f in result["findings"] if (f.get("verdict") or {}).get("verdict") == "confirmed"]
    ref = [f for f in result["findings"] if (f.get("verdict") or {}).get("verdict") == "refuted"]
    log(f"round done in {result['runtime_s']} s; peak RAM browser {result['ram']['browser_mb']:.0f} MB "
        f"(cgroup peak {result['ram']['cgroup_peak_mb']}), vite {result['ram']['vite_mb']:.0f} MB; "
        f"min MemAvailable {result['ram']['min_mem_available_gb']:.1f} GB; LLM ${COST['usd']:.2f} over {COST['calls']} calls")
    log(f"claimed {len(result['findings'])} | confirmed {len(conf)} | refuted {len(ref)}")
    for f in conf:
        log(f"  CONFIRMED [{f['severity']}] {f['title']}" + (f"  ({', '.join(f['labels'])})" if f["labels"] else ""))
        for s in f["evidence_screenshots"]:
            log(f"      {windows_path(s)}")
    log(f"reproduce: python3 qarlos_web.py --seed {seed} --scenarios {','.join(s.name for s in chosen)}"
        f" --perturb {'never' if a.tape else a.perturb}" + (" --no-mas-check" if a.no_mas_check else ""))
    return finish(code)


if __name__ == "__main__":
    sys.exit(main())
