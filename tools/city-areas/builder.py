#!/usr/bin/env python3
"""City area builder service: builds areas with world.py on request and writes them to the areas folder.

Runs next to WanderGrid (see Dockerfile and README.md); the WanderGrid server is its only client. One build at a
time, in arrival order; a finished area appears in <areas>/index.json, which the server reads on each request.

  POST /build      {"id", "lat", "lon", "half", "label", "priority"?}  -> 202 {"id", "state"}   (X-Builder-Token if set)
                   priority: true jumps the queue (the place someone is looking at); the rest is first come, first served
  GET  /jobs/<id>  -> {"id", "state": "queued"|"running"|"done"|"failed", "error"?}
  GET  /queue      -> {"queued", "running": label|null, "done", "failed"}
  GET  /health     -> {"ok": true, "queued": n}

Environment: AREAS_DIR (default /areas), CACHE_DIR (default /cache), BUILDER_TOKEN (shared with the server),
PORT (default 8095). Python stdlib plus world.py's requirements.
"""

from __future__ import annotations

import hmac
import itertools
import json
import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
AREAS_DIR = Path(os.environ.get("AREAS_DIR", "/areas"))
CACHE_DIR = Path(os.environ.get("CACHE_DIR", "/cache"))
TOKEN = os.environ.get("BUILDER_TOKEN", "")
ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
BUILD_TIMEOUT_S = int(os.environ.get("BUILD_TIMEOUT_S", "1800"))
# Squares built at the same time (each build mostly waits on downloads; 2 suits a 4-core NAS).
WORKERS = max(1, int(os.environ.get("BUILDER_WORKERS", "2")))
RETRY_AFTER_S = 3600

jobs: dict[str, dict] = {}
work: "queue.PriorityQueue[tuple[int, int, str]]" = queue.PriorityQueue()
seq = itertools.count()
lock = threading.Lock()


def parse_request(body: dict) -> dict:
    """The build request, checked: raises ValueError with a short reason."""
    area_id = str(body.get("id", ""))
    if not ID_RE.match(area_id):
        raise ValueError("id: lowercase letters, digits, '-' and '_'")
    lat, lon = float(body.get("lat")), float(body.get("lon"))
    if not (-85 <= lat <= 85 and -180 <= lon <= 180):
        raise ValueError("lat/lon out of range")
    half = float(body.get("half", 600))
    if not 100 <= half <= 1500:
        raise ValueError("half: 100 to 1500 metres")
    label = str(body.get("label") or area_id)[:120]
    return {"id": area_id, "lat": lat, "lon": lon, "half": half, "label": label, "priority": bool(body.get("priority"))}


QUEUE_FILE = "builder-queue.json"


def save_queue() -> None:
    """Keep the waiting work in the cache folder, so a restart picks it up again (call with the lock held)."""
    waiting = [{k: j[k] for k in ("id", "lat", "lon", "half", "label", "priority")} for j in jobs.values() if j["state"] in ("queued", "running")]
    tmp = CACHE_DIR / f".{QUEUE_FILE}.tmp"
    try:
        tmp.write_text(json.dumps(waiting), encoding="utf-8")
        os.replace(tmp, CACHE_DIR / QUEUE_FILE)
    except OSError as exc:
        print(f"[builder] could not save the queue: {exc}", flush=True)


def enqueue(req: dict) -> dict:
    """Queue a checked request (call with the lock held)."""
    job = {**req, "state": "queued", "queued": time.time()}
    jobs[req["id"]] = job
    work.put((0 if req["priority"] else 1, next(seq), req["id"]))
    return job


def restore() -> int:
    """Queue again what was waiting before a restart, then grid areas built in an older format (rebuilt last)."""
    n = 0
    try:
        saved = json.loads((CACHE_DIR / QUEUE_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        saved = []
    try:
        from world import AREA_FORMAT  # noqa: PLC0415  (heavy imports: only when the service starts)
        index = json.loads((AREAS_DIR / "index.json").read_text(encoding="utf-8")).get("areas", [])
    except (OSError, ValueError, ImportError):
        AREA_FORMAT, index = 0, []
    stale = [
        {"id": a["id"], "lat": a["origin"][0], "lon": a["origin"][1], "half": (a["bounds"][1] - a["bounds"][0]) / 2, "label": a.get("label")}
        for a in index
        if re.match(r"^c(m?\d+)_(m?\d+)$", str(a.get("id"))) and int(a.get("format") or 1) < AREA_FORMAT
    ]
    with lock:
        for body in saved + stale:
            try:
                req = parse_request(body)
            except (ValueError, TypeError, KeyError):
                continue
            if req["id"] not in jobs:
                enqueue(req)
                n += 1
        save_queue()
    return n


# Brussels-Capital Region (as brussels.py REGION_LL): squares here get UrbIS buildings with real roofs, street
# surfaces and the city's tree register, merged over the worldwide build.
BRUSSELS_LL = (4.24, 50.76, 4.49, 50.92)


def run_step(script: str, args: list[str]) -> subprocess.CompletedProcess:
    # Steps print only when they finish, and a first Brussels square downloads UrbIS communes for a while.
    print(f"[builder] {args[0]}: {script} ...", flush=True)
    proc = subprocess.run([sys.executable, str(HERE / script), *args], capture_output=True, text=True, timeout=BUILD_TIMEOUT_S, cwd=str(HERE))
    for line in proc.stdout.strip().splitlines()[:-1]:
        # Warnings, and brussels.py's per-source lines (what UrbIS, MobiGIS and OpenStreetMap gave or why not).
        if "warning" in line or line.startswith(("[area]", "[osm]")):
            print(line, flush=True)
    return proc


def last_line(proc: subprocess.CompletedProcess, fallback: str) -> str:
    lines = (proc.stdout.strip() or proc.stderr.strip()).splitlines()
    return lines[-1][:300] if lines else fallback


def run_job(job: dict) -> None:
    place = ["--lat", f"{job['lat']:.6f}", "--lon", f"{job['lon']:.6f}", "--half", f"{job['half']:.0f}", "--label", job["label"]]
    cache = ["--cache", str(CACHE_DIR)]
    w, s_, e, n = BRUSSELS_LL
    if w <= job["lon"] <= e and s_ <= job["lat"] <= n:
        steps = [
            ("world.py", [job["id"], *place, *cache, "--to-cache"]),
            ("brussels.py", [job["id"], *place, *cache, "--fetch", *([] if shutil.which("node") else ["--no-osm"])]),
            ("merge.py", [job["id"], job["id"], job["id"], "--out-dir", str(AREAS_DIR), *cache]),
        ]
        for script, args in steps:
            proc = run_step(script, args)
            if proc.returncode != 0:
                print(f"[builder] warning: {job['id']}: {script} failed ({last_line(proc, 'no output')}); building from world data only", flush=True)
                break
        else:
            print(last_line(proc, f"[builder] {job['id']} built"), flush=True)
            return
    proc = run_step("world.py", [job["id"], *place, "--out", str(AREAS_DIR), *cache])
    if proc.returncode != 0:
        raise RuntimeError(last_line(proc, "build failed"))
    print(last_line(proc, f"[builder] {job['id']} built"), flush=True)


def worker() -> None:
    while True:
        _, _, area_id = work.get()
        with lock:
            job = jobs.get(area_id)
            if not job or job["state"] != "queued":
                continue
            job["state"], job["started"] = "running", time.time()
            save_queue()
        try:
            run_job(job)
            state, error = "done", None
        except Exception as exc:  # noqa: BLE001
            state, error = "failed", str(exc)
            print(f"[builder] {job['id']} failed: {error}", flush=True)
        with lock:
            job["state"], job["error"], job["finished"] = state, error, time.time()
            save_queue()


def public(job: dict) -> dict:
    return {k: job[k] for k in ("id", "state", "error", "label") if job.get(k) is not None}


class Handler(BaseHTTPRequestHandler):
    server_version = "city-areas-builder"

    def _send(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _authorised(self) -> bool:
        return not TOKEN or hmac.compare_digest(self.headers.get("X-Builder-Token", ""), TOKEN)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            return self._send(200, {"ok": True, "queued": work.qsize()})
        if not self._authorised():
            return self._send(401, {"error": "unauthorised"})
        if self.path == "/queue":
            with lock:
                states = [j["state"] for j in jobs.values()]
                running = " + ".join(j["label"] or j["id"] for j in jobs.values() if j["state"] == "running") or None
            return self._send(200, {"queued": states.count("queued"), "running": running, "done": states.count("done"), "failed": states.count("failed")})
        m = re.match(r"^/jobs/([a-z0-9_-]{1,64})$", self.path)
        if m:
            with lock:
                job = jobs.get(m.group(1))
            return self._send(200, public(job)) if job else self._send(404, {"error": "no such job"})
        self._send(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/build":
            return self._send(404, {"error": "not found"})
        if not self._authorised():
            return self._send(401, {"error": "unauthorised"})
        try:
            length = min(int(self.headers.get("Content-Length", "0")), 10_000)
            req = parse_request(json.loads(self.rfile.read(length) or b"{}"))
        except (ValueError, TypeError, json.JSONDecodeError) as exc:
            return self._send(400, {"error": str(exc)[:200]})
        with lock:
            job = jobs.get(req["id"])
            if job and job["state"] == "running":
                return self._send(202, public(job))
            if job and job["state"] == "failed" and time.time() - job.get("finished", 0) < RETRY_AFTER_S:
                return self._send(202, public(job))  # don't hammer the sources with a place that just failed
            if job and job["state"] == "queued":
                if req["priority"]:  # queue it again in front; the older entry is skipped when it comes up
                    work.put((0, next(seq), req["id"]))
                return self._send(202, public(job))
            job = enqueue(req)
            save_queue()
        self._send(202, public(job))

    def log_message(self, fmt: str, *args) -> None:  # quieter than the default
        if not self.path.startswith(("/health", "/queue")):
            sys.stderr.write(f"[builder] {self.command} {self.path} {args[1] if len(args) > 1 else ''}\n")


def main() -> int:
    AREAS_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    restored = restore()
    for _ in range(WORKERS):
        threading.Thread(target=worker, daemon=True).start()
    port = int(os.environ.get("PORT", "8095"))
    print(f"[builder] areas {AREAS_DIR}, cache {CACHE_DIR}, port {port}, token {'set' if TOKEN else 'not set'}, {WORKERS} at a time, {restored} queued from before", flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
