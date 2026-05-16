#!/usr/bin/env python3
"""Assembles the 9-section HTML report from Jinja2 templates and OSS/local assets."""

import argparse
import json
import os
import sys
from pathlib import Path
from jinja2 import Environment, FileSystemLoader

TEMPLATE_DIR = Path(__file__).parent / "templates"
ASSETS_DIR   = Path(__file__).parent / "assets"
LOCAL_ROOT = os.environ.get("LOCAL_STORAGE_ROOT", "")
USE_LOCAL = bool(LOCAL_ROOT) and not os.environ.get("OSS_ACCESS_KEY_ID", "")

def _asset(name: str) -> str:
    p = ASSETS_DIR / name
    return p.read_text(encoding="utf-8") if p.exists() else ""

SECTIONS = [
    ("s1_overview",    "数据概述"),
    ("s2_processing",  "数据处理"),
    ("s3_annotation",  "细胞注释"),
    ("s4_deg",         "差异表达"),
    ("s5_enrichment",  "通路富集"),
    ("s6_cellchat",    "细胞通讯"),
    ("s7_ec_subtype",  "EC 亚群"),
    ("s8_lsec_subtype","LSEC 亚群"),
    ("s9_mac_subtype", "Mac 亚群"),
]

def build_oss_url(endpoint: str, bucket: str, key: str) -> str:
    host = endpoint.replace("https://", "").replace("http://", "")
    return f"https://{bucket}.{host}/{key}"

def render_report(manifest: dict, project_id: str) -> str:
    env = Environment(loader=FileSystemLoader(str(TEMPLATE_DIR)), autoescape=True)

    if USE_LOCAL:
        # Report is served by the API at /api/projects/{id}/report
        # Figures served at /api/projects/{id}/figures/{name}
        pid = manifest.get("project_id", "")
        env.globals["fig_url"] = lambda name: f"/api/projects/{pid}/figures/{name}.png"
        env.globals["table_url"] = lambda name: f"/api/projects/{pid}/figures/{name}"
        env.globals["oss_url"] = lambda key: f"/api/projects/{pid}/figures/{key}"
    else:
        ep = manifest.get("oss_endpoint", "")
        bk = manifest.get("oss_bucket", "")
        env.globals["oss_url"] = lambda key: build_oss_url(ep, bk, key)
        env.globals["fig_url"] = lambda name: build_oss_url(
            ep, bk, f"{manifest['figures_base']}/{name}.png")
        env.globals["table_url"] = lambda name: build_oss_url(
            ep, bk, f"{manifest['tables_base']}/{name}")

    section_html = []
    for sec_id, sec_title in SECTIONS:
        tmpl_path = f"sections/{sec_id}.html.j2"
        try:
            tmpl = env.get_template(tmpl_path)
            section_html.append(tmpl.render(manifest=manifest, title=sec_title))
        except Exception as e:
            section_html.append(f"<section id='{sec_id}'><p>Section unavailable: {e}</p></section>")

    tmpl = env.get_template("report.html.j2")
    return tmpl.render(
        manifest=manifest,
        sections=section_html,
        section_nav=[(sid, stitle) for sid, stitle in SECTIONS],
        project_id=project_id,
        bootstrap_css=_asset("bootstrap.min.css"),
        dt_bs_css=_asset("dataTables.bootstrap5.min.css"),
        fancybox_css=_asset("fancybox.css"),
        jquery_js=_asset("jquery.min.js"),
        bootstrap_js=_asset("bootstrap.bundle.min.js"),
        dt_js=_asset("jquery.dataTables.min.js"),
        dt_bs_js=_asset("dataTables.bootstrap5.min.js"),
        fancybox_js=_asset("fancybox.umd.js"),
    )

def save_report(html: str, project_id: str):
    if USE_LOCAL:
        dest = Path(LOCAL_ROOT) / "projects" / project_id / "report" / "index.html"
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(html, encoding="utf-8")
        print(f"Report saved locally: {dest}")
    else:
        import oss2
        auth = oss2.Auth(os.environ["OSS_ACCESS_KEY_ID"], os.environ["OSS_ACCESS_KEY_SECRET"])
        bucket = oss2.Bucket(auth, os.environ["OSS_ENDPOINT"], os.environ["OSS_BUCKET"])
        key = f"projects/{project_id}/report/index.html"
        bucket.put_object(key, html.encode("utf-8"),
                          headers={"Content-Type": "text/html; charset=utf-8"})
        print(f"Report uploaded: {key}")

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--project_id", required=True)
    args = parser.parse_args()

    with open(args.manifest) as f:
        manifest = json.load(f)

    html = render_report(manifest, args.project_id)
    save_report(html, args.project_id)

if __name__ == "__main__":
    main()
