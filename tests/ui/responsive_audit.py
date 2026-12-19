#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1 — Automated Headless Chromium Responsive QA Audit
Checks:
- All 4 canonical viewports (+ 1024x640 compact desktop):
  1280x720, 1440x900, 1024x640, 390x844, 844x390
- Zero horizontal overflow (documentElement.scrollWidth <= clientWidth)
- Title screen card getBoundingClientRect().top >= 0
- .hud-top / #unit-dock / #deploy-banner / #hud-flanks geometry & 0px overflow
- Zero uncaught console.error / pageerror
- Zero failed local network requests (HTTP >= 400 or requestfailed)
- Keyboard shortcuts (1, 2, 3, L, Esc)
- Mutually exclusive drawers on mobile (opening Log closes Goddess/Legend)
- Companion screens: Codex (141 entities), Jukebox (14 music tracks + 44 SFX),
  Army Builder, Replay Viewer, Quick Skirmish -> Blind Pick -> Draft -> Deploy -> Active Match
- Optional --subpath /nasdaqia-tactics-online/ test against GITHUB_ACTIONS=true dist/
"""

from __future__ import annotations

import argparse
import functools
import http.server
import json
import mimetypes
import os
import posixpath
import socketserver
import sys
import threading
import urllib.parse
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

# Ensure modern web media MIME types are always registered
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("audio/ogg", ".ogg")
mimetypes.add_type("audio/mpeg", ".mp3")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("application/javascript", ".js")

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DIST_DIR = REPO_ROOT / "dist"
DEFAULT_OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/ui_qa"
)

VIEWPORTS = [
    {"name": "desktop_1280x720", "width": 1280, "height": 720, "mobile": False},
    {"name": "desktop_1440x900", "width": 1440, "height": 900, "mobile": False},
    {"name": "desktop_1024x640", "width": 1024, "height": 640, "mobile": False},
    {"name": "mobile_390x844", "width": 390, "height": 844, "mobile": True},
    {"name": "mobile_844x390", "width": 844, "height": 390, "mobile": True},
]


class SubpathStaticHandler(http.server.SimpleHTTPRequestHandler):
    """Serves dist/ mounted either at / or at a specific subpath (e.g. /nasdaqia-tactics-online/)."""

    def __init__(self, *args: Any, directory: str, mount_prefix: str = "/", **kwargs: Any) -> None:
        self._mount_prefix = "/" + mount_prefix.strip("/") + "/" if mount_prefix.strip("/") else "/"
        super().__init__(*args, directory=directory, **kwargs)

    def translate_path(self, path: str) -> str:
        parsed = urllib.parse.urlparse(path)
        req_path = posixpath.normpath(urllib.parse.unquote(parsed.path))
        if self._mount_prefix != "/":
            stripped_prefix = self._mount_prefix.rstrip("/")
            if req_path == stripped_prefix or req_path == stripped_prefix + "/":
                rel = ""
            elif req_path.startswith(self._mount_prefix):
                rel = req_path[len(self._mount_prefix) :]
            else:
                # Deliberately miss root-relative requests when testing GH Pages subpath!
                return str(Path(self.directory) / "__SUBPATH_404_SENTINEL__")
        else:
            rel = req_path.lstrip("/")
        if not rel:
            rel = "index.html"
        return str(Path(self.directory) / rel)

    def log_message(self, format: str, *args: Any) -> None:
        return  # keep stdout clean


class ReusableTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


def start_server(dist_dir: Path, mount_prefix: str = "/") -> tuple[ReusableTCPServer, int]:
    handler = functools.partial(
        SubpathStaticHandler, directory=str(dist_dir), mount_prefix=mount_prefix
    )
    server = ReusableTCPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port


def measure_overflow(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => {
          const doc = document.documentElement;
          const body = document.body;
          const rectOf = (sel) => {
            const el = document.querySelector(sel);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            return {
              top: Math.round(r.top * 10) / 10,
              left: Math.round(r.left * 10) / 10,
              right: Math.round(r.right * 10) / 10,
              bottom: Math.round(r.bottom * 10) / 10,
              width: Math.round(r.width * 10) / 10,
              height: Math.round(r.height * 10) / 10,
              scrollWidth: el.scrollWidth,
              clientWidth: el.clientWidth,
              overflowX: Math.max(0, el.scrollWidth - el.clientWidth),
              scrollHeight: el.scrollHeight,
              clientHeight: el.clientHeight,
              display: cs.display,
              visibility: cs.visibility,
              pointerEvents: cs.pointerEvents,
            };
          };
          const brokenImgs = Array.from(document.querySelectorAll('img'))
            .filter(img => {
              const r = img.getBoundingClientRect();
              return r.width > 0 && r.height > 0 && (!img.complete || img.naturalWidth === 0);
            })
            .map(img => img.getAttribute('src') || img.alt || '<img?>');
          const imgCount = Array.from(document.querySelectorAll('img')).length;
          return {
            docClass: doc.className,
            viewportW: window.innerWidth,
            viewportH: window.innerHeight,
            scrollWidth: doc.scrollWidth,
            clientWidth: doc.clientWidth,
            docOverflowX: Math.max(0, doc.scrollWidth - doc.clientWidth),
            bodyOverflowX: Math.max(0, body.scrollWidth - body.clientWidth),
            titleHero: rectOf('.title-hero-card'),
            hudTop: rectOf('.hud-top'),
            mobileTopBar: rectOf('.mobile-top-bar'),
            mobileThumbDock: rectOf('.mobile-thumb-dock'),
            mobileLandscapeRail: rectOf('.mobile-landscape-rail'),
            hudFlanks: rectOf('#hud-flanks'),
            deployBanner: rectOf('#deploy-banner'),
            unitDock: rectOf('#unit-dock'),
            tickerRibbon: rectOf('.ticker-ribbon'),
            toastContainer: rectOf('.toast-container'),
            hasLiteralBackticks: (document.body.innerText || '').includes('`?room='),
            canvas: rectOf('canvas'),
            brokenImgs,
            imgCount,
          };
        }"""
    )


def attach_listeners(page: Page, base_url: str, bucket: dict[str, list[Any]]) -> None:
    origin = urllib.parse.urlparse(base_url)
    local_host = f"{origin.scheme}://{origin.netloc}"

    def on_console(msg: Any) -> None:
        if msg.type == "error":
            text = msg.text
            loc = msg.location or {}
            loc_url = loc.get("url", "")
            # Categorize external CDN / Google Fonts errors separately from local app errors
            if (
                "fonts.googleapis.com" in text
                or "fonts.gstatic.com" in text
                or "fonts.googleapis.com" in loc_url
                or "fonts.gstatic.com" in loc_url
                or (loc_url and not loc_url.startswith(local_host))
            ):
                bucket["external_warnings"].append(f"{text} [{loc_url}]")
            else:
                bucket["console_errors"].append(f"{text} [{loc_url}]" if loc_url else text)

    def on_pageerror(err: Any) -> None:
        bucket["page_errors"].append(str(err))

    def on_response(resp: Any) -> None:
        if resp.status >= 400:
            url = resp.url
            if url.startswith(local_host):
                bucket["failed_local_requests"].append({"url": url, "status": resp.status})
            else:
                bucket["external_warnings"].append(f"HTTP {resp.status} {url}")

    def on_requestfailed(req: Any) -> None:
        url = req.url
        failure = req.failure
        if url.startswith(local_host):
            # Ignore cancelled media requests during quick navigation
            if failure and "ERR_ABORTED" in str(failure):
                return
            bucket["failed_local_requests"].append({"url": url, "failure": str(failure)})
        else:
            bucket["external_warnings"].append(f"REQ_FAIL {url} ({failure})")

    page.on("console", on_console)
    page.on("pageerror", on_pageerror)
    page.on("response", on_response)
    page.on("requestfailed", on_requestfailed)


def wait_settled(page: Page, ms: int = 800) -> None:
    page.wait_for_timeout(ms)
    try:
        page.wait_for_load_state("networkidle", timeout=4000)
    except Exception:
        pass


def check_touch_targets(page: Page) -> list[dict[str, Any]]:
    return page.evaluate(
        """() => {
          const small = [];
          const els = document.querySelectorAll('.mobile-thumb-dock button, .mobile-landscape-rail button');
          for (const el of els) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            if (r.height < 42 || r.width < 42) {
              small.push({
                text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30),
                w: Math.round(r.width),
                h: Math.round(r.height),
              });
            }
          }
          return small;
        }"""
    )


def pass_enter_exchange_gate(page: Page, timeout_ms: int = 8000) -> bool:
    """Clicks the 'Enter Stock Exchange' splash CTA if present and waits for the Main Menu."""
    btn = page.locator("[data-testid='enter-exchange-btn']")
    try:
        btn.wait_for(state="visible", timeout=timeout_ms)
    except Exception:
        return False
    btn.scroll_into_view_if_needed()
    btn.click()
    page.locator(".title-hero-card").wait_for(state="visible", timeout=10000)
    page.wait_for_timeout(300)
    return True


def enter_quick_skirmish_active_board(page: Page, out_dir: Path | None, vp_name: str) -> dict[str, Any]:
    """Drives Title -> Quick Skirmish -> (Setup Modal) -> Blind Goddess Pick -> Draft (Preset) -> Deploy -> Active Match."""
    info: dict[str, Any] = {}
    pass_enter_exchange_gate(page, timeout_ms=1500)
    page.get_by_role("button", name="PLAY SKIRMISH").first.click()
    wait_settled(page, 600)

    # Match Setup Modal opens from Quick Skirmish
    enter_btn = page.locator("button:has-text('Enter Blind Pick')")
    if enter_btn.count() > 0:
        info["setup_modal_metrics"] = measure_overflow(page)
        if out_dir and vp_name in ("desktop_1280x720", "mobile_390x844"):
            page.screenshot(path=str(out_dir / f"{vp_name}_01b_setup_modal.png"))
        enter_btn.first.click()
        wait_settled(page, 900)

    # Phase 1: Blind Goddess Pick
    info["blind_pick_cards"] = page.evaluate(
        """() => {
          const cards = document.querySelectorAll('.goddess-card');
          const grid = cards.length > 0 ? cards[0].parentElement : null;
          const cardRects = Array.from(cards).map(c => {
            const r = c.getBoundingClientRect();
            return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
          });
          return {
            count: cards.length,
            gridClass: grid ? grid.className : null,
            heading: (document.querySelector('h1')?.textContent || '').trim(),
            cardImgs: document.querySelectorAll('.goddess-card img').length,
            cardRects,
          };
        }"""
    )
    info["blind_pick_metrics"] = measure_overflow(page)
    if out_dir and vp_name in ("desktop_1280x720", "mobile_390x844", "mobile_844x390"):
        page.screenshot(path=str(out_dir / f"{vp_name}_02_blind_pick.png"))

    lock_goddess = page.locator(".goddess-card button:has-text('Lock ')")
    if lock_goddess.count() > 0:
        lock_goddess.first.click()
    else:
        page.locator("button:has-text('Confirm Blind Pick')").first.click()
    wait_settled(page, 700)

    # Phase 2: Army Draft
    info["draft_metrics"] = measure_overflow(page)
    if out_dir and vp_name in ("desktop_1280x720", "mobile_390x844"):
        page.screenshot(path=str(out_dir / f"{vp_name}_03_draft.png"))

    # On mobile, cart & Lock button live under the "My Army" tab!
    my_army_tab = page.locator("button:has-text('My Army')")
    lock_btn = page.locator("button:has-text('Lock Army & Deploy')")
    if lock_btn.count() == 0 and my_army_tab.count() > 0:
        my_army_tab.first.click()
        page.wait_for_timeout(300)
        lock_btn = page.locator("button:has-text('Lock Army & Deploy')")

    # Confirm preset draft (preset is auto-loaded on pick confirmation)
    if lock_btn.count() == 0 or lock_btn.first.is_disabled():
        preset_btn = page.locator("button:has-text('Preset')")
        if preset_btn.count() > 0:
            preset_btn.first.click()
            page.wait_for_timeout(300)
        if my_army_tab.count() > 0:
            my_army_tab.first.click()
            page.wait_for_timeout(200)
        lock_btn = page.locator("button:has-text('Lock Army & Deploy')")

    btn_texts = page.evaluate(
        "() => Array.from(document.querySelectorAll('.draft-cart button, .budget-bar button')).map(b => (b.textContent || '').trim())"
    )
    info["draft_buttons"] = btn_texts
    if lock_btn.count() > 0:
        lock_btn.first.click(timeout=20000)
    wait_settled(page, 1200)

    # Phase 3: Deployment phase (auto deploy + confirm if #deploy-banner is present)
    deploy_banner = page.locator("#deploy-banner")
    if deploy_banner.count() > 0:
        info["deploy_metrics"] = measure_overflow(page)
        # Check #deploy-banner is strictly below #hud-flanks!
        flanks_box = info["deploy_metrics"]["hudFlanks"]
        deploy_box = info["deploy_metrics"]["deployBanner"]
        if flanks_box and deploy_box:
            info["deploy_below_flanks"] = deploy_box["top"] >= flanks_box["bottom"] - 2
            info["deploy_flanks_gap"] = round(deploy_box["top"] - flanks_box["bottom"], 1)
        if out_dir and vp_name in ("desktop_1280x720", "mobile_390x844", "mobile_844x390"):
            page.screenshot(path=str(out_dir / f"{vp_name}_04_deploy.png"))

        auto_btn = deploy_banner.locator("button:has-text('Auto')")
        if auto_btn.count() > 0:
            auto_btn.first.click()
            page.wait_for_timeout(400)
        confirm_deploy = deploy_banner.locator("button:has-text('Lock Deploy'), button:has-text('Confirm'), button:has-text('Start'), button:has-text('Ready')")
        if confirm_deploy.count() > 0:
            confirm_deploy.first.click()
            wait_settled(page, 1800)
        info["deploy_banner_gone"] = page.locator("#deploy-banner").count() == 0

    # Wait briefly past OPENING_BELL banner if displayed
    # Check if EventBanner dismiss button exists or just click through
    if page.locator(".bt-banner-overlay, .bt-event-overlay").count() > 0:
        page.wait_for_timeout(600)

    # Dismiss any tutorial/opening banner if clickable
    info["active_metrics"] = measure_overflow(page)
    info["canvas_info"] = page.evaluate(
        """() => {
          const c = document.querySelector('canvas');
          if (!c) return { present: false };
          const r = c.getBoundingClientRect();
          const hasWebglAttr = c.getAttribute('data-renderer') || c.className || '';
          return {
            present: true,
            w: Math.round(r.width),
            h: Math.round(r.height),
            bufferW: c.width,
            bufferH: c.height,
            className: hasWebglAttr,
          };
        }"""
    )

    if out_dir:
        page.screenshot(path=str(out_dir / f"{vp_name}_05_match.png"))

    return info


def run_desktop_shortcuts_check(page: Page) -> dict[str, Any]:
    res: dict[str, Any] = {}
    # Test camera shortcuts 1, 2, 3
    cam_states = {}
    for key in ("1", "2", "3", "2"):
        page.keyboard.press(key)
        page.wait_for_timeout(200)
        active = page.evaluate(
            """() => {
              const btns = Array.from(document.querySelectorAll('.cam-segment button'));
              return btns.map(b => ({ text: (b.textContent||'').trim(), pressed: b.getAttribute('aria-pressed'), active: b.className.includes('active') || b.className.includes('is-active') }));
            }"""
        )
        cam_states[f"key_{key}"] = active
    res["camera_shortcuts"] = cam_states

    # Test 'L' toggle (Legend tab or Right Rail)
    before_l = page.evaluate(
        """() => ({
          railPresent: !!document.querySelector('.hud-right-rail'),
          tabs: Array.from(document.querySelectorAll('.rail-tabs [role="tab"]')).map(t => ({ text: (t.textContent||'').trim(), sel: t.getAttribute('aria-selected') }))
        })"""
    )
    page.keyboard.press("l")
    page.wait_for_timeout(200)
    after_l = page.evaluate(
        """() => ({
          railPresent: !!document.querySelector('.hud-right-rail'),
          tabs: Array.from(document.querySelectorAll('.rail-tabs [role="tab"]')).map(t => ({ text: (t.textContent||'').trim(), sel: t.getAttribute('aria-selected') }))
        })"""
    )
    res["key_L"] = {"before": before_l, "after": after_l}

    # Test Help '?' and 'Esc' closing modal
    page.keyboard.press("?")
    page.wait_for_timeout(250)
    help_open = page.locator("[role='dialog'], .modal-backdrop, .help-modal").count() > 0
    page.keyboard.press("Escape")
    page.wait_for_timeout(250)
    help_after_esc = page.locator(".modal-backdrop:has-text('Keybindings'), .modal-backdrop:has-text('Shortcut')").count() > 0
    res["help_and_esc"] = {"opened": help_open, "closed_by_esc": not help_after_esc}

    # Test unit-dock toggle if present
    dock_toggle = page.locator("#unit-dock button").first
    if dock_toggle.count() > 0:
        h_before = page.locator("#unit-dock").bounding_box()
        dock_toggle.click()
        page.wait_for_timeout(200)
        h_after = page.locator("#unit-dock").bounding_box()
        res["unit_dock_toggle"] = {
            "before_h": round(h_before["height"], 1) if h_before else None,
            "after_h": round(h_after["height"], 1) if h_after else None,
        }
    return res


def run_mobile_drawer_check(page: Page, is_landscape: bool, out_dir: Path | None, vp_name: str) -> dict[str, Any]:
    res: dict[str, Any] = {}
    res["small_touch_targets"] = check_touch_targets(page)

    if is_landscape:
        goddess_btn = page.get_by_role("button", name="Goddess panel")
        log_btn = page.get_by_role("button", name="Battle log")
        legend_btn = page.get_by_role("button", name="Unit legend")
    else:
        goddess_btn = page.locator(".mobile-thumb-dock button:has-text('God')")
        log_btn = page.locator(".mobile-thumb-dock button:has-text('Log')")
        legend_btn = page.locator(".mobile-thumb-dock button:has-text('Key'), .mobile-thumb-dock button:has-text('Legend')")

    def drawer_titles() -> list[str]:
        return page.evaluate(
            """() => Array.from(document.querySelectorAll('.mobile-drawer-panel .drawer-title')).map(el => (el.textContent || '').trim())"""
        )

    def dialog_count() -> int:
        return page.locator(".mobile-drawer-backdrop[role='dialog']").count()

    if goddess_btn.count() > 0:
        goddess_btn.first.click()
        page.wait_for_timeout(250)
        res["after_goddess"] = {"dialogs": dialog_count(), "titles": drawer_titles()}
        if out_dir:
            page.screenshot(path=str(out_dir / f"{vp_name}_06_drawer_goddess.png"))

        # Check mutual exclusion via direct button click (or closing if backdrop intercepts)
        backdrop = page.locator(".mobile-drawer-backdrop")
        if is_landscape:
            # On landscape rail buttons may be outside backdrop or backdrop covers board
            pass
        if log_btn.count() > 0:
            try:
                log_btn.first.click(timeout=2000)
                page.wait_for_timeout(250)
                res["after_log_direct"] = {"dialogs": dialog_count(), "titles": drawer_titles()}
            except Exception as e:
                # Close via X first then open Log
                res["backdrop_intercepted_direct"] = str(e).splitlines()[0]
                page.locator(".drawer-close-btn").first.click()
                page.wait_for_timeout(200)
                log_btn.first.click()
                page.wait_for_timeout(250)
                res["after_log_via_close"] = {"dialogs": dialog_count(), "titles": drawer_titles()}

        if dialog_count() > 0:
            # Test Escape closes drawer
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)
            res["after_esc_closes_drawer"] = {"dialogs": dialog_count()}
            if dialog_count() > 0:
                page.locator(".drawer-close-btn").first.click()
                page.wait_for_timeout(200)
                res["after_x_closes_drawer"] = {"dialogs": dialog_count()}

        if legend_btn.count() > 0:
            legend_btn.first.click()
            page.wait_for_timeout(250)
            res["after_legend"] = {"dialogs": dialog_count(), "titles": drawer_titles()}
            # Now try clicking Log without closing Legend (should swap or be blocked cleanly)
            try:
                log_btn.first.click(timeout=1500)
                page.wait_for_timeout(200)
                res["legend_to_log_swap"] = {"dialogs": dialog_count(), "titles": drawer_titles()}
            except Exception:
                res["legend_to_log_swap"] = "backdrop_modal_guarded"
                if page.locator(".drawer-close-btn").count() > 0:
                    page.locator(".drawer-close-btn").first.click()
                    page.wait_for_timeout(150)

    return res


def run_companion_screens(page: Page, base_url: str, out_dir: Path | None) -> dict[str, Any]:
    res: dict[str, Any] = {}
    page.set_viewport_size({"width": 1280, "height": 720})
    page.goto(base_url, wait_until="domcontentloaded")
    wait_settled(page, 900)
    pass_enter_exchange_gate(page)

    # 1. Codex (141 entities)
    page.locator("button:has-text('Codex')").first.click()
    wait_settled(page, 900)
    codex_info = page.evaluate(
        """() => {
          const cards = document.querySelectorAll('.codex-card').length;
          const badge = Array.from(document.querySelectorAll('.screen-header-bar .pill'))
            .map(el => (el.textContent || '').trim()).join(' | ');
          const detailImg = document.querySelector('.codex-detail img');
          const detailBox = detailImg ? detailImg.parentElement?.getBoundingClientRect() : null;
          return {
            cards,
            badge,
            detailPreviewH: detailBox ? Math.round(detailBox.height) : 0,
            detailImgNaturalW: detailImg ? detailImg.naturalWidth : 0,
          };
        }"""
    )
    codex_metrics = measure_overflow(page)
    res["codex"] = {**codex_info, "docOverflowX": codex_metrics["docOverflowX"], "brokenImgs": codex_metrics["brokenImgs"]}
    if out_dir:
        page.screenshot(path=str(out_dir / "companion_codex_1280x720.png"))
    page.locator(".screen-header-bar button:has-text('Back'), .screen-header-bar button:has-text('Title'), .screen-header-bar button").last.click()
    wait_settled(page, 400)

    # 2. Jukebox (14 music tracks & 44 SFX)
    page.locator("button:has-text('Jukebox')").first.click()
    wait_settled(page, 900)
    jb_tracks = page.evaluate(
        """() => {
          const headerPills = Array.from(document.querySelectorAll('.screen-header-bar .pill')).map(el => (el.textContent || '').trim());
          const rows = document.querySelectorAll('.jukebox-row').length;
          const canvas = !!document.querySelector('.jukebox-canvas');
          return { headerPills, musicRows: rows, hasSpectrumCanvas: canvas };
        }"""
    )
    # Switch to SFX tab
    sfx_tab = page.locator("button:has-text('SFX Cues')")
    if sfx_tab.count() > 0:
        sfx_tab.first.click()
        page.wait_for_timeout(300)
    jb_sfx_rows = page.locator(".jukebox-row").count()
    # Switch back to music tab for screenshot
    music_tab = page.locator("button:has-text('Music Tracks')")
    if music_tab.count() > 0:
        music_tab.first.click()
        page.wait_for_timeout(300)
    jb_metrics = measure_overflow(page)
    res["jukebox"] = {**jb_tracks, "sfxRows": jb_sfx_rows, "docOverflowX": jb_metrics["docOverflowX"]}
    if out_dir:
        page.screenshot(path=str(out_dir / "companion_jukebox_1280x720.png"))
    page.locator(".screen-header-bar button").last.click()
    wait_settled(page, 400)

    # 3. Army Builder
    page.locator("button:has-text('Army Builder')").first.click()
    wait_settled(page, 700)
    builder_metrics = measure_overflow(page)
    res["army_builder"] = {
        "heading": (page.locator("h1").first.text_content() or "").strip(),
        "docOverflowX": builder_metrics["docOverflowX"],
        "brokenImgs": builder_metrics["brokenImgs"],
    }
    if out_dir:
        page.screenshot(path=str(out_dir / "companion_builder_1280x720.png"))
    page.locator(".screen-header-bar button").last.click()
    wait_settled(page, 400)

    # 4. Replay Viewer
    page.locator("button:has-text('Replays')").first.click()
    wait_settled(page, 700)
    replay_metrics = measure_overflow(page)
    res["replay_viewer"] = {
        "heading": (page.locator("h1").first.text_content() or "").strip(),
        "docOverflowX": replay_metrics["docOverflowX"],
    }
    if out_dir:
        page.screenshot(path=str(out_dir / "companion_replay_1280x720.png"))
    page.locator(".screen-header-bar button").last.click()
    wait_settled(page, 400)

    # 5. Match Setup Modal + Online PvP Lobby Modal
    page.locator("button:has-text('Custom Draft')").first.click()
    page.wait_for_timeout(400)
    setup_metrics = measure_overflow(page)
    res["match_setup_modal"] = {
        "visible": page.locator("[role='dialog'], .modal-panel, .modal-card").count() > 0,
        "docOverflowX": setup_metrics["docOverflowX"],
        "brokenImgs": setup_metrics["brokenImgs"],
    }
    if out_dir:
        page.screenshot(path=str(out_dir / "companion_match_setup_1280x720.png"))
    page.keyboard.press("Escape")
    page.wait_for_timeout(250)

    page.locator("button:has-text('Online PvP')").first.click()
    page.wait_for_timeout(400)
    online_metrics = measure_overflow(page)
    res["online_lobby_modal"] = {
        "visible": page.locator("[role='dialog'], .modal-panel, .modal-card").count() > 0,
        "docOverflowX": online_metrics["docOverflowX"],
    }
    page.keyboard.press("Escape")
    page.wait_for_timeout(250)

    return res


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dist", type=Path, default=DEFAULT_DIST_DIR)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--subpath", type=str, default="/")
    parser.add_argument("--smoke-only", action="store_true")
    parser.add_argument("--mobile-only", action="store_true")
    args = parser.parse_args()

    out_dir: Path = args.out
    out_dir.mkdir(parents=True, exist_ok=True)

    server, port = start_server(args.dist, args.subpath)
    prefix = "/" + args.subpath.strip("/") + "/" if args.subpath.strip("/") else "/"
    base_url = f"http://127.0.0.1:{port}{prefix}"

    report: dict[str, Any] = {
        "base_url": base_url,
        "subpath": prefix,
        "viewports": {},
        "companions": {},
        "console_errors": [],
        "page_errors": [],
        "failed_local_requests": [],
        "external_warnings": [],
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

            if args.smoke_only:
                vps = [VIEWPORTS[0]]
            elif args.mobile_only:
                vps = [v for v in VIEWPORTS if v["mobile"]]
            else:
                vps = VIEWPORTS

            for vp in vps:
                name = vp["name"]
                ctx = browser.new_context(
                    viewport={"width": vp["width"], "height": vp["height"]},
                    has_touch=vp["mobile"],
                    is_mobile=vp["mobile"],
                    device_scale_factor=1,
                )
                page = ctx.new_page()
                attach_listeners(page, base_url, report)

                page.goto(base_url, wait_until="domcontentloaded")
                wait_settled(page, 1200)
                pass_enter_exchange_gate(page)

                title_metrics = measure_overflow(page)
                if not args.smoke_only:
                    page.screenshot(path=str(out_dir / f"{name}_01_title.png"))
                else:
                    page.screenshot(path=str(out_dir / f"subpath_{name}_01_title.png"))

                skirmish_info = enter_quick_skirmish_active_board(
                    page, None if args.smoke_only else out_dir, name
                )
                if args.smoke_only:
                    page.screenshot(path=str(out_dir / f"subpath_{name}_05_match.png"))

                vp_result: dict[str, Any] = {
                    "width": vp["width"],
                    "height": vp["height"],
                    "title": title_metrics,
                    "skirmish": skirmish_info,
                }

                if not args.smoke_only:
                    if not vp["mobile"]:
                        vp_result["shortcuts"] = run_desktop_shortcuts_check(page)
                    else:
                        is_landscape = vp["width"] > vp["height"]
                        vp_result["mobile_drawers"] = run_mobile_drawer_check(
                            page, is_landscape, out_dir, name
                        )

                report["viewports"][name] = vp_result
                ctx.close()

            if not args.smoke_only and not args.mobile_only:
                ctx = browser.new_context(viewport={"width": 1280, "height": 720})
                page = ctx.new_page()
                attach_listeners(page, base_url, report)
                report["companions"] = run_companion_screens(page, base_url, out_dir)
                ctx.close()

            browser.close()
    finally:
        server.shutdown()

    # Deduplicate external warnings
    report["external_warnings"] = sorted(set(report["external_warnings"]))

    out_json = out_dir / ("subpath_report.json" if args.smoke_only else "audit_report.json")
    out_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))

    # Return nonzero if hard errors occurred
    has_fail = bool(
        report["console_errors"]
        or report["page_errors"]
        or report["failed_local_requests"]
    )
    return 1 if has_fail else 0


if __name__ == "__main__":
    sys.exit(main())
