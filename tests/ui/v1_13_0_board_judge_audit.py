#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.13.0 — 10-Board Visual & Logical Judge Audit.

Serves built `dist/` under `/nasdaqia-tactics-online/` and launches ALL 10 BOARDS
sequentially in Playwright (`1440x900`), capturing 2.5D Orbit screenshots for:
  - Day mode on all 10 boards
  - Night mode on key contrasting boards:
      * medium_holiday_exchange
      * large_metaverse_plaza
      * large_fab_foundry
      * small_data_center_bridges

Assertions per board & globally:
  - 0 console errors (filtering sandbox `ERR_CERT_AUTHORITY_INVALID`)
  - 0 page errors
  - 0 failed local asset requests (`status >= 400` on 127.0.0.1)
  - `/assets/perimeter/` assets load with HTTP 200 on every board
  - `/assets/tiles/` Blender tiles load with HTTP 200 on every board

Screenshots & JSON report are written to scratch `qa_v1_13_0/` (never committed to git).
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from playwright.sync_api import Page, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from responsive_audit import DEFAULT_DIST_DIR, start_server  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[2]
MAPS_INDEX_PATH = REPO_ROOT / "public" / "data" / "maps" / "index.json"
OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_13_0"
)
SUBPATH = "/nasdaqia-tactics-online/"

TIER_TO_INDEX: dict[str, int] = {
    "small": 0,
    "medium_ranked": 1,
    "large": 2,
}

DEFAULT_NIGHT_BOARDS: set[str] = {
    "medium_holiday_exchange",
    "large_metaverse_plaza",
    "large_fab_foundry",
    "small_data_center_bridges",
}


def load_maps() -> list[dict[str, Any]]:
    data = json.loads(MAPS_INDEX_PATH.read_text(encoding="utf-8"))
    return list(data["maps"])


def enter_exchange_if_gated(page: Page) -> None:
    page.locator('[data-testid="enter-exchange-btn"], .title-hero-card').first.wait_for(
        state="visible", timeout=15000
    )
    btn = page.locator('[data-testid="enter-exchange-btn"]')
    if btn.count() > 0 and btn.first.is_visible():
        btn.first.click()
        page.locator(".title-hero-card").wait_for(state="visible", timeout=15000)
        time.sleep(0.25)


def draft_and_deploy(page: Page) -> None:
    page.locator(".goddess-card").first.wait_for(state="visible", timeout=15000)
    page.locator(".goddess-card").first.click()
    page.get_by_role("button", name="Confirm Blind Pick").click()

    lock_btn = page.get_by_role("button", name="Lock Army").first
    lock_btn.wait_for(state="visible", timeout=15000)
    lock_btn.click()

    deploy_btn = page.get_by_role("button", name="Lock Deploy").first
    deploy_btn.wait_for(state="visible", timeout=15000)
    deploy_btn.click()

    page.locator("canvas").first.wait_for(state="visible", timeout=15000)
    time.sleep(1.0)

    banner = page.locator(".bt-banner-overlay").first
    if banner.count() > 0 and banner.is_visible():
        banner.click()
        time.sleep(0.25)


def ensure_orbit_camera(page: Page) -> None:
    orbit_btn = page.locator('button[title="2.5D Orbit (2)"]').first
    if orbit_btn.count() > 0 and orbit_btn.is_visible():
        cls = orbit_btn.get_attribute("class") or ""
        if "active" not in cls.split():
            orbit_btn.click()
            time.sleep(0.6)


def set_lighting(page: Page, mode: str) -> None:
    page.get_by_role("button", name="Settings").first.click()
    time.sleep(0.2)
    btn = page.get_by_role("button", name=mode, exact=True).first
    if btn.count() > 0 and btn.is_visible():
        btn.click()
        time.sleep(0.35)
    close_btn = page.locator(".drawer-close-btn").first
    if close_btn.count() > 0 and close_btn.is_visible():
        close_btn.click()
        time.sleep(0.45)


def rel_asset_path(url: str, marker: str) -> str:
    parsed = urlparse(url)
    idx = parsed.path.find(marker)
    if idx >= 0:
        return parsed.path[idx + len(marker) :]
    return Path(parsed.path).name


def wait_for_assets_and_render(
    perimeter_hits: list[str],
    tile_hits: list[str],
    timeout_s: float = 6.0,
) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if perimeter_hits and tile_hits:
            break
        time.sleep(0.2)
    # Give Three.js WebGL texture upload & several animation frames to settle
    time.sleep(0.9)


def run_audit(selected_map_ids: set[str] | None, night_all: bool, tag: str) -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    maps = load_maps()
    if selected_map_ids:
        maps = [m for m in maps if m["map_id"] in selected_map_ids]
        if not maps:
            print(f"ERROR: No maps matched filter {sorted(selected_map_ids)}")
            return 2

    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    url = f"http://127.0.0.1:{port}{SUBPATH}"

    report: dict[str, Any] = {
        "tag": tag,
        "board_count": len(maps),
        "boards": {},
        "console_errors": [],
        "page_errors": [],
        "failed_assets": [],
    }
    failures: list[str] = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            for idx, m in enumerate(maps, start=1):
                map_id: str = m["map_id"]
                map_name: str = m["name"]
                tier: str = m["tier"]
                tier_idx = TIER_TO_INDEX[tier]
                capture_night = night_all or (map_id in DEFAULT_NIGHT_BOARDS)

                print(
                    f"[{idx}/{len(maps)}] Auditing {map_id} ({map_name}, tier={tier}, night={capture_night})...",
                    flush=True,
                )

                perimeter_hits: list[str] = []
                tile_hits: list[str] = []
                board_console_errors: list[str] = []
                board_page_errors: list[str] = []
                board_failed_assets: list[str] = []

                ctx = browser.new_context(viewport={"width": 1440, "height": 900})
                page = ctx.new_page()

                def on_pageerror(e: Any, _mid: str = map_id) -> None:
                    msg = f"{_mid}: {e}"
                    board_page_errors.append(str(e))
                    report["page_errors"].append(msg)

                def on_console(msg_obj: Any, _mid: str = map_id) -> None:
                    if msg_obj.type == "error" and "ERR_CERT_AUTHORITY_INVALID" not in msg_obj.text:
                        board_console_errors.append(msg_obj.text)
                        report["console_errors"].append(f"{_mid}: {msg_obj.text}")

                def on_response(resp: Any, _mid: str = map_id) -> None:
                    u = resp.url
                    if "/assets/perimeter/" in u and resp.status == 200:
                        perimeter_hits.append(rel_asset_path(u, "/assets/perimeter/"))
                    if "/assets/tiles/" in u and resp.status == 200:
                        tile_hits.append(rel_asset_path(u, "/assets/tiles/"))
                    if resp.status >= 400 and "127.0.0.1" in u:
                        entry = f"{resp.status} {u}"
                        board_failed_assets.append(entry)
                        report["failed_assets"].append(f"{_mid}: {entry}")

                page.on("pageerror", on_pageerror)
                page.on("console", on_console)
                page.on("response", on_response)

                page.goto(url, wait_until="networkidle", timeout=30000)
                enter_exchange_if_gated(page)

                # Open Match Setup via PLAY SKIRMISH
                page.get_by_role("button", name="PLAY SKIRMISH").first.click()
                page.locator(".modal-card").first.wait_for(state="visible", timeout=10000)

                # Select Tier
                page.locator(".tier-picker-grid button").nth(tier_idx).click()
                time.sleep(0.25)

                # Select exact map card by strong title text
                card = page.locator(".map-thumb-card").filter(
                    has=page.locator("strong", has_text=map_name)
                ).first
                card.scroll_into_view_if_needed()
                card.click()
                time.sleep(0.2)

                page.get_by_role("button", name="Enter Blind Pick").click()
                draft_and_deploy(page)
                ensure_orbit_camera(page)
                wait_for_assets_and_render(perimeter_hits, tile_hits)

                screenshots: dict[str, str] = {}
                prefix = f"{tag}_" if tag else ""

                # Day capture
                set_lighting(page, "Day")
                time.sleep(0.7)
                day_path = OUT_DIR / f"{prefix}{map_id}_day.png"
                page.screenshot(path=str(day_path))
                screenshots["day"] = str(day_path)

                # Night capture (for key contrasting boards or --night-all)
                if capture_night:
                    set_lighting(page, "Night")
                    time.sleep(0.7)
                    night_path = OUT_DIR / f"{prefix}{map_id}_night.png"
                    page.screenshot(path=str(night_path))
                    screenshots["night"] = str(night_path)

                unique_perimeter = sorted(set(perimeter_hits))
                unique_tiles = sorted(set(tile_hits))

                board_result = {
                    "name": map_name,
                    "tier": tier,
                    "cols": m["cols"],
                    "rows": m["rows"],
                    "perimeter_count": len(unique_perimeter),
                    "perimeter_assets": unique_perimeter,
                    "tile_count": len(unique_tiles),
                    "tile_assets": unique_tiles,
                    "screenshots": screenshots,
                    "console_errors": board_console_errors,
                    "page_errors": board_page_errors,
                    "failed_assets": board_failed_assets,
                }
                report["boards"][map_id] = board_result

                if len(unique_perimeter) == 0:
                    failures.append(f"{map_id}: ZERO /assets/perimeter/ HTTP 200 assets loaded!")
                if len(unique_tiles) == 0:
                    failures.append(f"{map_id}: ZERO /assets/tiles/ HTTP 200 assets loaded!")
                if board_console_errors:
                    failures.append(f"{map_id}: console_errors={board_console_errors}")
                if board_page_errors:
                    failures.append(f"{map_id}: page_errors={board_page_errors}")
                if board_failed_assets:
                    failures.append(f"{map_id}: failed_assets={board_failed_assets}")

                ctx.close()

            browser.close()
    finally:
        server.shutdown()

    report_name = f"report_{tag}.json" if tag else "report.json"
    (OUT_DIR / report_name).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))

    if failures:
        print("\nFAILURES:")
        for f in failures:
            print(" -", f)
        return 1

    print(f"\nALL {len(maps)} BOARD CAPTURES & ASSET ASSERTIONS PASSED!")
    return 0


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="v1.13.0 10-Board Visual & Logical Judge Audit")
    parser.add_argument(
        "--maps",
        type=str,
        default="",
        help="Optional comma-separated subset of map_ids to re-capture (default: all 10 boards)",
    )
    parser.add_argument(
        "--night-all",
        action="store_true",
        help="Capture Night mode on all selected boards instead of only key contrasting boards",
    )
    parser.add_argument(
        "--tag",
        type=str,
        default="",
        help="Optional filename prefix tag (e.g. r2) for iterative re-verification captures",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    selected = {s.strip() for s in args.maps.split(",") if s.strip()} if args.maps else None
    return run_audit(selected, args.night_all, args.tag)


if __name__ == "__main__":
    raise SystemExit(main())
