#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.6.1 — Goddess Stock-Price +/- Stat Modifier Audit.

Verifies on built `dist/` served under `/nasdaqia-tactics-online/`:
  1. Live `market_state.json`:
       - All 5 Goddess cards display daily close prices ($337.76, $452.15, $282.49,
         $712.46, $141.22), GREEN DAY, and `+1` alongside base ATK & DEF
       - Toggling `Hyper ✨` on Appla updates ATK `16 +1` -> `18 +1` and DEF `5 +1` -> `7 +1`
       - Entering match displays `[data-testid="hud-goddess-market-mod"]` in Match HUD
  2. All 5 Canonical Stock Tiers Mixed Fixture (`page.route("**/data/market_state.json*", ...)`):
       - AAPL +4.25% (`bull_surge` -> `+2`, `+2`, `+1H START`, `is-bull`)
       - MSFT +1.40% (`green_day` -> `+1`, `+1`, `is-bull`)
       - GOOGL +0.15% (`neutral_day` -> `+0`, `+0`, `is-flat`)
       - META -1.65% (`red_day` -> `-1`, `-1`, `is-bear`)
       - NVDA -4.80% (`bear_crash` -> `-2`, `-2`, `is-bear`)
       - Verified across Desktop (1440x900, 1280x720) & Mobile (390x844, 844x390) with 0px overflow
  3. Neutral Market Mode:
       - Toggling Neutral Market (0/0) in Match Setup shows `NEUTRAL` and `+0` on all 5 cards
  4. Saves visual verification screenshots to scratch `qa_v1_6_1/`.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, Route, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from responsive_audit import DEFAULT_DIST_DIR, start_server  # noqa: E402

OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_6_1"
)
SUBPATH = "/nasdaqia-tactics-online/"

MIXED_5TIER_MARKET = {
    "schema_version": "1.1.0",
    "updated_at_iso": "2026-12-19T12:00:00-08:00",
    "market_date": "2026-12-19",
    "source": "scheduled_push",
    "is_market_holiday": False,
    "market_session": "open",
    "fog_of_war_active": False,
    "stale_after_hours": 78,
    "vix": {
        "close": 17.50,
        "prev_close": 18.00,
        "change_pct": -2.78,
        "regime": "normal",
    },
    "tickers": {
        "appla": {
            "symbol": "AAPL",
            "close": 348.90,
            "prev_close": 334.68,
            "daily_change_pct": 4.25,
            "trend_5d_pct": 6.10,
            "buff_tier": "bull_surge",
        },
        "micro": {
            "symbol": "MSFT",
            "close": 458.50,
            "prev_close": 452.17,
            "daily_change_pct": 1.40,
            "trend_5d_pct": 2.20,
            "buff_tier": "green_day",
        },
        "alpha": {
            "symbol": "GOOGL",
            "close": 282.91,
            "prev_close": 282.49,
            "daily_change_pct": 0.15,
            "trend_5d_pct": 0.40,
            "buff_tier": "neutral_day",
        },
        "metty": {
            "symbol": "META",
            "close": 700.70,
            "prev_close": 712.46,
            "daily_change_pct": -1.65,
            "trend_5d_pct": -2.10,
            "buff_tier": "red_day",
        },
        "nivi": {
            "symbol": "NVDA",
            "close": 134.44,
            "prev_close": 141.22,
            "daily_change_pct": -4.80,
            "trend_5d_pct": -7.50,
            "buff_tier": "bear_crash",
        },
    },
    "fallback_defaults": {
        "vix_close": 18.0,
        "vix_regime": "normal",
        "daily_change_pct": 0.0,
        "trend_5d_pct": 0.0,
        "buff_tier": "neutral_day",
    },
}


def enter_exchange_if_gated(page: Page) -> None:
    btn = page.locator('[data-testid="enter-exchange-btn"]')
    if btn.count() > 0 and btn.first.is_visible():
        btn.first.click()
        page.locator(".title-hero-card").wait_for(state="visible", timeout=10000)
        time.sleep(0.2)


def open_blind_pick(page: Page, neutral: bool = False) -> None:
    page.get_by_role("button", name="CONFIGURE DRAFT").first.click()
    modal = page.locator(".modal-card").first
    modal.wait_for(state="visible", timeout=8000)
    if neutral:
        toggle = modal.locator("button.toggle-switch").nth(2)
        if toggle.get_attribute("aria-checked") != "true":
            toggle.click()
    page.get_by_role("button", name="Enter Blind Pick").click()
    page.locator(".goddess-card").first.wait_for(state="visible", timeout=10000)
    time.sleep(0.25)


def collect_card_metrics(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => {
            const keys = ['appla', 'micro', 'alpha', 'metty', 'nivi'];
            const cards = {};
            for (const k of keys) {
                const strip = document.querySelector(`[data-testid="goddess-market-impact-${k}"]`);
                const atk = document.querySelector(`[data-testid="goddess-stat-atk-${k}"]`);
                const def = document.querySelector(`[data-testid="goddess-stat-def-${k}"]`);
                cards[k] = {
                    stripText: strip ? strip.innerText.replace(/\\s+/g, ' ').trim() : '',
                    stripClass: strip ? strip.className : '',
                    atkText: atk ? atk.innerText.replace(/\\s+/g, ' ').trim() : '',
                    atkClass: atk ? atk.className : '',
                    defText: def ? def.innerText.replace(/\\s+/g, ' ').trim() : '',
                    defClass: def ? def.className : '',
                };
            }
            const legend = document.querySelector('[data-testid="goddess-market-legend"]');
            return {
                overflowX: Math.round(document.documentElement.scrollWidth - window.innerWidth),
                legendText: legend ? legend.innerText.replace(/\\s+/g, ' ').trim() : '',
                cards,
            };
        }"""
    )


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    url = f"http://127.0.0.1:{port}{SUBPATH}"

    results: dict[str, Any] = {
        "live": {},
        "mixed_5tiers": {},
        "neutral": {},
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

            # 1. Live market_state.json + Hyper toggle + Match HUD badge
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()
            attach_error_listeners(page)
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page)
            open_blind_pick(page, neutral=False)

            live_metrics = collect_card_metrics(page)
            results["live"]["pick"] = live_metrics
            if live_metrics["overflowX"] > 0:
                failures.append(f"live 1440x900 overflowX={live_metrics['overflowX']}")

            expected_prices = {
                "appla": "$337.76",
                "micro": "$452.15",
                "alpha": "$282.49",
                "metty": "$712.46",
                "nivi": "$141.22",
            }
            for k, price in expected_prices.items():
                c = live_metrics["cards"][k]
                if price not in c["stripText"] or "GREEN DAY" not in c["stripText"]:
                    failures.append(f"live {k} strip missing {price}/GREEN DAY: {c['stripText']}")
                if "+1" not in c["atkText"] or "is-bull" not in c["atkClass"]:
                    failures.append(f"live {k} ATK missing +1/is-bull: {c['atkText']} ({c['atkClass']})")
                if "+1" not in c["defText"] or "is-bull" not in c["defClass"]:
                    failures.append(f"live {k} DEF missing +1/is-bull: {c['defText']} ({c['defClass']})")

            if "16" not in live_metrics["cards"]["appla"]["atkText"] or "5" not in live_metrics["cards"]["appla"]["defText"]:
                failures.append(f"live appla Human base stats mismatch: {live_metrics['cards']['appla']}")

            page.screenshot(path=str(OUT_DIR / "goddess_pick_live_desktop.png"))

            # Toggle Hyper ✨ on Appla card
            appla_card = page.locator('.goddess-card[data-faction="appla"]').first
            appla_card.get_by_role("button", name="Hyper ✨").click()
            time.sleep(0.15)
            hyper_atk = page.locator('[data-testid="goddess-stat-atk-appla"]').inner_text().replace("\n", " ").strip()
            hyper_def = page.locator('[data-testid="goddess-stat-def-appla"]').inner_text().replace("\n", " ").strip()
            results["live"]["appla_hyper"] = {"atk": hyper_atk, "def": hyper_def}
            if "18" not in hyper_atk or "+1" not in hyper_atk:
                failures.append(f"live appla Hyper ATK expected 18 +1, got: {hyper_atk}")
            if "7" not in hyper_def or "+1" not in hyper_def:
                failures.append(f"live appla Hyper DEF expected 7 +1, got: {hyper_def}")

            # Enter match and verify HUD stock badge
            appla_card.get_by_role("button", name="Lock Appla").click()
            lock_btn = page.get_by_role("button", name="Lock Army").first
            lock_btn.wait_for(state="visible", timeout=12000)
            lock_btn.click()
            deploy_btn = page.get_by_role("button", name="Lock Deploy").first
            deploy_btn.wait_for(state="visible", timeout=15000)
            deploy_btn.click()
            hud_mod = page.locator('[data-testid="hud-goddess-market-mod"]')
            hud_mod.wait_for(state="visible", timeout=15000)
            hud_mod_text = hud_mod.inner_text().replace("\n", " ").strip()
            results["live"]["hud_goddess_market_mod"] = hud_mod_text
            if "AAPL" not in hud_mod_text or "+1/+1" not in hud_mod_text:
                failures.append(f"HUD goddess market mod unexpected: {hud_mod_text}")
            ctx.close()

            # 2. Mixed 5-Tier Stock Fixture across all 4 viewports
            def fulfill_mixed(route: Route) -> None:
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps(MIXED_5TIER_MARKET),
                )

            viewports = [
                ("desktop_1440x900", 1440, 900, "goddess_pick_mixed_5tiers_desktop.png"),
                ("desktop_1280x720", 1280, 720, "goddess_pick_mixed_5tiers_1280.png"),
                ("mobile_390x844", 390, 844, "goddess_pick_mixed_mobile.png"),
                ("mobile_844x390", 844, 390, None),
            ]
            expected_mixed = {
                "appla": ("BULL SURGE", "+2", "is-bull", True),
                "micro": ("GREEN DAY", "+1", "is-bull", False),
                "alpha": ("NEUTRAL", "+0", "is-flat", False),
                "metty": ("RED DAY", "-1", "is-bear", False),
                "nivi": ("BEAR CRASH", "-2", "is-bear", False),
            }

            for vp_name, w, h, shot in viewports:
                ctx = browser.new_context(viewport={"width": w, "height": h})
                page = ctx.new_page()
                attach_error_listeners(page)
                page.route("**/data/market_state.json*", fulfill_mixed)
                page.goto(url, wait_until="networkidle", timeout=30000)
                enter_exchange_if_gated(page)
                open_blind_pick(page, neutral=False)
                metrics = collect_card_metrics(page)
                results["mixed_5tiers"][vp_name] = metrics

                if metrics["overflowX"] > 0:
                    failures.append(f"mixed {vp_name}: overflowX={metrics['overflowX']}")
                if "LIVE STOCK IMPACT" not in metrics["legendText"]:
                    failures.append(f"mixed {vp_name}: missing legend text: {metrics['legendText']}")

                for k, (tier_lbl, delta_str, tone_cls, has_hype) in expected_mixed.items():
                    c = metrics["cards"][k]
                    if tier_lbl not in c["stripText"]:
                        failures.append(f"mixed {vp_name} {k} missing {tier_lbl}: {c['stripText']}")
                    if has_hype and "+1H START" not in c["stripText"]:
                        failures.append(f"mixed {vp_name} {k} missing +1H START: {c['stripText']}")
                    if delta_str not in c["atkText"] or tone_cls not in c["atkClass"]:
                        failures.append(f"mixed {vp_name} {k} ATK expected {delta_str}/{tone_cls}: {c['atkText']} ({c['atkClass']})")
                    if delta_str not in c["defText"] or tone_cls not in c["defClass"]:
                        failures.append(f"mixed {vp_name} {k} DEF expected {delta_str}/{tone_cls}: {c['defText']} ({c['defClass']})")

                if shot:
                    page.screenshot(path=str(OUT_DIR / shot))
                ctx.close()

            # 3. Neutral Market Mode check
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()
            attach_error_listeners(page)
            page.route("**/data/market_state.json*", fulfill_mixed)
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page)
            open_blind_pick(page, neutral=True)
            neutral_metrics = collect_card_metrics(page)
            results["neutral"] = neutral_metrics
            if "NEUTRAL MARKET MODE" not in neutral_metrics["legendText"]:
                failures.append(f"neutral mode legend mismatch: {neutral_metrics['legendText']}")
            for k in ["appla", "micro", "alpha", "metty", "nivi"]:
                c = neutral_metrics["cards"][k]
                if "NEUTRAL" not in c["stripText"] or "+0" not in c["atkText"] or "is-flat" not in c["atkClass"]:
                    failures.append(f"neutral {k} mismatch: {c}")
            page.screenshot(path=str(OUT_DIR / "goddess_pick_neutral_desktop.png"))
            ctx.close()

            browser.close()
    finally:
        server.shutdown()

    if results["page_errors"]:
        failures.append(f"Page errors: {results['page_errors']}")
    if results["console_errors"]:
        failures.append(f"Console errors: {results['console_errors']}")

    report_path = OUT_DIR / "v1_6_1_audit_report.json"
    report_path.write_text(json.dumps({"results": results, "failures": failures}, indent=2))
    print(json.dumps({"results": results, "failures": failures}, indent=2))

    if failures:
        print(f"\nFAILED ({len(failures)} issues):", file=sys.stderr)
        for f in failures:
            print(f"  - {f}", file=sys.stderr)
        return 1

    print("\nPASS: v1.6.1 Goddess Stock-Price +/- Stat Modifier audit succeeded!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
