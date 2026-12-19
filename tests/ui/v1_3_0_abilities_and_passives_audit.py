#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.3.0 — Goddess Passive Visibility, Metty's The Algorithm,
and Active Skill Preview-Before-Trigger Playwright QA Audit.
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
from v1_2_0_visual_and_hud_audit import start_hotseat_match  # noqa: E402

OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_3_0"
)
SUBPATH = "/nasdaqia-tactics-online/"


def dismiss_curtain(page: Page) -> None:
    curtain_btn = page.locator(".privacy-curtain button").first
    try:
        if curtain_btn.count() > 0 and curtain_btn.is_visible():
            curtain_btn.click()
            time.sleep(0.15)
    except Exception:
        pass


def dismiss_cutin_or_clash(page: Page) -> None:
    for sel in [".bt-cutin-overlay", ".bt-clash-overlay"]:
        try:
            loc = page.locator(sel).first
            if loc.count() > 0 and loc.is_visible():
                loc.click()
                time.sleep(0.15)
        except Exception:
            pass


def start_mobile_metty_match(page: Page, base_url: str) -> None:
    page.goto(base_url, wait_until="networkidle", timeout=30000)
    pass_enter_exchange_gate(page)
    page.get_by_role("button", name="CONFIGURE DRAFT").first.click()
    page.locator(".modal-card").wait_for(state="visible", timeout=10000)
    enter_btn = page.get_by_role("button", name="Enter Blind Pick").first
    enter_btn.scroll_into_view_if_needed()
    enter_btn.click()

    lock_goddess = page.get_by_role("button", name="Lock Metty").first
    lock_goddess.wait_for(state="attached", timeout=12000)
    lock_goddess.scroll_into_view_if_needed()
    lock_goddess.click()
    time.sleep(0.2)

    my_army_tab = page.get_by_role("button", name="My Army").first
    my_army_tab.wait_for(state="visible", timeout=10000)
    my_army_tab.click()
    time.sleep(0.15)

    lock_btn = page.get_by_role("button", name="Lock Army").first
    lock_btn.wait_for(state="visible", timeout=12000)
    lock_btn.scroll_into_view_if_needed()
    lock_btn.click()

    deploy_btn = page.get_by_role("button", name="Lock Deploy").first
    deploy_btn.wait_for(state="visible", timeout=15000)
    deploy_btn.click()

    page.locator("canvas").first.wait_for(state="visible", timeout=15000)
    time.sleep(1.5)


def end_turn_and_handoff(page: Page) -> None:
    dismiss_cutin_or_clash(page)
    dismiss_curtain(page)
    btn = page.locator(".btn-endturn").first
    btn.wait_for(state="visible", timeout=8000)
    btn.click()
    time.sleep(0.18)
    dismiss_curtain(page)
    time.sleep(0.12)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    base_url = f"http://127.0.0.1:{port}{SUBPATH}"

    report: dict[str, Any] = {
        "desktop_preview": {},
        "desktop_algorithm": {},
        "mobile_preview": {},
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

            # ===============================================================
            # 1. DESKTOP (1280x720) — Preview-Before-Cast & Metty Algorithm
            # ===============================================================
            ctx_desk = browser.new_context(viewport={"width": 1280, "height": 720})
            page = ctx_desk.new_page()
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

            start_hotseat_match(page, base_url, "Metty", "Appla")

            # Check Goddess Passive Card
            passive_card = page.locator('[data-testid="goddess-passive-card"]')
            passive_card.wait_for(state="visible", timeout=8000)
            passive_text_init = passive_card.inner_text()
            hype_before = page.locator('[data-testid="hud-hype-counter"]').inner_text()

            # 1a. Click Boost Post -> opens preview WITHOUT spending Hype
            page.locator('[data-testid="skill-btn-MET-SKL-1"]').click()
            preview = page.locator('[data-testid="skill-preview-card"]')
            preview.wait_for(state="visible", timeout=5000)
            bp_name = page.locator('[data-testid="skill-preview-name"]').inner_text()
            bp_desc = page.locator('[data-testid="skill-preview-desc"]').inner_text()
            hype_while_preview = page.locator('[data-testid="hud-hype-counter"]').inner_text()

            # Cancel leaves Hype unchanged
            page.locator('[data-testid="skill-preview-cancel-btn"]').click()
            time.sleep(0.15)
            preview_closed_after_cancel = preview.count() == 0
            hype_after_cancel = page.locator('[data-testid="hud-hype-counter"]').inner_text()

            # 1b. Click unaffordable Metaverse Meltdown (8H when at 4H) -> STILL opens preview with disabledReason
            page.locator('[data-testid="skill-btn-MET-SKL-3"]').click()
            preview.wait_for(state="visible", timeout=5000)
            mm_desc = page.locator('[data-testid="skill-preview-desc"]').inner_text()
            mm_reason = page.locator('[data-testid="skill-preview-reason"]').inner_text()
            mm_flank_disabled = page.locator('[data-testid="skill-flank-btn-0"]').is_disabled()
            page.screenshot(path=str(OUT_DIR / "v1_3_0_skill_preview_desktop.png"))
            page.locator('[data-testid="skill-preview-cancel-btn"]').click()
            time.sleep(0.15)

            # 1c. Click Boost Post -> Confirm Cast -> spends 3 Hype (4 -> 1) and logs Boost Post
            page.locator('[data-testid="skill-btn-MET-SKL-1"]').click()
            preview.wait_for(state="visible", timeout=5000)
            page.locator('[data-testid="skill-confirm-cast-btn"]').click()
            time.sleep(0.25)
            hype_after_cast = page.locator('[data-testid="hud-hype-counter"]').inner_text()
            log_after_cast = page.locator(".battle-log-list").inner_text()
            desk_overflow = page.evaluate(
                "() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)"
            )

            report["desktop_preview"] = {
                "passive_card_has_algorithm": "THE ALGORITHM" in passive_text_init.upper(),
                "passive_card_has_zero_stacks": "W:+0/-0" in passive_text_init,
                "hype_before": hype_before,
                "hype_while_preview": hype_while_preview,
                "hype_after_cancel": hype_after_cancel,
                "preview_closed_after_cancel": preview_closed_after_cancel,
                "bp_name": bp_name,
                "bp_desc_ok": "+30% ATK" in bp_desc,
                "mm_desc_ok": "30% Max HP" in mm_desc,
                "mm_reason": mm_reason,
                "mm_flank_disabled": mm_flank_disabled,
                "hype_after_cast": hype_after_cast,
                "log_has_boost_post": "Boost Post" in log_after_cast,
                "overflow_x": desk_overflow,
            }

            if not report["desktop_preview"]["passive_card_has_algorithm"]:
                report["failures"].append("Desktop Goddess passive card missing The Algorithm")
            if hype_before != hype_while_preview or hype_before != hype_after_cancel:
                report["failures"].append(
                    f"Preview spent Hype prematurely: before={hype_before}, preview={hype_while_preview}, cancel={hype_after_cancel}"
                )
            if not report["desktop_preview"]["mm_flank_disabled"] or "Need 8 Hype" not in mm_reason:
                report["failures"].append(f"Unaffordable preview check failed: reason={mm_reason}")
            if "1/12" not in hype_after_cast or not report["desktop_preview"]["log_has_boost_post"]:
                report["failures"].append(f"Confirming Boost Post failed: hype={hype_after_cast}")
            if desk_overflow > 0:
                report["failures"].append(f"Desktop overflow_x={desk_overflow}")

            # 1d. Trigger Metty's The Algorithm with real Metaverse Meltdown kills on Center/West flank
            # Cast Metaverse Meltdown repeatedly on West (0) across rounds until a unit dies (4 casts = 120% Max HP true dmg)
            alg_triggered = False
            for _round_step in range(16):
                # Advance P1 -> P2 -> P1 until P1 has >= 8 Hype
                cur_hype_txt = page.locator('[data-testid="hud-hype-counter"]').inner_text()
                if any(f"{h}/12" in cur_hype_txt for h in (8, 9, 10, 11, 12)):
                    page.locator('[data-testid="skill-btn-MET-SKL-3"]').click()
                    page.locator('[data-testid="skill-preview-card"]').wait_for(state="visible", timeout=4000)
                    page.locator('[data-testid="skill-flank-btn-0"]').click()
                    time.sleep(0.3)
                    dismiss_cutin_or_clash(page)
                    time.sleep(0.25)
                    dismiss_cutin_or_clash(page)
                    log_now = page.locator(".battle-log-list").inner_text()
                    if "The Algorithm" in log_now:
                        alg_triggered = True
                        break
                end_turn_and_handoff(page)  # P1 -> P2
                end_turn_and_handoff(page)  # P2 -> P1

            passive_text_after = page.locator('[data-testid="goddess-passive-card"]').inner_text()
            log_text_after = page.locator(".battle-log-list").inner_text()

            # Cycle ready units with Tab until we find a unit with ALG badge in #unit-dock
            alg_badge_found = False
            alg_badge_text = ""
            dock_atk_text = ""
            dock_def_text = ""
            for _ in range(12):
                page.keyboard.press("Tab")
                time.sleep(0.1)
                badge = page.locator('[data-testid="unit-algorithm-badge"]')
                if badge.count() > 0 and badge.first.is_visible():
                    alg_badge_found = True
                    alg_badge_text = badge.first.inner_text()
                    dock_atk_text = page.locator('[data-testid="dock-stat-atk"]').inner_text()
                    dock_def_text = page.locator('[data-testid="dock-stat-def"]').inner_text()
                    break

            page.screenshot(path=str(OUT_DIR / "v1_3_0_algorithm_active_desktop.png"))
            report["desktop_algorithm"] = {
                "alg_triggered_in_log": alg_triggered or ("The Algorithm" in log_text_after),
                "passive_card_after": passive_text_after.replace("\n", " | "),
                "passive_card_shows_next_cp": "Next CP:" in passive_text_after,
                "alg_badge_found": alg_badge_found,
                "alg_badge_text": alg_badge_text,
                "dock_atk_text": dock_atk_text,
                "dock_def_text": dock_def_text,
            }

            if not report["desktop_algorithm"]["alg_triggered_in_log"]:
                report["failures"].append("The Algorithm did not log after Metaverse Meltdown kills")
            if not report["desktop_algorithm"]["passive_card_shows_next_cp"]:
                report["failures"].append("Goddess passive card did not display Next CP bonus after The Algorithm")
            if not alg_badge_found:
                report["failures"].append("Unit dock did not display ALG +N/-N badge on Metty squad after The Algorithm")

            ctx_desk.close()

            # ===============================================================
            # 2. MOBILE PORTRAIT (390x844) — Goddess Passive + Skill Preview
            # ===============================================================
            ctx_mob = browser.new_context(
                viewport={"width": 390, "height": 844},
                has_touch=True,
                is_mobile=True,
            )
            mpage = ctx_mob.new_page()
            mpage.on(
                "console",
                lambda msg: report["console_errors"].append(msg.text)
                if msg.type == "error"
                and "fonts.googleapis.com" not in msg.text
                and "ERR_CERT_AUTHORITY_INVALID" not in msg.text
                else None,
            )
            mpage.on("pageerror", lambda err: report["page_errors"].append(str(err)))

            start_mobile_metty_match(mpage, base_url)

            # Open Goddess drawer via mobile hype pill
            mpage.locator('[data-testid="mobile-hype-counter"]').click()
            mpage.locator('[data-testid="goddess-passive-card"]').wait_for(state="visible", timeout=6000)
            mob_passive_ok = "THE ALGORITHM" in mpage.locator('[data-testid="goddess-passive-card"]').inner_text().upper()

            # Tap Boost Post -> drawer closes, skill-preview-card opens with 0px overflow
            mpage.locator('[data-testid="skill-btn-MET-SKL-1"]').click()
            mpage.locator('[data-testid="skill-preview-card"]').wait_for(state="visible", timeout=5000)
            mob_hype_preview = mpage.locator('[data-testid="mobile-hype-counter"]').inner_text()
            mob_overflow = mpage.evaluate(
                "() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)"
            )
            mpage.screenshot(path=str(OUT_DIR / "v1_3_0_skill_preview_mobile.png"))

            # Confirm cast on mobile
            mpage.locator('[data-testid="skill-confirm-cast-btn"]').click()
            time.sleep(0.25)
            mob_hype_after = mpage.locator('[data-testid="mobile-hype-counter"]').inner_text()

            report["mobile_preview"] = {
                "mob_passive_ok": mob_passive_ok,
                "mob_hype_preview": mob_hype_preview,
                "mob_hype_after": mob_hype_after,
                "overflow_x": mob_overflow,
            }

            if not mob_passive_ok:
                report["failures"].append("Mobile Goddess drawer missing The Algorithm passive card")
            if "4/12" not in mob_hype_preview or "1/12" not in mob_hype_after:
                report["failures"].append(
                    f"Mobile preview/confirm Hype mismatch: preview={mob_hype_preview}, after={mob_hype_after}"
                )
            if mob_overflow > 0:
                report["failures"].append(f"Mobile portrait overflow_x={mob_overflow}")

            ctx_mob.close()
            browser.close()
    finally:
        server.shutdown()

    if report["console_errors"]:
        report["failures"].append(f"Console errors: {report['console_errors']}")
    if report["page_errors"]:
        report["failures"].append(f"Page errors: {report['page_errors']}")
    if report["local_404s"]:
        report["failures"].append(f"Local 404s: {report['local_404s']}")

    out_json = OUT_DIR / "report.json"
    out_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0 if not report["failures"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
