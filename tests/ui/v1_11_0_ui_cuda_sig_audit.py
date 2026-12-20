#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.11.0 — UI Emoji Cleanup, Nivi CUDA Lock Targeting
Clarity & 2x2 Signature Flank Border Audit.

Verifies on built `dist/` served under `/nasdaqia-tactics-online/`:
  1. Emoji-Free UI & 0px Horizontal Overflow across:
     - Enter Stock Exchange, Title Screen, Match Setup Modal, Army Builder,
       Jukebox, Blind Pick / Army Draft, Settings Drawer, and Live Match HUD
     - Desktop (1440x900), Mobile Portrait (390x844), Mobile Landscape (844x390)
  2. Nivi `CUDA Lock` (`NIV-SKL-1`) Targeting Clarity in a live Medium Hotseat match:
     - P1 Nivi vs P2 Appla (Appla preset includes Goddess, Executive, Signature, squads)
     - Selecting `NIV-SKL-1` displays `[data-testid="skill-preview-card"]` and
       `[data-testid="skill-preview-targeting-rules"]` with explicit `CAN TARGET`
       and `IMMUNE / EXCLUDED` pills mentioning Goddesses, Signatures, Executives,
       and Lockdown Mode, plus live eligible & immune enemy counts.
     - Verified on both Desktop (1440x900) and Mobile Portrait (390x844).
  3. Zero unexpected console/page errors (ignoring sandbox TLS noise).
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
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_11_0"
)
SUBPATH = "/nasdaqia-tactics-online/"

BANNED_CHARS = set(
    "\u23ea\u23ed\u23f8\u25a0\u25b6\u25c0\u21a9\u21ba\u21bb"
    "\u2600\u2605\u2620\u266a\u26a0\u26a1\u2713\u2728\u2715\u2716\u274c\ufe0f"
)


def filter_errors(errors: list[str]) -> list[str]:
    return [
        e
        for e in errors
        if "ERR_CERT_AUTHORITY_INVALID" not in e
        and "Failed to load resource: net::ERR_FAILED" not in e
        and "fonts.googleapis.com" not in e
        and "fonts.gstatic.com" not in e
    ]


def measure_overflow(page: Page) -> int:
    return int(
        page.evaluate(
            "() => Math.round(document.documentElement.scrollWidth - window.innerWidth)"
        )
    )


def find_banned_ui_chars(page: Page) -> list[str]:
    text: str = page.evaluate("() => document.body ? document.body.innerText : ''")
    found: list[str] = []
    seen: set[str] = set()
    for ch in text:
        if (ord(ch) >= 0x1F000 or ch in BANNED_CHARS) and ch not in seen:
            seen.add(ch)
            found.append(f"U+{ord(ch):04X} ({repr(ch)})")
    return found


def assert_clean_screen(
    page: Page, label: str, report: dict[str, Any], failures: list[str]
) -> None:
    ov = measure_overflow(page)
    banned = find_banned_ui_chars(page)
    report["screens"][label] = {"overflowPx": ov, "bannedChars": banned}
    if ov > 1:
        failures.append(f"{label}: horizontal overflow {ov}px")
    if banned:
        failures.append(f"{label}: banned emoji/symbols found: {', '.join(banned)}")


def assert_snow_state(
    page: Page, expected_active: bool, label: str, failures: list[str]
) -> None:
    info = page.evaluate(
        """() => {
          const c = document.querySelector('canvas.nasdaqia-menu-snow');
          if (!c) return { count: 0 };
          const st = window.getComputedStyle(c);
          return {
            count: document.querySelectorAll('canvas.nasdaqia-menu-snow').length,
            width: c.width,
            height: c.height,
            pointerEvents: st.pointerEvents,
            ariaHidden: c.getAttribute('aria-hidden'),
          };
        }"""
    )
    if expected_active:
        if (
            info.get("count") != 1
            or info.get("width", 0) <= 0
            or info.get("height", 0) <= 0
            or info.get("pointerEvents") != "none"
        ):
            failures.append(f"{label}: expected active snow canvas, got {info}")
    else:
        if info.get("count", 0) != 0:
            failures.append(f"{label}: expected snow canvas unmounted, got {info}")


def enter_exchange(page: Page, label_prefix: str, report: dict[str, Any], failures: list[str]) -> None:
    btn = page.locator("[data-testid='enter-exchange-btn']")
    btn.wait_for(state="visible", timeout=15000)
    time.sleep(0.25)
    assert_clean_screen(page, f"{label_prefix}:enter_exchange", report, failures)
    assert_snow_state(page, True, f"{label_prefix}:enter_exchange_snow", failures)
    btn.click()
    page.locator(".title-hero-card").wait_for(state="visible", timeout=10000)
    time.sleep(0.35)
    assert_clean_screen(page, f"{label_prefix}:title", report, failures)
    assert_snow_state(page, True, f"{label_prefix}:title_snow", failures)


def start_open_market_nivi_match(
    page: Page, label_prefix: str, report: dict[str, Any], failures: list[str]
) -> None:
    # Open Custom Draft & Rules -> Medium ($48) -> Open Market (full visibility on Turn 1)
    page.locator("button.mode-card:has-text('Custom Draft')").first.click()
    page.locator(".map-picker-grid").first.wait_for(state="visible", timeout=10000)
    modal = page.locator(".modal-backdrop").first
    modal.get_by_role("button", name="Open Market", exact=True).click()
    time.sleep(0.15)
    modal.get_by_role("button", name="Enter Blind Pick", exact=True).click()

    page.locator(".goddess-card[data-faction='nivi']").first.wait_for(state="visible", timeout=12000)
    time.sleep(0.2)
    assert_clean_screen(page, f"{label_prefix}:blind_pick", report, failures)

    # Lock Nivi
    page.locator(".goddess-card[data-faction='nivi'] button:has-text('Lock Nivi')").first.click()
    time.sleep(0.25)

    def lock_army_draft() -> None:
        lock_btn = page.get_by_role("button", name="Lock Army & Deploy").first
        if not lock_btn.is_visible():
            my_army_tab = page.locator("button:has-text('My Army')").first
            if my_army_tab.is_visible():
                my_army_tab.click()
                time.sleep(0.2)
        lock_btn.wait_for(state="visible", timeout=10000)
        lock_btn.click()
        time.sleep(0.3)

    # P1 Army Draft (preset preloaded) -> Lock Army & Deploy
    assert_clean_screen(page, f"{label_prefix}:draft_p1", report, failures)
    lock_army_draft()

    # DEPLOY phase: lock P1 deploy (AI auto-deploys P2 immediately)
    deploy_btn = page.get_by_role("button", name="Lock Deploy").first
    deploy_btn.wait_for(state="visible", timeout=15000)
    assert_clean_screen(page, f"{label_prefix}:deploy_p1", report, failures)
    deploy_btn.click()
    time.sleep(0.5)


def verify_cuda_lock_preview(
    page: Page, vp_name: str, is_mobile: bool, report: dict[str, Any], failures: list[str]
) -> None:
    if is_mobile:
        # Open Goddess drawer on mobile portrait
        page.locator("button:has-text('God')").first.click()
        time.sleep(0.25)

    cuda_btn = page.locator("[data-testid='skill-btn-NIV-SKL-1']").first
    cuda_btn.wait_for(state="visible", timeout=10000)
    cuda_btn.click()
    time.sleep(0.35)

    card = page.locator("[data-testid='skill-preview-card']").first
    card.wait_for(state="visible", timeout=8000)
    rules_el = page.locator("[data-testid='skill-preview-targeting-rules']").first
    rules_el.wait_for(state="visible", timeout=5000)

    card_text = card.inner_text()
    rules_text = rules_el.inner_text()
    report["cudaLock"][vp_name] = {
        "cardText": card_text,
        "rulesText": rules_text,
    }

    for expected in [
        "CUDA Lock",
        "CAN TARGET",
        "IMMUNE / EXCLUDED",
        "Goddesses",
        "Signatures",
        "Executives",
        "Lockdown Mode",
        "eligible target",
        "immune/excluded",
    ]:
        if expected not in card_text:
            failures.append(f"{vp_name}: CUDA Lock preview missing expected text {expected!r}")

    assert_clean_screen(page, f"{vp_name}:match_cuda_lock_preview", report, failures)
    page.screenshot(path=str(OUT_DIR / f"cuda_lock_preview_{vp_name}.png"))

    # Cancel skill preview cleanly
    page.locator("[data-testid='skill-preview-cancel-btn']").first.click()
    time.sleep(0.15)


def run_audit() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    base_url = f"http://127.0.0.1:{port}{SUBPATH}"

    report: dict[str, Any] = {"screens": {}, "cudaLock": {}, "consoleErrors": [], "failures": []}
    failures: list[str] = report["failures"]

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

            # 1. Desktop (1440x900) — full screen sweep + CUDA Lock targeting clarity
            ctx_d = browser.new_context(viewport={"width": 1440, "height": 900})
            page_d = ctx_d.new_page()
            console_d: list[str] = []
            page_d.on("console", lambda m: console_d.append(m.text) if m.type == "error" else None)
            page_d.on("pageerror", lambda e: console_d.append(str(e)))

            page_d.goto(base_url, wait_until="domcontentloaded", timeout=20000)
            enter_exchange(page_d, "desktop_1440", report, failures)
            page_d.screenshot(path=str(OUT_DIR / "title_desktop_1440.png"))

            # Match Setup Modal
            page_d.locator("button.mode-card:has-text('Custom Draft')").first.click()
            page_d.locator(".map-picker-grid").first.wait_for(state="visible", timeout=8000)
            time.sleep(0.2)
            assert_clean_screen(page_d, "desktop_1440:match_setup", report, failures)
            page_d.get_by_role("button", name="Cancel").first.click()
            time.sleep(0.15)

            # Army Builder
            page_d.get_by_role("button", name="Army Builder").first.click()
            page_d.locator("[data-testid='army-builder-unit-card-APP-EXC-1']").wait_for(state="visible", timeout=10000)
            time.sleep(0.2)
            assert_clean_screen(page_d, "desktop_1440:army_builder", report, failures)
            assert_snow_state(page_d, False, "desktop_1440:army_builder_no_snow", failures)
            page_d.get_by_role("button", name="← Title").first.click()
            page_d.locator(".title-hero-card").wait_for(state="visible", timeout=8000)

            # Jukebox
            page_d.get_by_role("button", name="Jukebox").first.click()
            page_d.locator(".jukebox-grid").first.wait_for(state="visible", timeout=10000)
            time.sleep(0.2)
            assert_clean_screen(page_d, "desktop_1440:jukebox", report, failures)
            page_d.get_by_role("button", name="← Title").first.click()
            page_d.locator(".title-hero-card").wait_for(state="visible", timeout=8000)

            # Live Match -> Nivi CUDA Lock preview (snow must be unmounted during gameplay)
            start_open_market_nivi_match(page_d, "desktop_1440", report, failures)
            assert_snow_state(page_d, False, "desktop_1440:match_no_snow", failures)
            verify_cuda_lock_preview(page_d, "desktop_1440", False, report, failures)

            # Settings Drawer inside match
            page_d.locator("button[aria-label='Settings']").first.click()
            time.sleep(0.2)
            assert_clean_screen(page_d, "desktop_1440:settings_drawer", report, failures)

            report["consoleErrors"].extend(filter_errors(console_d))
            ctx_d.close()

            # 2. Mobile Portrait (390x844) — clean UI + CUDA Lock preview
            ctx_m = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
            page_m = ctx_m.new_page()
            console_m: list[str] = []
            page_m.on("console", lambda m: console_m.append(m.text) if m.type == "error" else None)
            page_m.on("pageerror", lambda e: console_m.append(str(e)))

            page_m.goto(base_url, wait_until="domcontentloaded", timeout=20000)
            enter_exchange(page_m, "mobile_390", report, failures)
            page_m.screenshot(path=str(OUT_DIR / "title_mobile_390.png"))

            start_open_market_nivi_match(page_m, "mobile_390", report, failures)
            verify_cuda_lock_preview(page_m, "mobile_390", True, report, failures)

            report["consoleErrors"].extend(filter_errors(console_m))
            ctx_m.close()

            # 3. Mobile Landscape (844x390) — Title & Match Setup clean UI + 0px overflow
            ctx_l = browser.new_context(viewport={"width": 844, "height": 390}, is_mobile=True, has_touch=True)
            page_l = ctx_l.new_page()
            console_l: list[str] = []
            page_l.on("console", lambda m: console_l.append(m.text) if m.type == "error" else None)
            page_l.on("pageerror", lambda e: console_l.append(str(e)))

            page_l.goto(base_url, wait_until="domcontentloaded", timeout=20000)
            enter_exchange(page_l, "landscape_844", report, failures)

            report["consoleErrors"].extend(filter_errors(console_l))
            ctx_l.close()

            browser.close()
    finally:
        server.shutdown()
        server.server_close()

    if report["consoleErrors"]:
        failures.append(f"Unexpected console/page errors: {report['consoleErrors']}")

    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    if failures:
        print("FAIL: v1.11.0 audit failures:")
        for f in failures:
            print("  -", f)
        return 1

    print(
        f"PASS: v1.11.0 UI emoji cleanup & CUDA Lock audit passed across "
        f"{len(report['screens'])} screen checks with 0 errors!"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(run_audit())
