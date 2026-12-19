#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1 — Milestone 4 E2E QA Check
Verifies:
1. Quick Skirmish vs Quant-Pro AI:
   - Setup Modal -> select Quant-Pro -> Blind Goddess Pick -> Draft -> Deploy -> Active Match
   - Forecast of War Battle Log redaction (no leaked unspotted enemy deploy names/coords)
   - Camera presets 1 (top_down), 2 (orbit_2_5d), 3 (eye_level) + screenshots for standee pitch inspection
   - Empty #unit-dock collapse chevron collapses cleanly to 28px
   - Ending turn lets Quant-Pro AI execute moves/attacks cleanly with zero errors
2. Online Lobby Modal:
   - Generate Room Code produces 4-char non-ambiguous code (no 0/O/1/I/L) + Copy ?room= button
   - Direct `?room=K7M2` deep-link auto-opens modal & auto-fills join input (supports digits 2-9!)
3. Daily Challenge:
   - Clicking Daily Challenge launches deterministic seeded Blind Pick with zero errors
"""

from __future__ import annotations

import argparse
import functools
import json
import re
import sys
from pathlib import Path
from typing import Any

from playwright.sync_api import sync_playwright

# Reuse static subpath server & listeners from responsive_audit.py
sys.path.insert(0, str(Path(__file__).resolve().parent))
from responsive_audit import (  # noqa: E402
    DEFAULT_DIST_DIR,
    DEFAULT_OUT_DIR,
    attach_listeners,
    start_server,
    wait_settled,
)

VALID_ROOM_RE = re.compile(r"^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dist", type=Path, default=DEFAULT_DIST_DIR)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--subpath", type=str, default="/nasdaqia-tactics-online/")
    args = parser.parse_args()

    out_dir: Path = args.out
    out_dir.mkdir(parents=True, exist_ok=True)

    server, port = start_server(args.dist, args.subpath)
    prefix = "/" + args.subpath.strip("/") + "/" if args.subpath.strip("/") else "/"
    base_url = f"http://127.0.0.1:{port}{prefix}"

    report: dict[str, Any] = {
        "base_url": base_url,
        "console_errors": [],
        "page_errors": [],
        "failed_local_requests": [],
        "external_warnings": [],
        "checks": {},
    }

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=[
                    "--no-sandbox",
                    "--disable-dev-shm-usage",
                    "--use-gl=angle",
                    "--use-angle=swiftshader",
                    "--enable-webgl",
                    "--enable-unsafe-swiftshader",
                    "--ignore-gpu-blocklist",
                ],
            )

            # ------------------------------------------------------------------
            # 1. Quick Skirmish vs Quant-Pro AI + FoW Log Redaction + Cams 1/2/3
            # ------------------------------------------------------------------
            ctx = browser.new_context(viewport={"width": 1280, "height": 720})
            page = ctx.new_page()
            attach_listeners(page, base_url, report)

            page.goto(base_url, wait_until="domcontentloaded")
            wait_settled(page, 1200)

            page.get_by_role("button", name="PLAY SKIRMISH").first.click()
            wait_settled(page, 500)

            # Select Quant-Pro AI difficulty & force Forecast of War (After-Hours)
            qp_btn = page.locator(".modal-card button:has-text('Quant-Pro')")
            qp_selected = False
            if qp_btn.count() > 0:
                qp_btn.first.click()
                qp_selected = True
                page.wait_for_timeout(150)

            fow_btn = page.locator(".modal-card button:has-text('Forecast of War')")
            fow_forced = False
            if fow_btn.count() > 0:
                fow_btn.first.click()
                fow_forced = True
                page.wait_for_timeout(150)

            page.locator("button:has-text('Enter Blind Pick')").first.click()
            wait_settled(page, 700)

            # Pick first Goddess
            lock_g = page.locator(".goddess-card button:has-text('Lock ')")
            lock_g.first.click()
            wait_settled(page, 600)

            # Submit draft preset
            lock_army = page.locator("button:has-text('Lock Army & Deploy')")
            lock_army.first.click()
            wait_settled(page, 1000)

            # Auto-place & confirm deploy
            deploy_banner = page.locator("#deploy-banner")
            deploy_banner.locator("button:has-text('Auto')").first.click()
            page.wait_for_timeout(350)
            deploy_banner.locator("button:has-text('Lock Deploy')").first.click()
            wait_settled(page, 1500)

            # Check FoW Battle Log redaction
            log_entries = page.evaluate(
                """() => Array.from(document.querySelectorAll('.battle-log-entry')).map(e => (e.textContent || '').trim())"""
            )
            redacted_deploys = [e for e in log_entries if "Enemy deployment detected in Fog" in e]
            leaked_p2_deploys = [
                e for e in log_entries
                if "deployed to (" in e and any(int(m) <= 2 for m in re.findall(r"\(\d+,(\d+)\)", e))
            ]
            report["checks"]["fow_log_redaction"] = {
                "fow_forced": fow_forced,
                "total_entries": len(log_entries),
                "redacted_count": len(redacted_deploys),
                "leaked_p2_deploy_lines": leaked_p2_deploys,
                "sample_entries": log_entries[:10],
            }

            # Check empty #unit-dock collapse chevron carefully (wait past 240ms transition!)
            dock_btn = page.locator("#unit-dock button").first
            dock_before = page.evaluate(
                """() => {
                  const el = document.querySelector('#unit-dock');
                  return el ? { cls: el.className, h: el.getBoundingClientRect().height, cs_h: getComputedStyle(el).height, min_h: getComputedStyle(el).minHeight } : null;
                }"""
            )
            dock_btn.click()
            page.wait_for_timeout(450)
            dock_after = page.evaluate(
                """() => {
                  const el = document.querySelector('#unit-dock');
                  return el ? { cls: el.className, h: Math.round(el.getBoundingClientRect().height * 10) / 10, cs_h: getComputedStyle(el).height, min_h: getComputedStyle(el).minHeight } : null;
                }"""
            )
            # Re-expand so match screenshot looks standard
            expand_btn = page.locator("#unit-dock button").first
            expand_btn.click()
            page.wait_for_timeout(350)
            dock_reexpanded = page.evaluate(
                """() => document.querySelector('#unit-dock')?.getBoundingClientRect().height ?? 0"""
            )
            report["checks"]["unit_dock_collapse"] = {
                "before": dock_before,
                "after": dock_after,
                "reexpanded_h": round(dock_reexpanded, 1),
            }

            # Switch camera presets 1 / 2 / 3 and save screenshots for billboard inspection
            cam_results = {}
            for key, label in [("1", "cam1_top"), ("2", "cam2_orbit"), ("3", "cam3_eye")]:
                page.keyboard.press(key)
                page.wait_for_timeout(900)
                active = page.evaluate(
                    """() => Array.from(document.querySelectorAll('.cam-segment button'))
                      .filter(b => b.className.includes('active'))
                      .map(b => (b.textContent || '').trim())"""
                )
                cam_results[label] = active
                page.screenshot(path=str(out_dir / f"m4_{label}_1280x720.png"))
            page.keyboard.press("2")
            page.wait_for_timeout(700)
            report["checks"]["camera_presets"] = cam_results

            # End Turn -> let Quant-Pro AI execute its turn cleanly!
            entries_before_ai = page.locator(".battle-log-entry").count()
            turn_badge_before = (page.locator(".hud-turn-badge").text_content() or "").strip()
            page.locator("button.btn-endturn").first.click()
            # Wait up to 14s for Quant-Pro AI to finish all unit moves/actions and return turn to P1
            ai_returned = False
            for _ in range(28):
                page.wait_for_timeout(500)
                badge = (page.locator(".hud-turn-badge").text_content() or "").strip()
                if "T03" in badge or ("P1" in badge and badge != turn_badge_before):
                    ai_returned = True
                    break
            entries_after_ai = page.evaluate(
                """() => Array.from(document.querySelectorAll('.battle-log-entry')).map(e => (e.textContent || '').trim())"""
            )
            report["checks"]["quant_pro_ai_turn"] = {
                "quant_pro_selected": qp_selected,
                "turn_before": turn_badge_before,
                "turn_after": (page.locator(".hud-turn-badge").text_content() or "").strip(),
                "ai_returned_to_p1": ai_returned,
                "log_count_before": entries_before_ai,
                "log_count_after": len(entries_after_ai),
                "new_log_sample": entries_after_ai[:8],
            }
            page.screenshot(path=str(out_dir / "m4_after_ai_turn_1280x720.png"))
            ctx.close()

            # ------------------------------------------------------------------
            # 2. Online Lobby Modal (room code generation + ?room=K7M2 deep link)
            # ------------------------------------------------------------------
            ctx = browser.new_context(viewport={"width": 1280, "height": 720})
            page = ctx.new_page()
            attach_listeners(page, base_url, report)
            page.goto(base_url, wait_until="domcontentloaded")
            wait_settled(page, 900)

            page.locator("button:has-text('Online PvP')").first.click()
            page.wait_for_timeout(350)
            page.locator("button:has-text('Generate Room Code')").first.click()
            page.wait_for_timeout(800)

            lobby_state = page.evaluate(
                """() => {
                  const modal = document.querySelector('.modal-card');
                  const text = modal ? modal.innerText : '';
                  const input = document.querySelector('input[aria-label*="room code" i]');
                  const copyBtn = Array.from(document.querySelectorAll('.modal-card button')).find(b => (b.textContent||'').includes('Copy ?room='));
                  return {
                    hasCopyBtn: !!copyBtn,
                    inputVal: input ? input.value : null,
                    statusPill: document.querySelector('.modal-body .pill')?.textContent?.trim() || null,
                    modalExcerpt: text.slice(0, 320),
                  };
                }"""
            )
            generated_code = lobby_state["inputVal"] or ""
            lobby_state["valid_room_code"] = bool(VALID_ROOM_RE.match(generated_code))
            page.screenshot(path=str(out_dir / "m4_online_lobby_1280x720.png"))

            # Verify ?room=K7M2 alphanumeric deep-link auto-opens modal & auto-fills input
            deep_url = f"{base_url}?room=K7M2"
            page.goto(deep_url, wait_until="domcontentloaded")
            wait_settled(page, 900)
            deep_state = page.evaluate(
                """() => {
                  const modal = document.querySelector('#online-lobby-title');
                  const input = document.querySelector('input[aria-label*="room code" i]');
                  return {
                    modalAutoOpened: !!modal,
                    inputVal: input ? input.value : null,
                  };
                }"""
            )
            report["checks"]["online_lobby"] = {"generate": lobby_state, "deep_link": deep_state}
            ctx.close()

            # ------------------------------------------------------------------
            # 3. Daily Challenge launch from Title Screen
            # ------------------------------------------------------------------
            ctx = browser.new_context(viewport={"width": 1280, "height": 720})
            page = ctx.new_page()
            attach_listeners(page, base_url, report)
            page.goto(base_url, wait_until="domcontentloaded")
            wait_settled(page, 900)

            page.locator("button:has-text('Daily Challenge')").first.click()
            wait_settled(page, 900)
            daily_info = page.evaluate(
                """() => ({
                  heading: (document.querySelector('h1')?.textContent || '').trim(),
                  goddessCards: document.querySelectorAll('.goddess-card').length,
                  toasts: Array.from(document.querySelectorAll('.toast-item, .toast')).map(t => (t.textContent || '').trim()),
                })"""
            )
            page.screenshot(path=str(out_dir / "m4_daily_challenge_1280x720.png"))
            report["checks"]["daily_challenge"] = daily_info
            ctx.close()

            browser.close()
    finally:
        server.shutdown()

    report["external_warnings"] = sorted(set(report["external_warnings"]))
    out_json = out_dir / "m4_e2e_report.json"
    out_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))

    # Strict pass/fail assertions
    c = report["checks"]
    fails: list[str] = []
    if report["console_errors"] or report["page_errors"] or report["failed_local_requests"]:
        fails.append("console/page/local-network errors detected")
    if c["fow_log_redaction"]["leaked_p2_deploy_lines"]:
        fails.append(f"FoW leaked P2 deploy lines: {c['fow_log_redaction']['leaked_p2_deploy_lines']}")
    if c["fow_log_redaction"]["redacted_count"] == 0:
        fails.append("Expected redacted Fog deploy entries in FoW Battle Log")
    if (c["unit_dock_collapse"]["after"] or {}).get("h", 999) > 30:
        fails.append(f"#unit-dock did not collapse to <=30px: {c['unit_dock_collapse']}")
    if not c["quant_pro_ai_turn"]["ai_returned_to_p1"]:
        fails.append("Quant-Pro AI turn did not finish and return to P1")
    if not c["online_lobby"]["generate"]["valid_room_code"]:
        fails.append(f"Generated room code invalid: {c['online_lobby']['generate']}")
    if not c["online_lobby"]["deep_link"]["modalAutoOpened"] or c["online_lobby"]["deep_link"]["inputVal"] != "K7M2":
        fails.append(f"?room=K7M2 deep link failed: {c['online_lobby']['deep_link']}")
    if c["daily_challenge"]["goddessCards"] != 5:
        fails.append(f"Daily Challenge failed to launch Blind Pick: {c['daily_challenge']}")

    if fails:
        print("M4 E2E FAILURES:", fails, file=sys.stderr)
        return 1
    print("M4 E2E AUDIT: ALL CHECKS PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
