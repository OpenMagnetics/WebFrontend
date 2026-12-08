#!/usr/bin/env python3
"""Guards: the Qarlos Web lessons that are CHECKED rather than told.

Same contract as Kelvin's tools/qarlos/guards.py: every function returns (ok, message), never
fixes anything silently, and maps to a lesson in lessons.py that names it.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

HERE = Path(__file__).resolve().parent
WF = HERE.parent.parent
Result = Tuple[bool, str]

# Files another session's engine swap owns. Qarlos Web must never write them; a plain vite
# start with the MAS plugin active could, if it found schemas at the engine's commits.
GENERATED = [
    "WebSharedComponents/assets/ts/MAS.ts",
    "MagneticBuilder/src/assets/ts/MAS.ts",
    "MagneticBuilder/WebSharedComponents/assets/ts/MAS.ts",
    "WebSharedComponents/assets/js/masSchemas.json",
]


# ---------------------------------------------------------------------------
# lesson: mas-drift-blocks-plain-vite
# ---------------------------------------------------------------------------
def generated_fingerprint() -> Dict[str, str]:
    out = {}
    for rel in GENERATED:
        p = WF / rel
        out[rel] = hashlib.md5(p.read_bytes()).hexdigest() if p.exists() else "missing"
    return out


def generated_files_untouched(before: Dict[str, str]) -> Result:
    after = generated_fingerprint()
    changed = [k for k in before if before[k] != after.get(k)]
    if changed:
        return False, ("generated_files_untouched: the dev server start CHANGED files another "
                       f"session owns: {changed}. Stop and tell Alf; do not revert them yourself.")
    return True, "generated MAS files untouched"


# ---------------------------------------------------------------------------
# memory: Alf's rule, browser rounds start only with >= 6 GB available
# ---------------------------------------------------------------------------
def mem_available_gb() -> float:
    for line in Path("/proc/meminfo").read_text().splitlines():
        if line.startswith("MemAvailable:"):
            return int(line.split()[1]) / 1048576
    raise RuntimeError("/proc/meminfo has no MemAvailable")


def wait_for_memory(gb: float, log, poll_s: int = 30) -> float:
    """Block until MemAvailable >= gb. Returns the value seen."""
    have = mem_available_gb()
    announced = False
    while have < gb:
        if not announced:
            log(f"waiting for MemAvailable >= {gb} GB (now {have:.1f} GB)")
            announced = True
        time.sleep(poll_s)
        have = mem_available_gb()
    return have


# ---------------------------------------------------------------------------
# lesson: the-launcher-pid-is-not-the-server
# ---------------------------------------------------------------------------
def port_listener(port: int) -> Optional[int]:
    """The pid listening on 127.0.0.1:<port>, or None."""
    p = subprocess.run(["ss", "-ltnpH", f"sport = :{port}"], capture_output=True, text=True)
    m = re.search(r"pid=(\d+)", p.stdout or "")
    if m:
        return int(m.group(1))
    if (p.stdout or "").strip():
        # Something listens but ss would not tell us whose: not ours to touch.
        return -1
    return None


def proc_cwd(pid: int) -> Optional[str]:
    try:
        return os.readlink(f"/proc/{pid}/cwd")
    except OSError:
        return None


def proc_cmdline(pid: int) -> List[str]:
    try:
        return [a for a in Path(f"/proc/{pid}/cmdline").read_bytes().decode().split("\0") if a]
    except OSError:
        return []


def owns_port(pgid: int, port: int) -> Result:
    """True only if the listener on `port` is in process group `pgid` and runs from WebFrontend."""
    pid = port_listener(port)
    if pid is None:
        return False, f"nothing listens on {port}"
    if pid < 0:
        return False, f"{port} is held by a process ss does not show"
    try:
        g = os.getpgid(pid)
    except ProcessLookupError:
        return False, f"listener {pid} vanished"
    if g != pgid:
        return False, f"listener {pid} on {port} is in group {g}, not ours ({pgid})"
    if proc_cwd(pid) != str(WF):
        return False, f"listener {pid} runs from {proc_cwd(pid)}, not {WF}"
    return True, f"listener {pid} is ours"


# ---------------------------------------------------------------------------
# evidence: a quoted value that is not on the page is not evidence
# ---------------------------------------------------------------------------
_WS = re.compile(r"\s+")


def _norm(s: str) -> str:
    return _WS.sub(" ", s).strip().lower()


def quotes_in_evidence(finding: dict, evidence_text: str) -> Tuple[bool, List[str]]:
    """Every string in finding['quotes'] must appear verbatim (whitespace-folded) in the evidence.

    The judge is told to copy, into `quotes`, the exact page text each claim rests on, and to
    put derived numbers (N^2*AL, a sum) in its reasoning instead. A quote that is not in the
    bundle is a misread or an invention, and refutes the claim before a model ever weighs it.
    A finding with NO quotes is refused too: it has nothing anyone could check.
    """
    quotes = finding.get("quotes")
    if not isinstance(quotes, list) or not quotes:
        return False, ["<no quotes: the claim cites nothing from the page>"]
    hay = _norm(evidence_text)
    missing = [q for q in quotes if not isinstance(q, str) or not q.strip() or _norm(q) not in hay]
    return not missing, missing


def evidence_text(bundle) -> str:
    """Everything the judge was shown, as one string of its raw values, for quote checking.

    Values, not json.dumps: a page text holds real newlines, which JSON would escape to a
    literal backslash-n, so a quote spanning a label and its value ("Bpeak\\n0.179") would never
    match. Keys are included too (a claim may quote "backendOffline").
    """
    out: List[str] = []

    def walk(x):
        if isinstance(x, dict):
            for k, v in x.items():
                out.append(str(k))
                walk(v)
        elif isinstance(x, list):
            for v in x:
                walk(v)
        elif x is not None:
            out.append(str(x))
    walk(bundle)
    return "\n".join(out)


# ---------------------------------------------------------------------------
# headless: Alf's rule, enforced in code, checked here so an edit cannot drop it silently
# ---------------------------------------------------------------------------
def driver_is_headless() -> Result:
    src = (HERE / "driver.mjs").read_text()
    if re.search(r"headless\s*:\s*false|--headed|slowMo|devtools\s*:\s*true", src):
        return False, "driver.mjs asks for a visible browser; Qarlos Web runs headless only"
    if not re.search(r"chromium\.launch\(\{\s*headless:\s*true", src):
        return False, "driver.mjs does not launch chromium with headless: true"
    return True, "driver launches headless"


if __name__ == "__main__":
    print(json.dumps(generated_fingerprint(), indent=1))
    print(driver_is_headless())
    print(f"MemAvailable {mem_available_gb():.1f} GB, 5191 listener: {port_listener(5191)}")
