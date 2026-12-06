#!/usr/bin/env python3
"""Create a GenFlow demo project from the GSE136103-mini dataset and start the pipeline.

Run scripts/demo/fetch_demo_data.py first. Then, with the stack running:

    python3 scripts/demo/create_demo_project.py --email you@lab.edu --password '...' --register

What it does (the same API calls the web UI makes):
  1. log in (or register with --register when the account does not exist yet)
  2. create a project and upload the 4 demo samples (12 files)
  3. assign healthy* -> control, cirrhotic* -> disease
  4. start a full run and wait until it pauses for annotation review after step 6

The pause is intentional: GenFlow asks a human to review cell-type annotation
before downstream analysis. Open the printed link to review it, or pass
--auto-confirm to accept the automatic annotation and run through to the report.

Only the Python standard library is used. The password can also be supplied via
the GENFLOW_PASSWORD environment variable.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TENX = (("barcodes.tsv.gz", "barcodes"), ("genes.tsv.gz", "features"), ("matrix.mtx.gz", "matrix"))


class Api:
    def __init__(self, base: str):
        self.base = base.rstrip("/")
        self.token: str | None = None

    def call(self, method: str, path: str, body=None, raw: bytes | None = None, ok_404=False):
        url = path if path.startswith("http") else self.base + path
        headers = {}
        data = raw
        if body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        if raw is not None:
            headers["Content-Type"] = "application/octet-stream"
        if self.token and url.startswith(self.base):
            headers["Authorization"] = f"Bearer {self.token}"
        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                payload = r.read()
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")[:500]
            raise SystemExit(f"{method} {path} -> HTTP {e.code}: {detail}") from None
        except urllib.error.URLError as e:
            raise SystemExit(f"cannot reach {url}: {e.reason} (is the stack running? see --api)") from None
        return json.loads(payload) if payload else {}


def login(api: Api, email: str, password: str, register: bool) -> None:
    try:
        api.token = api.call("POST", "/api/auth/login", {"identifier": email, "password": password})["access_token"]
        return
    except SystemExit as e:
        if "HTTP 401" not in str(e) or not register:
            raise
    print(f"registering {email}")
    api.call("POST", "/api/auth/register", {"name": "Demo", "email": email, "password": password})
    api.token = api.call("POST", "/api/auth/login", {"identifier": email, "password": password})["access_token"]


def discover_samples(data_dir: Path) -> list[str]:
    names = sorted(p.name[: -len("_matrix.mtx.gz")] for p in data_dir.glob("*_matrix.mtx.gz"))
    if not names:
        raise SystemExit(f"no demo data in {data_dir} — run: python3 scripts/demo/fetch_demo_data.py")
    for n in names:
        for suffix, _ in TENX:
            if not (data_dir / f"{n}_{suffix}").exists():
                raise SystemExit(f"incomplete sample {n}: missing {n}_{suffix}")
    return names


def group_of(name: str) -> str:
    return "disease" if name.lower().startswith(("cirrhot", "disease", "patient", "tumor")) else "control"


def wait_for(api: Api, pid: str, targets: set[str], timeout_min: int) -> str:
    deadline = time.time() + timeout_min * 60
    last = None
    while time.time() < deadline:
        status = api.call("GET", f"/api/projects/{pid}")["display_status"]
        if status != last:
            print(f"  [{time.strftime('%H:%M:%S')}] status: {status}")
            last = status
        if status in targets:
            return status
        if status == "failed":
            raise SystemExit("pipeline failed — check the progress page or `docker compose logs worker`")
        time.sleep(10)
    raise SystemExit(f"timed out after {timeout_min} min (last status: {last})")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--api", default=os.environ.get("GENFLOW_API", "http://localhost"),
                    help="GenFlow base URL (default http://localhost, or $GENFLOW_API)")
    ap.add_argument("--web", help="web UI base URL for printed links (default: same as --api)")
    ap.add_argument("--email", default=os.environ.get("GENFLOW_EMAIL", "demo@example.com"))
    ap.add_argument("--password", default=os.environ.get("GENFLOW_PASSWORD"))
    ap.add_argument("--register", action="store_true", help="create the account if login fails")
    ap.add_argument("--data", type=Path, default=ROOT / "demo-data" / "GSE136103-mini")
    ap.add_argument("--name", default="Demo · GSE136103 liver (mini)")
    ap.add_argument("--tissue", default="liver", choices=["liver", "pbmc", "generic"],
                    help="tissue preset (default liver; the demo data is liver)")
    ap.add_argument("--auto-confirm", action="store_true",
                    help="accept automatic annotation and continue to the final report")
    ap.add_argument("--no-wait", action="store_true", help="start the run and exit immediately")
    ap.add_argument("--timeout", type=int, default=90, help="minutes to wait per phase (default 90)")
    args = ap.parse_args()
    if not args.password:
        ap.error("--password (or GENFLOW_PASSWORD) is required")
    web = (args.web or args.api).rstrip("/")

    api = Api(args.api)
    samples = discover_samples(args.data)
    login(api, args.email, args.password, args.register)

    proj = api.call("POST", "/api/projects", {"name": args.name, "tissue_preset": args.tissue, "description":
                    "Ramachandran et al. 2019 (GEO GSE136103), healthy1 vs cirrhotic1, downsampled demo."})
    pid = proj["id"]
    print(f"project {pid}")

    meta = []
    for name in samples:
        sid = uuid.uuid4().hex[:12]
        for suffix, ftype in TENX:
            fname = f"{name}_{suffix}"
            pre = api.call("POST", "/api/upload/presign", {"project_id": pid, "sample_name": name,
                                                          "filename": fname, "content_type": "application/gzip"})
            api.call("PUT", pre["upload_url"], raw=(args.data / fname).read_bytes())
            api.call("POST", "/api/upload/complete", {"project_id": pid, "sample_name": name, "sample_id": sid,
                                                     "oss_key": pre["oss_key"], "file_type": ftype})
        meta.append({"sample_id": sid, "name": name, "group": group_of(name)})
        print(f"  uploaded {name} -> {meta[-1]['group']}")

    api.call("PATCH", f"/api/projects/{pid}/grouping", {
        "groups": [{"name": "control", "color": "#34a78a"}, {"name": "disease", "color": "#d98a3a"}],
        "samples": meta, "control_group": "control", "disease_group": "disease",
    })
    api.call("POST", f"/api/projects/{pid}/runs", {"run_type": "full"})
    print(f"run started — progress: {web}/projects/{pid}/progress")
    if args.no_wait:
        return

    status = wait_for(api, pid, {"awaiting_review", "completed"}, args.timeout)
    if status == "awaiting_review":
        if not args.auto_confirm:
            print(f"\nPaused for annotation review (by design). Review it here:\n  {web}/projects/{pid}/annotation")
            return
        api.call("POST", f"/api/projects/{pid}/annotation/confirm", {"overrides": []})
        api.call("POST", f"/api/projects/{pid}/runs", {"run_type": "full"})
        print("annotation confirmed, continuing")
        wait_for(api, pid, {"completed"}, args.timeout)
    print(f"\nDone. Report: {web}/projects/{pid}/result")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
