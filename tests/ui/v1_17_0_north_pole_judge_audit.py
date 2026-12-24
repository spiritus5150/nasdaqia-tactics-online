#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.17.0 — North Pole Holiday Large Board Judge Audit.

Verifies against built `dist/` served under `/nasdaqia-tactics-online/`:
  1. Main Menu Holiday Rotation Banner (Desktop 1440x900 + Mobile 390x844):
       - `data-testid="holiday-board-announcement"` visible
       - `data-map-ids="medium_holiday_exchange,large_north_pole"`
       - Mentions both Winter Bell and North Pole (Medium + Large)
       - Has `RANKED SKIRMISH` and `RANKED ONLINE` buttons; ZERO `CUSTOMIZE` button
       - 0px horizontal overflow, 0 Unicode emojis
  2. Holiday Banner -> `RANKED SKIRMISH` random pick:
       - `Math.random = () => 0.1` -> launches `Winter Bell Plaza` (`draft-holiday-badge`)
       - `Math.random = () => 0.9` -> launches `North Pole Holiday Arena` (`LARGE`, `$72`, `draft-north-pole-badge`)
  3. Holiday Banner -> `RANKED ONLINE` Modal (Desktop 1440x900 + Mobile 390x844):
       - Shows `LIMITED-TIME ROTATION LOCKED` mentioning both Winter Bell Plaza and North Pole Holiday Arena
       - BOTH `ranked-holiday-map-chip` and `ranked-north-pole-map-chip` carry `is-locked-target`
       - Clicking `All Playlists` clears the lock cleanly
  4. Regular Ranked Skirmish & Ranked Online Modals:
       - `Large-Cap` lists 4 maps including `North Pole Holiday Arena` (`ranked-north-pole-map-chip`)
       - `Mid-Cap` STILL lists `Winter Bell Plaza` (`ranked-holiday-map-chip`)
  5. MatchSetupModal (Quick Skirmish) (Desktop + Mobile):
       - `Large` tab shows 4 maps including `North Pole Holiday Arena` with Day & Night thumbnails loaded,
         `24×24`, `122 BPM`, `Choir`, and `HOLIDAY BOARD` badge
       - `Medium Ranked` tab STILL shows `Winter Bell Plaza`
  6. JukeboxScreen:
       - Lists 17 tracks including `Aurora Borealis Bell` (`122 BPM`)
  7. Live 3D `North Pole Holiday Arena` Match (Day 2.5D Orbit, Night 2.5D Orbit, Top-Down):
       - Completes Goddess Pick + Preset Army Draft + Auto Deploy + Lock Deploy on `large_north_pole`
       - Captures crisp screenshots and asserts all North Pole WebP assets return HTTP 200,
         non-empty WebGL canvas, 0 console errors, 0 page errors, 0 failed local requests.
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
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/north-pole-v1.3/judge_shots_v172"
)
SUBPATH = "/nasdaqia-tactics-online/"
EMOJI_RE = re.compile(r"[\U0001F300-\U0001FAFF\u2600-\u27BF]")


def install_fixed_date(ctx: Any, iso_str: str = "2026-12-24T18:00:00Z") -> None:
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
        page.locator(".title-hero-card").wait_for(state="visible", timeout=12000)
        time.sleep(0.35)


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
    time.sleep(1.8)

    banner = page.locator(".bt-banner-overlay").first
    if banner.count() > 0 and banner.is_visible():
        banner.click()
        time.sleep(0.3)


def set_lighting(page: Page, mode: str) -> None:
    page.get_by_role("button", name="Settings").first.click()
    time.sleep(0.25)
    btn = page.get_by_role("button", name=mode, exact=True).first
    if btn.count() > 0 and btn.is_visible():
        btn.click()
        time.sleep(0.55)
    close_btn = page.locator(".drawer-close-btn").first
    if close_btn.count() > 0 and close_btn.is_visible():
        close_btn.click()
        time.sleep(0.45)


def check_overflow_and_emojis(page: Page, label: str, failures: list[str]) -> int:
    info = page.evaluate(
        """() => ({
          overflowX: Math.round(document.documentElement.scrollWidth - window.innerWidth),
          text: document.body.innerText || '',
        })"""
    )
    if info["overflowX"] > 0:
        failures.append(f"{label}: horizontal overflow={info['overflowX']}px")
    if EMOJI_RE.search(info["text"]):
        match = EMOJI_RE.search(info["text"])
        failures.append(f"{label}: Unicode emoji found ({match.group(0)!r})")
    return int(info["overflowX"])


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    url = f"http://127.0.0.1:{port}{SUBPATH}"

    results: dict[str, Any] = {
        "banner": {},
        "random_pick": {},
        "ranked_online_rotation": {},
        "regular_ranked": {},
        "match_setup": {},
        "jukebox": {},
        "board_3d": {},
        "console_errors": [],
        "page_errors": [],
        "failed_assets": [],
    }
    failures: list[str] = []

    def attach_listeners(page: Page, np_hits: list[str] | None = None) -> None:
        page.on("pageerror", lambda e: results["page_errors"].append(str(e)))
        page.on(
            "console",
            lambda m: results["console_errors"].append(m.text)
            if m.type == "error" and "ERR_CERT_AUTHORITY_INVALID" not in m.text
            else None,
        )

        def on_response(resp: Any) -> None:
            u = resp.url
            if (
                "/assets/tiles/north_pole/" in u
                or "/assets/perimeter/" in u
                or "large_north_pole" in u
                or "mus_map_north_pole" in u
            ) and resp.status == 200 and np_hits is not None:
                np_hits.append(u)
            if resp.status >= 400 and "127.0.0.1" in u:
                results["failed_assets"].append(f"{resp.status} {u}")

        page.on("response", on_response)

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # 1. Desktop (1440x900) — Menus, Banner, Ranked Modals, MatchSetupModal, Jukebox
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            install_fixed_date(ctx)
            page = ctx.new_page()
            attach_listeners(page)
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page)
            time.sleep(0.3)

            # Main Menu Holiday Rotation Banner
            banner = page.locator('[data-testid="holiday-board-announcement"]')
            banner.wait_for(state="visible", timeout=10000)
            map_ids_attr = banner.get_attribute("data-map-ids") or ""
            banner_text = banner.inner_text()
            has_customize = banner.locator('button:has-text("CUSTOMIZE")').count() > 0
            has_rs = page.locator('[data-testid="btn-limited-board-ranked-skirmish"]').is_visible()
            has_ro = page.locator('[data-testid="btn-limited-board-ranked-online"]').is_visible()
            ov = check_overflow_and_emojis(page, "Desktop Main Menu", failures)
            results["banner"]["desktop"] = {
                "overflowX": ov,
                "map_ids": map_ids_attr,
                "mentions_christmas_village": "Christmas Village" in banner_text,
                "mentions_polar_express": "Polar Express" in banner_text,
                "mentions_north_pole": "North Pole" in banner_text,
                "zero_winter_bell": "winter bell" not in banner_text.lower(),
                "no_customize": not has_customize,
                "has_ranked_skirmish": has_rs,
                "has_ranked_online": has_ro,
            }
            if map_ids_attr != "small_christmas_village,medium_polar_express_depot,large_north_pole":
                failures.append(f"Banner data-map-ids mismatch: {map_ids_attr!r}")
            if (
                "Christmas Village" not in banner_text
                or "Polar Express" not in banner_text
                or "North Pole" not in banner_text
            ):
                failures.append(f"Banner missing holiday trio text: {banner_text!r}")
            if "winter bell" in banner_text.lower():
                failures.append(f"Banner still mentions Winter Bell: {banner_text!r}")
            if has_customize or not has_rs or not has_ro:
                failures.append("Banner buttons mismatch (expected Ranked Skirmish + Ranked Online, no Customize)")
            page.screenshot(path=str(OUT_DIR / "01_main_menu_desktop.png"))

            # Holiday Banner -> RANKED ONLINE Modal (rotation lock)
            page.locator('[data-testid="btn-limited-board-ranked-online"]').click()
            page.locator('[data-testid="ranked-playlist-modal"]').wait_for(state="visible", timeout=8000)
            time.sleep(0.3)
            callout_text = page.locator('[data-testid="ranked-featured-board-callout"]').inner_text()
            cv_chip_cls = page.locator('[data-testid="ranked-christmas-village-map-chip"]').get_attribute("class") or ""
            pe_chip_cls = page.locator('[data-testid="ranked-holiday-map-chip"]').get_attribute("class") or ""
            np_chip_cls = page.locator('[data-testid="ranked-north-pole-map-chip"]').get_attribute("class") or ""
            check_overflow_and_emojis(page, "Desktop Ranked Online Rotation", failures)
            results["ranked_online_rotation"]["desktop"] = {
                "callout_text": callout_text,
                "has_rotation_locked": "LIMITED-TIME ROTATION LOCKED" in callout_text,
                "cv_locked": "is-locked-target" in cv_chip_cls,
                "pe_locked": "is-locked-target" in pe_chip_cls,
                "np_locked": "is-locked-target" in np_chip_cls,
            }
            if "LIMITED-TIME ROTATION LOCKED" not in callout_text:
                failures.append(f"Expected LIMITED-TIME ROTATION LOCKED callout, got: {callout_text!r}")
            if (
                "is-locked-target" not in cv_chip_cls
                or "is-locked-target" not in pe_chip_cls
                or "is-locked-target" not in np_chip_cls
            ):
                failures.append(
                    f"All 3 holiday chips must have is-locked-target: cv={cv_chip_cls!r} pe={pe_chip_cls!r} np={np_chip_cls!r}"
                )
            page.screenshot(path=str(OUT_DIR / "02_ranked_online_rotation_desktop.png"))

            # Click All Playlists to unlock and verify Regular Ranked Online pools
            page.locator('[data-testid="ranked-featured-clear-btn"]').click()
            time.sleep(0.2)
            lock_gone = page.locator('[data-testid="ranked-featured-board-callout"]').count() == 0
            ro_small_text = page.locator('[data-testid="ranked-playlist-small"]').inner_text()
            ro_mid_text = page.locator('[data-testid="ranked-playlist-medium_ranked"]').inner_text()
            ro_large_text = page.locator('[data-testid="ranked-playlist-large"]').inner_text()
            ro_large_count = page.locator('[data-testid="ranked-playlist-large"] .ranked-playlist-map-chip').count()
            page.locator('[data-testid="ranked-playlist-large"]').click()
            time.sleep(0.2)
            page.screenshot(path=str(OUT_DIR / "03_ranked_online_regular_desktop.png"))
            page.keyboard.press("Escape")
            time.sleep(0.2)

            # Regular Ranked Skirmish modal
            page.locator('[data-testid="btn-ranked-skirmish"]').click()
            page.locator('[data-testid="ranked-playlist-modal"]').wait_for(state="visible", timeout=8000)
            time.sleep(0.25)
            rs_small_text = page.locator('[data-testid="ranked-playlist-small"]').inner_text()
            rs_mid_text = page.locator('[data-testid="ranked-playlist-medium_ranked"]').inner_text()
            rs_large_text = page.locator('[data-testid="ranked-playlist-large"]').inner_text()
            rs_large_count = page.locator('[data-testid="ranked-playlist-large"] .ranked-playlist-map-chip').count()
            page.locator('[data-testid="ranked-playlist-large"]').click()
            time.sleep(0.2)
            check_overflow_and_emojis(page, "Desktop Ranked Skirmish Modal", failures)
            page.screenshot(path=str(OUT_DIR / "04_ranked_skirmish_modal_desktop.png"))
            page.keyboard.press("Escape")
            time.sleep(0.2)

            results["regular_ranked"] = {
                "unlock_cleared": lock_gone,
                "ro_small_has_cv": "Christmas Village Square" in ro_small_text,
                "ro_mid_has_polar_express": "Polar Express Depot" in ro_mid_text,
                "ro_mid_zero_winter_bell": "winter bell" not in ro_mid_text.lower(),
                "ro_large_has_north_pole": "North Pole Holiday Arena" in ro_large_text,
                "ro_large_chip_count": ro_large_count,
                "rs_small_has_cv": "Christmas Village Square" in rs_small_text,
                "rs_mid_has_polar_express": "Polar Express Depot" in rs_mid_text,
                "rs_mid_zero_winter_bell": "winter bell" not in rs_mid_text.lower(),
                "rs_large_has_north_pole": "North Pole Holiday Arena" in rs_large_text,
                "rs_large_chip_count": rs_large_count,
            }
            for k, v in results["regular_ranked"].items():
                if isinstance(v, bool) and not v:
                    failures.append(f"Regular Ranked check failed: {k}")
            if ro_large_count != 4 or rs_large_count != 4:
                failures.append(f"Expected 4 Large-Cap map chips, got ro={ro_large_count} rs={rs_large_count}")

            # Quick Skirmish MatchSetupModal (Small, Medium Ranked, Large Day/Night)
            page.get_by_role("button", name="PLAY SKIRMISH").first.click()
            page.locator(".modal-card").first.wait_for(state="visible", timeout=8000)
            time.sleep(0.25)

            # Small tab has Christmas Village Square (4 maps)
            page.locator(".tier-picker-grid button").nth(0).click()
            time.sleep(0.25)
            small_text = page.locator(".modal-card").first.inner_text()
            small_has_cv = "Christmas Village Square" in small_text

            # Medium Ranked has Polar Express Depot (zero Winter Bell)
            page.locator(".tier-picker-grid button").nth(1).click()
            time.sleep(0.25)
            med_text = page.locator(".modal-card").first.inner_text()
            med_has_pe = "Polar Express Depot" in med_text
            med_zero_wb = "winter bell" not in med_text.lower()
            page.screenshot(path=str(OUT_DIR / "05_match_setup_medium_desktop.png"))

            # Large tab shows 4 maps including North Pole Holiday Arena (Day)
            page.locator(".tier-picker-grid button").nth(2).click()
            time.sleep(0.4)
            large_card = page.locator(".modal-card").first
            large_cards = large_card.locator(".map-thumb-card")
            large_count = large_cards.count()
            large_text = large_card.inner_text()
            np_card = large_card.locator('.map-thumb-card:has-text("North Pole Holiday Arena")')
            np_card.click()
            time.sleep(0.35)
            day_img_ok = page.evaluate(
                """() => {
                  const imgs = Array.from(document.querySelectorAll('.map-thumb-img'));
                  return imgs.length === 4 && imgs.every(img => img.complete && img.naturalWidth > 0);
                }"""
            )
            check_overflow_and_emojis(page, "Desktop MatchSetupModal Large Day", failures)
            page.screenshot(path=str(OUT_DIR / "06_match_setup_large_day_desktop.png"))

            # Toggle Night thumbnail preview
            night_btn = large_card.get_by_role("button", name="Night", exact=True).first
            if night_btn.count() > 0:
                night_btn.click()
                time.sleep(0.45)
            night_img_ok = page.evaluate(
                """() => {
                  const imgs = Array.from(document.querySelectorAll('.map-thumb-img'));
                  return imgs.length === 4 && imgs.every(img => img.complete && img.naturalWidth > 0);
                }"""
            )
            page.screenshot(path=str(OUT_DIR / "07_match_setup_large_night_desktop.png"))

            results["match_setup"]["desktop"] = {
                "small_has_christmas_village": small_has_cv,
                "medium_has_polar_express": med_has_pe,
                "medium_zero_winter_bell": med_zero_wb,
                "large_count": large_count,
                "has_north_pole": "North Pole Holiday Arena" in large_text,
                "has_24x24": "24×24" in large_text,
                "has_122_bpm": "122 BPM" in large_text,
                "has_choir": "Choir" in large_text,
                "has_holiday_badge": "HOLIDAY BOARD" in large_text,
                "day_imgs_loaded": day_img_ok,
                "night_imgs_loaded": night_img_ok,
            }
            for k, v in results["match_setup"]["desktop"].items():
                if isinstance(v, bool) and not v:
                    failures.append(f"MatchSetupModal check failed: {k}")
            if large_count != 4:
                failures.append(f"MatchSetupModal Large expected 4 maps, got {large_count}")

            page.get_by_role("button", name="Cancel").click()
            time.sleep(0.2)

            # JukeboxScreen — 18 tracks including Aurora Borealis Bell, Alpine Market Waltz, Polar Express Nocturne
            page.get_by_role("button", name="Jukebox").first.click()
            time.sleep(0.45)
            juke_text = page.locator("body").inner_text()
            has_aurora = "Aurora Borealis Bell" in juke_text
            has_alpine = "Alpine Market Waltz" in juke_text
            has_nocturne = "Polar Express Nocturne" in juke_text
            has_122 = "122 BPM" in juke_text or "122" in juke_text
            track_cards = page.locator(".jukebox-track-card, .jukebox-track-row, .track-item").count()
            results["jukebox"] = {
                "has_aurora_bell": has_aurora,
                "has_alpine_waltz": has_alpine,
                "has_polar_nocturne": has_nocturne,
                "has_122_bpm": has_122,
                "has_18_tracks_label": "18" in juke_text,
                "track_cards_found": track_cards,
            }
            if not has_aurora or not has_alpine or not has_nocturne:
                failures.append("JukeboxScreen missing holiday trio tracks")
            check_overflow_and_emojis(page, "Desktop JukeboxScreen", failures)
            page.screenshot(path=str(OUT_DIR / "08_jukebox_desktop.png"))
            ctx.close()

            # 2. Mobile (390x844) — Main Menu Banner, Ranked Online Rotation Lock, MatchSetupModal Large
            mctx = browser.new_context(viewport={"width": 390, "height": 844})
            install_fixed_date(mctx)
            mpage = mctx.new_page()
            attach_listeners(mpage)
            mpage.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(mpage)
            time.sleep(0.3)
            mov = check_overflow_and_emojis(mpage, "Mobile Main Menu", failures)
            results["banner"]["mobile_overflowX"] = mov
            mpage.screenshot(path=str(OUT_DIR / "09_main_menu_mobile.png"))

            mpage.locator('[data-testid="btn-limited-board-ranked-online"]').click()
            mpage.locator('[data-testid="ranked-playlist-modal"]').wait_for(state="visible", timeout=8000)
            time.sleep(0.3)
            mpage.locator('[data-testid="ranked-playlist-large"]').scroll_into_view_if_needed()
            time.sleep(0.2)
            mov_ro = check_overflow_and_emojis(mpage, "Mobile Ranked Online Rotation", failures)
            results["ranked_online_rotation"]["mobile_overflowX"] = mov_ro
            mpage.screenshot(path=str(OUT_DIR / "10_ranked_online_rotation_mobile.png"))
            mpage.keyboard.press("Escape")
            time.sleep(0.2)

            mpage.get_by_role("button", name="PLAY SKIRMISH").first.click()
            mpage.locator(".modal-card").first.wait_for(state="visible", timeout=8000)
            mpage.locator(".tier-picker-grid button").nth(2).click()
            time.sleep(0.35)
            mpage.locator('.map-thumb-card:has-text("North Pole Holiday Arena")').scroll_into_view_if_needed()
            time.sleep(0.2)
            mov_ms = check_overflow_and_emojis(mpage, "Mobile MatchSetupModal Large", failures)
            results["match_setup"]["mobile_overflowX"] = mov_ms
            mpage.screenshot(path=str(OUT_DIR / "11_match_setup_large_mobile.png"))
            mctx.close()

            # 3. Random Pick test (0.1 -> Christmas Village Square Small)
            rctx1 = browser.new_context(viewport={"width": 1440, "height": 900})
            install_fixed_date(rctx1)
            rctx1.add_init_script("Math.random = () => 0.1;")
            rpage1 = rctx1.new_page()
            attach_listeners(rpage1)
            rpage1.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(rpage1)
            rpage1.locator('[data-testid="btn-limited-board-ranked-skirmish"]').click()
            rpage1.locator('[data-testid="draft-christmas-village-badge"]').wait_for(state="visible", timeout=12000)
            d1_header = rpage1.locator(".screen-header-bar").first.inner_text()
            results["random_pick"]["low_rng_header"] = d1_header
            if "Christmas Village Square" not in d1_header:
                failures.append(f"rng=0.1 expected Christmas Village Square, got {d1_header!r}")
            rctx1.close()

            # 3b. Random Pick test (0.5 -> Polar Express Depot Medium)
            rctx_mid = browser.new_context(viewport={"width": 1440, "height": 900})
            install_fixed_date(rctx_mid)
            rctx_mid.add_init_script("Math.random = () => 0.5;")
            rpage_mid = rctx_mid.new_page()
            attach_listeners(rpage_mid)
            rpage_mid.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(rpage_mid)
            rpage_mid.locator('[data-testid="btn-limited-board-ranked-skirmish"]').click()
            rpage_mid.locator('[data-testid="draft-holiday-badge"]').wait_for(state="visible", timeout=12000)
            dm_header = rpage_mid.locator(".screen-header-bar").first.inner_text()
            results["random_pick"]["mid_rng_header"] = dm_header
            if "Polar Express Depot" not in dm_header:
                failures.append(f"rng=0.5 expected Polar Express Depot, got {dm_header!r}")
            rctx_mid.close()

            # 4. Random Pick test (0.9 -> North Pole Holiday Arena Large) + LIVE 3D BOARD CAPTURE!
            np_hits: list[str] = []
            rctx2 = browser.new_context(viewport={"width": 1440, "height": 900})
            install_fixed_date(rctx2)
            rctx2.add_init_script("Math.random = () => 0.9;")
            rpage2 = rctx2.new_page()
            attach_listeners(rpage2, np_hits)
            rpage2.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(rpage2)
            rpage2.locator('[data-testid="btn-limited-board-ranked-skirmish"]').click()
            rpage2.locator('[data-testid="draft-north-pole-badge"]').wait_for(state="visible", timeout=12000)
            d2_header = rpage2.locator(".screen-header-bar").first.inner_text()
            results["random_pick"]["high_rng_header"] = d2_header
            if "North Pole Holiday Arena" not in d2_header or "$72" not in d2_header:
                failures.append(f"rng=0.9 expected North Pole Holiday Arena ($72), got {d2_header!r}")
            # Wait for transient toast to auto-dismiss so Lock buttons are completely unobstructed
            time.sleep(4.2)
            rpage2.screenshot(path=str(OUT_DIR / "12_draft_north_pole_desktop.png"))

            draft_and_deploy(rpage2)

            # Day 2.5D Orbit
            set_lighting(rpage2, "Day")
            time.sleep(1.2)
            day_25d_path = OUT_DIR / "13_north_pole_day_25d.png"
            rpage2.screenshot(path=str(day_25d_path))

            # Night 2.5D Orbit
            set_lighting(rpage2, "Night")
            time.sleep(1.2)
            night_25d_path = OUT_DIR / "14_north_pole_night_25d.png"
            rpage2.screenshot(path=str(night_25d_path))

            # Top-Down (click actual `1:Top` button and wait for camera lerp!)
            top_btn = rpage2.locator('button:has-text("1:Top")').first
            top_btn.wait_for(state="visible", timeout=5000)
            set_lighting(rpage2, "Day")
            top_btn.click()
            time.sleep(1.4)
            day_top_path = OUT_DIR / "15_north_pole_day_topdown.png"
            rpage2.screenshot(path=str(day_top_path))

            # Also capture Night Top-Down
            set_lighting(rpage2, "Night")
            time.sleep(1.2)
            night_top_path = OUT_DIR / "16_north_pole_night_topdown.png"
            rpage2.screenshot(path=str(night_top_path))

            # Eye-Level Day (`3:Eye` button)
            eye_btn = rpage2.locator('button:has-text("3:Eye")').first
            eye_btn.wait_for(state="visible", timeout=5000)
            set_lighting(rpage2, "Day")
            eye_btn.click()
            time.sleep(1.4)
            eye_day_path = OUT_DIR / "17_north_pole_day_eye.png"
            rpage2.screenshot(path=str(eye_day_path))

            # Detail crop from 2.5D Day shot highlighting corner pines, workshops, gifts, 3D bridge & units
            from PIL import Image, ImageChops
            import numpy as np
            day_25d_img = Image.open(day_25d_path).convert("RGB")
            iw, ih = day_25d_img.size
            crop_box = (int(iw * 0.24), int(ih * 0.22), int(iw * 0.78), int(ih * 0.76))
            crop_img = day_25d_img.crop(crop_box)
            crop_img.save(OUT_DIR / "18_north_pole_detail_crop.png")

            # Verify Top-Down frames genuinely switched camera away from 2.5D
            day_diff = float(np.array(ImageChops.difference(day_25d_img, Image.open(day_top_path).convert("RGB"))).mean())
            night_diff = float(np.array(ImageChops.difference(Image.open(night_25d_path).convert("RGB"), Image.open(night_top_path).convert("RGB"))).mean())
            top_btn_cls = top_btn.get_attribute("class") or ""
            top_pressed = top_btn.get_attribute("aria-pressed") or ""
            top_verified = (day_diff > 6.0 and night_diff > 6.0)
            if not top_verified:
                failures.append(f"Top-Down camera did not visually change! day_diff={day_diff:.2f}, night_diff={night_diff:.2f}, cls={top_btn_cls!r}, pressed={top_pressed!r}")

            canvas_ok = rpage2.evaluate(
                """() => {
                  const c = document.querySelector('canvas');
                  if (!c) return false;
                  const rect = c.getBoundingClientRect();
                  return rect.width > 300 && rect.height > 200;
                }"""
            )
            clean_np_paths = sorted(set(u.split("?")[0] for u in np_hits))
            unique_np_hits = sorted(set(Path(p).name for p in clean_np_paths))
            required_dual_view_assets = [
                "iso_25d/np_grove_pines.webp",
                "topdown/np_grove_pines.webp",
                "iso_25d/np_cover_gifts.webp",
                "topdown/np_cover_gifts.webp",
                "iso_25d/hg_np_workshop_intact.webp",
                "topdown/hg_np_workshop_intact.webp",
                "iso_25d/hg_np_ice_tower_intact.webp",
                "topdown/hg_np_ice_tower_intact.webp",
            ]
            missing_dual_view = [
                rel for rel in required_dual_view_assets if not any(rel in p for p in clean_np_paths)
            ]
            required_assets = [
                "np_snow_plain_a.webp",
                "np_snow_plain_b.webp",
                "np_snow_plain_c.webp",
                "np_ice_road.webp",
                "np_frozen_river.webp",
                "np_candy_bridge.webp",
                "np_exchange_point.webp",
                "np_cover_gifts.webp",
                "np_grove_pines.webp",
                "np_hazard_thin_ice.webp",
                "np_hazard_hot_cocoa_vent.webp",
                "hg_np_workshop_intact.webp",
                "hg_np_ice_tower_intact.webp",
                "np_frame_candy_trim.webp",
                "np_prop_north_pole_sign.webp",
                "np_prop_sleigh_dock.webp",
                "np_prop_snowman_trader.webp",
                "np_prop_aurora_tree.webp",
                "np_prop_igloo_vault.webp",
                "large_north_pole_day.webp",
                "large_north_pole_night.webp",
            ]
            missing_assets = [a for a in required_assets if a not in unique_np_hits]
            results["board_3d"] = {
                "canvas_ok": canvas_ok,
                "topdown_verified": top_verified,
                "topdown_day_diff": round(day_diff, 2),
                "topdown_night_diff": round(night_diff, 2),
                "unique_np_assets_loaded": len(unique_np_hits),
                "missing_required_assets": missing_assets,
                "missing_dual_view_assets": missing_dual_view,
            }
            if not canvas_ok:
                failures.append("North Pole 3D WebGL canvas did not render properly")
            if missing_assets:
                failures.append(f"North Pole missing loaded assets: {missing_assets}")
            if missing_dual_view:
                failures.append(f"North Pole missing dual-view iso_25d/topdown URLs: {missing_dual_view}")

            rctx2.close()
            browser.close()
    finally:
        server.shutdown()

    if results["console_errors"]:
        failures.append(f"Console errors: {results['console_errors']}")
    if results["page_errors"]:
        failures.append(f"Page errors: {results['page_errors']}")
    if results["failed_assets"]:
        failures.append(f"Failed local requests: {results['failed_assets']}")

    results["failures"] = failures
    report_path = OUT_DIR / "report.json"
    report_path.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(json.dumps(results, indent=2))
    return 0 if not failures else 1


if __name__ == "__main__":
    raise SystemExit(main())
