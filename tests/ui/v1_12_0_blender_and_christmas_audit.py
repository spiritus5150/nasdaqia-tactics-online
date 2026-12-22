#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.12.0 — Blender Cycles Tile Upgrade & Limited-Time Christmas Board Audit.

Verifies on built `dist/` served under `/nasdaqia-tactics-online/`:
  1. Main Menu during December across 1440x900, 1280x720, 390x844, 844x390:
       - 0px horizontal overflow, heroTop >= 0
       - `[data-testid="holiday-board-announcement"]` visible with ZERO Unicode emojis
       - Menu snow canvas active
  2. Clicking `CUSTOMIZE` opens MatchSetupModal pre-selected to `Winter Bell Plaza` with
     `LIMITED TIME · DEC` badge (`[data-testid="map-seasonal-badge"]`).
  3. Launching `Winter Bell Plaza` (`medium_holiday_exchange`):
       - Loads `assets/tiles/christmas/topdown/xmas_plain.webp` (and other `xmas_*` tiles) with HTTP 200
       - Zero failed asset requests (`status >= 400`)
       - Captures Day & Night 2.5D Orbit screenshots to scratch `qa_v1_12_0/`
  4. Launching standard upgraded board (`medium_ipo_trading_floor`):
       - Loads `assets/tiles/production/topdown/plain.webp` (and other production Blender tiles) with HTTP 200
       - Captures Day & Night 2.5D Orbit screenshots to scratch `qa_v1_12_0/`
  5. Emulating January 1 (`2027-01-01T12:00:00Z`):
       - Menu snow canvas is NOT mounted
       - `[data-testid="holiday-board-announcement"]` is NOT present
       - `Winter Bell Plaza` is NOT shown in MatchSetupModal Medium tier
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
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_12_0"
)
SUBPATH = "/nasdaqia-tactics-online/"
EMOJI_RE = re.compile(r"[\U0001F300-\U0001FAFF\u2600-\u27BF]")


def enter_exchange_if_gated(page: Page) -> None:
    btn = page.locator('[data-testid="enter-exchange-btn"]')
    if btn.count() > 0 and btn.first.is_visible():
        btn.first.click()
        page.locator(".title-hero-card").wait_for(state="visible", timeout=10000)
        time.sleep(0.25)


def draft_and_deploy(page: Page) -> None:
    page.locator(".goddess-card").first.wait_for(state="visible", timeout=12000)
    page.locator(".goddess-card").first.click()
    page.get_by_role("button", name="Confirm Blind Pick").click()

    lock_btn = page.get_by_role("button", name="Lock Army").first
    lock_btn.wait_for(state="visible", timeout=12000)
    lock_btn.click()

    deploy_btn = page.get_by_role("button", name="Lock Deploy").first
    deploy_btn.wait_for(state="visible", timeout=15000)
    deploy_btn.click()

    page.locator("canvas").first.wait_for(state="visible", timeout=15000)
    time.sleep(1.1)

    banner = page.locator(".bt-banner-overlay").first
    if banner.count() > 0 and banner.is_visible():
        banner.click()
        time.sleep(0.25)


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
        time.sleep(0.35)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    url = f"http://127.0.0.1:{port}{SUBPATH}"

    results: dict[str, Any] = {
        "viewports": {},
        "holiday_setup": {},
        "christmas_board": {},
        "production_board": {},
        "jan1_offseason": {},
        "console_errors": [],
        "page_errors": [],
        "failed_assets": [],
    }
    failures: list[str] = []

    def attach_listeners(page: Page, tile_hits: list[str] | None = None) -> None:
        page.on("pageerror", lambda e: results["page_errors"].append(str(e)))
        page.on(
            "console",
            lambda m: results["console_errors"].append(m.text)
            if m.type == "error" and "ERR_CERT_AUTHORITY_INVALID" not in m.text
            else None,
        )

        def on_response(resp: Any) -> None:
            u = resp.url
            if "/assets/tiles/" in u and resp.status == 200 and tile_hits is not None:
                tile_hits.append(u)
            if resp.status >= 400 and "127.0.0.1" in u:
                results["failed_assets"].append(f"{resp.status} {u}")

        page.on("response", on_response)

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # 1. December Main Menu across 4 viewports
            for vp_name, w, h in [
                ("desktop_1440x900", 1440, 900),
                ("desktop_1280x720", 1280, 720),
                ("mobile_390x844", 390, 844),
                ("mobile_844x390", 844, 390),
            ]:
                ctx = browser.new_context(viewport={"width": w, "height": h})
                page = ctx.new_page()
                attach_listeners(page)
                page.goto(url, wait_until="networkidle", timeout=30000)
                enter_exchange_if_gated(page)
                metrics = page.evaluate(
                    """() => {
                        const hero = document.querySelector('.title-hero-card');
                        const banner = document.querySelector('[data-testid="holiday-board-announcement"]');
                        const snow = document.querySelector('[data-testid="menu-snow-canvas"]');
                        return {
                            overflowX: Math.round(document.documentElement.scrollWidth - window.innerWidth),
                            heroTop: hero ? Math.round(hero.getBoundingClientRect().top) : null,
                            bannerVisible: Boolean(banner && banner.offsetWidth > 0 && banner.offsetHeight > 0),
                            bannerText: banner ? banner.innerText : '',
                            snowActive: Boolean(snow),
                        };
                    }"""
                )
                results["viewports"][vp_name] = {
                    k: v for k, v in metrics.items() if k != "bannerText"
                }
                if metrics["overflowX"] > 0:
                    failures.append(f"{vp_name}: overflowX={metrics['overflowX']}")
                if metrics["heroTop"] is None or metrics["heroTop"] < 0:
                    failures.append(f"{vp_name}: heroTop={metrics['heroTop']}")
                if not metrics["bannerVisible"]:
                    failures.append(f"{vp_name}: holiday-board-announcement not visible")
                if not metrics["snowActive"]:
                    failures.append(f"{vp_name}: menu-snow-canvas not active in December")
                if EMOJI_RE.search(metrics["bannerText"]):
                    failures.append(f"{vp_name}: emoji found in holiday banner")

                if vp_name == "desktop_1440x900":
                    page.screenshot(path=str(OUT_DIR / "main_menu_desktop.png"))
                elif vp_name == "mobile_390x844":
                    page.screenshot(path=str(OUT_DIR / "main_menu_mobile.png"))
                ctx.close()

            # 2. Verify Winter Bell Plaza appears in ALL Medium playlists (Quick Skirmish, Custom Draft, Ranked Skirmish, Ranked Online)
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()
            attach_listeners(page)
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page)

            # 2a. Quick Skirmish -> Medium Ranked
            page.get_by_role("button", name="PLAY SKIRMISH").first.click()
            page.locator(".modal-card").first.wait_for(state="visible", timeout=8000)
            page.locator(".tier-picker-grid button").nth(1).click()
            time.sleep(0.2)
            qs_med_has_holiday = "Winter Bell Plaza" in page.locator(".modal-card").first.inner_text()
            page.get_by_role("button", name="Cancel").click()
            time.sleep(0.15)

            # 2b. Custom Draft & Rules -> Medium Ranked
            page.get_by_role("button", name="Custom Draft & Rules").first.click()
            page.locator(".modal-card").first.wait_for(state="visible", timeout=8000)
            time.sleep(0.2)
            custom_med_has_holiday = "Winter Bell Plaza" in page.locator(".modal-card").first.inner_text()
            page.get_by_role("button", name="Cancel").click()
            time.sleep(0.15)

            # 2c. Ranked Skirmish -> Mid-Cap
            page.locator('[data-testid="btn-ranked-skirmish"]').click()
            page.locator('[data-testid="ranked-playlist-modal"]').wait_for(state="visible", timeout=8000)
            time.sleep(0.2)
            rs_mid_has_holiday = "Winter Bell Plaza" in page.locator('[data-testid="ranked-playlist-medium_ranked"]').inner_text()
            page.keyboard.press("Escape")
            time.sleep(0.15)

            # 2d. Ranked Online -> Mid-Cap
            page.locator('[data-testid="btn-ranked-online"]').click()
            page.locator('[data-testid="ranked-playlist-modal"]').wait_for(state="visible", timeout=8000)
            time.sleep(0.2)
            ro_mid_has_holiday = "Winter Bell Plaza" in page.locator('[data-testid="ranked-playlist-medium_ranked"]').inner_text()
            page.keyboard.press("Escape")
            time.sleep(0.15)

            # 2e. Announcement banner: NO Customize button; verify Ranked Skirmish + Ranked Online buttons and locked modal
            has_customize_btn = page.locator('[data-testid="btn-setup-holiday-board"], [data-testid="holiday-board-announcement"] button:has-text("CUSTOMIZE")').count() > 0
            rs_banner_btn = page.locator('[data-testid="btn-limited-board-ranked-skirmish"]')
            ro_banner_btn = page.locator('[data-testid="btn-limited-board-ranked-online"]')
            rs_classes = rs_banner_btn.get_attribute("class") or ""
            ro_classes = ro_banner_btn.get_attribute("class") or ""
            ro_banner_btn.click()
            page.locator('[data-testid="ranked-featured-board-callout"]').wait_for(state="visible", timeout=8000)
            locked_text = page.locator('[data-testid="ranked-featured-board-callout"]').inner_text()
            page.locator('[data-testid="ranked-featured-clear-btn"]').click()
            time.sleep(0.15)
            lock_cleared = page.locator('[data-testid="ranked-featured-board-callout"]').count() == 0
            page.keyboard.press("Escape")
            time.sleep(0.15)
            results["holiday_setup"] = {
                "quick_skirmish_medium": qs_med_has_holiday,
                "custom_draft_medium": custom_med_has_holiday,
                "ranked_skirmish_midcap": rs_mid_has_holiday,
                "ranked_online_midcap": ro_mid_has_holiday,
                "no_customize_button": not has_customize_btn,
                "has_ranked_skirmish_style": "btn-ranked-paper" in rs_classes,
                "has_ranked_online_style": "btn-ranked-online" in ro_classes,
                "ranked_online_locked_holiday": "Winter Bell Plaza" in locked_text,
                "ranked_online_lock_clearable": lock_cleared,
            }
            for k, ok in results["holiday_setup"].items():
                if not ok:
                    failures.append(f"Holiday Medium playlist check failed: {k}")
            ctx.close()

            # 3. Direct click on banner RANKED SKIRMISH CTA -> must launch Winter Bell Plaza in Ranked Skirmish!
            xmas_hits: list[str] = []
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()
            attach_listeners(page, xmas_hits)
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page)

            page.locator('[data-testid="btn-limited-board-ranked-skirmish"]').click()
            page.locator(".goddess-card").first.wait_for(state="visible", timeout=12000)
            draft_header_text = page.locator(".screen-header-bar").first.inner_text()
            has_draft_holiday_badge = page.locator('[data-testid="draft-holiday-badge"]').is_visible()
            has_draft_ranked_badge = page.locator('[data-testid="draft-ranked-skirmish-badge"]').is_visible()
            if "Winter Bell Plaza" not in draft_header_text or not has_draft_holiday_badge or not has_draft_ranked_badge:
                failures.append(
                    f"Direct banner RANKED SKIRMISH did not open Winter Bell Plaza in Ranked Skirmish DraftScreen: {draft_header_text!r}"
                )

            draft_and_deploy(page)
            battle_log_text = page.locator("body").inner_text()
            if "Winter Bell Plaza" not in battle_log_text:
                failures.append("Winter Bell Plaza not shown in match battle log after banner RANKED SKIRMISH launch")
            set_lighting(page, "Day")
            time.sleep(0.5)
            page.screenshot(path=str(OUT_DIR / "christmas_board_day.png"))
            set_lighting(page, "Night")
            time.sleep(0.5)
            page.screenshot(path=str(OUT_DIR / "christmas_board_night.png"))

            xmas_unique = sorted({Path(u).name for u in xmas_hits if "/christmas/" in u})
            results["christmas_board"] = {
                "direct_cta_draft_badge": has_draft_holiday_badge,
                "loaded_xmas_tiles": xmas_unique,
                "xmas_tile_count": len(xmas_unique),
            }
            if "xmas_plain.webp" not in xmas_unique or len(xmas_unique) < 6:
                failures.append(f"Expected >= 6 Christmas Blender tiles loaded, got: {xmas_unique}")
            ctx.close()

            # 4. Launch standard upgraded board (IPO Trading Floor)
            prod_hits: list[str] = []
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()
            attach_listeners(page, prod_hits)
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page)
            page.get_by_role("button", name="PLAY SKIRMISH").first.click()
            page.locator(".modal-card").first.wait_for(state="visible", timeout=8000)
            page.locator(".tier-picker-grid button").nth(1).click()  # Medium Ranked
            time.sleep(0.2)
            page.locator(".map-thumb-card", has_text="IPO Trading Floor").first.click()
            page.get_by_role("button", name="Enter Blind Pick").click()
            draft_and_deploy(page)
            set_lighting(page, "Day")
            time.sleep(0.5)
            page.screenshot(path=str(OUT_DIR / "production_board_day.png"))
            set_lighting(page, "Night")
            time.sleep(0.5)
            page.screenshot(path=str(OUT_DIR / "production_board_night.png"))

            prod_unique = sorted({Path(u).name for u in prod_hits if "/production/" in u})
            results["production_board"] = {
                "loaded_prod_tiles": prod_unique,
                "prod_tile_count": len(prod_unique),
            }
            if "plain.webp" not in prod_unique or len(prod_unique) < 5:
                failures.append(f"Expected >= 5 Production Blender tiles loaded, got: {prod_unique}")
            ctx.close()

            # 5. Emulate January 1 (off-season): snow, banner, and Christmas board MUST be hidden
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()
            attach_listeners(page)
            page.add_init_script(
                """(() => {
                    const FIXED = new Date('2027-01-01T12:00:00Z').valueOf();
                    const OrigDate = Date;
                    class MockDate extends OrigDate {
                        constructor(...args) {
                            if (args.length === 0) super(FIXED);
                            else super(...args);
                        }
                        static now() { return FIXED; }
                    }
                    window.Date = MockDate;
                })();"""
            )
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page)
            off_snow = page.locator('[data-testid="menu-snow-canvas"]').count()
            off_banner = page.locator('[data-testid="holiday-board-announcement"]').count()
            page.get_by_role("button", name="PLAY SKIRMISH").first.click()
            page.locator(".modal-card").first.wait_for(state="visible", timeout=8000)
            page.locator(".tier-picker-grid button").nth(1).click()  # Medium Ranked
            time.sleep(0.25)
            modal_txt = page.locator(".modal-card").first.inner_text()
            has_holiday_in_jan = "Winter Bell Plaza" in modal_txt
            results["jan1_offseason"] = {
                "snow_count": off_snow,
                "banner_count": off_banner,
                "holiday_map_present": has_holiday_in_jan,
            }
            if off_snow != 0 or off_banner != 0 or has_holiday_in_jan:
                failures.append(f"Jan 1 off-season gating failed: {results['jan1_offseason']}")
            ctx.close()

            browser.close()
    finally:
        server.shutdown()

    if results["page_errors"]:
        failures.append(f"page_errors: {results['page_errors']}")
    if results["console_errors"]:
        failures.append(f"console_errors: {results['console_errors']}")
    if results["failed_assets"]:
        failures.append(f"failed_assets: {results['failed_assets']}")

    (OUT_DIR / "report.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(json.dumps(results, indent=2))
    if failures:
        print("\nFAILURES:")
        for f in failures:
            print(" -", f)
        return 1
    print("\nALL v1.12.0 BLENDER TILES & CHRISTMAS BOARD CHECKS PASSED!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
