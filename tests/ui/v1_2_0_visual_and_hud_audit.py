#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.2.0 — Visual Biomes, Post-FX, Popping 2.5D Props,
Alpha-Only Monetized Flank, and Always-Visible Hype Counter QA Audit.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from responsive_audit import DEFAULT_DIST_DIR, pass_enter_exchange_gate, start_server  # noqa: E402

OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_2_0"
)
SUBPATH = "/nasdaqia-tactics-online/"


def start_hotseat_match(
    page: Page,
    base_url: str,
    p1_goddess: str,
    p2_goddess: str,
) -> None:
    page.goto(base_url, wait_until="networkidle", timeout=30000)
    pass_enter_exchange_gate(page)
    page.get_by_role("button", name="Local Hotseat").first.click()

    def dismiss_curtain() -> None:
        time.sleep(0.2)
        curtain_btn = page.locator(".privacy-curtain button").first
        try:
            if curtain_btn.count() > 0 and curtain_btn.is_visible():
                curtain_btn.click()
                time.sleep(0.2)
        except Exception:
            pass

    # P1 Blind Pick
    page.locator(".goddess-card").first.wait_for(state="visible", timeout=10000)
    page.locator(".goddess-card", has_text=p1_goddess).first.click()
    page.get_by_role("button", name="Confirm Blind Pick").click()
    dismiss_curtain()

    # P2 Blind Pick
    page.locator(".goddess-card").first.wait_for(state="visible", timeout=10000)
    page.locator(".goddess-card", has_text=p2_goddess).first.click()
    page.get_by_role("button", name="Confirm Blind Pick").click()
    dismiss_curtain()

    # P1 Draft & P2 Draft
    for _ in range(2):
        dismiss_curtain()
        lock_btn = page.get_by_role("button", name="Lock Army")
        lock_btn.wait_for(state="visible", timeout=10000)
        lock_btn.click()
        dismiss_curtain()

    # P1 Deploy & P2 Deploy
    for _ in range(2):
        dismiss_curtain()
        deploy_btn = page.get_by_role("button", name="Lock Deploy")
        deploy_btn.wait_for(state="visible", timeout=15000)
        deploy_btn.click()
        dismiss_curtain()

    dismiss_curtain()

    page.locator("canvas").first.wait_for(state="visible", timeout=15000)
    # Wait for Opening Bell banner to clear and textures/backdrops to settle
    time.sleep(1.5)


def start_ai_match_on_map(
    page: Page,
    base_url: str,
    tier_idx: int,
    map_label: str,
    market_mode: str,
) -> None:
    page.goto(base_url, wait_until="networkidle", timeout=30000)
    pass_enter_exchange_gate(page)
    page.get_by_role("button", name="CONFIGURE DRAFT").click()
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

    lock_btn = page.get_by_role("button", name="Lock Army")
    lock_btn.wait_for(state="visible", timeout=10000)
    lock_btn.click()

    deploy_btn = page.get_by_role("button", name="Lock Deploy")
    deploy_btn.wait_for(state="visible", timeout=15000)
    deploy_btn.click()

    page.locator("canvas").first.wait_for(state="visible", timeout=15000)
    time.sleep(1.6)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    base_url = f"http://127.0.0.1:{port}{SUBPATH}"

    report: dict[str, Any] = {
        "micro_vs_micro": {},
        "alpha_vs_micro": {},
        "maps": {},
        "console_errors": [],
        "page_errors": [],
        "local_404s": [],
        "failures": [],
    }

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=[
                    "--use-gl=angle",
                    "--use-angle=swiftshader",
                    "--enable-unsafe-swiftshader",
                    "--ignore-gpu-blocklist",
                ],
            )
            context = browser.new_context(viewport={"width": 1280, "height": 720})
            page = context.new_page()

            page.on(
                "console",
                lambda msg: report["console_errors"].append(msg.text)
                if msg.type == "error"
                and "fonts.googleapis.com" not in msg.text
                and "ERR_CERT_AUTHORITY_INVALID" not in msg.text
                else None,
            )
            page.on("pageerror", lambda err: report["page_errors"].append(str(err)))
            page.on(
                "response",
                lambda res: report["local_404s"].append(f"{res.status} {res.url}")
                if res.url.startswith(f"http://127.0.0.1:{port}") and res.status >= 400
                else None,
            )

            # ---------------------------------------------------------------
            # 1. Micro vs Micro — ZERO Monetized Flank + Always-Visible Hype Counter
            # ---------------------------------------------------------------
            start_hotseat_match(page, base_url, "Micro", "Micro")
            micro_check = page.evaluate(
                """() => {
                  const monetizedEls = document.querySelectorAll('.is-monetized').length;
                  const flanksText = document.querySelector('#hud-flanks')?.textContent || '';
                  const logText = document.querySelector('.battle-log-list')?.textContent || '';
                  const hypeEl = document.querySelector('[data-testid="hud-hype-counter"]');
                  const hypeRect = hypeEl ? hypeEl.getBoundingClientRect() : null;
                  const overflowX = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
                  return {
                    monetizedEls,
                    flanksHasDollar: flanksText.includes('$'),
                    logHasMonetized: /Monetized Flank/i.test(logText),
                    hypeVisible: Boolean(hypeRect && hypeRect.width > 0 && hypeRect.height > 0),
                    hypeText: hypeEl?.textContent?.trim() || '',
                    overflowX,
                  };
                }"""
            )
            report["micro_vs_micro"]["desktop"] = micro_check
            page.screenshot(path=str(OUT_DIR / "micro_vs_micro_desktop.png"))
            if micro_check["monetizedEls"] != 0 or micro_check["flanksHasDollar"] or micro_check["logHasMonetized"]:
                report["failures"].append(f"Micro vs Micro leaked Monetized Flank: {micro_check}")
            if not micro_check["hypeVisible"] or "HYPE" not in micro_check["hypeText"]:
                report["failures"].append(f"Desktop Hype counter missing: {micro_check}")
            if micro_check["overflowX"] > 0:
                report["failures"].append(f"Desktop overflowX > 0: {micro_check}")

            # Check Mobile Portrait (390x844) Hype counter & 0px overflow on same live match
            page.set_viewport_size({"width": 390, "height": 844})
            time.sleep(0.5)
            mob_check = page.evaluate(
                """() => {
                  const hypeEl = document.querySelector('[data-testid="mobile-hype-counter"]');
                  const r = hypeEl ? hypeEl.getBoundingClientRect() : null;
                  const topBar = document.querySelector('.mobile-top-bar');
                  return {
                    hypeVisible: Boolean(r && r.width > 0 && r.height > 0),
                    hypeText: hypeEl?.textContent?.trim() || '',
                    overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
                    topBarOverflowX: topBar ? Math.max(0, topBar.scrollWidth - topBar.clientWidth) : -1,
                    monetizedEls: document.querySelectorAll('.is-monetized').length,
                  };
                }"""
            )
            report["micro_vs_micro"]["mobile_portrait"] = mob_check
            page.screenshot(path=str(OUT_DIR / "micro_vs_micro_mobile.png"))
            if not mob_check["hypeVisible"] or mob_check["overflowX"] > 0 or mob_check["topBarOverflowX"] > 0:
                report["failures"].append(f"Mobile portrait Hype/overflow issue: {mob_check}")

            # Restore Desktop 1280x720
            page.set_viewport_size({"width": 1280, "height": 720})
            time.sleep(0.3)

            # ---------------------------------------------------------------
            # 2. Alpha vs Micro — Monetized Flank MUST appear on exactly 1 flank
            # ---------------------------------------------------------------
            start_hotseat_match(page, base_url, "Alpha", "Micro")
            alpha_check = page.evaluate(
                """() => {
                  const hudFlanksMon = document.querySelectorAll('#hud-flanks .is-monetized').length;
                  const topCpMon = document.querySelectorAll('.hud-cp-strip .is-monetized').length;
                  const flanksText = document.querySelector('#hud-flanks')?.textContent || '';
                  return {
                    hudFlanksMon,
                    topCpMon,
                    flanksHasDollar: flanksText.includes('$'),
                  };
                }"""
            )
            report["alpha_vs_micro"] = alpha_check
            if alpha_check["hudFlanksMon"] != 1 or alpha_check["topCpMon"] != 1 or not alpha_check["flanksHasDollar"]:
                report["failures"].append(f"Alpha vs Micro did not show Monetized Flank: {alpha_check}")

            # ---------------------------------------------------------------
            # 3. Capture 6 Diverse Map Biomes (2.5D Orbit + Bloom + Popping Props)
            # ---------------------------------------------------------------
            showcase_maps = [
                (0, "Data Center Bridges", "Forecast of War", "map_02_data_center_night.png"),
                (0, "Garage Startup", "Open Market", "map_03_garage_startup_day.png"),
                (1, "IPO Trading Floor", "Open Market", "map_04_ipo_trading_floor_day.png"),
                (1, "Cloud Campus", "Open Market", "map_05_cloud_campus_day.png"),
                (2, "Fab Foundry", "Forecast of War", "map_06_fab_foundry_night.png"),
                (2, "Metaverse Plaza", "Forecast of War", "map_07_metaverse_plaza_night.png"),
            ]
            for tier_idx, label, mode, fname in showcase_maps:
                start_ai_match_on_map(page, base_url, tier_idx, label, mode)
                canvas_ok = page.evaluate(
                    """() => {
                      const c = document.querySelector('canvas');
                      return Boolean(c && c.width > 100 && c.height > 100);
                    }"""
                )
                page.screenshot(path=str(OUT_DIR / fname))
                report["maps"][label] = {"mode": mode, "canvas_ok": canvas_ok, "screenshot": fname}
                if not canvas_ok:
                    report["failures"].append(f"Canvas missing/collapsed on {label}")

            if report["console_errors"]:
                report["failures"].append(f"Console errors: {report['console_errors']}")
            if report["page_errors"]:
                report["failures"].append(f"Page errors: {report['page_errors']}")
            if report["local_404s"]:
                report["failures"].append(f"Local 404s: {report['local_404s']}")

            browser.close()
    finally:
        server.shutdown()
        server.server_close()

    (OUT_DIR / "audit_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 1 if report["failures"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
