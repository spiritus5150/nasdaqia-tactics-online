#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.20.1 — Prop Grounding & Board-Stationary 3D Props Visual Audit.

Captures screenshots and verifies telemetry against built `dist/` served under `/nasdaqia-tactics-online/`:
  1. Cloud Campus (Day, tilted 2.5D) with unit selected (movement perimeter + 2x2 Center EP + HG + dorms + clock towers + oaks + benches)
     at 355°, 90°, 180°, 270°, and Top-Down mode.
  2. Polar Express Depot (Day, tilted 2.5D) at 0° and 135°.
  3. Christmas Village (Day, tilted 2.5D) at 0°.
  4. North Pole Holiday Arena (Day, tilted 2.5D) at 0°.
  5. Antitrust Canyon (Day, tilted 2.5D) at 0°.
  6. Wall Street Corridor (Day, tilted 2.5D) at 0°.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from responsive_audit import DEFAULT_DIST_DIR, start_server  # noqa: E402
from v1_20_0_highlights_camera_hg_audit import (  # noqa: E402
    SUBPATH,
    ensure_webgl,
    install_fixed_date,
    launch_map_with_faction,
    select_first_p1_unit,
    set_yaw,
)

OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/v1_20_1_audit"
)


def enter_exchange_v1201(page: Any, assert_version: bool = False) -> None:
    btn = page.locator('[data-testid="enter-exchange-btn"]')
    title_card = page.locator(".title-hero-card")
    try:
        btn.first.wait_for(state="visible", timeout=8000)
    except Exception:
        pass
    if btn.count() > 0 and btn.first.is_visible():
        if assert_version:
            subtag = page.locator(".enter-exchange-subtag").inner_text()
            assert "v1.20.1" in subtag.lower(), f"Expected v1.20.1, got {subtag!r}"
        btn.first.click()
    title_card.wait_for(state="visible", timeout=12000)
    time.sleep(0.35)


def assert_stationary_props(tele: dict[str, Any], label: str, expected_min: int, failures: list[str]) -> None:
    sp = tele.get("stationaryProps", [])
    if len(sp) < expected_min:
        failures.append(f"{label}: expected >= {expected_min} stationaryProps, got {len(sp)}")
    for p in sp:
        if abs(p["posY"]) > 1e-6:
            failures.append(f"{label}: {p['assetId']} posY={p['posY']}")
        if abs(p["rotX"]) > 1e-6 or abs(p["rotY"]) > 1e-6 or abs(p["rotZ"]) > 1e-6:
            failures.append(f"{label}: {p['assetId']} non-zero rot=({p['rotX']},{p['rotY']},{p['rotZ']})")
        if not p["hasShadow"]:
            failures.append(f"{label}: {p['assetId']} missing shadow")
        if not p["visible"]:
            failures.append(f"{label}: {p['assetId']} hidden in 2.5D")


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    url = f"http://127.0.0.1:{port}{SUBPATH}"

    failures: list[str] = []
    report: dict[str, Any] = {
        "maps": {},
        "console_errors": [],
        "page_errors": [],
        "failed_assets": [],
    }

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=[
                    "--use-gl=angle",
                    "--use-angle=swiftshader-webgl",
                    "--enable-webgl",
                    "--enable-unsafe-swiftshader",
                    "--ignore-gpu-blocklist",
                ],
            )
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            install_fixed_date(ctx, "2026-12-20T18:00:00Z")
            page = ctx.new_page()
            page.on("pageerror", lambda e: report["page_errors"].append(str(e)))
            page.on(
                "console",
                lambda m: report["console_errors"].append(m.text)
                if m.type == "error" and "ERR_CERT_AUTHORITY_INVALID" not in m.text
                else None,
            )
            page.on(
                "response",
                lambda r: report["failed_assets"].append(f"{r.status} {r.url}")
                if r.status >= 400 and "127.0.0.1" in r.url
                else None,
            )

            # 1. Initial load & version check
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_v1201(page, assert_version=True)

            # 2. Cloud Campus (Medium, tier_idx=1) — primary focus: 355°, 90°, 180°, 270°, Top-Down
            launch_map_with_faction(page, 1, "Cloud Campus", "alpha", "Day")
            ensure_webgl(page, "Cloud Campus")
            select_first_p1_unit(page)
            time.sleep(0.5)

            cc_stats: dict[str, Any] = {}
            for deg in [355, 90, 180, 270]:
                actual_yaw = set_yaw(page, deg)
                tele = page.evaluate("() => window.__NASDAQIA_CAMERA__.getPropGroundTelemetry()")
                assert_stationary_props(tele, f"CloudCampus_{deg}", 66, failures)
                cc_stats[f"yaw_{deg}"] = {
                    "yawDeg": round(actual_yaw, 2),
                    "stationaryCount": len(tele["stationaryProps"]),
                }
                page.screenshot(path=str(OUT_DIR / f"cloud_campus_{deg}.png"))
                print(f"Captured cloud_campus_{deg}.png (yaw={actual_yaw:.1f}, props={len(tele['stationaryProps'])})")

            # Top-Down mode check on Cloud Campus
            set_yaw(page, 0)
            td_btn = page.get_by_role("button", name="1:Top").first
            if td_btn.count() > 0 and td_btn.is_visible():
                td_btn.click()
            else:
                page.keyboard.press("1")
            time.sleep(0.85)
            td_tele = page.evaluate("() => window.__NASDAQIA_CAMERA__.getPropGroundTelemetry()")
            hidden_count = sum(1 for pr in td_tele["stationaryProps"] if not pr["visible"])
            cc_stats["top_down_hidden"] = hidden_count
            if hidden_count != len(td_tele["stationaryProps"]):
                failures.append(
                    f"CloudCampus TopDown: expected all 66 3D props hidden, got {hidden_count}/{len(td_tele['stationaryProps'])}"
                )
            page.screenshot(path=str(OUT_DIR / "cloud_campus_topdown.png"))
            print(f"Captured cloud_campus_topdown.png (hidden3d={hidden_count})")
            report["maps"]["medium_cloud_campus"] = cc_stats

            # Return to 2.5D Orbit for remaining maps
            orbit_btn = page.get_by_role("button", name="2:2.5D").first
            if orbit_btn.count() > 0 and orbit_btn.is_visible():
                orbit_btn.click()
                time.sleep(0.4)

            # 3. Polar Express Depot (Medium, tier_idx=1) at 0° & 135°
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_v1201(page)
            launch_map_with_faction(page, 1, "Polar Express Depot", "appla", "Day")
            ensure_webgl(page, "Polar Express Depot")
            for deg in [0, 135]:
                set_yaw(page, deg)
                tele = page.evaluate("() => window.__NASDAQIA_CAMERA__.getPropGroundTelemetry()")
                assert_stationary_props(tele, f"PolarExpress_{deg}", 40, failures)
                page.screenshot(path=str(OUT_DIR / f"polar_express_{deg}.png"))
                print(f"Captured polar_express_{deg}.png (props={len(tele['stationaryProps'])})")
            report["maps"]["medium_polar_express_depot"] = len(tele["stationaryProps"])

            # 4. Christmas Village (Small, tier_idx=0) at 0°
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_v1201(page)
            launch_map_with_faction(page, 0, "Christmas Village", "nivi", "Day")
            ensure_webgl(page, "Christmas Village")
            set_yaw(page, 0)
            tele = page.evaluate("() => window.__NASDAQIA_CAMERA__.getPropGroundTelemetry()")
            assert_stationary_props(tele, "ChristmasVillage_0", 30, failures)
            page.screenshot(path=str(OUT_DIR / "christmas_village_0.png"))
            print(f"Captured christmas_village_0.png (props={len(tele['stationaryProps'])})")
            report["maps"]["small_christmas_village"] = len(tele["stationaryProps"])

            # 5. North Pole Holiday Arena (Large, tier_idx=2) at 0°
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_v1201(page)
            launch_map_with_faction(page, 2, "North Pole", "micro", "Day")
            ensure_webgl(page, "North Pole")
            set_yaw(page, 0)
            tele = page.evaluate("() => window.__NASDAQIA_CAMERA__.getPropGroundTelemetry()")
            bb = tele.get("billboardProps", [])
            if len(bb) < 20:
                failures.append(f"NorthPole_0: expected >= 20 billboardProps, got {len(bb)}")
            for b in bb:
                if abs(b["posY"]) > 1e-6:
                    failures.append(f"NorthPole_0: {b['assetId']} posY={b['posY']}")
            page.screenshot(path=str(OUT_DIR / "north_pole_0.png"))
            print(f"Captured north_pole_0.png (billboards={len(bb)})")
            report["maps"]["large_north_pole"] = len(bb)

            # 6. Antitrust Canyon (Medium, tier_idx=1) at 0°
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_v1201(page)
            launch_map_with_faction(page, 1, "Antitrust Canyon", "metty", "Day")
            ensure_webgl(page, "Antitrust Canyon")
            set_yaw(page, 0)
            tele = page.evaluate("() => window.__NASDAQIA_CAMERA__.getPropGroundTelemetry()")
            assert_stationary_props(tele, "AntitrustCanyon_0", 20, failures)
            page.screenshot(path=str(OUT_DIR / "antitrust_canyon_0.png"))
            print(f"Captured antitrust_canyon_0.png (props={len(tele['stationaryProps'])})")
            report["maps"]["medium_antitrust_canyon"] = len(tele["stationaryProps"])

            # 7. Wall Street Corridor (Large, tier_idx=2) at 0°
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_v1201(page)
            launch_map_with_faction(page, 2, "Wall Street", "alpha", "Day")
            ensure_webgl(page, "Wall Street Corridor")
            set_yaw(page, 0)
            tele = page.evaluate("() => window.__NASDAQIA_CAMERA__.getPropGroundTelemetry()")
            assert_stationary_props(tele, "WallStreet_0", 30, failures)
            page.screenshot(path=str(OUT_DIR / "wall_street_0.png"))
            print(f"Captured wall_street_0.png (props={len(tele['stationaryProps'])})")
            report["maps"]["large_wall_street_corridor"] = len(tele["stationaryProps"])

            browser.close()
    finally:
        server.shutdown()

    if report["page_errors"]:
        failures.append(f"page_errors={report['page_errors']}")
    if report["console_errors"]:
        failures.append(f"console_errors={report['console_errors']}")
    if report["failed_assets"]:
        failures.append(f"failed_assets={report['failed_assets']}")

    report["failures"] = failures
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
