#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.18.0 — All 9 Maps Master v3.0 Playwright Visual & Asset Audit.

Captures all 9 canonical core maps (3 Small + 3 Medium + 3 Large) sequentially from built `dist/`
in BOTH Tilted 2.5D Orbit (`2:Orbit`) and straight Top-Down (`1:Top`) views (18 screenshots total).
Asserts:
  - v1.18.0 displayed cleanly on EnterExchangeScreen
  - 0 console errors, 0 page errors, 0 local HTTP 404/5xx errors
  - 0 Unicode emojis in visible DOM text
  - `assets/tiles/master_v3/` WebPs load cleanly with HTTP 200 (and `cc_hg_brick_hall_intact.webp`
    loads in both `iso_25d/` and `topdown/` on `medium_cloud_campus`)
"""

from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from responsive_audit import DEFAULT_DIST_DIR, start_server  # noqa: E402

OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/all-9-maps-v3.0/renders"
)
SUBPATH = "/nasdaqia-tactics-online/"
EMOJI_RE = re.compile(r"[\U0001F300-\U0001FAFF\u2600-\u27BF]")

MAPS = [
    (0, "small_garage_startup", "Garage Startup"),
    (0, "small_data_center_bridges", "Data Center Bridges"),
    (0, "small_silicon_strip", "Silicon Strip"),
    (1, "medium_antitrust_canyon", "Antitrust Canyon"),
    (1, "medium_cloud_campus", "Cloud Campus"),
    (1, "medium_ipo_trading_floor", "IPO Trading Floor"),
    (2, "large_fab_foundry", "Fab Foundry"),
    (2, "large_metaverse_plaza", "The Metaverse Plaza"),
    (2, "large_wall_street_corridor", "Wall Street Corridor"),
]


def enter_exchange_if_gated(page: Page) -> None:
    btn = page.locator('[data-testid="enter-exchange-btn"]')
    title_card = page.locator(".title-hero-card")
    try:
        btn.first.wait_for(state="visible", timeout=6000)
    except Exception:
        pass
    if btn.count() > 0 and btn.first.is_visible():
        subtag = page.locator(".enter-exchange-subtag").inner_text()
        assert "v1.19.0" in subtag.lower(), f"Expected v1.19.0 on EnterExchangeScreen, got {subtag!r}"
        btn.first.click()
    title_card.wait_for(state="visible", timeout=12000)
    time.sleep(0.35)


def check_no_emojis(page: Page, label: str, failures: list[str]) -> None:
    text = page.evaluate("() => document.body.innerText || ''")
    m = EMOJI_RE.search(text)
    if m:
        failures.append(f"{label}: Unicode emoji found ({m.group(0)!r})")


def set_lighting_day(page: Page) -> None:
    page.get_by_role("button", name="Settings").first.click()
    time.sleep(0.25)
    btn = page.get_by_role("button", name="Day", exact=True).first
    if btn.count() > 0 and btn.is_visible():
        btn.click()
        time.sleep(0.45)
    close_btn = page.locator(".drawer-close-btn").first
    if close_btn.count() > 0 and close_btn.is_visible():
        close_btn.click()
        time.sleep(0.35)


def launch_map(page: Page, tier_idx: int, map_name: str, lighting: str = "Day") -> None:
    play_btn = page.get_by_role("button", name="PLAY SKIRMISH").first
    play_btn.wait_for(state="visible", timeout=10000)
    play_btn.click()
    page.locator(".modal-card").first.wait_for(state="visible", timeout=8000)
    page.locator(".tier-picker-grid button").nth(tier_idx).click()
    time.sleep(0.35)

    # Pick lighting Day/Night inside MatchSetupModal if present
    l_btn = page.get_by_role("button", name=lighting, exact=True)
    if l_btn.count() > 0 and l_btn.first.is_visible():
        l_btn.first.click()
        time.sleep(0.15)

    card = page.locator(f'.map-thumb-card:has-text("{map_name}")').first
    card.scroll_into_view_if_needed()
    card.click()
    time.sleep(0.2)

    start_btn = page.get_by_role("button", name="Enter Blind Pick").first
    start_btn.scroll_into_view_if_needed()
    start_btn.click()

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
    time.sleep(1.5)

    banner = page.locator(".bt-banner-overlay").first
    if banner.count() > 0 and banner.is_visible():
        banner.click()
        time.sleep(0.25)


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
            browser = p.chromium.launch(headless=True)
            for tier_idx, map_id, map_name in MAPS:
                print(f"[AUDIT] {map_id} ({map_name})...", flush=True)
                mv3_iso_hits: set[str] = set()
                mv3_top_hits: set[str] = set()
                map_failed: list[str] = []

                ctx = browser.new_context(viewport={"width": 1440, "height": 900})
                page = ctx.new_page()
                page.on("pageerror", lambda e, mid=map_id: report["page_errors"].append(f"{mid}: {e}"))
                page.on(
                    "console",
                    lambda m, mid=map_id: report["console_errors"].append(f"{mid}: {m.text}")
                    if m.type == "error" and "ERR_CERT_AUTHORITY_INVALID" not in m.text
                    else None,
                )

                def on_resp(resp: Any, iso_s=mv3_iso_hits, top_s=mv3_top_hits, mf=map_failed) -> None:
                    u = resp.url
                    if "/assets/tiles/master_v3/iso_25d/" in u and resp.status == 200:
                        iso_s.add(u.split("/")[-1])
                    elif "/assets/tiles/master_v3/topdown/" in u and resp.status == 200:
                        top_s.add(u.split("/")[-1])
                    if resp.status >= 400 and "127.0.0.1" in u:
                        mf.append(f"{resp.status} {u}")
                        report["failed_assets"].append(f"{map_id}: {resp.status} {u}")

                page.on("response", on_resp)
                page.goto(url, wait_until="networkidle", timeout=30000)
                enter_exchange_if_gated(page)
                check_no_emojis(page, f"{map_id} menu", failures)

                lighting = "Night" if map_id in ("large_metaverse_plaza", "small_data_center_bridges") else "Day"
                launch_map(page, tier_idx, map_name, lighting)
                time.sleep(0.8)

                # Capture Tilted 2.5D Orbit
                shot_25d = OUT_DIR / f"{map_id}_25d.png"
                page.screenshot(path=str(shot_25d))
                check_no_emojis(page, f"{map_id} 2.5D", failures)

                # Switch to straight Top-Down
                top_btn = page.locator('button:has-text("1:Top")').first
                top_btn.wait_for(state="visible", timeout=5000)
                top_btn.click()
                time.sleep(1.3)
                shot_top = OUT_DIR / f"{map_id}_topdown.png"
                page.screenshot(path=str(shot_top))

                # Sanity assertions
                if len(mv3_top_hits) == 0:
                    failures.append(f"{map_id}: 0 master_v3 topdown assets loaded")
                if len(mv3_iso_hits) == 0:
                    failures.append(f"{map_id}: 0 master_v3 iso_25d assets loaded")
                if map_id == "medium_cloud_campus":
                    if "cc_hg_brick_hall_intact.webp" not in mv3_iso_hits:
                        failures.append("medium_cloud_campus: missing iso_25d/cc_hg_brick_hall_intact.webp")
                    if "cc_hg_brick_hall_intact.webp" not in mv3_top_hits:
                        failures.append("medium_cloud_campus: missing topdown/cc_hg_brick_hall_intact.webp")
                if map_failed:
                    failures.append(f"{map_id}: failed assets {map_failed}")

                report["maps"][map_id] = {
                    "lighting": lighting,
                    "iso_assets": sorted(mv3_iso_hits),
                    "top_assets": sorted(mv3_top_hits),
                    "failed": map_failed,
                    "shot_25d": str(shot_25d),
                    "shot_top": str(shot_top),
                }
                ctx.close()

            browser.close()
    finally:
        server.shutdown()

    if report["console_errors"]:
        failures.append(f"Console errors: {report['console_errors'][:5]}")
    if report["page_errors"]:
        failures.append(f"Page errors: {report['page_errors'][:5]}")

    summary_path = OUT_DIR / "audit_report.json"
    summary_path.write_text(json.dumps(report, indent=2))
    print(f"\nReport saved to {summary_path}")
    if failures:
        print("FAILURES:")
        for f in failures:
            print("  -", f)
        return 1
    print("ALL 9 MASTER v3.0 MAPS PASSED VISUAL & ASSET AUDIT!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
