#!/usr/bin/env python3
"""
GenFlow Quarto 报告渲染入口。
被 r_scripts/12_generate_report.R 调用，替换旧的 builder.py。

用法:
  python3 render.py --project_id <id> --project_name <name> \
    --disease_group <d> --control_group <c> \
    --figures_dir <path> --tables_dir <path> --results_dir <path> \
    --output_dir <path> [--formats html,typst]
"""

import argparse
import json
import re
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

QUARTO_CANDIDATES = [
    "quarto",
    "/Applications/RStudio.app/Contents/Resources/app/quarto/bin/quarto",
    "/usr/local/bin/quarto",
    "/opt/quarto/bin/quarto",
]

REPORT_QMD = Path(__file__).parent / "report.qmd"


def find_quarto() -> str:
    for q in QUARTO_CANDIDATES:
        if shutil.which(q) or Path(q).exists():
            return q
    raise RuntimeError(
        "未找到 Quarto 可执行文件。请安装 Quarto: https://quarto.org/docs/get-started/"
    )


# Optional subtype chapters → the pipeline step that produces them. A step that
# was disabled (tissue preset / user toggle) or found too few cells exits before
# writing its audit file; its chapter is then dropped instead of rendering a page
# of "skipped" placeholders.
OPTIONAL_SECTIONS = {
    "sections/07_ec_subtype.qmd": 9,
    "sections/08_lsec_subtype.qmd": 10,
    "sections/09_mac_subtype.qmd": 11,
}
_CN_NUMERALS = "一二三四五六七八九十"
_CHAPTER_RE = re.compile(r"^## [一二三四五六七八九十]+、")


def _prune_skipped_sections(workdir: Path, results_dir: Path) -> None:
    """Drop chapters of steps that produced nothing, then renumber chapters."""
    qmd = workdir / "report.qmd"
    lines = qmd.read_text(encoding="utf-8").splitlines(keepends=True)
    kept, included = [], []
    for line in lines:
        m = re.match(r"\{\{< include (\S+) >\}\}", line.strip())
        if m:
            rel = m.group(1)
            step = OPTIONAL_SECTIONS.get(rel)
            if step is not None and not (results_dir / f"step_{step:02d}_audit.json").exists():
                continue
            included.append(rel)
        kept.append(line)
    qmd.write_text("".join(kept), encoding="utf-8")

    n = 0
    for rel in included:
        path = workdir / rel
        if not path.exists():
            continue
        text = path.read_text(encoding="utf-8")
        if not _CHAPTER_RE.match(text):
            continue  # appendix etc.
        n += 1
        if n <= len(_CN_NUMERALS):
            path.write_text(_CHAPTER_RE.sub(f"## {_CN_NUMERALS[n - 1]}、", text, count=1), encoding="utf-8")


def render(args):
    quarto = find_quarto()
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    formats = [f.strip() for f in args.formats.split(",")]

    # 在临时工作目录中渲染，避免污染源码目录
    with tempfile.TemporaryDirectory(prefix="genflow_report_") as tmpdir:
        tmp_qmd = Path(tmpdir) / "report.qmd"

        # 软链接整个 quarto_report 目录到临时目录，保持相对路径
        report_dir = REPORT_QMD.parent
        for item in report_dir.iterdir():
            src = item
            dst = Path(tmpdir) / item.name
            if item.is_dir():
                shutil.copytree(src, dst, dirs_exist_ok=True)
            else:
                shutil.copy2(src, dst)

        # Copy figures/tables/results into tmpdir so Typst can access them
        # (Typst sandboxes file access to the project root by default)
        local_figures = Path(tmpdir) / "figures"
        local_tables  = Path(tmpdir) / "tables"
        local_results = Path(tmpdir) / "results"
        if Path(args.figures_dir).exists():
            shutil.copytree(args.figures_dir, local_figures, dirs_exist_ok=True)
        else:
            local_figures.mkdir()
        if Path(args.tables_dir).exists():
            shutil.copytree(args.tables_dir, local_tables, dirs_exist_ok=True)
        else:
            local_tables.mkdir()
        if Path(args.results_dir).exists():
            shutil.copytree(args.results_dir, local_results, dirs_exist_ok=True)
        else:
            local_results.mkdir()

        _prune_skipped_sections(Path(tmpdir), local_results)

        # Pass params via a JSON params file (valid YAML) rather than inline
        # `-P key:value`. Inline values are parsed as YAML by Quarto, so a
        # project/group name starting with `[`, `{`, `-`, containing `:` etc.
        # (e.g. "[Draft] cohort") is read as malformed YAML and quarto aborts
        # rc=1 at startup. A params file quotes every value safely.
        params_map = {
            "project_id": args.project_id,
            "project_name": args.project_name,
            "disease_group": args.disease_group,
            "control_group": args.control_group,
            "groups": args.groups,
            "figures_dir": str(local_figures),
            "tables_dir": str(local_tables),
            "results_dir": str(local_results),
        }
        if args.organism:
            params_map["organism"] = args.organism
        params_file = Path(tmpdir) / "_params.json"
        params_file.write_text(json.dumps(params_map), encoding="utf-8")

        # HTML is the primary, self-contained deliverable and is required. PDF
        # (typst) is best-effort: on large reports the Typst pass can fail or be
        # OOM-killed with no usable stderr — that must not sink the whole report
        # step when the HTML already rendered.
        succeeded = []
        for fmt in formats:
            cmd = [
                quarto, "render", str(tmp_qmd),
                "--to", fmt,
                "--output-dir", str(output_dir),
                "--execute-params", str(params_file),
            ]

            print(f"[render.py] quarto render --to {fmt} ...", flush=True)
            result = subprocess.run(cmd, capture_output=True, text=True, cwd=tmpdir)
            if result.returncode != 0:
                print(result.stdout)
                print(result.stderr, file=sys.stderr)
                # Include stdout too — quarto often writes the real error there.
                tail = (result.stderr or "")[-500:] or (result.stdout or "")[-500:]
                msg = f"Quarto render 失败 (format={fmt}, rc={result.returncode}): {tail}"
                if fmt in ("html",):
                    raise RuntimeError(msg)
                # best-effort format — warn and keep going
                print(f"[render.py] ⚠ {msg} — 跳过该格式，继续。", file=sys.stderr, flush=True)
                continue
            succeeded.append(fmt)
            print(f"[render.py] {fmt} 生成成功 → {output_dir}", flush=True)

        if not succeeded:
            raise RuntimeError("Quarto render 失败：没有任何格式成功生成")

    # 统一输出文件名（仅重命名成功生成的格式）
    _rename_outputs(output_dir, succeeded)


def _rename_outputs(output_dir: Path, formats: list):
    """将 Quarto 输出的 report.html / report.pdf 确保文件名一致"""
    renames = {"html": "index.html", "typst": "report.pdf", "pdf": "report.pdf"}
    for fmt, target in renames.items():
        if fmt not in formats:
            continue
        # Quarto 输出文件名与 .qmd 同名
        src_candidates = ["report.html", "report.pdf", "report.typst.pdf"]
        for src_name in src_candidates:
            src = output_dir / src_name
            dst = output_dir / target
            if src.exists() and src != dst:
                src.rename(dst)
                break


def main():
    parser = argparse.ArgumentParser(description="GenFlow Quarto Report Renderer")
    parser.add_argument("--project_id",    required=True)
    parser.add_argument("--project_name",  required=True)
    parser.add_argument("--disease_group", required=True)
    parser.add_argument("--control_group", required=True)
    parser.add_argument("--groups",        default="",
                        help="逗号分隔的所有分组名称，用于报告头部展示")
    parser.add_argument("--figures_dir",   required=True)
    parser.add_argument("--tables_dir",    required=True)
    parser.add_argument("--results_dir",   required=True)
    parser.add_argument("--output_dir",    required=True)
    parser.add_argument("--organism",      default="human")
    parser.add_argument("--formats",       default="html",
                        help="逗号分隔，如 html,typst")
    args = parser.parse_args()
    render(args)


if __name__ == "__main__":
    main()
