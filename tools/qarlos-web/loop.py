#!/usr/bin/env python3
"""The Qarlos Web loop: a round of new scenarios, then a re-test of every ticket it filed.

    round (qarlos_web.py --json)  ->  for each filed ticket still open:
        replay its tape (qarlos_web.py --tape <tape> --json)  ->  reproduces | gone | inconclusive

"Reproduces" means the ticket's signature is among the replay's CONFIRMED findings (judge
claimed it, the quote guard and the adversarial verifier let it through). A replay that could
not run properly (server blocked, warm-up failed, browser died, judge or verifier errored) is
INCONCLUSIVE: it says nothing about the ticket and changes nothing.

On a state change (reproduces -> gone, or gone -> reproduces) and only with --file, the loop
adds one `abt comment` ("gone" / "still reproduces") and records the new last_state in
~/.qarlos-web/filed.json. It NEVER closes, resolves or reopens a ticket: "the replay no longer
shows it" is evidence for whoever owns the ticket, not a verdict. Without --file it posts and
comments nothing and leaves filed.json untouched (it only reports what it would say).

The ticket status comes from the ABT board DB opened READ-ONLY (sqlite mode=ro); tickets that
are resolved or wontfix are not re-tested.

  loop.py --iterations 1                              # one round + re-tests, report only
  loop.py --iterations 1 --no-mas-check               # while plain vite is refused (MAS drift)
  loop.py --iterations 6 --interval 3600 --file       # file new findings, comment state changes
"""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import sqlite3
import subprocess
import sys
import time
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path

HERE = Path(__file__).resolve().parent
QW = HERE / "qarlos_web.py"
STATE = Path.home() / ".qarlos-web"
FILED = STATE / "filed.json"
LOOP_DIR = STATE / "loop"
LOCK = STATE / "loop.lock"
ABT = os.environ.get("QARLOS_WEB_ABT") or str(Path.home() / ".local/bin/abt")
ABT_DB = Path("/opt/abt/board.db")
CLOSED = {"resolved", "wontfix"}


class RetestState(str, Enum):
    REPRODUCES = "reproduces"
    GONE = "gone"
    INCONCLUSIVE = "inconclusive"


def log(msg):
    print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] {msg}", flush=True)


def run_qw(args, out_json: Path) -> dict:
    """Run qarlos_web.py with --json and return what it wrote. Missing output is an error."""
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.unlink(missing_ok=True)
    cmd = [sys.executable, str(QW), "--json", str(out_json)] + args
    log("$ " + " ".join(cmd))
    p = subprocess.run(cmd, cwd=str(HERE))
    if not out_json.exists():
        raise RuntimeError(f"qarlos_web.py exited {p.returncode} without writing {out_json}")
    res = json.loads(out_json.read_text())
    res["_rc"] = p.returncode
    return res


def ticket_status(con, tid: int) -> str:
    row = con.execute("SELECT status FROM issues WHERE id = ?", (tid,)).fetchone()
    if row is None:
        raise SystemExit(f"filed.json names ABT #{tid}, which is not on the board ({ABT_DB}). "
                         "Fix filed.json by hand; the loop will not guess.")
    return row[0]


def classify(res: dict, sig: str) -> tuple:
    """(RetestState, reason) for one replay result, decided on status fields only."""
    if res.get("status") != "ok":
        return RetestState.INCONCLUSIVE, f"replay status {res.get('status')} ({res.get('server')})"
    for s in res.get("scenarios", []):
        if s.get("judge") == "judge_error":
            return RetestState.INCONCLUSIVE, f"judge error: {s.get('judge_error')}"
        if (s.get("stopped_early") or {}).get("failure_kind") == "driver_dead":
            return RetestState.INCONCLUSIVE, "the browser died during the replay"
    same = [f for f in res.get("findings", []) if f.get("signature") == sig]
    if any((f.get("verdict") or {}).get("verdict") == "confirmed" for f in same):
        return RetestState.REPRODUCES, "signature among the replay's confirmed findings"
    if any((f.get("verdict") or {}).get("stage") == "verifier_error" for f in same):
        return RetestState.INCONCLUSIVE, "the judge claimed it again but the verifier errored"
    if same:
        return RetestState.GONE, "claimed again but refuted by the self-check"
    return RetestState.GONE, "not claimed in the replay"


def comment(tid: int, state: RetestState, entry: dict, res: dict):
    if state == RetestState.REPRODUCES:
        head = "still reproduces"
        what = ("Qarlos Web replayed the tape that found this and the finding is confirmed again "
                "(judge claimed it, the quote guard and the adversarial verifier let it through).")
    else:
        head = "gone"
        what = ("Qarlos Web replayed the tape that found this and the finding was NOT confirmed. "
                "This is evidence, not a verdict: the loop never closes tickets.")
    body = (f"Qarlos Web re-test: {head}.\n\n{what}\n\nsignature: {entry['signature']}\n"
            f"previous state: {entry.get('last_state')}\nreplay run: {res.get('run_dir')}\n"
            f"replay: cd WebFrontend/tools/qarlos-web && python3 qarlos_web.py --tape {entry['tape']}")
    p = subprocess.run([ABT, "comment", str(tid), "--body", body, "--author", "qarlos-web"],
                       capture_output=True, text=True, timeout=120)
    if p.returncode != 0:
        raise RuntimeError(f"abt comment #{tid} failed rc={p.returncode}: {(p.stderr or p.stdout)[:300]}")


def save_filed(filed: list):
    tmp = FILED.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(filed, indent=1))
    tmp.replace(FILED)


def retest_all(a, it: int) -> dict:
    counts = {s.value: 0 for s in RetestState} | {"skipped_closed": 0, "changed": 0}
    if not FILED.exists():
        log("no filed.json: nothing to re-test")
        return counts
    filed = json.loads(FILED.read_text())
    con = sqlite3.connect(f"file:{ABT_DB}?mode=ro", uri=True)
    try:
        todo = []
        for e in filed:
            st = ticket_status(con, int(e["abt"]))
            if st in CLOSED:
                counts["skipped_closed"] += 1
                continue
            if not Path(e["tape"]).exists():
                raise SystemExit(f"ABT #{e['abt']}: tape {e['tape']} is missing; cannot re-test it")
            todo.append((e, st))
    finally:
        con.close()
    log(f"re-testing {len(todo)} open ticket(s) ({counts['skipped_closed']} resolved/wontfix skipped)")
    changed = False
    for e, st in todo:
        tid = int(e["abt"])
        args = ["--tape", e["tape"], "--model", a.model] + (["--no-mas-check"] if a.no_mas_check else [])
        res = run_qw(args, LOOP_DIR / f"iter{it}-retest-{tid}.json")
        state, why = classify(res, e["signature"])
        counts[state.value] += 1
        prev = e.get("last_state")
        log(f"  ABT #{tid} [{st}] {e.get('title', '')[:70]}: {state.value} ({why}); last_state {prev}")
        if state == RetestState.INCONCLUSIVE or state.value == prev:
            continue
        counts["changed"] += 1
        if not a.file:
            log(f"    [report-only] would comment '{'gone' if state == RetestState.GONE else 'still reproduces'}' "
                "and record the new state")
            continue
        comment(tid, state, e, res)
        e["last_state"] = state.value
        e["last_state_changed"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        changed = True
        log(f"    commented on ABT #{tid}")
    if changed:
        # Re-read and merge: only last_state fields change, keyed by ticket id.
        fresh = json.loads(FILED.read_text())
        upd = {int(e["abt"]): e for e, _ in todo}
        for f in fresh:
            u = upd.get(int(f["abt"]))
            if u and "last_state_changed" in u:
                f["last_state"], f["last_state_changed"] = u["last_state"], u["last_state_changed"]
        save_filed(fresh)
    return counts


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--iterations", type=int, default=1)
    ap.add_argument("--interval", type=int, default=0, help="seconds between iterations")
    ap.add_argument("--count", type=int, default=2, help="new scenarios per round")
    ap.add_argument("--file", action="store_true",
                    help="file confirmed findings and comment re-test state changes (default: report only)")
    ap.add_argument("--model", default="sonnet")
    ap.add_argument("--no-mas-check", action="store_true",
                    help="passed to qarlos_web.py: run the wrapper vite when plain vite is refused (MAS drift)")
    a = ap.parse_args()
    if a.iterations < 1 or a.count < 1 or a.interval < 0:
        sys.exit("--iterations and --count must be >= 1, --interval >= 0")
    STATE.mkdir(parents=True, exist_ok=True)
    LOOP_DIR.mkdir(parents=True, exist_ok=True)

    lockf = open(LOCK, "w")
    try:
        fcntl.flock(lockf, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit(f"another loop.py holds {LOCK}; not starting a second one")

    rc = 0
    for it in range(1, a.iterations + 1):
        log(f"=== iteration {it}/{a.iterations} ({'FILING' if a.file else 'report only'}) ===")
        args = ["--count", str(a.count), "--model", a.model] + (["--file"] if a.file else []) \
            + (["--no-mas-check"] if a.no_mas_check else [])
        res = run_qw(args, LOOP_DIR / f"iter{it}-round.json")
        conf = [f for f in res.get("findings", []) if (f.get("verdict") or {}).get("verdict") == "confirmed"]
        log(f"round: status {res.get('status')} (rc {res['_rc']}), {len(res.get('findings', []))} claimed, "
            f"{len(conf)} confirmed, {sum(1 for f in conf if f.get('abt'))} filed; run {res.get('run_dir')}")
        if res.get("status") != "ok":
            rc = 1
            log("round did not run cleanly: the re-tests would hit the same environment, skipping them")
        else:
            counts = retest_all(a, it)
            log(f"re-tests: {counts}")
        if a.interval and it < a.iterations:
            log(f"sleeping {a.interval} s")
            time.sleep(a.interval)
    return rc


if __name__ == "__main__":
    sys.exit(main())
