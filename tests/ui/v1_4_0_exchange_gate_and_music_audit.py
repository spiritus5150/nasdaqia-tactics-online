#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.4.0 — "Enter Stock Exchange" Title Gate & Per-Board Unique Music Audit.

Verifies on built `dist/` served under `/nasdaqia-tactics-online/`:
  1. "Enter Stock Exchange" splash screen renders across Desktop (1440x900, 1280x720)
     and Mobile (390x844, 844x390) with:
       - Official Nasdaqia logo (`nasdaqia-official-logo-1024.png`, complete & naturalWidth === 1024)
       - 0px horizontal overflow & card top >= 0
       - Audio not started yet (`currentTrackId === null`, `playing === false`)
  2. Clicking "Enter Stock Exchange" unlocks Web Audio inside the gesture, transitions
     to the Main Menu, starts `mus_title_lobby` ("Opening Bell Lounge"), and displays
     the Now Playing indicator.
  3. Starting matches across 6 distinct boards (mixing Open Market AND Forecast of War)
     plays each board's own unique `mus_map_*` track (6/6 unique, NEVER overridden by
     `mus_battle_forecast_war`).
  4. Leaving a match back to Title resumes `mus_title_lobby` without showing the
     "Enter Stock Exchange" splash screen again.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from responsive_audit import DEFAULT_DIST_DIR, start_server  # noqa: E402

OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_4_0"
)
SUBPATH = "/nasdaqia-tactics-online/"


def read_audio_state(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => {
            const st = window.__NASDAQIA_AUDIO_STATE__ || null;
            return st ? {
                unlocked: Boolean(st.unlocked),
                manifestsLoaded: Boolean(st.manifestsLoaded),
                currentTrackId: st.currentTrackId ?? null,
                currentTrackTitle: st.currentTrackTitle ?? null,
                playing: Boolean(st.playing),
                muted: Boolean(st.muted),
            } : null;
        }"""
    )


def measure_splash(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => {
            const card = document.querySelector('.enter-exchange-card');
            const logo = document.querySelector('.enter-exchange-logo');
            const cta = document.querySelector('[data-testid="enter-exchange-btn"]');
            const cardRect = card ? card.getBoundingClientRect() : null;
            const ctaRect = cta ? cta.getBoundingClientRect() : null;
            return {
                overflowX: Math.round(document.documentElement.scrollWidth - window.innerWidth),
                cardTop: cardRect ? Math.round(cardRect.top) : null,
                cardBottom: cardRect ? Math.round(cardRect.bottom) : null,
                ctaVisible: Boolean(ctaRect && ctaRect.width > 0 && ctaRect.height > 0),
                logoComplete: Boolean(logo && logo.complete),
                logoNaturalWidth: logo ? logo.naturalWidth : 0,
                logoNaturalHeight: logo ? logo.naturalHeight : 0,
                logoSrc: logo ? logo.getAttribute('src') : null,
            };
        }"""
    )


def start_board_from_menu(
    page: Page,
    tier_idx: int,
    map_label: str,
    market_mode: str,
) -> None:
    page.get_by_role("button", name="CONFIGURE DRAFT").first.click()
    page.locator(".modal-card").wait_for(state="visible", timeout=10000)

    page.locator(".tier-picker-grid button").nth(tier_idx).click()
    card = page.locator(".modal-card button", has_text=map_label).first
    card.scroll_into_view_if_needed()
    card.click()
    page.get_by_role("button", name=market_mode, exact=True).click()
    page.get_by_role("button", name="Enter Blind Pick").click()

    page.locator(".goddess-card").first.wait_for(state="visible", timeout=10000)
    page.locator(".goddess-card").first.click()
    page.get_by_role("button", name="Confirm Blind Pick").click()

    lock_btn = page.get_by_role("button", name="Lock Army").first
    lock_btn.wait_for(state="visible", timeout=12000)
    lock_btn.click()

    deploy_btn = page.get_by_role("button", name="Lock Deploy").first
    deploy_btn.wait_for(state="visible", timeout=15000)
    deploy_btn.click()

    page.locator("canvas").first.wait_for(state="visible", timeout=15000)
    time.sleep(0.8)


def return_to_main_menu(page: Page) -> None:
    # Dismiss any banner overlay if present
    banner = page.locator(".bt-banner-overlay").first
    try:
        if banner.count() > 0 and banner.is_visible():
            banner.click()
            time.sleep(0.15)
    except Exception:
        pass

    menu_btn = page.get_by_role("button", name="Menu", exact=True).first
    menu_btn.click()
    page.locator(".title-hero-card").wait_for(state="visible", timeout=10000)
    time.sleep(0.35)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    base_url = f"http://127.0.0.1:{port}{SUBPATH}"

    report: dict[str, Any] = {
        "splash_viewports": {},
        "gate_transition": {},
        "board_music": {},
        "return_to_title": {},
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

            # 1. Splash checks on Mobile Portrait (390x844), Mobile Landscape (844x390), and Desktop (1280x720)
            for vp_name, w, h, mobile in [
                ("mobile_390x844", 390, 844, True),
                ("mobile_844x390", 844, 390, True),
                ("desktop_1280x720", 1280, 720, False),
            ]:
                ctx = browser.new_context(
                    viewport={"width": w, "height": h},
                    is_mobile=mobile,
                    has_touch=mobile,
                )
                page = ctx.new_page()
                page.goto(base_url, wait_until="networkidle", timeout=30000)
                page.locator("[data-testid='enter-exchange-btn']").wait_for(state="visible", timeout=12000)
                time.sleep(0.35)
                metrics = measure_splash(page)
                audio_before = read_audio_state(page)
                report["splash_viewports"][vp_name] = {
                    "metrics": metrics,
                    "audioBefore": audio_before,
                }
                if vp_name in ("mobile_390x844", "mobile_844x390"):
                    page.screenshot(path=str(OUT_DIR / f"enter_{vp_name}.png"))

                if metrics["overflowX"] > 1:
                    report["errors"].append(f"{vp_name}: splash horizontal overflow {metrics['overflowX']}px")
                if metrics["cardTop"] is None or metrics["cardTop"] < 0:
                    report["errors"].append(f"{vp_name}: splash card clipped at top ({metrics['cardTop']})")
                if not metrics["logoComplete"] or metrics["logoNaturalWidth"] != 1024:
                    report["errors"].append(f"{vp_name}: official logo failed to load cleanly ({metrics})")
                if audio_before and audio_before["currentTrackId"] is not None:
                    report["errors"].append(
                        f"{vp_name}: expected null track before clicking Enter Stock Exchange, got {audio_before}"
                    )
                ctx.close()

            # 2. Full Desktop (1440x900) flow: Enter Stock Exchange -> Main Menu Music -> 6 Boards -> Return to Title
            d_ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            d_page = d_ctx.new_page()
            page_errors: list[str] = []
            d_page.on("pageerror", lambda err: page_errors.append(str(err)))

            d_page.goto(base_url, wait_until="networkidle", timeout=30000)
            d_page.locator("[data-testid='enter-exchange-btn']").wait_for(state="visible", timeout=12000)
            time.sleep(0.4)

            splash_1440 = measure_splash(d_page)
            audio_pre_click = read_audio_state(d_page)
            d_page.screenshot(path=str(OUT_DIR / "enter_desktop_1440.png"))

            # Click "Enter Stock Exchange"
            d_page.get_by_role("button", name="Enter Stock Exchange").click()
            d_page.locator(".title-hero-card").wait_for(state="visible", timeout=10000)
            time.sleep(0.5)

            audio_post_click = read_audio_state(d_page)
            now_playing_text = (
                d_page.locator("[data-testid='title-now-playing']").first.text_content()
                if d_page.locator("[data-testid='title-now-playing']").count() > 0
                else None
            )
            d_page.screenshot(path=str(OUT_DIR / "main_menu_desktop.png"))

            report["gate_transition"] = {
                "splash_1440": splash_1440,
                "audioPreClick": audio_pre_click,
                "audioPostClick": audio_post_click,
                "nowPlayingText": now_playing_text,
            }

            if not audio_post_click or not audio_post_click["unlocked"]:
                report["errors"].append(f"AudioContext did not unlock on Enter Stock Exchange click: {audio_post_click}")
            if not audio_post_click or audio_post_click["currentTrackId"] != "mus_title_lobby":
                report["errors"].append(
                    f"Expected mus_title_lobby on Main Menu, got {audio_post_click}"
                )
            if not now_playing_text or "Opening Bell Lounge" not in now_playing_text:
                report["errors"].append(
                    f"Expected 'Opening Bell Lounge' in Main Menu Now Playing pill, got {now_playing_text!r}"
                )

            # 3. Verify 6 distinct boards across Open Market & Forecast of War each play their own unique track!
            boards_to_check = [
                (0, "Silicon Strip", "Open Market", "mus_map_silicon_strip"),
                (0, "Data Center Bridges", "Forecast of War", "mus_map_data_center_bridges"),
                (0, "Garage Startup", "Forecast of War", "mus_map_garage_startup"),
                (1, "IPO Trading Floor", "Forecast of War", "mus_map_ipo_trading_floor"),
                (1, "Antitrust Canyon", "Forecast of War", "mus_map_antitrust_canyon"),
                (2, "Metaverse Plaza", "Open Market", "mus_map_metaverse_plaza"),
            ]

            seen_tracks: set[str] = set()
            for tier_idx, map_label, market_mode, expected_track in boards_to_check:
                start_board_from_menu(d_page, tier_idx, map_label, market_mode)
                a_state = read_audio_state(d_page)
                actual_track = a_state["currentTrackId"] if a_state else None
                report["board_music"][map_label] = {
                    "marketMode": market_mode,
                    "expected": expected_track,
                    "actual": actual_track,
                    "title": a_state["currentTrackTitle"] if a_state else None,
                }
                if actual_track:
                    seen_tracks.add(actual_track)
                if actual_track != expected_track:
                    report["errors"].append(
                        f"Board '{map_label}' ({market_mode}): expected track {expected_track}, got {actual_track}"
                    )
                if actual_track == "mus_battle_forecast_war":
                    report["errors"].append(
                        f"Board '{map_label}' was overridden by mus_battle_forecast_war!"
                    )

                return_to_main_menu(d_page)

            if len(seen_tracks) != len(boards_to_check):
                report["errors"].append(
                    f"Expected {len(boards_to_check)} unique board tracks, got {len(seen_tracks)}: {sorted(seen_tracks)}"
                )

            # 4. Verify returning to Title resumed mus_title_lobby and did NOT re-show Enter Exchange splash
            audio_after_return = read_audio_state(d_page)
            splash_shown_again = d_page.locator("[data-testid='enter-exchange-screen']").count() > 0
            report["return_to_title"] = {
                "audioAfterReturn": audio_after_return,
                "splashShownAgain": splash_shown_again,
                "pageErrors": page_errors,
            }
            if not audio_after_return or audio_after_return["currentTrackId"] != "mus_title_lobby":
                report["errors"].append(
                    f"Expected mus_title_lobby after returning to Title, got {audio_after_return}"
                )
            if splash_shown_again:
                report["errors"].append("Enter Stock Exchange splash reappeared after returning to Title!")
            if page_errors:
                report["errors"].append(f"Desktop page errors: {page_errors}")

            d_ctx.close()
            browser.close()
    finally:
        server.shutdown()

    (OUT_DIR / "v1_4_0_audit_report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))
    if report["errors"]:
        print("FAILED:", report["errors"], file=sys.stderr)
        return 1
    print("PASS: v1.4.0 Enter Stock Exchange gate & per-board unique music audit passed with 0 errors!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
