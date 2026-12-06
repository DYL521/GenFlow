#!/usr/bin/env python3
"""Fetch and downsample the GenFlow demo dataset (GSE136103 subset).

Downloads four public 10x samples from NCBI GEO (Ramachandran et al., Nature 2019,
"Resolving the fibrotic niche of human liver cirrhosis at single-cell level"):

    healthy1   CD45+  / CD45-A   -> Control
    cirrhotic1 CD45+  / CD45-A   -> Disease

Both immune (CD45+) and endothelial/stromal (CD45-) fractions are included so
every pipeline step, including the EC / LSEC / macrophage subtype steps, has
cells to work with. Each sample is randomly downsampled (fixed seed) to keep a
full run short on a laptop.

Only the Python standard library is used. Output is a flat folder of 10x
triplets named <sample>_{barcodes,genes,matrix}.*.gz that the GenFlow upload
page groups into samples and assigns to Control / Disease automatically.

Usage:
    python3 scripts/demo/fetch_demo_data.py                  # -> demo-data/GSE136103-mini
    python3 scripts/demo/fetch_demo_data.py --cells 1500     # more cells per sample
    python3 scripts/demo/fetch_demo_data.py --source-dir data/geo   # reuse local GEO files
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import random
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

GEO_BASE = "https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM4041nnn"

# (GSM, original GEO file stem, demo sample name)
SAMPLES = [
    ("GSM4041150", "healthy1_cd45+", "healthy1_cd45pos"),
    ("GSM4041151", "healthy1_cd45-A", "healthy1_cd45negA"),
    ("GSM4041161", "cirrhotic1_cd45+", "cirrhotic1_cd45pos"),
    ("GSM4041162", "cirrhotic1_cd45-A", "cirrhotic1_cd45negA"),
]
KINDS = ("barcodes.tsv.gz", "genes.tsv.gz", "matrix.mtx.gz")

SHA256 = {
    "GSM4041150_healthy1_cd45+_barcodes.tsv.gz": "9a2e6d0a4ec84ff66a960dfe7cc652a560d1b4d69b584ae0141a2ff6c1374900",
    "GSM4041150_healthy1_cd45+_genes.tsv.gz": "fd9d2f2f9f89c6c329ef1277578f149bbe40a41dae9dffe0698e491caba637ac",
    "GSM4041150_healthy1_cd45+_matrix.mtx.gz": "22fe490cf1e418cb939f4504f70196659695d2864ecb5021429f1b1dfd9da7d9",
    "GSM4041151_healthy1_cd45-A_barcodes.tsv.gz": "1546a895b3d7e037171f5c8248456b64dcaff59ac74d6b6907aa7436e4df8488",
    "GSM4041151_healthy1_cd45-A_genes.tsv.gz": "da6815e4cb59550e1760be88551261a29391bd40f0ee11ea3005f3aff2f3b585",
    "GSM4041151_healthy1_cd45-A_matrix.mtx.gz": "aaaf0bd9b0139ae428867303253e39020119b0b53e30438ad916a2e201722519",
    "GSM4041161_cirrhotic1_cd45+_barcodes.tsv.gz": "c26fed657625feea429e57ddcc83ef423ad533773b8140dff22bfa99b7af3f9b",
    "GSM4041161_cirrhotic1_cd45+_genes.tsv.gz": "ad43d27dd0f3975f5738b3b61c2209551d0042641bc78c2581b161350e73d124",
    "GSM4041161_cirrhotic1_cd45+_matrix.mtx.gz": "89a90f8d3a3cd583dbc6112b9fc9fc9de44faead15087ecca734aa59f9548928",
    "GSM4041162_cirrhotic1_cd45-A_barcodes.tsv.gz": "6f8b3aecbe3c826938c86a2dc485a641db6aaf1e87475afc946f025d95dd81a5",
    "GSM4041162_cirrhotic1_cd45-A_genes.tsv.gz": "3002d6044cf189b3e862b028665d7c95e193a6c256c5fc9459f3cd761c114569",
    "GSM4041162_cirrhotic1_cd45-A_matrix.mtx.gz": "c7ea2b3f9f6f3f3a59354670769ecc2c10a6eed7e201f6fb98b2879ad9227411",
}

MIN_FEATURES = 200  # matches CreateSeuratObject(min.features = 200) in step 1


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch(name: str, gsm: str, cache: Path, source_dir: Path | None) -> Path:
    dest = cache / name
    if not dest.exists() and source_dir and (source_dir / name).exists():
        shutil.copyfile(source_dir / name, dest)
    if not dest.exists():
        url = f"{GEO_BASE}/{gsm}/suppl/{urllib.parse.quote(name)}"
        print(f"  downloading {name}")
        tmp = dest.with_suffix(dest.suffix + ".part")
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "genflow-demo-fetch"})
            with urllib.request.urlopen(req, timeout=120) as r, tmp.open("wb") as out:
                shutil.copyfileobj(r, out)
        except urllib.error.URLError as e:
            # Python builds without a CA bundle (e.g. python.org on macOS) fail TLS
            # verification; curl uses the system trust store, so fall back to it.
            if not shutil.which("curl"):
                sys.exit(f"download failed for {url}: {e}")
            print(f"    urllib failed ({e.reason}); retrying with curl")
            subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", str(tmp), url], check=True)
        tmp.rename(dest)
    digest = sha256(dest)
    if digest != SHA256[name]:
        dest.unlink()
        sys.exit(f"checksum mismatch for {name} (got {digest}); re-run to download again")
    return dest


def read_header(lines):
    """Skip MatrixMarket comments; return (banner, (rows, cols, nnz))."""
    banner = next(lines)
    for line in lines:
        if not line.startswith("%"):
            r, c, n = (int(x) for x in line.split())
            return banner, (r, c, n)
    raise ValueError("empty MatrixMarket file")


def downsample(src: dict[str, Path], out_prefix: Path, n_cells: int, rng: random.Random) -> tuple[int, int]:
    # Pass 1: genes detected per cell, so we only sample cells that survive step-1 filtering.
    with gzip.open(src["matrix.mtx.gz"], "rt") as f:
        _, (_, n_cols, _) = read_header(f)
        detected = [0] * (n_cols + 1)
        for line in f:
            detected[int(line.split(maxsplit=2)[1])] += 1
    eligible = [c for c in range(1, n_cols + 1) if detected[c] >= MIN_FEATURES]
    keep = sorted(rng.sample(eligible, min(n_cells, len(eligible))))
    remap = {old: new for new, old in enumerate(keep, start=1)}

    # Pass 2: keep only the selected columns, renumbered 1..k.
    entries = []
    with gzip.open(src["matrix.mtx.gz"], "rt") as f:
        banner, (n_rows, _, _) = read_header(f)
        for line in f:
            r, c, v = line.split()
            new_c = remap.get(int(c))
            if new_c:
                entries.append(f"{r} {new_c} {v}\n")

    with gzip.open(f"{out_prefix}_matrix.mtx.gz", "wt", compresslevel=6) as out:
        out.write(banner)
        out.write(f"{n_rows} {len(keep)} {len(entries)}\n")
        out.writelines(entries)

    with gzip.open(src["barcodes.tsv.gz"], "rt") as f:
        barcodes = f.read().splitlines()
    with gzip.open(f"{out_prefix}_barcodes.tsv.gz", "wt") as out:
        out.writelines(barcodes[c - 1] + "\n" for c in keep)

    shutil.copyfile(src["genes.tsv.gz"], f"{out_prefix}_genes.tsv.gz")
    return len(keep), len(entries)


def main() -> None:
    root = Path(__file__).resolve().parents[2]
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, default=root / "demo-data" / "GSE136103-mini")
    ap.add_argument("--cells", type=int, default=1000, help="cells per sample (default 1000)")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--source-dir", type=Path, help="directory with already-downloaded GEO files")
    args = ap.parse_args()

    cache = root / "demo-data" / ".cache"
    cache.mkdir(parents=True, exist_ok=True)
    args.out.mkdir(parents=True, exist_ok=True)
    rng = random.Random(args.seed)

    total = 0
    for gsm, stem, sample in SAMPLES:
        print(f"{sample}  ({gsm})")
        src = {k: fetch(f"{gsm}_{stem}_{k}", gsm, cache, args.source_dir) for k in KINDS}
        cells, nnz = downsample(src, args.out / sample, args.cells, rng)
        total += cells
        print(f"  kept {cells} cells, {nnz:,} non-zero entries")

    print(f"\nDone: {len(SAMPLES)} samples, {total} cells -> {args.out}")
    print("Upload all files in that folder on the New Project page (Control = healthy*, Disease = cirrhotic*).")


if __name__ == "__main__":
    main()
