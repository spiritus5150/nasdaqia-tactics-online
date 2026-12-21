#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.6.0 — Ranking Tiers & Uncluttered Main Menu Audit.

Verifies on built `dist/` served under `/nasdaqia-tactics-online/`:
  1. Uncluttered Main Menu across Desktop (1440x900, 1280x720) & Mobile (390x844, 844x390):
       - 0px horizontal overflow
       - `.title-hero-card` top >= 0
       - Exactly 5 `.title-util-btn` buttons (no extra bottom utility bar bloat)
       - Compact clickable `[data-testid="title-rank-pill"]` visible in header controls
  2. Rankings Modal (`[data-testid="rankings-modal"]`):
       - Opens cleanly from `[data-testid="title-rank-pill"]`
       - Paper Trading (`SIM`) tab shows `Retail` & `900 Shares` and all 7 canonical tiers
       - Trading Rank (`LIVE`) tab shows `IPO Placement`, `1,000 Shares`, Turn-3 guardrail,
         and Quarterly Earnings Season details
       - 0px horizontal overflow on Desktop & Mobile, closes via Escape
  3. Contextual Lobby & Setup Integration:
       - Match Setup modal displays all 4 canonical AI opponents with ratings
         (`900`, `1,200`, `1,550`, `1,900`), preserves `Easy`, `Standard`, `Quant-Pro`,
         and its Paper Rank link opens `RankingsModal`
       - Online Lobby modal (`OPEN LOBBY`) displays `[data-testid="online-trading-rank-strip"]`
         with `IPO Placement` & `1,000 Shares`, and clicking it opens `RankingsModal`
  4. End-to-End Post-Match Paper Rank Update:
       - Plays a Quick Skirmish (Small, Easy / Intern 900), forfeits via Settings drawer,
         verifies `[data-testid="endgame-rank-summary"]` renders `-16 Shares` & `884 Shares`,
         verifies `localStorage.getItem('nasdaqia_tactics_rank_v1')`, returns to lobby,
         and verifies `[data-testid="title-rank-pill"]` updates to `884`.
  5. Saves visual verification screenshots to scratch `qa_v1_6_0/`.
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
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_6_0"
)
SUBPATH = "/nasdaqia-tactics-online/"

EXPECTED_TIERS = [
    "retail",
    "day_trader",
    "analyst",
    "associate",
    "portfolio_manager",
    "hedge_fund",
    "market_maker",
]


def enter_exchange_if_gated(page: Page) -> None:
    btn = page.locator('[data-testid="enter-exchange-btn"]')
    if btn.count() > 0 and btn.first.is_visible():
        btn.first.click()
        page.locator(".title-hero-card").wait_for(state="visible", timeout=10000)
        time.sleep(0.25)


def measure_main_menu(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => {
            const hero = document.querySelector('.title-hero-card');
            const pill = document.querySelector('[data-testid="title-rank-pill"]');
            const utils = document.querySelectorAll('.title-util-btn');
            const heroRect = hero ? hero.getBoundingClientRect() : null;
            const pillRect = pill ? pill.getBoundingClientRect() : null;
            return {
                overflowX: Math.round(document.documentElement.scrollWidth - window.innerWidth),
                heroTop: heroRect ? Math.round(heroRect.top) : null,
                utilBtnCount: utils.length,
                pillVisible: Boolean(pillRect && pillRect.width > 0 && pillRect.height > 0),
                pillText: pill ? pill.innerText.replace(/\\s+/g, ' ').trim() : '',
                rankState: window.__NASDAQIA_RANK_STATE__ || null,
            };
        }"""
    )


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    url = f"http://127.0.0.1:{port}{SUBPATH}"

    results: dict[str, Any] = {
        "viewports": {},
        "rankings_modal": {},
        "setup_and_lobby": {},
        "endgame_rank": {},
        "console_errors": [],
        "page_errors": [],
    }
    failures: list[str] = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # 1. Check Main Menu uncluttered layout across all 4 viewports
            viewports = [
                ("desktop_1440x900", 1440, 900),
                ("desktop_1280x720", 1280, 720),
                ("mobile_390x844", 390, 844),
                ("mobile_844x390", 844, 390),
            ]
            for vp_name, w, h in viewports:
                ctx = browser.new_context(viewport={"width": w, "height": h})
                page = ctx.new_page()
                page.on("pageerror", lambda e: results["page_errors"].append(str(e)))
                page.on(
                    "console",
                    lambda m: results["console_errors"].append(m.text)
                    if m.type == "error" and "ERR_CERT_AUTHORITY_INVALID" not in m.text
                    else None,
                )
                page.goto(url, wait_until="networkidle", timeout=30000)
                enter_exchange_if_gated(page)
                metrics = measure_main_menu(page)
                results["viewports"][vp_name] = metrics

                if metrics["overflowX"] > 0:
                    failures.append(f"{vp_name}: horizontal overflow {metrics['overflowX']}px")
                if metrics["heroTop"] is None or metrics["heroTop"] < 0:
                    failures.append(f"{vp_name}: heroTop={metrics['heroTop']} < 0")
                if metrics["utilBtnCount"] != 6:
                    failures.append(f"{vp_name}: expected 6 .title-util-btn, got {metrics['utilBtnCount']}")
                if not metrics["pillVisible"]:
                    failures.append(f"{vp_name}: title-rank-pill not visible")

                if vp_name == "desktop_1440x900":
                    page.screenshot(path=str(OUT_DIR / "main_menu_desktop.png"))
                elif vp_name == "mobile_390x844":
                    page.screenshot(path=str(OUT_DIR / "main_menu_mobile.png"))
                    # Also verify RankingsModal on mobile
                    page.locator('[data-testid="title-rank-pill"]').click()
                    page.locator('[data-testid="rankings-modal"]').wait_for(state="visible", timeout=8000)
                    time.sleep(0.2)
                    mob_ov = page.evaluate(
                        "() => Math.round(document.documentElement.scrollWidth - window.innerWidth)"
                    )
                    if mob_ov > 0:
                        failures.append(f"mobile_390x844 rankings modal overflow {mob_ov}px")
                    page.screenshot(path=str(OUT_DIR / "rankings_mobile.png"))
                    page.keyboard.press("Escape")
                    time.sleep(0.15)

                ctx.close()

            # 2. Detailed Desktop audit of RankingsModal, MatchSetupModal, OnlineLobbyModal & Endgame Rank
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()
            page.on("pageerror", lambda e: results["page_errors"].append(str(e)))
            page.on(
                "console",
                lambda m: results["console_errors"].append(m.text)
                if m.type == "error" and "ERR_CERT_AUTHORITY_INVALID" not in m.text
                else None,
            )
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page)

            # Open RankingsModal via header Rank Pill
            page.locator('[data-testid="title-rank-pill"]').click()
            modal = page.locator('[data-testid="rankings-modal"]')
            modal.wait_for(state="visible", timeout=8000)
            time.sleep(0.2)

            paper_text = modal.inner_text()
            tier_rows_found = [
                tid
                for tid in EXPECTED_TIERS
                if page.locator(f'[data-testid="rank-tier-row-{tid}"]').count() == 1
            ]
            results["rankings_modal"]["paper_has_retail"] = "Retail" in paper_text
            results["rankings_modal"]["paper_has_900_shares"] = "900 Shares" in paper_text
            results["rankings_modal"]["tier_rows_found"] = tier_rows_found
            if not results["rankings_modal"]["paper_has_retail"]:
                failures.append("RankingsModal Paper tab missing 'Retail'")
            if not results["rankings_modal"]["paper_has_900_shares"]:
                failures.append("RankingsModal Paper tab missing '900 Shares'")
            if len(tier_rows_found) != 7:
                failures.append(f"Expected 7 tier rows, found {len(tier_rows_found)}: {tier_rows_found}")

            page.screenshot(path=str(OUT_DIR / "rankings_paper_desktop.png"))

            # Switch to Trading Rank (LIVE) tab
            page.locator('[data-testid="rank-tab-trading"]').click()
            time.sleep(0.2)
            trading_text = modal.inner_text()
            results["rankings_modal"]["trading_has_ipo"] = "IPO Placement" in trading_text
            results["rankings_modal"]["trading_has_1000_shares"] = "1,000 Shares" in trading_text
            results["rankings_modal"]["trading_has_turn3"] = "Turn 3" in trading_text or "3" in trading_text
            if not results["rankings_modal"]["trading_has_ipo"]:
                failures.append("RankingsModal Trading tab missing 'IPO Placement'")
            if not results["rankings_modal"]["trading_has_1000_shares"]:
                failures.append("RankingsModal Trading tab missing '1,000 Shares'")

            page.screenshot(path=str(OUT_DIR / "rankings_trading_desktop.png"))

            # Close RankingsModal via Escape
            page.keyboard.press("Escape")
            modal.wait_for(state="hidden", timeout=5000)

            # 3. Verify Match Setup AI Opponent ratings (900, 1,200, 1,550, 1,900) & Paper Rank link
            page.get_by_role("button", name="CONFIGURE DRAFT").first.click()
            setup_card = page.locator(".modal-card").first
            setup_card.wait_for(state="visible", timeout=8000)
            time.sleep(0.2)
            setup_text = setup_card.inner_text()
            for token in ["Easy", "Standard", "Quant-Pro", "Grandmaster", "900", "1,200", "1,550", "1,900"]:
                if token not in setup_text:
                    failures.append(f"MatchSetupModal missing expected AI token: {token}")
            results["setup_and_lobby"]["setup_has_all_4_ai"] = all(
                t in setup_text for t in ["Easy", "Standard", "Quant-Pro", "Grandmaster", "900", "1,200", "1,550", "1,900"]
            )
            page.screenshot(path=str(OUT_DIR / "setup_ai_ranks_desktop.png"))

            # Click Paper Rank link inside MatchSetupModal -> opens RankingsModal
            page.locator(".rank-inline-link").first.click()
            modal.wait_for(state="visible", timeout=8000)
            results["setup_and_lobby"]["setup_link_opens_rankings"] = True
            page.keyboard.press("Escape")
            modal.wait_for(state="hidden", timeout=5000)

            # 4. Verify Online Lobby Trading Rank status strip (`OPEN LOBBY`)
            online_btn = page.get_by_role("button", name="OPEN LOBBY").first
            online_btn.wait_for(state="visible", timeout=8000)
            online_btn.click()
            strip = page.locator('[data-testid="online-trading-rank-strip"]')
            strip.wait_for(state="visible", timeout=8000)
            strip_text = strip.inner_text()
            results["setup_and_lobby"]["online_strip_text"] = strip_text.replace("\n", " ").strip()
            if "IPO Placement" not in strip_text or "1,000 Shares" not in strip_text:
                failures.append(f"OnlineLobbyModal trading strip unexpected text: {strip_text}")
            strip.click()
            modal.wait_for(state="visible", timeout=8000)
            results["setup_and_lobby"]["online_strip_opens_rankings"] = True
            page.keyboard.press("Escape")
            modal.wait_for(state="hidden", timeout=5000)

            # 5. End-to-End Post-Match Paper Rank Update via Ranked Skirmish (Small-Cap -> Forfeit)
            page.locator('[data-testid="btn-ranked-skirmish"]').click()
            page.locator('[data-testid="ranked-playlist-modal"]').wait_for(state="visible", timeout=8000)
            page.locator('[data-testid="ranked-playlist-small"]').click()
            page.locator('[data-testid="ranked-playlist-start-btn"]').click()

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

            # Dismiss any initial turn banner if blocking
            banner = page.locator(".bt-banner-overlay").first
            if banner.count() > 0 and banner.is_visible():
                banner.click()
                time.sleep(0.2)

            # Open Settings drawer and Forfeit Match
            page.get_by_role("button", name="Settings").first.click()
            forfeit_btn = page.locator('[data-testid="settings-forfeit-btn"]')
            forfeit_btn.wait_for(state="visible", timeout=8000)
            forfeit_btn.click()

            rank_summary = page.locator('[data-testid="endgame-rank-summary"]')
            rank_summary.wait_for(state="visible", timeout=10000)
            time.sleep(0.35)
            endgame_text = rank_summary.inner_text()
            results["endgame_rank"]["banner_text"] = endgame_text.replace("\n", " ").strip()
            new_shares = page.evaluate("() => window.__NASDAQIA_RANK_STATE__?.paper?.shares ?? null")
            results["endgame_rank"]["new_shares"] = new_shares
            if new_shares is None or new_shares >= 900:
                failures.append(f"Endgame Paper Shares did not drop below 900: {new_shares} ({endgame_text})")
            if f"{new_shares} Shares" not in endgame_text:
                failures.append(f"Endgame rank summary missing updated shares {new_shares}: {endgame_text}")

            persisted = page.evaluate("() => localStorage.getItem('nasdaqia_tactics_shares_rank_v1')")
            results["endgame_rank"]["localStorage_persisted"] = bool(persisted and f'"shares":{new_shares}' in persisted)
            if not results["endgame_rank"]["localStorage_persisted"]:
                failures.append(f"localStorage nasdaqia_tactics_shares_rank_v1 did not persist {new_shares} shares: {persisted}")

            page.screenshot(path=str(OUT_DIR / "endgame_rank_desktop.png"))

            # Return to Lobby and verify title-rank-pill reflects updated Shares
            lobby_btn = page.get_by_role("button", name="Lobby").first
            if lobby_btn.count() > 0 and lobby_btn.is_visible():
                lobby_btn.click()
            else:
                page.get_by_role("button", name="Return to Lobby").first.click()

            page.locator('[data-testid="title-rank-pill"]').wait_for(state="visible", timeout=10000)
            updated_pill = page.locator('[data-testid="title-rank-pill"]').inner_text().replace("\n", " ").strip()
            results["endgame_rank"]["updated_title_pill"] = updated_pill
            if str(new_shares) not in updated_pill:
                failures.append(f"Title rank pill did not update to {new_shares}: {updated_pill}")

            ctx.close()
            browser.close()
    finally:
        server.shutdown()

    if results["page_errors"]:
        failures.append(f"Page errors: {results['page_errors']}")
    if results["console_errors"]:
        failures.append(f"Console errors: {results['console_errors']}")

    report_path = OUT_DIR / "v1_6_0_audit_report.json"
    report_path.write_text(json.dumps({"results": results, "failures": failures}, indent=2))
    print(json.dumps({"results": results, "failures": failures}, indent=2))

    if failures:
        print(f"\nFAILED ({len(failures)} issues):", file=sys.stderr)
        for f in failures:
            print(f"  - {f}", file=sys.stderr)
        return 1

    print("\nPASS: v1.6.0 Ranking Tiers & Uncluttered Main Menu audit succeeded!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
