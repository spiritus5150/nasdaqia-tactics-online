#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.16.0 — Wave 4 Master Live UI & QA Judge.

Runs a single sequential Playwright browser against built `dist/` served under
`/nasdaqia-tactics-online/` (with non-127.0.0.1 URLs routed to 204) and verifies:
  1. Desktop (1280x800), Mobile Portrait (390x844), Mobile Landscape (844x390):
     0px horizontal overflow (scrollWidth <= clientWidth) across screens.
  2. Version & Entry:
     - EnterExchangeScreen: v1.16.0, dynamic board & track counts.
     - TitleScreen: v1.16.0, dynamic counts.
     - RankingsModal: v1.16.0, no stale v1.1.0.
  3. Permanent Trader Handle Lock (via setMockAccountForTest):
     unlocked warning -> confirm box -> Go Back -> Confirm Permanent Handle ->
     LOCKED badge & removed form.
  4. Wave 2 Confirmed UI Fixes:
     - UX-01: SettingsDrawer renders above .screen-overlay (z-index + hit-test).
     - UX-02: .ticker-popover portals to document.body and opens cleanly above page.
     - UX-03: Mobile (390x844) Codex card tap opens modal/sheet detail in viewport.
     - UX-04: Mid-match SettingsDrawer disables Jukebox button with explanatory note.
     - UX-06: Pressing '?' while RankingsModal is open does NOT leak HelpModal;
              Escape closes topmost modal only.
     - UX-11 / QA-NEW-01: Empty ReplayViewerScreen disables playback controls and
              hides 'STATE HASH OK'.
     - QA-NEW-02: Active LIVE track button in JukeboxScreen has clear contrast.
  5. Live Match & Battle Clash:
     - Start Skirmish, select unit, move, undo, End Turn & AI turn completes cleanly,
       hover enemy for CombatForecastCard, trigger triggerSquadModelDropTest for
       3-model unit (3->2 cutout swap + -1 MODEL badge).
  6. Hygiene:
     0 console errors, 0 page errors, 0 failed local requests, 0 Unicode emojis.
"""

from __future__ import annotations

import http.server
import json
import math
import re
import socketserver
import sys
import threading
import urllib.request
from pathlib import Path
from playwright.sync_api import Page, sync_playwright

REPO_ROOT = Path(__file__).resolve().parents[2]
DIST_DIR = REPO_ROOT / "dist"
MOUNT_PREFIX = "/nasdaqia-tactics-online/"
SHOTS_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/v1_16_0_audit/judge_shots"
)
SHOTS_DIR.mkdir(parents=True, exist_ok=True)

EMOJI_RE = re.compile(
    "["
    "\U0001F300-\U0001F9FF"
    "\U0001FA00-\U0001FAFF"
    "\U00002600-\U000026FF"
    "\U00002700-\U000027BF"
    "]"
)


class SubpathHandler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path: str) -> str:
        clean = path.split("?", 1)[0].split("#", 1)[0]
        prefix = "/nasdaqia-tactics-online"
        if clean == prefix or clean == prefix + "/":
            rel = "index.html"
        elif clean.startswith(prefix + "/"):
            rel = clean[len(prefix) + 1 :]
        else:
            rel = clean.lstrip("/")
        return str((DIST_DIR / rel).resolve())

    def log_message(self, format: str, *args) -> None:
        pass


def start_server():
    httpd = socketserver.TCPServer(("127.0.0.1", 0), SubpathHandler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


def fetch_json(url: str) -> dict | list:
    with urllib.request.urlopen(url, timeout=10) as resp:
        assert resp.status == 200, f"HTTP {resp.status} for {url}"
        return json.loads(resp.read().decode("utf-8"))


def assert_no_emojis(page: Page, label: str) -> None:
    text = page.evaluate("() => document.body.innerText || ''")
    m = EMOJI_RE.search(text)
    assert not m, f"Found unexpected Unicode emoji {m.group(0)!r} in {label}"


def assert_zero_overflow(page: Page, label: str) -> None:
    metrics = page.evaluate(
        """() => ({
            scrollW: document.documentElement.scrollWidth,
            clientW: document.documentElement.clientWidth,
            innerW: window.innerWidth,
            innerH: window.innerHeight,
        })"""
    )
    assert metrics["scrollW"] <= metrics["clientW"], (
        f"Horizontal overflow in {label}: scrollWidth={metrics['scrollW']} > clientWidth={metrics['clientW']} "
        f"(viewport {metrics['innerW']}x{metrics['innerH']})"
    )


def parse_rgb(css_color: str) -> tuple[float, float, float, float]:
    m = re.match(r"rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)", css_color or "")
    if not m:
        return (0.0, 0.0, 0.0, 1.0)
    return (
        float(m.group(1)),
        float(m.group(2)),
        float(m.group(3)),
        float(m.group(4)) if m.group(4) is not None else 1.0,
    )


def relative_luminance(rgb: tuple[float, float, float]) -> float:
    def lin(c: float) -> float:
        s = c / 255.0
        return s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4

    return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2])


def contrast_ratio(fg: tuple[float, float, float], bg: tuple[float, float, float]) -> float:
    l1 = relative_luminance(fg)
    l2 = relative_luminance(bg)
    hi, lo = max(l1, l2), min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)


def start_skirmish_match(page: Page) -> None:
    page.get_by_role("button", name="PLAY SKIRMISH").first.click()
    page.wait_for_timeout(400)

    small_btn = page.locator(".modal-card button:has-text('Small')").first
    if small_btn.count() > 0 and small_btn.is_visible():
        small_btn.click()
        page.wait_for_timeout(150)
    open_btn = page.locator(".modal-card button:has-text('Open Market')").first
    if open_btn.count() > 0 and open_btn.is_visible():
        open_btn.click()
        page.wait_for_timeout(150)

    enter_pick = page.locator("button:has-text('Enter Blind Pick')").first
    enter_pick.wait_for(state="visible", timeout=8000)
    enter_pick.click()
    page.wait_for_timeout(600)

    lock_g = page.locator(".goddess-card button:has-text('Lock ')").first
    lock_g.wait_for(state="visible", timeout=8000)
    lock_g.click()
    page.wait_for_timeout(600)

    lock_army = page.locator("button:has-text('Lock Army & Deploy')").first
    lock_army.wait_for(state="visible", timeout=8000)
    lock_army.click()
    page.wait_for_timeout(900)

    deploy_banner = page.locator("#deploy-banner")
    deploy_banner.wait_for(state="visible", timeout=10000)
    deploy_banner.locator("button:has-text('Auto')").first.click()
    page.wait_for_timeout(350)
    deploy_banner.locator("button:has-text('Lock Deploy')").first.click()
    page.wait_for_timeout(1200)

    page.wait_for_function(
        "() => Array.isArray(window.__NASDAQIA_STANDEE_STATS__) && window.__NASDAQIA_STANDEE_STATS__.length >= 4",
        timeout=15000,
    )


def main() -> int:
    assert DIST_DIR.is_dir(), f"dist/ missing at {DIST_DIR}"
    httpd, port = start_server()
    base_url = f"http://127.0.0.1:{port}{MOUNT_PREFIX}"

    # Load canonical JSON counts from dist/data/
    maps_index = fetch_json(f"{base_url}data/maps/index.json")
    music_manifest = fetch_json(f"{base_url}data/music_manifest.json")
    units_json = fetch_json(f"{base_url}data/units.json")
    units_list = units_json.get("units", units_json) if isinstance(units_json, dict) else units_json
    units_by_id = {u["id"]: u for u in units_list}

    all_maps = maps_index.get("maps", maps_index) if isinstance(maps_index, dict) else maps_index
    expected_tracks = len(music_manifest.get("tracks", music_manifest) if isinstance(music_manifest, dict) else music_manifest)
    print(f"[judge] Expected dynamic counts: total_maps={len(all_maps)}, tracks={expected_tracks}, units={len(units_by_id)}")

    console_errors: list[str] = []
    page_errors: list[str] = []
    failed_local: list[str] = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(
                viewport={"width": 1280, "height": 800},
                ignore_https_errors=True,
            )
            page = context.new_page()

            # Route all non-127.0.0.1 URLs to 204
            page.route(
                re.compile(r"^https?://(?!127\.0\.0\.1)"),
                lambda route: route.fulfill(status=204, body=""),
            )

            page.on(
                "console",
                lambda msg: console_errors.append(msg.text) if msg.type == "error" else None,
            )
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on(
                "response",
                lambda res: failed_local.append(f"{res.status} {res.url}")
                if res.url.startswith(f"http://127.0.0.1:{port}/") and res.status >= 400
                else None,
            )

            # ================================================================
            # 1. EnterExchangeScreen — v1.16.0 & Dynamic Counts
            # ================================================================
            page.goto(base_url, wait_until="networkidle")
            page.wait_for_selector('[data-testid="enter-exchange-btn"]', timeout=15000)
            page.wait_for_timeout(400)
            enter_subtag = page.locator(".enter-exchange-subtag").inner_text().strip()
            enter_body = page.evaluate("() => document.body.innerText || ''")
            assert "v1.16.0" in enter_subtag.lower(), f"Expected v1.16.0 on EnterExchangeScreen, got {enter_subtag!r}"
            m_boards = re.search(r"(\d+)\s+Boards", enter_body)
            assert m_boards, f"Missing dynamic '<N> Boards' on EnterExchangeScreen: {enter_body!r}"
            shown_boards = int(m_boards.group(1))
            assert 10 <= shown_boards <= len(all_maps), (
                f"Unexpected EnterExchange board count {shown_boards} (total maps={len(all_maps)})"
            )
            assert f"{expected_tracks} Original Tracks" in enter_body, (
                f"Expected '{expected_tracks} Original Tracks' on EnterExchangeScreen"
            )
            assert_zero_overflow(page, "EnterExchangeScreen Desktop 1280x800")
            assert_no_emojis(page, "EnterExchangeScreen")
            page.screenshot(path=str(SHOTS_DIR / "01_enter_exchange_desktop.png"))
            print(f"[PASS] EnterExchangeScreen: {enter_subtag!r}, {shown_boards} Boards, {expected_tracks} Original Tracks")

            # ================================================================
            # 2. TitleScreen — v1.16.0 & Dynamic Counts
            # ================================================================
            page.click('[data-testid="enter-exchange-muted-btn"]')
            page.wait_for_selector('[data-testid="title-rank-pill"]', timeout=15000)
            page.wait_for_timeout(300)
            title_subtag = page.locator(".title-subtag").inner_text().strip()
            title_body = page.evaluate("() => document.body.innerText || ''")
            assert "v1.16.0" in title_subtag.lower(), f"Expected v1.16.0 on TitleScreen, got {title_subtag!r}"
            assert f"{shown_boards} Maps" in title_body, (
                f"Expected '{shown_boards} Maps' on TitleScreen to match EnterExchange dynamic count"
            )
            assert f"{expected_tracks} Tracks" in title_body, f"Expected '{expected_tracks} Tracks' on TitleScreen"
            assert_zero_overflow(page, "TitleScreen Desktop 1280x800")
            assert_no_emojis(page, "TitleScreen")
            page.screenshot(path=str(SHOTS_DIR / "02_title_desktop.png"))
            print(f"[PASS] TitleScreen: {title_subtag!r}, dynamic counts verified")

            # ================================================================
            # 3. RankingsModal (v1.16.0, no v1.1.0) + UX-06 ('?' & Escape)
            # ================================================================
            page.click('[data-testid="title-rank-pill"]')
            page.wait_for_selector('[data-testid="rankings-modal"]', timeout=10000)
            rankings_text = page.locator('[data-testid="rankings-modal"]').inner_text()
            assert "v1.16.0" in rankings_text.lower(), "Expected v1.16.0 in RankingsModal"
            assert "v1.1.0" not in rankings_text.lower(), "Stale v1.1.0 found in RankingsModal"
            assert_no_emojis(page, "RankingsModal")

            # UX-06: Pressing '?' while RankingsModal is open must NOT open HelpModal
            page.keyboard.press("?")
            page.wait_for_timeout(250)
            assert page.locator("#help-modal-title").count() == 0, "UX-06 FAIL: HelpModal leaked when pressing '?' inside RankingsModal!"
            page.screenshot(path=str(SHOTS_DIR / "03_rankings_modal_ux06.png"))

            # Escape closes RankingsModal cleanly
            page.keyboard.press("Escape")
            page.wait_for_selector('[data-testid="rankings-modal"]', state="detached", timeout=5000)
            assert page.locator("#help-modal-title").count() == 0, "UX-06 FAIL: HelpModal visible after closing RankingsModal"

            # Verify '?' still works on TitleScreen and Escape closes it
            page.keyboard.press("?")
            page.wait_for_selector("#help-modal-title", timeout=5000)
            page.keyboard.press("Escape")
            page.wait_for_selector("#help-modal-title", state="detached", timeout=5000)
            print("[PASS] RankingsModal (v1.16.0, no v1.1.0) + UX-06 ('?' suppressed in modal, Escape closes topmost)")

            # ================================================================
            # 4. Permanent Trader Handle Lock (AccountModal)
            # ================================================================
            ok = page.evaluate(
                "() => window.__NASDAQIA_DEBUG__.setMockAccountForTest({ signedIn: true, handle: 'NewTrader', handleLocked: false })"
            )
            assert ok is True, "setMockAccountForTest failed"

            page.click('[data-testid="title-account-btn"]')
            page.wait_for_selector('[data-testid="account-modal"]', timeout=10000)
            account_text = page.locator('[data-testid="account-modal"]').inner_text()
            assert "v1.16.0" in account_text, "Expected v1.16.0 in AccountModal"
            assert "permanent for now" in account_text.lower(), "Missing permanent handle warning banner"
            assert page.locator('[data-testid="trader-handle-form"]').is_visible()
            assert page.locator('[data-testid="trader-handle-locked"]').count() == 0

            # Submit -> confirm box -> Go Back
            page.fill('[data-testid="trader-handle-input"]', "AlphaBull_99")
            page.click('[data-testid="trader-handle-save-btn"]')
            page.wait_for_selector('[data-testid="trader-handle-confirm-box"]', timeout=5000)
            assert "@AlphaBull_99" in page.locator('[data-testid="trader-handle-confirm-box"]').inner_text()
            page.click('[data-testid="trader-handle-cancel-btn"]')
            page.wait_for_selector('[data-testid="trader-handle-form"]', timeout=5000)
            assert page.locator('[data-testid="trader-handle-confirm-box"]').count() == 0

            # Re-submit -> Confirm Permanent Handle -> LOCKED badge & removed form
            page.fill('[data-testid="trader-handle-input"]', "WallSt_Legend")
            page.click('[data-testid="trader-handle-save-btn"]')
            page.wait_for_selector('[data-testid="trader-handle-confirm-box"]', timeout=5000)
            page.click('[data-testid="trader-handle-confirm-btn"]')
            page.wait_for_selector('[data-testid="trader-handle-locked"]', timeout=5000)
            assert page.locator('[data-testid="trader-handle-form"]').count() == 0, "Form should be removed after lock"
            assert page.locator('[data-testid="trader-handle-input"]').count() == 0, "Input should be removed after lock"
            locked_text = page.locator('[data-testid="trader-handle-locked"]').inner_text()
            assert "LOCKED" in locked_text and "@WallSt_Legend" in locked_text
            assert_no_emojis(page, "AccountModal locked")
            page.screenshot(path=str(SHOTS_DIR / "04_account_handle_locked.png"))
            page.keyboard.press("Escape")
            page.wait_for_selector('[data-testid="account-modal"]', state="detached", timeout=5000)
            print("[PASS] Permanent Trader Handle Lock flow verified (@WallSt_Legend LOCKED)")

            # ================================================================
            # 5. UX-01: SettingsDrawer renders above .screen-overlay
            # ================================================================
            page.locator('button[aria-label="Settings"]').first.click()
            page.wait_for_selector(".desktop-drawer-panel", timeout=5000)
            ux01 = page.evaluate(
                """() => {
                    const panel = document.querySelector('.desktop-drawer-panel');
                    const backdrop = panel ? panel.parentElement : null;
                    const overlay = document.querySelector('.screen-overlay');
                    const r = panel.getBoundingClientRect();
                    const cx = r.left + r.width / 2;
                    const cy = r.top + Math.min(r.height / 2, 160);
                    const hit = document.elementFromPoint(cx, cy);
                    return {
                        panelZ: getComputedStyle(panel).zIndex,
                        backdropZ: backdrop ? getComputedStyle(backdrop).zIndex : '',
                        overlayZ: overlay ? getComputedStyle(overlay).zIndex : '',
                        hitInsidePanel: Boolean(hit && panel.contains(hit)),
                        rect: { x: r.x, y: r.y, w: r.width, h: r.height },
                    };
                }"""
            )
            assert ux01["hitInsidePanel"], f"UX-01 FAIL: SettingsDrawer occluded by overlay: {ux01}"
            assert_no_emojis(page, "SettingsDrawer")
            page.screenshot(path=str(SHOTS_DIR / "05_settings_drawer_ux01.png"))
            page.keyboard.press("Escape")
            page.wait_for_selector(".desktop-drawer-panel", state="detached", timeout=5000)
            print(f"[PASS] UX-01: SettingsDrawer above .screen-overlay (backdropZ={ux01['backdropZ']}, overlayZ={ux01['overlayZ']}, hitInsidePanel=True)")

            # ================================================================
            # 6. UX-02: .ticker-popover portals to document.body above page
            # ================================================================
            ticker_pt = page.evaluate(
                """() => {
                    const items = Array.from(document.querySelectorAll('.ticker-item'));
                    for (const el of items) {
                        const r = el.getBoundingClientRect();
                        if (r.width > 20 && r.left >= 220 && r.right <= window.innerWidth - 40) {
                            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
                        }
                    }
                    const fallback = items[0].getBoundingClientRect();
                    return { x: fallback.left + fallback.width / 2, y: fallback.top + fallback.height / 2 };
                }"""
            )
            page.mouse.click(ticker_pt["x"], ticker_pt["y"])
            page.wait_for_selector(".ticker-popover", timeout=5000)
            ux02 = page.evaluate(
                """() => {
                    const pop = document.querySelector('.ticker-popover');
                    const r = pop.getBoundingClientRect();
                    const cx = r.left + r.width / 2;
                    const cy = r.top + r.height / 2;
                    const hit = document.elementFromPoint(cx, cy);
                    return {
                        parentTag: pop.parentElement ? pop.parentElement.tagName : '',
                        isDirectBodyChild: pop.parentElement === document.body,
                        hitInsidePopover: Boolean(hit && pop.contains(hit)),
                        inViewport: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight,
                        rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
                    };
                }"""
            )
            assert ux02["isDirectBodyChild"], f"UX-02 FAIL: .ticker-popover not portaled to document.body: {ux02}"
            assert ux02["hitInsidePopover"], f"UX-02 FAIL: .ticker-popover occluded: {ux02}"
            assert ux02["inViewport"], f"UX-02 FAIL: .ticker-popover outside viewport: {ux02}"
            page.screenshot(path=str(SHOTS_DIR / "06_ticker_popover_ux02.png"))
            page.click('button[aria-label="Close quote details"]')
            page.wait_for_selector(".ticker-popover", state="detached", timeout=5000)
            print(f"[PASS] UX-02: .ticker-popover portaled to document.body & unobstructed")

            # ================================================================
            # 7. UX-11 / QA-NEW-01: Empty ReplayViewerScreen
            # ================================================================
            page.locator("button:has-text('Replays')").first.click()
            page.wait_for_selector("h1:has-text('REPLAY VIEWER')", timeout=10000)
            replay_text = page.evaluate("() => document.body.innerText || ''")
            assert "NO REPLAY SELECTED" in replay_text, "Expected empty replay prompt"
            assert "STATE HASH OK" not in replay_text, "UX-11 FAIL: STATE HASH OK shown with no replay selected!"
            replay_controls = page.evaluate(
                """() => {
                    const dock = document.querySelector('.replay-scrubber-dock');
                    const btns = Array.from(dock.querySelectorAll('button')).map(b => ({
                        text: (b.textContent || '').trim(),
                        disabled: b.disabled,
                    }));
                    const slider = dock.querySelector('input[type="range"]');
                    return {
                        buttons: btns,
                        sliderDisabled: slider ? slider.disabled : false,
                    };
                }"""
            )
            assert replay_controls["sliderDisabled"], "UX-11 FAIL: Replay scrubber slider not disabled when empty"
            for b in replay_controls["buttons"]:
                assert b["disabled"], f"UX-11 FAIL: Replay button {b['text']!r} not disabled when empty"
            assert_zero_overflow(page, "ReplayViewerScreen Desktop")
            assert_no_emojis(page, "ReplayViewerScreen")
            page.screenshot(path=str(SHOTS_DIR / "07_replay_empty_ux11.png"))
            page.locator("button:has-text('← Title')").first.click()
            page.wait_for_selector('[data-testid="title-rank-pill"]', timeout=10000)
            print("[PASS] UX-11 / QA-NEW-01: Empty ReplayViewerScreen disables all playback controls and hides STATE HASH OK")

            # ================================================================
            # 8. QA-NEW-02: Active LIVE track button contrast in JukeboxScreen
            # ================================================================
            page.locator("button:has-text('Jukebox')").first.click()
            page.wait_for_selector("h1:has-text('SOUND TEST JUKEBOX')", timeout=10000)
            # Click first track Play button to activate LIVE state
            page.locator(".jukebox-play-btn").first.click()
            page.wait_for_selector(".jukebox-row.is-playing", timeout=8000)
            page.wait_for_timeout(250)
            jb_info = page.evaluate(
                """() => {
                    const row = document.querySelector('.jukebox-row.is-playing');
                    const btn = row ? row.querySelector('.jukebox-play-btn') : null;
                    const livePill = row ? Array.from(row.querySelectorAll('.pill')).find(p => (p.textContent || '').trim() === 'LIVE') : null;
                    const eqBar = btn ? btn.querySelector('span, div') : null;
                    const btnStyle = btn ? getComputedStyle(btn) : null;
                    const rowStyle = row ? getComputedStyle(row) : null;
                    const eqStyle = eqBar ? getComputedStyle(eqBar) : null;
                    return {
                        hasLivePill: Boolean(livePill),
                        btnBg: btnStyle ? btnStyle.backgroundColor : '',
                        btnColor: btnStyle ? btnStyle.color : '',
                        btnBorder: btnStyle ? btnStyle.borderColor : '',
                        rowBg: rowStyle ? rowStyle.backgroundColor : '',
                        eqBg: eqStyle ? eqStyle.backgroundColor : '',
                    };
                }"""
            )
            assert jb_info["hasLivePill"], f"QA-NEW-02 FAIL: Missing LIVE pill on active track: {jb_info}"
            fg_rgb = parse_rgb(jb_info["btnColor"])[:3]
            bg_rgb = parse_rgb(jb_info["btnBg"])[:3]
            ratio = contrast_ratio(fg_rgb, bg_rgb)
            print(f"[info] Jukebox active LIVE play-btn: color={jb_info['btnColor']}, bg={jb_info['btnBg']}, contrast={ratio:.2f}:1")
            assert ratio >= 3.0, f"QA-NEW-02 FAIL: Active LIVE play button contrast too low ({ratio:.2f}:1): {jb_info}"
            assert_zero_overflow(page, "JukeboxScreen Desktop")
            assert_no_emojis(page, "JukeboxScreen")
            page.screenshot(path=str(SHOTS_DIR / "08_jukebox_live_qa_new_02.png"))
            page.locator("button:has-text('← Title')").first.click()
            page.wait_for_selector('[data-testid="title-rank-pill"]', timeout=10000)
            print(f"[PASS] QA-NEW-02: Jukebox active LIVE track button contrast verified ({ratio:.2f}:1)")

            # ================================================================
            # 9. Responsive Overflow (390x844 & 844x390) + UX-03 Mobile Codex
            # ================================================================
            page.set_viewport_size({"width": 390, "height": 844})
            page.wait_for_timeout(300)
            assert_zero_overflow(page, "TitleScreen Mobile Portrait 390x844")

            page.locator("button:has-text('Codex')").first.click()
            page.wait_for_selector(".codex-card", timeout=10000)
            page.wait_for_timeout(250)
            assert_zero_overflow(page, "CodexScreen Mobile Portrait 390x844")

            # UX-03: Tap first Codex card -> modal/sheet detail opens immediately in viewport
            page.locator(".codex-card").first.click()
            page.wait_for_selector(".codex-detail.builder-inspector-modal", timeout=5000)
            ux03 = page.evaluate(
                """() => {
                    const modal = document.querySelector('.codex-detail.builder-inspector-modal');
                    const r = modal.getBoundingClientRect();
                    return {
                        role: modal.getAttribute('role'),
                        ariaModal: modal.getAttribute('aria-modal'),
                        top: r.top,
                        bottom: r.bottom,
                        left: r.left,
                        right: r.right,
                        width: r.width,
                        height: r.height,
                        vw: window.innerWidth,
                        vh: window.innerHeight,
                    };
                }"""
            )
            assert ux03["height"] > 120 and ux03["top"] >= 0 and ux03["bottom"] <= ux03["vh"] + 2, (
                f"UX-03 FAIL: Mobile Codex modal not cleanly inside 390x844 viewport: {ux03}"
            )
            assert_zero_overflow(page, "Codex Modal Mobile Portrait 390x844")
            assert_no_emojis(page, "Codex Mobile Modal")
            page.screenshot(path=str(SHOTS_DIR / "09_codex_mobile_portrait_ux03.png"))
            page.keyboard.press("Escape")
            page.wait_for_selector(".codex-detail.builder-inspector-modal", state="detached", timeout=5000)

            # Mobile Landscape (844x390)
            page.set_viewport_size({"width": 844, "height": 390})
            page.wait_for_timeout(300)
            assert_zero_overflow(page, "CodexScreen Mobile Landscape 844x390")
            page.locator("button:has-text('← Title')").first.click()
            page.wait_for_selector('[data-testid="title-rank-pill"]', timeout=10000)
            assert_zero_overflow(page, "TitleScreen Mobile Landscape 844x390")
            print("[PASS] UX-03 (Mobile Codex modal in 390x844 viewport) + 0px overflow on 390x844 & 844x390")

            # Restore Desktop 1280x800 for Live Match
            page.set_viewport_size({"width": 1280, "height": 800})
            page.wait_for_timeout(300)

            # ================================================================
            # 10. Live Match: Start Skirmish, UX-04, Select/Move/Undo,
            #     End Turn & AI Turn, CombatForecastCard, BattleClash 3->2
            # ================================================================
            start_skirmish_match(page)
            assert_zero_overflow(page, "MatchHUD Desktop 1280x800")
            assert_no_emojis(page, "MatchHUD")

            # UX-04: Mid-match SettingsDrawer disables Jukebox button with note
            page.locator('button[aria-label="Settings"]').first.click()
            page.wait_for_selector(".desktop-drawer-panel", timeout=5000)
            ux04 = page.evaluate(
                """() => {
                    const panel = document.querySelector('.desktop-drawer-panel');
                    const btn = Array.from(panel.querySelectorAll('button')).find(
                        b => (b.textContent || '').includes('Open Sound Test Jukebox')
                    );
                    const text = panel.innerText || '';
                    return {
                        foundBtn: Boolean(btn),
                        disabled: btn ? btn.disabled : false,
                        hasNote: text.includes('Jukebox is disabled mid-match'),
                    };
                }"""
            )
            assert ux04["foundBtn"] and ux04["disabled"] and ux04["hasNote"], f"UX-04 FAIL: {ux04}"
            page.screenshot(path=str(SHOTS_DIR / "10_match_settings_ux04.png"))
            page.keyboard.press("Escape")
            page.wait_for_selector(".desktop-drawer-panel", state="detached", timeout=5000)
            print("[PASS] UX-04: Mid-match SettingsDrawer disables Jukebox button with note")

            # Select unit, Move, Undo
            page.keyboard.press("1")  # Top-down camera for clean tile clicks
            page.wait_for_timeout(450)
            page.keyboard.press("Tab")
            page.wait_for_timeout(250)
            selected_name = page.evaluate(
                "() => document.querySelector('#unit-dock .dock-unit-name')?.textContent?.trim() || ''"
            )
            assert selected_name, "Failed to select a P1 unit with Tab"

            # Find and click a valid move tile on the board canvas until Undo Move (U) becomes enabled
            moved = False
            canvas_box = page.locator("canvas").first.bounding_box()
            assert canvas_box is not None, "Board canvas missing"
            for r in range(2, 11):
                for c in range(2, 13):
                    x = canvas_box["x"] + canvas_box["width"] * (c / 14.0)
                    y = canvas_box["y"] + canvas_box["height"] * (r / 12.0)
                    page.mouse.click(x, y)
                    page.wait_for_timeout(80)
                    undo_enabled = page.evaluate(
                        """() => {
                            const btn = Array.from(document.querySelectorAll('button')).find(
                                b => (b.textContent || '').includes('Undo Move')
                            );
                            return Boolean(btn && !btn.disabled);
                        }"""
                    )
                    if undo_enabled:
                        moved = True
                        break
                    # Re-select if we clicked empty ground and deselected
                    has_sel = page.evaluate("() => Boolean(document.querySelector('#unit-dock .dock-unit-name'))")
                    if not has_sel:
                        page.keyboard.press("Tab")
                        page.wait_for_timeout(80)
                if moved:
                    break
            assert moved, "Could not execute a live unit move on the Skirmish board"

            # Click Undo Move (U) and assert it reverts cleanly
            page.locator("button:has-text('Undo Move')").first.click()
            page.wait_for_timeout(300)
            undo_after = page.evaluate(
                """() => {
                    const btn = Array.from(document.querySelectorAll('button')).find(
                        b => (b.textContent || '').includes('Undo Move')
                    );
                    return Boolean(btn && !btn.disabled);
                }"""
            )
            assert not undo_after, "Undo Move button remained enabled after undoing move"
            print(f"[PASS] Live Match: Selected {selected_name!r}, moved on board, and undid move cleanly")

            # End Turn & let AI complete its turn cleanly + hover enemy for CombatForecastCard
            def advance_one_turn() -> None:
                end_btn = page.locator("button.btn-endturn").first
                end_btn.wait_for(state="visible", timeout=10000)
                end_btn.click()
                page.wait_for_timeout(1200)
                page.wait_for_function(
                    """() => {
                        const clash = document.querySelector('.bt-clash-overlay');
                        if (clash) clash.click();
                        const btn = document.querySelector('button.btn-endturn');
                        return btn && !btn.disabled && (btn.textContent || '').includes('END TURN');
                    }""",
                    timeout=40000,
                )
                page.wait_for_timeout(300)

            def scan_for_forecast() -> dict | None:
                return page.evaluate(
                    """async () => {
                        const canvas = document.querySelector('canvas');
                        if (!canvas) return null;
                        const box = canvas.getBoundingClientRect();
                        const cols = 12;
                        const rows = 9;
                        for (let r = 1; r < rows; r++) {
                            for (let c = 1; c < cols; c++) {
                                const x = box.left + box.width * (c / cols);
                                const y = box.top + box.height * (r / rows);
                                canvas.dispatchEvent(new PointerEvent('pointermove', {
                                    clientX: x,
                                    clientY: y,
                                    bubbles: true,
                                    pointerType: 'mouse',
                                }));
                                await new Promise(res => setTimeout(res, 6));
                                const card = document.querySelector('.forecast-card');
                                if (card && card.getBoundingClientRect().width > 0) {
                                    return { x, y, text: card.innerText || '' };
                                }
                            }
                        }
                        return null;
                    }"""
                )

            # End turn 1 -> AI completes turn 1 -> Advance up to 4 more turns if needed to bring enemy into range
            advance_one_turn()
            print("[PASS] End Turn & AI turn completed cleanly")

            forecast = None
            for attempt in range(5):
                for _ in range(6):
                    page.keyboard.press("Tab")
                    page.wait_for_timeout(120)
                    forecast = scan_for_forecast()
                    if forecast:
                        break
                if forecast:
                    break
                advance_one_turn()

            assert forecast is not None, "Could not open CombatForecastCard against an enemy in Skirmish"
            assert_no_emojis(page, "CombatForecastCard")
            page.screenshot(path=str(SHOTS_DIR / "11_live_match_forecast.png"))
            print(f"[PASS] CombatForecastCard rendered on enemy hover")

            # MatchHUD Mobile Portrait & Landscape overflow checks
            page.set_viewport_size({"width": 390, "height": 844})
            page.wait_for_timeout(300)
            assert_zero_overflow(page, "MatchHUD Mobile Portrait 390x844")
            page.set_viewport_size({"width": 844, "height": 390})
            page.wait_for_timeout(300)
            assert_zero_overflow(page, "MatchHUD Mobile Landscape 844x390")
            print("[PASS] MatchHUD 0px overflow on Mobile Portrait (390x844) & Mobile Landscape (844x390)")

            # Return to Desktop TitleScreen to run BattleClash 3->2 cleanly without SwiftShader frame contention
            page.set_viewport_size({"width": 1280, "height": 800})
            page.wait_for_timeout(250)
            page.locator('button[title="Return to Title"]').first.click()
            page.wait_for_selector('[data-testid="title-rank-pill"]', timeout=10000)

            # Battle Clash: triggerSquadModelDropTest for 3-model unit (3->2 cutout swap + -1 MODEL badge)
            u_app3 = units_by_id["APP-SOL-1"]
            assert u_app3["models"] == 3
            dmg_3to2 = u_app3["hp"] - (math.ceil(u_app3["hp"] * 0.67) - 1)
            res = page.evaluate(
                "([defId, opts]) => window.__NASDAQIA_DEBUG__.triggerSquadModelDropTest(defId, opts)",
                [
                    u_app3["id"],
                    {
                        "atkDefId": "NIV-SOL-3",
                        "defHpBefore": u_app3["hp"],
                        "damage": dmg_3to2,
                        "isHit": True,
                    },
                ],
            )
            assert res is not None, "triggerSquadModelDropTest returned null"
            handle = page.wait_for_function(
                """() => {
                    const ov = document.querySelector('.bt-clash-overlay');
                    if (!ov) return false;
                    const ph = ov.getAttribute('data-phase');
                    if (ph !== 'drain' && ph !== 'hold') return false;
                    const img = ov.querySelector('.bt-clash-side--defender img.bt-sprite-active');
                    const badge = ov.querySelector('.bt-clash-side--defender .bt-model-drop-badge');
                    if (!img || !img.src.endsWith('_m2.webp') || !img.complete || img.naturalWidth <= 0 || !badge) {
                        return false;
                    }
                    return {
                        phase: ph,
                        defSrc: img.src,
                        naturalWidth: img.naturalWidth,
                        badgeText: (badge.textContent || '').trim(),
                    };
                }""",
                polling=20,
                timeout=12000,
            )
            clash_info = handle.json_value()
            assert clash_info["defSrc"].endswith("_m2.webp") and clash_info["naturalWidth"] > 0
            assert "-1 MODEL" in clash_info["badgeText"], f"Expected -1 MODEL badge, got {clash_info}"
            assert_no_emojis(page, "BattleClashModal 3->2")
            page.screenshot(path=str(SHOTS_DIR / "12_battle_clash_3to2.png"))
            if page.locator(".bt-clash-overlay").count() > 0:
                page.keyboard.press("Escape")
            page.wait_for_selector(".bt-clash-overlay", state="detached", timeout=8000)
            print(f"[PASS] BattleClash 3->2 swap verified: {Path(clash_info['defSrc']).name}, badge={clash_info['badgeText']!r}")

            browser.close()
    finally:
        httpd.shutdown()

    assert not console_errors, f"Console errors detected ({len(console_errors)}): {console_errors}"
    assert not page_errors, f"Page errors detected ({len(page_errors)}): {page_errors}"
    assert not failed_local, f"Failed local requests ({len(failed_local)}): {failed_local}"
    print("\nALL v1.16.0 MASTER LIVE QA CHECKS PASSED — 0 console errors, 0 page errors, 0 failed local requests, 0 emojis!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
