#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.8.0 — Firebase Accounts, Global Leaderboards & Live Ranked Online Audit.

Verifies on built `dist/` served under `/nasdaqia-tactics-online/`:
  1. Uncluttered Main Menu across Desktop (1440x900, 1280x720) & Mobile (390x844, 844x390):
       - 0px horizontal overflow, heroTop >= 0, exactly 5 `.title-util-btn` buttons
       - `[data-testid="title-account-btn"]` visible (`Sign In`)
       - `[data-testid="btn-ranked-online"]` visible with NO `SOON` chip (`RANKED ONLINE ⚡`)
       - `window.__NASDAQIA_AUTH_STATE__.firebaseReady === true`
  2. AccountModal via `[data-testid="title-account-btn"]`:
       - `[data-testid="account-modal"]` and `[data-testid="account-google-signin-btn"]` visible
       - 0px overflow on desktop & mobile, closes cleanly via Escape
  3. RankingsModal Leaderboard tab via `[data-testid="title-rank-pill"]`:
       - Clicking `[data-testid="rank-tab-leaderboard"]` renders `[data-testid="leaderboard-panel"]`,
         `[data-testid="lb-track-paper"]`, `[data-testid="lb-track-trading"]`, and
         `[data-testid="lb-signin-btn"]`
  4. RankedPlaylistModal (Live Ranked Online) via `[data-testid="btn-ranked-online"]`:
       - `[data-testid="ranked-online-live-pill"]`, `[data-testid="ranked-online-queue-panel"]`,
         Small-Cap / Mid-Cap / Large-Cap playlists visible, and
         `[data-testid="ranked-online-queue-btn"]` is ENABLED
  5. Saves visual verification screenshots to scratch `qa_v1_8_0/`.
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
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_8_0"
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
            const accountBtn = document.querySelector('[data-testid="title-account-btn"]');
            const rankedOnlineBtn = document.querySelector('[data-testid="btn-ranked-online"]');
            return {
                overflowX: Math.round(document.documentElement.scrollWidth - window.innerWidth),
                heroTop: hero ? Math.round(hero.getBoundingClientRect().top) : null,
                utilBtnCount: document.querySelectorAll('.title-util-btn').length,
                accountBtnVisible: Boolean(accountBtn && accountBtn.offsetParent !== null),
                accountBtnText: accountBtn ? accountBtn.innerText.replace(/\\s+/g, ' ').trim() : '',
                rankedOnlineVisible: Boolean(rankedOnlineBtn && rankedOnlineBtn.offsetParent !== null),
                rankedOnlineText: rankedOnlineBtn ? rankedOnlineBtn.innerText.replace(/\\s+/g, ' ').trim() : '',
                authState: window.__NASDAQIA_AUTH_STATE__ ?? null,
            };
        }"""
    )


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    url = f"http://127.0.0.1:{port}{SUBPATH}"

    results: dict[str, Any] = {
        "viewports": {},
        "account_modal": {},
        "leaderboard_tab": {},
        "ranked_online_live": {},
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

            # 1. Check Main Menu across Desktop & Mobile viewports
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
                if m["utilBtnCount"] != 5:
                    failures.append(f"{vp_name}: utilBtnCount={m['utilBtnCount']} != 5")
                if not m["accountBtnVisible"] or "Sign In" not in m["accountBtnText"]:
                    failures.append(f"{vp_name}: title-account-btn invalid: {m['accountBtnText']}")
                if not m["rankedOnlineVisible"]:
                    failures.append(f"{vp_name}: btn-ranked-online not visible")
                if "SOON" in m["rankedOnlineText"].upper():
                    failures.append(f"{vp_name}: btn-ranked-online still shows SOON: {m['rankedOnlineText']}")
                if "RANKED ONLINE" not in m["rankedOnlineText"].upper():
                    failures.append(f"{vp_name}: btn-ranked-online missing RANKED ONLINE: {m['rankedOnlineText']}")
                if not isinstance(m["authState"], dict) or m["authState"].get("firebaseReady") is not True:
                    failures.append(f"{vp_name}: window.__NASDAQIA_AUTH_STATE__.firebaseReady !== true: {m['authState']}")

                if vp_name == "desktop_1440x900":
                    page.screenshot(path=str(OUT_DIR / "main_menu_desktop.png"))
                elif vp_name == "mobile_390x844":
                    page.screenshot(path=str(OUT_DIR / "main_menu_mobile.png"))
                    # Verify AccountModal mobile overflow & Escape close
                    page.locator('[data-testid="title-account-btn"]').click()
                    acc_modal = page.locator('[data-testid="account-modal"]')
                    acc_modal.wait_for(state="visible", timeout=8000)
                    time.sleep(0.2)
                    mob_ov = page.evaluate("() => Math.round(document.documentElement.scrollWidth - window.innerWidth)")
                    results["account_modal"]["mobile_overflowX"] = mob_ov
                    if mob_ov > 0:
                        failures.append(f"mobile_390x844 AccountModal overflowX={mob_ov}")
                    page.keyboard.press("Escape")
                    acc_modal.wait_for(state="hidden", timeout=5000)
                ctx.close()

            # 2. Desktop modals: AccountModal, RankingsModal (Leaderboard tab), RankedPlaylistModal (Live)
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()
            attach_error_listeners(page)
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page)

            # 2a. AccountModal
            page.locator('[data-testid="title-account-btn"]').click()
            acc_modal = page.locator('[data-testid="account-modal"]')
            acc_modal.wait_for(state="visible", timeout=8000)
            time.sleep(0.2)
            google_btn = page.locator('[data-testid="account-google-signin-btn"]')
            desk_acc_ov = page.evaluate("() => Math.round(document.documentElement.scrollWidth - window.innerWidth)")
            results["account_modal"]["desktop_visible"] = acc_modal.is_visible()
            results["account_modal"]["google_signin_visible"] = google_btn.is_visible()
            results["account_modal"]["desktop_overflowX"] = desk_acc_ov
            if not results["account_modal"]["google_signin_visible"]:
                failures.append("AccountModal missing visible account-google-signin-btn")
            if desk_acc_ov > 0:
                failures.append(f"Desktop AccountModal overflowX={desk_acc_ov}")
            page.screenshot(path=str(OUT_DIR / "account_modal_desktop.png"))
            page.keyboard.press("Escape")
            acc_modal.wait_for(state="hidden", timeout=5000)

            # 2b. RankingsModal -> Leaderboard tab
            page.locator('[data-testid="title-rank-pill"]').click()
            rank_modal = page.locator('[data-testid="rankings-modal"]')
            rank_modal.wait_for(state="visible", timeout=8000)
            page.locator('[data-testid="rank-tab-leaderboard"]').click()
            lb_panel = page.locator('[data-testid="leaderboard-panel"]')
            lb_panel.wait_for(state="visible", timeout=8000)
            time.sleep(0.2)
            results["leaderboard_tab"] = {
                "panel_visible": lb_panel.is_visible(),
                "track_paper_visible": page.locator('[data-testid="lb-track-paper"]').is_visible(),
                "track_trading_visible": page.locator('[data-testid="lb-track-trading"]').is_visible(),
                "signin_btn_visible": page.locator('[data-testid="lb-signin-btn"]').is_visible(),
            }
            for k, ok in results["leaderboard_tab"].items():
                if not ok:
                    failures.append(f"Leaderboard tab check failed: {k}")
            page.screenshot(path=str(OUT_DIR / "leaderboard_tab_desktop.png"))
            page.keyboard.press("Escape")
            rank_modal.wait_for(state="hidden", timeout=5000)

            # 2c. RankedPlaylistModal (Live Ranked Online)
            page.locator('[data-testid="btn-ranked-online"]').click()
            ro_modal = page.locator('[data-testid="ranked-playlist-modal"]')
            ro_modal.wait_for(state="visible", timeout=8000)
            time.sleep(0.2)
            ro_text = ro_modal.inner_text()
            live_pill = page.locator('[data-testid="ranked-online-live-pill"]')
            queue_panel = page.locator('[data-testid="ranked-online-queue-panel"]')
            queue_btn = page.locator('[data-testid="ranked-online-queue-btn"]')
            results["ranked_online_live"] = {
                "live_pill_visible": live_pill.is_visible(),
                "queue_panel_visible": queue_panel.is_visible(),
                "has_small_cap": "Small-Cap" in ro_text,
                "has_mid_cap": "Mid-Cap" in ro_text,
                "has_large_cap": "Large-Cap" in ro_text,
                "queue_btn_visible": queue_btn.is_visible(),
                "queue_btn_enabled": queue_btn.is_enabled(),
            }
            for k, ok in results["ranked_online_live"].items():
                if not ok:
                    failures.append(f"Ranked Online Live check failed: {k}")
            page.screenshot(path=str(OUT_DIR / "ranked_online_live_desktop.png"))
            page.keyboard.press("Escape")
            ro_modal.wait_for(state="hidden", timeout=5000)

            ctx.close()
            browser.close()
    finally:
        server.shutdown()

    if results["page_errors"]:
        failures.append(f"Page errors: {results['page_errors']}")
    if results["console_errors"]:
        failures.append(f"Console errors: {results['console_errors']}")

    (OUT_DIR / "v1_8_0_audit_report.json").write_text(
        json.dumps({"results": results, "failures": failures}, indent=2)
    )
    print(json.dumps({"results": results, "failures": failures}, indent=2))

    if failures:
        print(f"\nFAILED ({len(failures)} issues):", file=sys.stderr)
        for f in failures:
            print(f"  - {f}", file=sys.stderr)
        return 1

    print("\nPASS: v1.8.0 Firebase Accounts, Leaderboards & Live Ranked Online audit succeeded!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
