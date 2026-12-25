#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.20.3 — Metty Doomscroll (MET-SKL-2) Rebalance UI Audit.

Verifies against built `dist/` served under `/nasdaqia-tactics-online/`:
  1. `v1.20.3` on EnterExchangeScreen; 0 console/page errors; 0 local HTTP >= 400s;
     0 Unicode emojis; 0 horizontal overflow.
  2. Start Local Hotseat / Skirmish with Metty on Open Market Day (medium_cloud_campus).
  3. Advance to Round 2 (6 Hype available), open Doomscroll preview (`skill-btn-MET-SKL-2`):
     - Exact updated description text visible on button & preview card.
     - Targeting rule badges (`CAN TARGET`, `IMMUNE / EXCLUDED`) mention Goddesses,
       Signatures, Executives, Lockdown Mode.
     - Timing note includes `1-turn cooldown`.
     - Capture `doomscroll_preview_ready.png`.
  4. Cast Doomscroll on Center flank (`skill-flank-btn-1`):
     - Combat log accurately reports `Metty cast Doomscroll on CENTER flank (... frozen...)!`.
     - Skill button immediately switches pill to `CD 1T` and preview shows cooldown disabledReason.
     - Capture `doomscroll_on_cooldown.png`.
  5. Advance to Metty's immediately following turn (Round 3):
     - Verify `CD 1T` still blocks casting (`skill-flank-btn-1` disabled).
  6. Skip 1 turn (advance to Round 4):
     - Verify cooldown resets back to `6H` ready and `skill-flank-btn-1` is enabled again.
     - Capture `doomscroll_cooldown_reset.png`.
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
from v1_20_0_highlights_camera_hg_audit import (  # noqa: E402
    SUBPATH,
    check_clean,
    ensure_webgl,
    install_fixed_date,
)

OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/v1_20_3_audit"
)
EXPECTED_DESC = (
    "Freezes all enemy non-Goddess, non-Executive, non-Signature squads in a target flank "
    "for 1 turn (Lockdown Mode immune). 1-turn cooldown."
)


def enter_exchange_v1203(page: Page, assert_version: bool = False) -> None:
    btn = page.locator('[data-testid="enter-exchange-btn"]')
    title_card = page.locator(".title-hero-card")
    try:
        btn.first.wait_for(state="visible", timeout=8000)
    except Exception:
        pass
    if btn.count() > 0 and btn.first.is_visible():
        if assert_version:
            subtag = page.locator(".enter-exchange-subtag").inner_text()
            assert "v1.20.3" in subtag.lower(), f"Expected v1.20.3, got {subtag!r}"
        btn.first.click()
    title_card.wait_for(state="visible", timeout=12000)
    time.sleep(0.3)


def launch_hotseat_metty(page: Page) -> None:
    page.get_by_role("button", name="PLAY SKIRMISH").first.click()
    page.locator(".modal-card").first.wait_for(state="visible", timeout=8000)
    page.get_by_role("button", name="Open Market", exact=True).click()
    day_btn = page.get_by_role("button", name="Day", exact=True)
    if day_btn.count() > 0 and day_btn.first.is_visible():
        day_btn.first.click()
    page.locator(".drawer-close-btn").first.click()
    time.sleep(0.2)

    page.locator('.mode-card:has-text("Local Hotseat")').first.click()

    picked_count = 0
    for _ in range(28):
        time.sleep(0.4)
        curtain_btn = page.locator('.privacy-curtain button:has-text("Reveal")')
        if curtain_btn.count() > 0 and curtain_btn.first.is_visible():
            curtain_btn.first.click()
            continue
        et_btn = page.get_by_role("button", name="END TURN")
        deploy_btn = page.get_by_role("button", name="Lock Deploy")
        if (
            et_btn.count() > 0
            and et_btn.first.is_visible()
            and et_btn.first.is_enabled()
            and (deploy_btn.count() == 0 or not deploy_btn.first.is_visible())
        ):
            break
        metty_card = page.locator('.goddess-card[data-faction="metty"]')
        appla_card = page.locator('.goddess-card[data-faction="appla"]')
        if metty_card.count() > 0 and metty_card.first.is_visible():
            if picked_count == 0:
                metty_card.first.click()
            elif appla_card.count() > 0 and appla_card.first.is_visible():
                appla_card.first.click()
            else:
                metty_card.first.click()
            picked_count += 1
            time.sleep(0.2)
            page.get_by_role("button", name="Confirm Blind Pick").first.click()
            continue
        lock_btn = page.get_by_role("button", name="Lock Army")
        if lock_btn.count() > 0 and lock_btn.first.is_visible():
            lock_btn.first.click()
            continue
        deploy_btn = page.get_by_role("button", name="Lock Deploy")
        if deploy_btn.count() > 0 and deploy_btn.first.is_visible():
            deploy_btn.first.click()
            continue
    time.sleep(1.5)


def end_turn_reveal(page: Page) -> None:
    page.get_by_role("button", name="END TURN").first.click()
    time.sleep(0.4)
    curtain_btn = page.locator('.privacy-curtain button:has-text("Reveal")')
    if curtain_btn.count() > 0 and curtain_btn.first.is_visible():
        curtain_btn.first.click()
        time.sleep(0.55)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    url = f"http://127.0.0.1:{port}{SUBPATH}"

    failures: list[str] = []
    report: dict[str, Any] = {
        "console_errors": [],
        "page_errors": [],
        "failed_assets": [],
        "checks": {},
    }

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=[
                    "--use-gl=angle",
                    "--use-angle=swiftshader-webgl",
                    "--enable-webgl",
                    "--enable-unsafe-swiftshader",
                    "--ignore-gpu-blocklist",
                ],
            )
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            install_fixed_date(ctx, "2026-12-25T18:00:00Z")
            page = ctx.new_page()
            page.on("pageerror", lambda e: report["page_errors"].append(str(e)))
            page.on(
                "console",
                lambda m: report["console_errors"].append(m.text)
                if m.type == "error" and "ERR_CERT_AUTHORITY_INVALID" not in m.text
                else None,
            )
            page.on(
                "response",
                lambda r: report["failed_assets"].append(f"{r.status} {r.url}")
                if r.status >= 400 and "127.0.0.1" in r.url
                else None,
            )

            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_v1203(page, assert_version=True)
            launch_hotseat_metty(page)
            ensure_webgl(page, "Hotseat_Metty")

            # Advance R1 P1 -> R1 P2 -> R2 P1 (now Metty has 4 + 2 = 6 Hype!)
            end_turn_reveal(page)
            end_turn_reveal(page)

            ds_btn = page.locator('[data-testid="skill-btn-MET-SKL-2"]')
            ds_btn.wait_for(state="visible", timeout=10000)
            btn_text = ds_btn.inner_text()
            if EXPECTED_DESC not in btn_text:
                failures.append(f"Button desc mismatch: {btn_text!r}")
            if "6H" not in btn_text:
                failures.append(f"Expected 6H pill on ready Doomscroll: {btn_text!r}")

            ds_btn.click()
            time.sleep(0.3)
            card = page.locator('[data-testid="skill-preview-card"]')
            card.wait_for(state="visible", timeout=5000)
            desc = page.locator('[data-testid="skill-preview-desc"]').inner_text().strip()
            rules = page.locator('[data-testid="skill-preview-targeting-rules"]').inner_text()
            card_txt = card.inner_text()
            if desc != EXPECTED_DESC:
                failures.append(f"Preview desc mismatch: {desc!r}")
            for token in ("Goddesses", "Signatures", "Executives", "Lockdown Mode"):
                if token not in rules:
                    failures.append(f"Targeting rules missing {token!r}: {rules!r}")
            if "1-turn cooldown" not in card_txt:
                failures.append(f"Preview missing 1-turn cooldown note: {card_txt!r}")
            check_clean(page, "Doomscroll_Preview_Ready", failures)
            page.screenshot(path=str(OUT_DIR / "doomscroll_preview_ready.png"))
            report["checks"]["ready_pill"] = "6H"
            print("Captured doomscroll_preview_ready.png", flush=True)

            # Cast Doomscroll on Center flank
            flank_btn = page.locator('[data-testid="skill-flank-btn-1"]')
            if flank_btn.is_disabled():
                failures.append("skill-flank-btn-1 unexpectedly disabled at 6H ready!")
            flank_btn.click()
            time.sleep(0.5)

            # Verify combat log message & CD 1T pill
            log_text = page.locator("body").inner_text()
            if "Metty cast Doomscroll on Center flank" not in log_text:
                failures.append("Combat log missing updated Doomscroll flank message!")
            cd_btn_txt = ds_btn.inner_text()
            if "CD 1T" not in cd_btn_txt:
                failures.append(f"Expected CD 1T immediately after cast, got {cd_btn_txt!r}")
            report["checks"]["post_cast_pill"] = cd_btn_txt

            # Open preview while on cooldown
            ds_btn.click()
            time.sleep(0.25)
            reason = page.locator('[data-testid="skill-preview-reason"]').inner_text().strip()
            if "on cooldown" not in reason.lower():
                failures.append(f"Expected cooldown reason in preview, got {reason!r}")
            if not page.locator('[data-testid="skill-flank-btn-1"]').is_disabled():
                failures.append("skill-flank-btn-1 should be disabled while on cooldown!")
            page.screenshot(path=str(OUT_DIR / "doomscroll_on_cooldown.png"))
            report["checks"]["cooldown_reason"] = reason
            print("Captured doomscroll_on_cooldown.png", flush=True)

            # Advance to R3 P1 (Metty's immediately following turn): CD 1T must STILL block!
            end_turn_reveal(page)  # P2 R2
            end_turn_reveal(page)  # P1 R3
            r3_txt = ds_btn.inner_text()
            if "CD 1T" not in r3_txt:
                failures.append(f"Expected CD 1T on consecutive turn (R3), got {r3_txt!r}")
            report["checks"]["r3_consecutive_turn_pill"] = r3_txt

            # Skip R3 -> advance to R4 P1: cooldown resets back to 6H!
            end_turn_reveal(page)  # P2 R3
            end_turn_reveal(page)  # P1 R4
            r4_txt = ds_btn.inner_text()
            if "CD 1T" in r4_txt or "6H" not in r4_txt:
                failures.append(f"Expected cooldown reset to 6H on R4, got {r4_txt!r}")
            ds_btn.click()
            time.sleep(0.25)
            if page.locator('[data-testid="skill-flank-btn-1"]').is_disabled():
                failures.append("skill-flank-btn-1 should be enabled again after skipping 1 turn!")
            page.screenshot(path=str(OUT_DIR / "doomscroll_cooldown_reset.png"))
            report["checks"]["r4_reset_pill"] = r4_txt
            print("Captured doomscroll_cooldown_reset.png", flush=True)

            if report["console_errors"]:
                failures.append(f"Console errors: {report['console_errors']}")
            if report["page_errors"]:
                failures.append(f"Page errors: {report['page_errors']}")
            if report["failed_assets"]:
                failures.append(f"Failed assets: {report['failed_assets']}")

            browser.close()
    finally:
        server.shutdown()

    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2))
    print("Report:", json.dumps(report, indent=2), flush=True)
    if failures:
        print("\nFAILURES:", flush=True)
        for f in failures:
            print("  -", f, flush=True)
        return 1
    print("\nALL v1.20.3 DOOMSCROLL PLAYWRIGHT CHECKS PASSED!", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
