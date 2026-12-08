#!/usr/bin/env python3
"""Python side of driver.mjs: send one JSON command, read one JSON reply, keep a tape.

The tape is the reproducibility contract. Every command sent (except pure reads) is appended
to it, with the resolved target, so `Browser.replay(tape)` re-executes the identical session
without a model in the loop. A `ref` target (an element handle the explore planner picked from
an observation) is rewritten on the tape to a stable locator (data-cy, else role+text) BEFORE it
is executed, so the tape never depends on refs that only existed in one page load.
"""
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
WF = HERE.parent.parent
NODE = os.environ.get("QARLOS_WEB_NODE") or shutil.which("node") or "/usr/bin/node"
MEMRUN = Path("/home/alf/OpenMagnetics/.mkf-memrun.sh")

# Not taped: pure reads. `settle` IS taped: it changes nothing, but a replay without the waits
# would click through an adviser that has not finished.
READS = {"observe", "events", "mas", "shot", "lastDownload"}


class DriverError(RuntimeError):
    pass


class Browser:
    def __init__(self, base_url, run_dir, mem_gb=6, use_memrun=True, log=None):
        self.base_url = base_url
        self.run_dir = Path(run_dir)
        self.tape = []
        self.log = log or (lambda m: print(m, file=sys.stderr, flush=True))
        self._id = 0
        self._last_obs = None
        cmd = [NODE, str(HERE / "driver.mjs")]
        # One cgroup-capped browser: if the WASM engine or chromium balloons, only it is killed,
        # not the shared WSL VM (the reason .mkf-memrun.sh exists). memrun also waits for
        # MemAvailable >= cap + 8 GB before starting.
        if use_memrun and MEMRUN.exists() and shutil.which("systemd-run"):
            cmd = [str(MEMRUN), str(mem_gb)] + cmd
        self.stderr_path = self.run_dir / "driver.stderr.log"
        self.run_dir.mkdir(parents=True, exist_ok=True)
        self._stderr = open(self.stderr_path, "w")
        self.proc = subprocess.Popen(cmd, cwd=str(WF), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=self._stderr, text=True, bufsize=1)
        r = self.send("start", baseUrl=base_url, runDir=str(self.run_dir), timeout=300)
        if not r.get("ok"):
            raise DriverError(f"driver start failed: {r.get('error')}")

    def send(self, cmd, timeout=240, **args):
        self._id += 1
        msg = {"id": self._id, "cmd": cmd, **args}
        if cmd not in READS and cmd not in ("start", "stop"):
            self.tape.append({k: v for k, v in msg.items() if k != "id"})
        try:
            self.proc.stdin.write(json.dumps(msg) + "\n")
            self.proc.stdin.flush()
        except BrokenPipeError:
            raise DriverError("driver process died (see driver.stderr.log)")
        out = {}
        done = threading.Event()

        def reader():
            line = self.proc.stdout.readline()
            if line:
                try:
                    out.update(json.loads(line))
                except json.JSONDecodeError:
                    out.update({"ok": False, "error": f"bad driver reply: {line[:200]}"})
            else:
                out.update({"ok": False, "error": "driver closed stdout", "dead": True})
            done.set()

        t = threading.Thread(target=reader, daemon=True)
        t.start()
        if not done.wait(timeout):
            # A hung page is a finding candidate, not a crash of the harness: kill and report.
            self.kill()
            raise DriverError(f"driver did not answer '{cmd}' within {timeout}s")
        if out.get("dead"):
            raise DriverError("driver process died (see driver.stderr.log)")
        if cmd == "observe" and out.get("ok"):
            self._last_obs = out
        return out

    def stable_target(self, target):
        """Turn an observation ref into a locator that survives a reload, for the tape."""
        if not isinstance(target, dict) or "ref" not in target or not self._last_obs:
            return target
        el = next((e for e in self._last_obs.get("elements", []) if e.get("ref") == target["ref"]), None)
        if not el:
            return target
        if el.get("cy"):
            same = [e for e in self._last_obs["elements"] if e.get("cy") == el["cy"]]
            t = {"cy": el["cy"]}
            if len(same) > 1:
                t["nth"] = same.index(el)
            return t
        if el.get("field"):
            return {"field": el["field"]}
        if el.get("label") and el["tag"] in ("input", "select", "textarea"):
            return {"label": el["label"], "exact": True}
        if el.get("text"):
            role = {"button": "button", "a": "link"}.get(el["tag"])
            return {"text": el["text"], "role": role, "exact": True} if role else {"text": el["text"], "exact": True}
        return target

    def act(self, step):
        """Execute one scenario step dict ({"cmd": ..., ...}). Returns the driver's reply."""
        step = dict(step)
        cmd = step.pop("cmd")
        if "target" in step:
            step["target"] = self.stable_target(step["target"])
        timeout = step.pop("timeout", 300 if cmd in ("openWizard", "settle", "reload", "resetState") else 120)
        if cmd == "settle":
            # The Python-side wait must outlast the driver-side one, or a slow adviser reads as a
            # dead driver instead of as {"settled": false}.
            timeout = max(timeout, step.get("timeoutMs", 120000) / 1000 + 60)
        return self.send(cmd, timeout=timeout, **step)

    def kill(self):
        try:
            self.proc.kill()
        except Exception:  # noqa: BLE001
            pass

    def close(self):
        try:
            if self.proc.poll() is None:
                self.send("stop", timeout=30)
        except DriverError:
            pass
        try:
            self.proc.wait(timeout=20)
        except subprocess.TimeoutExpired:
            self.kill()
        self._stderr.close()


if __name__ == "__main__":
    # Manual poking: python3 browser.py http://127.0.0.1:5191 /tmp/x < commands.jsonl
    b = Browser(sys.argv[1], sys.argv[2], use_memrun=False)
    try:
        for line in sys.stdin:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            step = json.loads(line)
            t0 = time.time()
            r = b.act(step)
            print(json.dumps({"step": step, "s": round(time.time() - t0, 1), "reply": r})[:int(os.environ.get("QW_MAXOUT", "6000"))], flush=True)
    finally:
        b.close()
