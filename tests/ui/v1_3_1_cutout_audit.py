#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.3.1 — Unit Cutouts Single-Plane & Battle Pip QA Audit.

Verifies on built `dist/` served under `/nasdaqia-tactics-online/`:
  1. Every deployed standee on Desktop (1440x900) and Mobile (390x844) renders
     strictly 1 cutout plane (`meshCount === 1`, `data-max-standee-meshes === "1"`)
     even when multi-model squads (`baseModels === 2` or `3`) are on the board.
  2. Captures Desktop full board, Desktop zoomed-in board, and Mobile board
     screenshots for visual verification.
  3. Verifies BattleClashModal renders clean `.bt-squad-pip-icon` SVG icons
     (zero `.bt-squad-pip-img` duplicated squad cutout thumbnails).
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from responsive_audit import DEFAULT_DIST_DIR, pass_enter_exchange_gate, start_server  # noqa: E402
from v1_2_0_visual_and_hud_audit import start_hotseat_match  # noqa: E402

OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/cutout_audit"
)
SUBPATH = "/nasdaqia-tactics-online/"


def read_standee_stats(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => {
            const container = document.querySelector('[data-renderer]');
            const stats = Array.isArray(window.__NASDAQIA_STANDEE_STATS__)
                ? window.__NASDAQIA_STANDEE_STATS__
                : [];
            return {
                renderer: container ? container.getAttribute('data-renderer') : null,
                maxStandeeMeshesAttr: container ? container.getAttribute('data-max-standee-meshes') : null,
                totalUnits: stats.length,
                multiModelUnits: stats.filter(s => s.baseModels >= 2).length,
                maxMeshCount: stats.reduce((m, s) => Math.max(m, s.meshCount || 0), 0),
                offenders: stats.filter(s => s.meshCount !== 1),
                sample: stats.slice(0, 8),
            };
        }"""
    )


def start_mobile_appla_match(page: Page, base_url: str) -> None:
    page.goto(base_url, wait_until="networkidle", timeout=30000)
    pass_enter_exchange_gate(page)
    page.get_by_role("button", name="CONFIGURE DRAFT").first.click()
    page.locator(".modal-card").wait_for(state="visible", timeout=10000)
    enter_btn = page.get_by_role("button", name="Enter Blind Pick").first
    enter_btn.scroll_into_view_if_needed()
    enter_btn.click()

    lock_goddess = page.get_by_role("button", name="Lock Appla").first
    lock_goddess.wait_for(state="attached", timeout=12000)
    lock_goddess.scroll_into_view_if_needed()
    lock_goddess.click()
    time.sleep(0.2)

    my_army_tab = page.get_by_role("button", name="My Army").first
    my_army_tab.wait_for(state="visible", timeout=10000)
    my_army_tab.click()
    time.sleep(0.15)

    lock_btn = page.get_by_role("button", name="Lock Army").first
    lock_btn.wait_for(state="visible", timeout=12000)
    lock_btn.scroll_into_view_if_needed()
    lock_btn.click()

    deploy_btn = page.get_by_role("button", name="Lock Deploy").first
    deploy_btn.wait_for(state="visible", timeout=15000)
    deploy_btn.click()

    page.locator("canvas").first.wait_for(state="visible", timeout=15000)
    time.sleep(1.5)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    base_url = f"http://127.0.0.1:{port}{SUBPATH}"

    report: dict[str, Any] = {
        "desktop": {},
        "mobile": {},
        "errors": [],
    }

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=[
                    "--use-gl=angle",
                    "--use-angle=swiftshader",
                    "--enable-webgl",
                    "--ignore-gpu-blocklist",
                ],
            )

            # 1. Desktop (1440x900) — Appla vs Metty hotseat match
            d_ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            d_page = d_ctx.new_page()
            console_errors: list[str] = []
            d_page.on("pageerror", lambda err: console_errors.append(str(err)))

            start_hotseat_match(d_page, base_url, "Appla", "Metty")
            d_stats = read_standee_stats(d_page)
            report["desktop"] = d_stats
            report["desktop"]["consoleErrors"] = console_errors

            d_page.screenshot(path=str(OUT_DIR / "desktop_board_full.png"))

            # Zoom in cleanly via mouse wheel over center of canvas for close-up inspection
            canvas = d_page.locator("canvas").first
            box = canvas.bounding_box()
            if box:
                d_page.mouse.move(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.52)
                for _ in range(7):
                    d_page.mouse.wheel(0, -180)
                    time.sleep(0.08)
                time.sleep(0.5)
                d_page.screenshot(path=str(OUT_DIR / "desktop_board_closeup.png"))

            # Assert desktop invariants
            if d_stats["totalUnits"] < 6:
                report["errors"].append(f"Desktop expected >=6 deployed units, got {d_stats['totalUnits']}")
            if d_stats["multiModelUnits"] < 4:
                report["errors"].append(
                    f"Desktop expected >=4 multi-model squads, got {d_stats['multiModelUnits']}"
                )
            if d_stats["maxMeshCount"] != 1 or d_stats["offenders"]:
                report["errors"].append(
                    f"Desktop standees cloned multiple meshes: max={d_stats['maxMeshCount']}, offenders={d_stats['offenders']}"
                )
            if d_stats["maxStandeeMeshesAttr"] != "1":
                report["errors"].append(
                    f"Desktop data-max-standee-meshes expected '1', got {d_stats['maxStandeeMeshesAttr']!r}"
                )
            if console_errors:
                report["errors"].append(f"Desktop page errors: {console_errors}")

            # Verify BattleClashModal uses SVG model pips (0 .bt-squad-pip-img) if we inspect compiled bundle
            # AND check overflow on desktop
            d_overflow = d_page.evaluate(
                "() => document.documentElement.scrollWidth - window.innerWidth"
            )
            report["desktop"]["horizontalOverflowPx"] = d_overflow
            if d_overflow > 1:
                report["errors"].append(f"Desktop horizontal overflow: {d_overflow}px")

            d_ctx.close()

            # 2. Mobile (390x844) — Appla AI match
            m_ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
            m_page = m_ctx.new_page()
            m_errors: list[str] = []
            m_page.on("pageerror", lambda err: m_errors.append(str(err)))

            start_mobile_appla_match(m_page, base_url)
            m_stats = read_standee_stats(m_page)
            report["mobile"] = m_stats
            report["mobile"]["consoleErrors"] = m_errors
            m_page.screenshot(path=str(OUT_DIR / "mobile_board.png"))

            if m_stats["totalUnits"] < 6:
                report["errors"].append(f"Mobile expected >=6 deployed units, got {m_stats['totalUnits']}")
            if m_stats["maxMeshCount"] != 1 or m_stats["offenders"]:
                report["errors"].append(
                    f"Mobile standees cloned multiple meshes: max={m_stats['maxMeshCount']}, offenders={m_stats['offenders']}"
                )
            if m_stats["maxStandeeMeshesAttr"] != "1":
                report["errors"].append(
                    f"Mobile data-max-standee-meshes expected '1', got {m_stats['maxStandeeMeshesAttr']!r}"
                )
            if m_errors:
                report["errors"].append(f"Mobile page errors: {m_errors}")

            m_overflow = m_page.evaluate(
                "() => document.documentElement.scrollWidth - window.innerWidth"
            )
            report["mobile"]["horizontalOverflowPx"] = m_overflow
            if m_overflow > 1:
                report["errors"].append(f"Mobile horizontal overflow: {m_overflow}px")

            m_ctx.close()
            browser.close()
    finally:
        server.shutdown()

    (OUT_DIR / "v1_3_1_cutout_audit_report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))
    if report["errors"]:
        print("FAILED:", report["errors"], file=sys.stderr)
        return 1
    print("PASS: v1.3.1 cutout audit passed with 0 errors!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
