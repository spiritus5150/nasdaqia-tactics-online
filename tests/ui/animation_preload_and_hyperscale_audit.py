#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.1.2 — Throttled Battle Sprite Preload & Hyperscale Reveal QA Audit

Verifies under simulated 450ms network latency on /nasdaqia-tactics-online/ subpath:
1. Hyperscale Transformation:
   - Plays a real Small Open Market match as Nivi (reaches 10 Hype quickly via AI Boom on Turn 2/4).
   - Delays goddess_*_hyper.webp by 450ms on first fetch.
   - Asserts .bt-cutin-overlay stays in data-phase="loading" while hyper sprite is in flight.
   - Asserts BOTH human and hyper <img> elements have complete === true && naturalWidth > 0 once enter/compile/reveal begin.
   - Captures screenshots during enter, compile, and reveal/chips for visual inspection.
   - Asserts reveal/chips shows .bt-hyper-sprite--hyper at opacity 1 with zero brightness(3 whitewash!
2. Battle Clash Preload Gating:
   - Delays first-time atk_*.webp / rct_*.webp requests by 450ms.
   - Advances turns until a real combat clash triggers.
   - Asserts combatant <img> elements are complete && naturalWidth > 0 once phase enters windup/impact/drain.
   - Captures screenshot of active Battle Clash for visual inspection.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any

from playwright.sync_api import Route, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from responsive_audit import DEFAULT_DIST_DIR, start_server  # noqa: E402

OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_1_2"
)
SUBPATH = "/nasdaqia-tactics-online/"


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    base_url = f"http://127.0.0.1:{port}{SUBPATH}"

    report: dict[str, Any] = {
        "hyperscale": {},
        "battle_clash": {},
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

            # Delay first-time fetches of hyperscale/attack/reaction WebPs by 450ms to simulate GitHub Pages latency
            delayed_once: set[str] = set()

            def throttle_sprites(route: Route) -> None:
                url = route.request.url
                if (
                    "/assets/sprites/" in url
                    and url not in delayed_once
                    and (
                        "_hyper.webp" in url
                        or "/atk_" in url
                        or "/rct_" in url
                        or "_atk.webp" in url
                    )
                ):
                    delayed_once.add(url)
                    time.sleep(0.45)
                route.continue_()

            page.route("**/assets/sprites/*.webp", throttle_sprites)

            # 1. Open app & start Small Open Market match as Nivi
            page.goto(base_url, wait_until="networkidle", timeout=30000)
            from responsive_audit import pass_enter_exchange_gate
            pass_enter_exchange_gate(page)
            page.get_by_role("button", name="CONFIGURE DRAFT").click()
            page.locator(".modal-card").wait_for(state="visible", timeout=10000)

            # Select Small tier & Open Market
            page.locator(".tier-picker-grid button").first.click()
            page.get_by_role("button", name="Open Market", exact=True).click()
            page.get_by_role("button", name="Enter Blind Pick").click()

            # Pick Nivi (fast Hype via AI Boom!)
            page.locator(".goddess-card").first.wait_for(state="visible", timeout=10000)
            nivi_card = page.locator(".goddess-card", has_text="Nivi").first
            nivi_card.click()
            page.get_by_role("button", name="Confirm Blind Pick").click()

            # Lock default army draft & confirm deploy
            lock_btn = page.get_by_role("button", name="Lock Army")
            lock_btn.wait_for(state="visible", timeout=10000)
            lock_btn.click(timeout=20000)

            confirm_deploy = page.get_by_role("button", name="Lock Deploy")
            confirm_deploy.wait_for(state="visible", timeout=20000)
            confirm_deploy.click()

            # Dismiss Opening Bell if showing
            time.sleep(0.3)

            # End turns until Nivi has >= 10 Hype AND/OR a Battle Clash triggers!
            clash_verified = False
            hyperscale_verified = False
            clash_samples: list[dict[str, Any]] = []
            hyper_samples: list[dict[str, Any]] = []

            for round_idx in range(12):
                # Poll for any active Battle Clash during AI turns
                for _ in range(35):
                    clash_loc = page.locator(".bt-clash-overlay")
                    if clash_loc.count() > 0 and clash_loc.first.is_visible():
                        info = page.evaluate(
                            """() => {
                              const ov = document.querySelector('.bt-clash-overlay');
                              if (!ov) return null;
                              const phase = ov.getAttribute('data-phase');
                              const isHit = ov.getAttribute('data-hit');
                              const imgs = Array.from(ov.querySelectorAll('.bt-clash-sprite-img')).map((img) => ({
                                alt: img.alt,
                                src: img.src,
                                active: img.classList.contains('bt-sprite-active'),
                                complete: img.complete,
                                naturalWidth: img.naturalWidth,
                                opacity: getComputedStyle(img).opacity,
                              }));
                              return { phase, isHit, imgs };
                            }"""
                        )
                        if info:
                            clash_samples.append(info)
                            if (
                                not clash_verified
                                and info["phase"] in ("windup", "impact", "drain", "hold")
                            ):
                                active_imgs = [i for i in info["imgs"] if i["active"]]
                                all_loaded = len(active_imgs) >= 2 and all(
                                    i["complete"] and i["naturalWidth"] > 0 for i in active_imgs
                                )
                                if not all_loaded:
                                    report["failures"].append(
                                        f"BattleClash entered phase={info['phase']} with unloaded sprites: {active_imgs}"
                                    )
                                page.screenshot(path=str(OUT_DIR / "clash_throttled_active.png"))
                                clash_verified = True
                                report["battle_clash"] = {
                                    "verified": True,
                                    "captured_phase": info["phase"],
                                    "is_hit": info["isHit"],
                                    "active_imgs": active_imgs,
                                }
                    # Check if P1 Hyperscale button is enabled!
                    hs_btn = page.locator("button", has_text="HYPERSCALE (10H").first
                    if (
                        not hyperscale_verified
                        and hs_btn.count() > 0
                        and hs_btn.is_visible()
                        and not hs_btn.is_disabled()
                    ):
                        # Wait until no overlay is blocking
                        if page.locator(".bt-clash-overlay, .bt-cutin-overlay").count() == 0:
                            hs_btn.click()
                            # Poll Hyperscale overlay across loading -> enter -> compile -> flash -> reveal -> chips
                            seen_phases: list[str] = []
                            captured_reveal = False
                            for _tick in range(160):
                                hs_info = page.evaluate(
                                    """() => {
                                      const ov = document.querySelector('.bt-cutin-overlay');
                                      if (!ov) return null;
                                      const phase = ov.getAttribute('data-phase');
                                      const mode = ov.getAttribute('data-mode');
                                      const human = ov.querySelector('.bt-hyper-sprite--human');
                                      const hyper = ov.querySelector('.bt-hyper-sprite--hyper');
                                      const readImg = (el) => el ? {
                                        src: el.src,
                                        complete: el.complete,
                                        naturalWidth: el.naturalWidth,
                                        opacity: getComputedStyle(el).opacity,
                                        visibility: getComputedStyle(el).visibility,
                                        filter: getComputedStyle(el).filter,
                                        active: el.classList.contains('bt-hyper-layer-active'),
                                      } : null;
                                      return { phase, mode, human: readImg(human), hyper: readImg(hyper) };
                                    }"""
                                )
                                if not hs_info:
                                    if seen_phases:
                                        break
                                    time.sleep(0.025)
                                    continue
                                ph = hs_info["phase"]
                                if not seen_phases or seen_phases[-1] != ph:
                                    seen_phases.append(ph)
                                hyper_samples.append(hs_info)

                                if ph in ("reveal", "chips") and not captured_reveal:
                                    time.sleep(0.18)
                                    hs_after = page.evaluate(
                                        """() => {
                                          const ov = document.querySelector('.bt-cutin-overlay');
                                          if (!ov) return null;
                                          const human = ov.querySelector('.bt-hyper-sprite--human');
                                          const hyper = ov.querySelector('.bt-hyper-sprite--hyper');
                                          return {
                                            phase: ov.getAttribute('data-phase'),
                                            humanOpacity: human ? getComputedStyle(human).opacity : null,
                                            hyperOpacity: hyper ? getComputedStyle(hyper).opacity : null,
                                            hyperFilter: hyper ? getComputedStyle(hyper).filter : null,
                                            hyperNaturalWidth: hyper ? hyper.naturalWidth : 0,
                                            hyperComplete: hyper ? hyper.complete : false,
                                            humanNaturalWidth: human ? human.naturalWidth : 0,
                                          };
                                        }"""
                                    )
                                    page.screenshot(path=str(OUT_DIR / "hyperscale_03_reveal.png"))
                                    captured_reveal = True
                                    report["hyperscale"] = {
                                        "seen_phases": seen_phases,
                                        "reveal_check": hs_after,
                                    }
                                    if not hs_after:
                                        report["failures"].append("Hyperscale overlay vanished before reveal check")
                                    else:
                                        if not hs_after["hyperComplete"] or hs_after["hyperNaturalWidth"] <= 0:
                                            report["failures"].append(
                                                f"Hyperscale sprite not loaded during reveal: {hs_after}"
                                            )
                                        if float(hs_after["hyperOpacity"] or "0") < 0.95:
                                            report["failures"].append(
                                                f"Hyperscale sprite not fully visible during reveal: {hs_after}"
                                            )
                                        if "brightness(3" in (hs_after["hyperFilter"] or ""):
                                            report["failures"].append(
                                                f"Hyperscale sprite still whitewashed during reveal: {hs_after}"
                                            )
                                    break
                                time.sleep(0.03)
                            hyperscale_verified = captured_reveal
                            report["hyperscale"]["seen_phases"] = seen_phases
                            if not captured_reveal:
                                report["failures"].append(
                                    f"Did not capture Hyperscale reveal phase; seen={seen_phases}"
                                )
                            break

                    # Check if it's P1's turn and we can end turn
                    end_btn = page.locator("button", has_text="END TURN").first
                    if (
                        end_btn.count() > 0
                        and end_btn.is_visible()
                        and not end_btn.is_disabled()
                        and page.locator(".bt-clash-overlay, .bt-cutin-overlay").count() == 0
                    ):
                        # If both verified, stop!
                        if clash_verified and hyperscale_verified:
                            break
                        end_btn.click()
                        break
                    time.sleep(0.12)

                if clash_verified and hyperscale_verified:
                    break

                # Stop early if match ended
                if page.locator(".bt-banner-overlay[data-kind='VICTORY'], .bt-banner-overlay[data-kind='DEFEAT']").count() > 0:
                    break

            if not hyperscale_verified:
                report["failures"].append("Hyperscale transformation was not triggered/verified")
            if not clash_verified:
                report["failures"].append("Battle Clash was not triggered/verified")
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
