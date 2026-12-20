#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.9.0 — Army Builder Unit Inspector & 2–3 Minute Soundtrack Audit.

Verifies on built `dist/` served under `/nasdaqia-tactics-online/`:
  1. Desktop (1440x900, 1280x720) & Mobile (390x844, 844x390):
     - Enter Stock Exchange -> open ARMY BUILDER with 0px horizontal overflow.
     - Click Executive (`APP-EXC-1` Timmy) -> unit is NOT added on click, Unit Inspector
       displays base stats (HP/ATK/DEF/MOV/RNG/COST), Passive (`Supply Chain`), and
       Active (`ApplaCare+`), then clicking `+ Add to Army` increments roster count by 1.
     - Click Signature (`APP-SIG-1` Rex Studio) -> displays `Blue Bubble` passive and
       `Ultra Margins` active.
     - Click Base Squad with passive (`APP-TNK-3` Ceramic Shieldwall) and standard Base
       Squad (`APP-SOL-1`) -> base stats, traits, and passive/active sections render cleanly.
     - On Mobile (390x844, 844x390), modal inspector opens inside viewport (`overflowX <= 1`),
       supports adding, and closes cleanly.
  2. Jukebox Screen:
     - All 14 tracks render, all 12 looping tracks display `2:` duration pills, and
       clicking Play on `Opening Bell Lounge` and `Subpoena Requiem` starts playback cleanly.
  3. Zero unexpected console/page errors (ignoring sandbox TLS `ERR_CERT_AUTHORITY_INVALID`).
"""

from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from responsive_audit import DEFAULT_DIST_DIR, start_server  # noqa: E402

OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_9_0"
)
SUBPATH = "/nasdaqia-tactics-online/"


def filter_errors(errors: list[str]) -> list[str]:
    return [
        e
        for e in errors
        if "ERR_CERT_AUTHORITY_INVALID" not in e
        and "Failed to load resource: net::ERR_FAILED" not in e
        and "fonts.googleapis.com" not in e
        and "fonts.gstatic.com" not in e
    ]


def enter_exchange(page: Page) -> None:
    btn = page.locator("[data-testid='enter-exchange-btn']")
    btn.wait_for(state="visible", timeout=15000)
    btn.click()
    page.locator(".title-hero-card").wait_for(state="visible", timeout=10000)
    time.sleep(0.25)


def open_army_builder(page: Page) -> None:
    page.get_by_role("button", name="ARMY BUILDER").first.click()
    page.locator("[data-testid='army-builder-unit-card-APP-EXC-1']").wait_for(
        state="visible", timeout=10000
    )
    time.sleep(0.25)


def get_roster_count(page: Page) -> int:
    txt = page.locator(".draft-cart .drawer-header").first.text_content() or ""
    m = re.search(r"ROSTER\s*\((\d+)\)", txt)
    return int(m.group(1)) if m else -1


def measure_overflow(page: Page) -> int:
    return int(
        page.evaluate("() => Math.round(document.documentElement.scrollWidth - window.innerWidth)")
    )


def verify_desktop_builder_and_jukebox(
    page: Page, vp_name: str, report: dict[str, Any], errors: list[str]
) -> None:
    enter_exchange(page)
    open_army_builder(page)

    overflow_builder = measure_overflow(page)
    if overflow_builder > 1:
        errors.append(f"{vp_name}: Army Builder horizontal overflow {overflow_builder}px")

    # Ensure empty prompt appears before clicking any unit
    empty_visible = page.locator("[data-testid='army-builder-inspector-empty']").is_visible()
    if not empty_visible:
        errors.append(f"{vp_name}: expected unit inspector empty prompt on desktop")

    # Click Executive (APP-EXC-1 Timmy) -> should NOT add to roster on card click
    count_before = get_roster_count(page)
    page.locator("[data-testid='army-builder-unit-card-APP-EXC-1']").click()
    insp = page.locator("[data-testid='army-builder-inspector']")
    insp.wait_for(state="visible", timeout=5000)
    count_after_click = get_roster_count(page)
    if count_after_click != count_before:
        errors.append(
            f"{vp_name}: clicking APP-EXC-1 card mutated roster ({count_before} -> {count_after_click})"
        )

    stats_txt = insp.locator("[data-testid='inspector-base-stats']").text_content() or ""
    passive_txt = insp.locator("[data-testid='inspector-passive']").text_content() or ""
    active_txt = insp.locator("[data-testid='inspector-active']").text_content() or ""
    for lbl in ("HP", "ATK", "DEF", "MOV", "RNG", "COST"):
        if lbl not in stats_txt:
            errors.append(f"{vp_name}: missing base stat {lbl} in inspector ({stats_txt!r})")
    if "Supply Chain" not in passive_txt:
        errors.append(f"{vp_name}: missing Timmy passive 'Supply Chain' ({passive_txt!r})")
    if "ApplaCare+" not in active_txt:
        errors.append(f"{vp_name}: missing Timmy active 'ApplaCare+' ({active_txt!r})")

    if vp_name == "desktop_1440x900":
        page.screenshot(path=str(OUT_DIR / "builder_desktop_1440_executive.png"))

    # Add Timmy directly from inspector
    insp.locator("[data-testid='army-builder-inspector-add-btn']").click()
    time.sleep(0.15)
    count_after_add = get_roster_count(page)
    if count_after_add != count_before + 1:
        errors.append(
            f"{vp_name}: inspector Add button did not increment roster ({count_before} -> {count_after_add})"
        )

    # Inspect Signature (APP-SIG-1 Rex Studio)
    page.locator("[data-testid='army-builder-unit-card-APP-SIG-1']").click()
    time.sleep(0.15)
    sig_passive = insp.locator("[data-testid='inspector-passive']").text_content() or ""
    sig_active = insp.locator("[data-testid='inspector-active']").text_content() or ""
    if "Blue Bubble" not in sig_passive or "Ultra Margins" not in sig_active:
        errors.append(
            f"{vp_name}: APP-SIG-1 inspector missing passive/active ({sig_passive!r}, {sig_active!r})"
        )

    # Inspect Base Squad with passive (APP-TNK-3 Ceramic Shieldwall)
    tnk_card = page.locator("[data-testid='army-builder-unit-card-APP-TNK-3']")
    tnk_card.scroll_into_view_if_needed()
    tnk_card.click()
    time.sleep(0.15)
    tnk_passive = insp.locator("[data-testid='inspector-passive']").text_content() or ""
    if "50%" not in tnk_passive:
        errors.append(f"{vp_name}: APP-TNK-3 passive not shown ({tnk_passive!r})")

    # Inspect Standard Base Squad (APP-SOL-1)
    sol_card = page.locator("[data-testid='army-builder-unit-card-APP-SOL-1']")
    sol_card.scroll_into_view_if_needed()
    sol_card.click()
    time.sleep(0.15)
    sol_traits = insp.locator("[data-testid='inspector-traits']").text_content() or ""
    if "Charge" not in sol_traits:
        errors.append(f"{vp_name}: APP-SOL-1 trait 'Charge' not shown ({sol_traits!r})")

    if vp_name == "desktop_1280x720":
        page.screenshot(path=str(OUT_DIR / "builder_desktop_1280.png"))

    # Return to Title -> open Jukebox (only full check on 1440x900)
    jukebox_info: dict[str, Any] = {}
    if vp_name == "desktop_1440x900":
        page.get_by_role("button", name="← Title").click()
        page.locator(".title-hero-card").wait_for(state="visible", timeout=10000)
        page.get_by_role("button", name="JUKEBOX").first.click()
        page.locator("[data-testid='jukebox-duration-mus_title_lobby']").wait_for(
            state="visible", timeout=10000
        )
        time.sleep(0.3)

        dur_pills = page.evaluate(
            """() => {
                const out = {};
                document.querySelectorAll('[data-testid^="jukebox-duration-"]').forEach((el) => {
                    const id = el.getAttribute('data-testid').replace('jukebox-duration-', '');
                    out[id] = (el.textContent || '').trim();
                });
                return out;
            }"""
        )
        jukebox_info["durations"] = dur_pills
        if len(dur_pills) != 14:
            errors.append(f"Jukebox expected 14 tracks, found {len(dur_pills)}")

        looping_2m = [k for k, v in dur_pills.items() if v.startswith("2:")]
        if len(looping_2m) != 12:
            errors.append(
                f"Expected 12 looping tracks with 2:MM durations in Jukebox, got {len(looping_2m)}: {dur_pills}"
            )

        # Play Opening Bell Lounge & Subpoena Requiem
        page.get_by_role("button", name="Play Opening Bell Lounge").click()
        time.sleep(0.35)
        st1 = page.evaluate("() => window.__NASDAQIA_AUDIO_STATE__?.currentTrackId ?? null")
        page.get_by_role("button", name="Play Subpoena Requiem").click()
        time.sleep(0.35)
        st2 = page.evaluate("() => window.__NASDAQIA_AUDIO_STATE__?.currentTrackId ?? null")
        jukebox_info["playedTracks"] = [st1, st2]
        if st1 != "mus_title_lobby" or st2 != "mus_map_antitrust_canyon":
            errors.append(f"Jukebox playback mismatch: st1={st1}, st2={st2}")

        page.screenshot(path=str(OUT_DIR / "jukebox_desktop_1440.png"))

    report["viewports"][vp_name] = {
        "overflowX": overflow_builder,
        "countBefore": count_before,
        "countAfterAdd": count_after_add,
        "jukebox": jukebox_info,
    }


def verify_mobile_builder(
    page: Page, vp_name: str, report: dict[str, Any], errors: list[str]
) -> None:
    enter_exchange(page)
    open_army_builder(page)

    overflow_builder = measure_overflow(page)
    if overflow_builder > 1:
        errors.append(f"{vp_name}: Army Builder horizontal overflow {overflow_builder}px")

    count_before = get_roster_count(page)
    card = page.locator("[data-testid='army-builder-unit-card-APP-EXC-1']")
    card.scroll_into_view_if_needed()
    card.click()

    modal = page.locator("[data-testid='army-builder-inspector-modal']")
    modal.wait_for(state="visible", timeout=5000)
    time.sleep(0.2)

    overflow_modal = measure_overflow(page)
    if overflow_modal > 1:
        errors.append(f"{vp_name}: Inspector modal horizontal overflow {overflow_modal}px")

    insp_text = modal.text_content() or ""
    if "Supply Chain" not in insp_text or "ApplaCare+" not in insp_text:
        errors.append(f"{vp_name}: Mobile modal missing Timmy passive/active")

    page.screenshot(path=str(OUT_DIR / f"builder_{vp_name}_modal.png"))

    # Add from modal & close
    modal.locator("[data-testid='army-builder-inspector-add-btn']").click()
    time.sleep(0.15)
    modal.locator("[data-testid='army-builder-inspector-close']").click()
    modal.wait_for(state="hidden", timeout=5000)

    count_after = get_roster_count(page)
    if count_after != count_before + 1:
        errors.append(
            f"{vp_name}: Mobile modal add failed ({count_before} -> {count_after})"
        )

    report["viewports"][vp_name] = {
        "overflowBuilder": overflow_builder,
        "overflowModal": overflow_modal,
        "countBefore": count_before,
        "countAfter": count_after,
    }


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    base_url = f"http://127.0.0.1:{port}{SUBPATH}"

    report: dict[str, Any] = {"viewports": {}, "errors": []}
    errors: list[str] = []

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

            for vp_name, w, h, mobile in [
                ("desktop_1440x900", 1440, 900, False),
                ("desktop_1280x720", 1280, 720, False),
                ("mobile_390x844", 390, 844, True),
                ("mobile_844x390", 844, 390, True),
            ]:
                ctx = browser.new_context(
                    viewport={"width": w, "height": h},
                    is_mobile=mobile,
                    has_touch=mobile,
                )
                page = ctx.new_page()
                console_errs: list[str] = []
                page.on("pageerror", lambda err: console_errs.append(f"pageerror: {err}"))
                page.on(
                    "console",
                    lambda msg: console_errs.append(f"console.{msg.type}: {msg.text}")
                    if msg.type == "error"
                    else None,
                )
                page.goto(base_url, wait_until="networkidle", timeout=30000)
                if mobile:
                    verify_mobile_builder(page, vp_name, report, errors)
                else:
                    verify_desktop_builder_and_jukebox(page, vp_name, report, errors)

                filtered = filter_errors(console_errs)
                if filtered:
                    errors.append(f"{vp_name}: runtime errors: {filtered}")
                ctx.close()

            browser.close()
    finally:
        server.shutdown()

    report["errors"] = errors
    (OUT_DIR / "v1_9_0_audit_report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))
    if errors:
        print("FAILED:", errors, file=sys.stderr)
        return 1
    print("PASS: v1.9.0 Army Builder unit inspector & 2–3 min soundtrack audit passed with 0 errors!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
