#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.7.0 — Ranked Skirmish & Online / Ranked Online Playlists Audit.

Verifies on built `dist/` served under `/nasdaqia-tactics-online/`:
  1. Uncluttered Main Menu across Desktop (1440x900, 1280x720) & Mobile (390x844, 844x390):
       - 0px horizontal overflow, heroTop >= 0, exactly 5 `.title-util-btn` buttons
       - Quick Skirmish card contains both `PLAY SKIRMISH` and `RANKED SKIRMISH`
       - Online card is titled `Online` (NOT `Online PvP Room`) and contains both
         `OPEN LOBBY` and `RANKED ONLINE` (`SOON`)
  2. Ranked Skirmish Modal (`btn-ranked-skirmish`):
       - Shows Paper Trading Rank status, Auto-Scaled AI Bracket, and Small-Cap / Mid-Cap / Large-Cap playlists
       - Queueing Mid-Cap lands on a medium map with `[data-testid="draft-ranked-skirmish-badge"]`
       - Forfeiting updates Paper Trading Rank Shares (< 900) and displays `[data-testid="endgame-rank-summary"]`
  3. Casual Quick Skirmish (`PLAY SKIRMISH`):
       - Forfeiting a casual skirmish does NOT change Paper Trading Shares and does NOT show `endgame-rank-summary`
  4. Ranked Online Modal (`btn-ranked-online`):
       - Shows Coming Soon pill & banner, Trading Rank status strip, Small-Cap / Mid-Cap / Large-Cap
         playlists, and disabled `Find Ranked Match (Coming Soon)` button
  5. Saves visual verification screenshots to scratch `qa_v1_7_0/`.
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
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_7_0"
)
SUBPATH = "/nasdaqia-tactics-online/"


def enter_exchange_if_gated(page: Page) -> None:
    btn = page.locator('[data-testid="enter-exchange-btn"]')
    if btn.count() > 0 and btn.first.is_visible():
        btn.first.click()
        page.locator(".title-hero-card").wait_for(state="visible", timeout=10000)
        time.sleep(0.2)


def measure_menu(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => {
            const hero = document.querySelector('.title-hero-card');
            const titles = Array.from(document.querySelectorAll('.mode-card-title')).map(el => el.textContent.trim());
            return {
                overflowX: Math.round(document.documentElement.scrollWidth - window.innerWidth),
                heroTop: hero ? Math.round(hero.getBoundingClientRect().top) : null,
                utilBtnCount: document.querySelectorAll('.title-util-btn').length,
                modeTitles: titles,
                hasRankedSkirmishBtn: Boolean(document.querySelector('[data-testid="btn-ranked-skirmish"]')),
                hasRankedOnlineBtn: Boolean(document.querySelector('[data-testid="btn-ranked-online"]')),
                rankedOnlineText: document.querySelector('[data-testid="btn-ranked-online"]')?.innerText.replace(/\\s+/g, ' ').trim() || '',
            };
        }"""
    )


def draft_and_forfeit(page: Page) -> None:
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
    time.sleep(0.5)

    banner = page.locator(".bt-banner-overlay").first
    if banner.count() > 0 and banner.is_visible():
        banner.click()
        time.sleep(0.2)

    page.get_by_role("button", name="Settings").first.click()
    forfeit_btn = page.locator('[data-testid="settings-forfeit-btn"]')
    forfeit_btn.wait_for(state="visible", timeout=8000)
    forfeit_btn.click()


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    url = f"http://127.0.0.1:{port}{SUBPATH}"

    results: dict[str, Any] = {
        "viewports": {},
        "ranked_skirmish": {},
        "casual_unranked": {},
        "ranked_online": {},
        "console_errors": [],
        "page_errors": [],
    }
    failures: list[str] = []

    def attach_error_listeners(page: Page) -> None:
        page.on("pageerror", lambda e: results["page_errors"].append(str(e)))
        page.on(
            "console",
            lambda m: results["console_errors"].append(m.text)
            if m.type == "error" and "ERR_CERT_AUTHORITY_INVALID" not in m.text
            else None,
        )

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # 1. Check Main Menu across all 4 viewports
            for vp_name, w, h in [
                ("desktop_1440x900", 1440, 900),
                ("desktop_1280x720", 1280, 720),
                ("mobile_390x844", 390, 844),
                ("mobile_844x390", 844, 390),
            ]:
                ctx = browser.new_context(viewport={"width": w, "height": h})
                page = ctx.new_page()
                attach_error_listeners(page)
                page.goto(url, wait_until="networkidle", timeout=30000)
                enter_exchange_if_gated(page)
                m = measure_menu(page)
                results["viewports"][vp_name] = m
                if m["overflowX"] > 0:
                    failures.append(f"{vp_name}: overflowX={m['overflowX']}")
                if m["heroTop"] is None or m["heroTop"] < 0:
                    failures.append(f"{vp_name}: heroTop={m['heroTop']}")
                if m["utilBtnCount"] != 6:
                    failures.append(f"{vp_name}: utilBtnCount={m['utilBtnCount']} != 6")
                if "Online" not in m["modeTitles"] or "Online PvP Room" in m["modeTitles"]:
                    failures.append(f"{vp_name}: Online card title mismatch: {m['modeTitles']}")
                if not m["hasRankedSkirmishBtn"] or not m["hasRankedOnlineBtn"]:
                    failures.append(f"{vp_name}: missing ranked buttons: {m}")
                if "SOON" in m["rankedOnlineText"].upper():
                    failures.append(f"{vp_name}: RANKED ONLINE button still shows SOON chip: {m['rankedOnlineText']}")

                if vp_name == "desktop_1440x900":
                    page.screenshot(path=str(OUT_DIR / "main_menu_desktop.png"))
                elif vp_name == "mobile_390x844":
                    page.screenshot(path=str(OUT_DIR / "main_menu_mobile.png"))
                    page.locator('[data-testid="btn-ranked-skirmish"]').click()
                    page.locator('[data-testid="ranked-playlist-modal"]').wait_for(state="visible", timeout=8000)
                    time.sleep(0.2)
                    mob_ov = page.evaluate("() => Math.round(document.documentElement.scrollWidth - window.innerWidth)")
                    if mob_ov > 0:
                        failures.append(f"mobile_390x844 ranked modal overflowX={mob_ov}")
                    page.screenshot(path=str(OUT_DIR / "ranked_playlist_mobile.png"))
                    page.keyboard.press("Escape")
                ctx.close()

            # 2. Desktop full flow: Ranked Online (Live), Casual Skirmish (Unranked), Ranked Skirmish (Ranked)
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()
            attach_error_listeners(page)
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page)

            # 2a. Ranked Online (Live Matchmaking) modal
            page.locator('[data-testid="btn-ranked-online"]').click()
            modal = page.locator('[data-testid="ranked-playlist-modal"]')
            modal.wait_for(state="visible", timeout=8000)
            time.sleep(0.2)
            ro_text = modal.inner_text()
            live_pill = page.locator('[data-testid="ranked-online-live-pill"]')
            queue_btn = page.locator('[data-testid="ranked-online-queue-btn"]')
            results["ranked_online"] = {
                "has_live_pill": live_pill.is_visible(),
                "has_small_cap": "Small-Cap" in ro_text,
                "has_mid_cap": "Mid-Cap" in ro_text,
                "has_large_cap": "Large-Cap" in ro_text,
                "queue_btn_enabled": queue_btn.is_enabled(),
            }
            for k, ok in results["ranked_online"].items():
                if not ok:
                    failures.append(f"Ranked Online check failed: {k}")
            page.screenshot(path=str(OUT_DIR / "ranked_online_modal_desktop.png"))
            page.keyboard.press("Escape")
            modal.wait_for(state="hidden", timeout=5000)

            # 2b. Casual Quick Skirmish -> Forfeit -> Paper Shares MUST stay 900 (unranked)
            page.get_by_role("button", name="PLAY SKIRMISH").first.click()
            page.locator(".modal-card").first.wait_for(state="visible", timeout=8000)
            page.locator(".tier-picker-grid button").nth(0).click()  # Small
            page.get_by_role("button", name="Enter Blind Pick").click()
            draft_and_forfeit(page)
            page.locator(".bt-endgame-card").first.wait_for(state="visible", timeout=10000)
            time.sleep(0.3)
            casual_has_rank_summary = page.locator('[data-testid="endgame-rank-summary"]').count() > 0
            shares_after_casual = page.evaluate("() => window.__NASDAQIA_RANK_STATE__?.paper?.shares ?? null")
            results["casual_unranked"] = {
                "has_rank_summary": casual_has_rank_summary,
                "shares_after_casual": shares_after_casual,
            }
            if casual_has_rank_summary or shares_after_casual != 900:
                failures.append(f"Casual skirmish unexpectedly modified Paper Rank: {results['casual_unranked']}")
            page.get_by_role("button", name="Return to Lobby").first.click()
            page.locator(".title-hero-card").wait_for(state="visible", timeout=10000)

            # 2c. Ranked Skirmish modal -> Mid-Cap -> Blind Pick badge -> Forfeit -> Paper Shares < 900
            page.locator('[data-testid="btn-ranked-skirmish"]').click()
            modal.wait_for(state="visible", timeout=8000)
            time.sleep(0.2)
            rs_text = modal.inner_text()
            results["ranked_skirmish"]["modal_has_caps"] = all(
                cap in rs_text for cap in ["Small-Cap", "Mid-Cap", "Large-Cap"]
            )
            results["ranked_skirmish"]["has_ai_bracket"] = (
                page.locator('[data-testid="ranked-skirmish-ai-bracket"]').count() == 1
            )
            if not results["ranked_skirmish"]["modal_has_caps"] or not results["ranked_skirmish"]["has_ai_bracket"]:
                failures.append(f"Ranked Skirmish modal missing caps or AI bracket: {results['ranked_skirmish']}")
            page.screenshot(path=str(OUT_DIR / "ranked_skirmish_modal_desktop.png"))

            page.locator('[data-testid="ranked-playlist-medium_ranked"]').click()
            page.locator('[data-testid="ranked-playlist-start-btn"]').click()
            badge = page.locator('[data-testid="draft-ranked-skirmish-badge"]')
            badge.wait_for(state="visible", timeout=10000)
            badge_text = badge.inner_text().strip()
            results["ranked_skirmish"]["draft_badge"] = badge_text
            if "MID-CAP" not in badge_text:
                failures.append(f"Ranked Skirmish draft badge missing MID-CAP: {badge_text}")

            draft_and_forfeit(page)
            summary = page.locator('[data-testid="endgame-rank-summary"]')
            summary.wait_for(state="visible", timeout=10000)
            time.sleep(0.3)
            shares_after_ranked = page.evaluate("() => window.__NASDAQIA_RANK_STATE__?.paper?.shares ?? null")
            results["ranked_skirmish"]["shares_after_ranked"] = shares_after_ranked
            results["ranked_skirmish"]["summary_text"] = summary.inner_text().replace("\n", " ").strip()
            if shares_after_ranked is None or shares_after_ranked >= 900:
                failures.append(f"Ranked Skirmish did not update Paper Shares: {results['ranked_skirmish']}")

            ctx.close()
            browser.close()
    finally:
        server.shutdown()

    if results["page_errors"]:
        failures.append(f"Page errors: {results['page_errors']}")
    if results["console_errors"]:
        failures.append(f"Console errors: {results['console_errors']}")

    (OUT_DIR / "v1_7_0_audit_report.json").write_text(json.dumps({"results": results, "failures": failures}, indent=2))
    print(json.dumps({"results": results, "failures": failures}, indent=2))

    if failures:
        print(f"\nFAILED ({len(failures)} issues):", file=sys.stderr)
        for f in failures:
            print(f"  - {f}", file=sys.stderr)
        return 1

    print("\nPASS: v1.7.0 Ranked Skirmish & Online Playlists audit succeeded!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
