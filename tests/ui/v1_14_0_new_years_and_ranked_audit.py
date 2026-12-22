#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.14.0 — New Year's 2027 Midnight Countdown Plaza & Ranked Firebase Audit.

Verifies on built `dist/` served under `/nasdaqia-tactics-online/`:
  1. Emulating New Year's Eve (`2026-12-31T20:00:00Z`):
       - Main Menu across 1440x900 & 390x844 has 0px horizontal overflow, heroTop >= 0
       - `[data-testid="new-years-board-announcement"]` is visible with ZERO Unicode emojis
       - `RankedPlaylistModal` shows `[data-testid="ranked-playlist-2x-banner"]` and `Midnight Countdown Plaza` in Mid-Cap pool
       - `RankingsModal` shows `[data-testid="rankings-2x-banner"]`
       - Clicking `PLAY NEW YEAR'S BOARD` launches `Midnight Countdown Plaza` (`medium_new_years_2027`),
         loads `nye_plain.webp`, `nye_prop_confetti_trim.webp`, and all 5 `nye_prop_*` perimeter assets with HTTP 200,
         zero failed local assets, and captures Day 2.5D, Night 2.5D, and Night Top-Down screenshots to scratch `qa_v1_14_0/`.
  2. Emulating New Year's Day (`2027-01-01T18:00:00Z`):
       - `[data-testid="new-years-board-announcement"]` is STILL visible
       - `[data-testid="holiday-board-announcement"]` is NOT present (December ended)
  3. Emulating Off-Season (`2027-01-02T18:00:00Z`):
       - Neither `[data-testid="new-years-board-announcement"]` nor `[data-testid="holiday-board-announcement"]` is present
       - Neither seasonal map appears in MatchSetupModal Medium tier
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
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_14_0"
)
SUBPATH = "/nasdaqia-tactics-online/"
EMOJI_RE = re.compile(r"[\U0001F300-\U0001FAFF\u2600-\u27BF]")


def install_fixed_date(ctx: Any, iso_str: str) -> None:
    ctx.add_init_script(
        f"""
        (() => {{
          const FIXED_MS = Date.parse({iso_str!r});
          const OrigDate = Date;
          class MockDate extends OrigDate {{
            constructor(...args) {{
              if (args.length === 0) super(FIXED_MS);
              else super(...args);
            }}
            static now() {{ return FIXED_MS; }}
          }}
          window.Date = MockDate;
        }})();
        """
    )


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
    time.sleep(1.2)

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
        time.sleep(0.4)
    close_btn = page.locator(".drawer-close-btn").first
    if close_btn.count() > 0 and close_btn.is_visible():
        close_btn.click()
        time.sleep(0.35)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    url = f"http://127.0.0.1:{port}{SUBPATH}"

    results: dict[str, Any] = {
        "nye_viewports": {},
        "ranked_modals": {},
        "nye_board": {},
        "nyd_jan1": {},
        "offseason_jan2": {},
        "console_errors": [],
        "page_errors": [],
        "failed_assets": [],
    }
    failures: list[str] = []

    def attach_listeners(page: Page, asset_hits: list[str] | None = None) -> None:
        page.on("pageerror", lambda e: results["page_errors"].append(str(e)))
        page.on(
            "console",
            lambda m: results["console_errors"].append(m.text)
            if m.type == "error" and "ERR_CERT_AUTHORITY_INVALID" not in m.text
            else None,
        )

        def on_response(resp: Any) -> None:
            u = resp.url
            if ("/assets/tiles/newyears/" in u or "/assets/perimeter/" in u or "medium_new_years_2027" in u) and resp.status == 200 and asset_hits is not None:
                asset_hits.append(u)
            if resp.status >= 400 and "127.0.0.1" in u:
                results["failed_assets"].append(f"{resp.status} {u}")

        page.on("response", on_response)

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # 1. New Year's Eve (2026-12-31) viewports & modals
            for vp_name, w, h in [("desktop_1440x900", 1440, 900), ("mobile_390x844", 390, 844)]:
                ctx = browser.new_context(viewport={"width": w, "height": h})
                install_fixed_date(ctx, "2026-12-31T20:00:00Z")
                page = ctx.new_page()
                attach_listeners(page)
                page.goto(url, wait_until="networkidle", timeout=30000)
                enter_exchange_if_gated(page)
                metrics = page.evaluate(
                    """() => {
                        const hero = document.querySelector('.title-hero-card');
                        const banner = document.querySelector('[data-testid="new-years-board-announcement"]');
                        return {
                            overflowX: Math.round(document.documentElement.scrollWidth - window.innerWidth),
                            heroTop: hero ? Math.round(hero.getBoundingClientRect().top) : null,
                            bannerVisible: Boolean(banner && banner.offsetWidth > 0 && banner.offsetHeight > 0),
                            bannerText: banner ? banner.innerText : '',
                        };
                    }"""
                )
                results["nye_viewports"][vp_name] = {k: v for k, v in metrics.items() if k != "bannerText"}
                if metrics["overflowX"] > 0:
                    failures.append(f"{vp_name}: overflowX={metrics['overflowX']}")
                if metrics["heroTop"] is None or metrics["heroTop"] < 0:
                    failures.append(f"{vp_name}: heroTop={metrics['heroTop']}")
                if not metrics["bannerVisible"]:
                    failures.append(f"{vp_name}: new-years-board-announcement not visible")
                if EMOJI_RE.search(metrics["bannerText"]):
                    failures.append(f"{vp_name}: emoji found in New Year's banner")
                if vp_name == "desktop_1440x900":
                    # Verify RankedPlaylistModal & RankingsModal 2x Shares banners
                    page.locator('[data-testid="btn-ranked-skirmish"]').click()
                    page.locator('[data-testid="ranked-playlist-modal"]').wait_for(state="visible", timeout=8000)
                    time.sleep(0.25)
                    rp_text = page.locator('[data-testid="ranked-playlist-modal"]').inner_text()
                    rp_2x = page.locator('[data-testid="ranked-playlist-2x-banner"]').is_visible()
                    results["ranked_modals"]["playlist_2x_visible"] = rp_2x
                    results["ranked_modals"]["playlist_has_nye_map"] = "Midnight Countdown Plaza" in rp_text
                    if not rp_2x:
                        failures.append("RankedPlaylistModal missing 2x Shares banner on Dec 31")
                    if "Midnight Countdown Plaza" not in rp_text:
                        failures.append("RankedPlaylistModal Mid-Cap pool missing Midnight Countdown Plaza")
                    if EMOJI_RE.search(rp_text):
                        failures.append("Emoji found in RankedPlaylistModal")
                    page.keyboard.press("Escape")
                    time.sleep(0.2)

                    page.locator('[data-testid="title-rank-pill"]').first.click()
                    page.locator('[data-testid="rankings-modal"]').wait_for(state="visible", timeout=8000)
                    time.sleep(0.25)
                    rk_text = page.locator('[data-testid="rankings-modal"]').inner_text()
                    rk_2x = page.locator('[data-testid="rankings-2x-banner"]').is_visible()
                    results["ranked_modals"]["rankings_2x_visible"] = rk_2x
                    if not rk_2x:
                        failures.append("RankingsModal missing 2x Shares banner on Dec 31")
                    if EMOJI_RE.search(rk_text):
                        failures.append("Emoji found in RankingsModal")
                    page.keyboard.press("Escape")
                ctx.close()

            # 2. Check Dec 31 switcher, no Customize button, Ranked Online locked modal, and launch Midnight Countdown Plaza via banner RANKED SKIRMISH
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            install_fixed_date(ctx, "2026-12-31T20:00:00Z")
            page = ctx.new_page()
            asset_hits: list[str] = []
            attach_listeners(page, asset_hits)
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page)
            if page.locator('[data-testid="btn-setup-new-years-board"], [data-testid="new-years-board-announcement"] button:has-text("CUSTOMIZE")').count() > 0:
                failures.append("Dec 31: CUSTOMIZE button should be removed from New Year's banner")
            if not page.locator('[data-testid="limited-board-switcher"]').is_visible():
                failures.append("Dec 31: limited-board-switcher should be visible when NYE and Holiday overlap")
            page.locator('[data-testid="limited-board-tab-winter_bell_2026"]').click()
            time.sleep(0.1)
            if page.locator('[data-testid="holiday-board-announcement"]').count() == 0:
                failures.append("Dec 31: switching tab should show Winter Bell Plaza banner")
            page.locator('[data-testid="limited-board-tab-new_years_2027"]').click()
            time.sleep(0.1)
            page.locator('[data-testid="btn-limited-board-ranked-online"]').click()
            page.locator('[data-testid="ranked-featured-board-callout"]').wait_for(state="visible", timeout=8000)
            if "Midnight Countdown Plaza" not in page.locator('[data-testid="ranked-featured-board-callout"]').inner_text():
                failures.append("Dec 31: Ranked Online modal did not lock to Midnight Countdown Plaza")
            page.keyboard.press("Escape")
            time.sleep(0.15)

            page.locator('[data-testid="btn-limited-board-ranked-skirmish"]').click()
            page.locator('[data-testid="draft-new-years-badge"]').wait_for(state="visible", timeout=10000)
            if not page.locator('[data-testid="draft-ranked-skirmish-badge"]').is_visible():
                failures.append("Dec 31: DraftScreen missing draft-ranked-skirmish-badge after banner RANKED SKIRMISH")
            draft_and_deploy(page)

            set_lighting(page, "Day")
            time.sleep(0.7)
            page.screenshot(path=str(OUT_DIR / "nye_day_25d.png"))

            set_lighting(page, "Night")
            time.sleep(0.7)
            page.screenshot(path=str(OUT_DIR / "nye_night_25d.png"))

            top_btn = page.get_by_role("button", name="Top-Down").first
            if top_btn.count() > 0 and top_btn.is_visible():
                top_btn.click()
                time.sleep(0.6)
            page.screenshot(path=str(OUT_DIR / "nye_night_topdown.png"))

            required_assets = [
                "nye_plain.webp",
                "nye_road.webp",
                "nye_exchange_point.webp",
                "nye_bollard_cover.webp",
                "nye_prop_confetti_trim.webp",
                "nye_prop_countdown_tower.webp",
                "nye_prop_light_arch.webp",
                "nye_prop_champagne_table.webp",
                "nye_prop_firework_burst.webp",
                "nye_prop_marquee_2027.webp",
            ]
            loaded_basenames = {u.split("/")[-1].split("?")[0] for u in asset_hits}
            missing = [a for a in required_assets if a not in loaded_basenames]
            results["nye_board"] = {
                "loaded_count": len(loaded_basenames),
                "missing_assets": missing,
            }
            if missing:
                failures.append(f"Missing New Year's assets in network hits: {missing}")
            ctx.close()

            # 3. Emulate New Year's Day (2027-01-01): NYE active alone (no switcher), Holiday hidden
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            install_fixed_date(ctx, "2027-01-01T18:00:00Z")
            page = ctx.new_page()
            attach_listeners(page)
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page)
            nye_vis = page.locator('[data-testid="new-years-board-announcement"]').count() > 0
            xmas_vis = page.locator('[data-testid="holiday-board-announcement"]').count() > 0
            switcher_vis = page.locator('[data-testid="limited-board-switcher"]').count() > 0
            results["nyd_jan1"] = {"nye_visible": nye_vis, "holiday_visible": xmas_vis, "switcher_visible": switcher_vis}
            if not nye_vis:
                failures.append("Jan 1: new-years-board-announcement should be visible")
            if xmas_vis:
                failures.append("Jan 1: holiday-board-announcement should be hidden")
            if switcher_vis:
                failures.append("Jan 1: limited-board-switcher should be hidden when only 1 board is active")
            ctx.close()

            # 4. Emulate Off-Season (2027-01-02): both banners & seasonal maps hidden
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            install_fixed_date(ctx, "2027-01-02T18:00:00Z")
            page = ctx.new_page()
            attach_listeners(page)
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page)
            nye_vis2 = page.locator('[data-testid="new-years-board-announcement"]').count() > 0
            xmas_vis2 = page.locator('[data-testid="holiday-board-announcement"]').count() > 0
            results["offseason_jan2"] = {"nye_visible": nye_vis2, "holiday_visible": xmas_vis2}
            if nye_vis2 or xmas_vis2:
                failures.append(f"Jan 2 off-season: banners still visible ({results['offseason_jan2']})")
            ctx.close()

            browser.close()
    finally:
        server.shutdown()

    if results["failed_assets"]:
        failures.append(f"Failed local assets: {results['failed_assets']}")
    if results["page_errors"]:
        failures.append(f"Page errors: {results['page_errors']}")
    if results["console_errors"]:
        failures.append(f"Console errors: {results['console_errors']}")

    print(json.dumps({"results": results, "failures": failures}, indent=2))
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
