#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.1.1 — Automated Browser QA Audit
Verifies:
1. Official Nasdaqia logo & PWA icon pack + subpath-safe manifest under /nasdaqia-tactics-online/
2. Skirmish / Match Setup Modal scrolling, pinned footer, map #3 selection, and Blind Pick launch
   across all 4 canonical viewports (1280x720, 1024x640, 390x844, 844x390)
3. HelpModal, OnlineLobbyModal, and SettingsDrawer reachability & scrolling on 390x844 and 844x390
4. Screenshots saved strictly to the scratch directory (never inside repo).
"""

from __future__ import annotations

import argparse
import functools
import http.server
import json
import mimetypes
import posixpath
import socketserver
import sys
import threading
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("image/x-icon", ".ico")
mimetypes.add_type("audio/ogg", ".ogg")
mimetypes.add_type("audio/mpeg", ".mp3")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("application/javascript", ".js")

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DIST_DIR = REPO_ROOT / "dist"
DEFAULT_OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_1_1"
)
DEFAULT_SUBPATH = "/nasdaqia-tactics-online/"

VIEWPORTS = [
    {"name": "1280x720", "width": 1280, "height": 720, "mobile": False},
    {"name": "1024x640", "width": 1024, "height": 640, "mobile": False},
    {"name": "390x844", "width": 390, "height": 844, "mobile": True},
    {"name": "844x390", "width": 844, "height": 390, "mobile": True},
]

ICON_AND_MANIFEST_FILES = [
    "favicon.ico",
    "favicon-32.png",
    "favicon-16.png",
    "apple-touch-icon.png",
    "icon-192.png",
    "icon-512.png",
    "icon-512-maskable.png",
    "nasdaqia-official-logo-1024.png",
    "manifest.webmanifest",
]


class SubpathStaticHandler(http.server.SimpleHTTPRequestHandler):
    """Serves dist/ mounted strictly at mount_prefix (404s root-absolute leaks)."""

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
                return str(Path(self.directory) / "__SUBPATH_404_SENTINEL__")
        else:
            rel = req_path.lstrip("/")
        if not rel:
            rel = "index.html"
        return str(Path(self.directory) / rel)

    def log_message(self, format: str, *args: Any) -> None:
        return


class ReusableTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


def start_server(dist_dir: Path, mount_prefix: str) -> tuple[ReusableTCPServer, int]:
    handler = functools.partial(
        SubpathStaticHandler, directory=str(dist_dir), mount_prefix=mount_prefix
    )
    server = ReusableTCPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port


def attach_listeners(page: Page, base_url: str, bucket: dict[str, Any]) -> None:
    origin = urllib.parse.urlparse(base_url)
    local_host = f"{origin.scheme}://{origin.netloc}"

    def on_console(msg: Any) -> None:
        if msg.type == "error":
            text = msg.text
            loc = msg.location or {}
            loc_url = loc.get("url", "")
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
            if failure and "ERR_ABORTED" in str(failure):
                return
            bucket["failed_local_requests"].append({"url": url, "failure": str(failure)})
        else:
            bucket["external_warnings"].append(f"REQ_FAIL {url} ({failure})")

    page.on("console", on_console)
    page.on("pageerror", on_pageerror)
    page.on("response", on_response)
    page.on("requestfailed", on_requestfailed)


def wait_settled(page: Page, ms: int = 500) -> None:
    page.wait_for_timeout(ms)
    try:
        page.wait_for_load_state("networkidle", timeout=4000)
    except Exception:
        pass


def check_icons_and_manifest(base_url: str, failures: list[str]) -> dict[str, Any]:
    results: dict[str, Any] = {"files": {}, "manifest": {}}
    manifest_raw = ""
    for fname in ICON_AND_MANIFEST_FILES:
        url = urllib.parse.urljoin(base_url, fname)
        try:
            with urllib.request.urlopen(url, timeout=5) as resp:
                data = resp.read()
                status = resp.status
                ctype = resp.headers.get("Content-Type", "")
                results["files"][fname] = {
                    "status": status,
                    "bytes": len(data),
                    "content_type": ctype,
                }
                if status != 200 or len(data) == 0:
                    failures.append(f"Asset {fname} returned status={status} bytes={len(data)}")
                if fname == "manifest.webmanifest":
                    manifest_raw = data.decode("utf-8")
        except Exception as exc:
            results["files"][fname] = {"error": str(exc)}
            failures.append(f"Asset {fname} request failed: {exc}")

    if manifest_raw:
        manifest = json.loads(manifest_raw)
        start_url = manifest.get("start_url", "")
        scope = manifest.get("scope", "")
        bg = manifest.get("background_color", "")
        tc = manifest.get("theme_color", "")
        icons = manifest.get("icons", [])
        icon_srcs = [ic.get("src", "") for ic in icons]
        results["manifest"] = {
            "name": manifest.get("name"),
            "short_name": manifest.get("short_name"),
            "start_url": start_url,
            "scope": scope,
            "background_color": bg,
            "theme_color": tc,
            "display": manifest.get("display"),
            "icons": icons,
        }
        if bg.upper() != "#0B2D52":
            failures.append(f"manifest background_color expected #0B2D52, got {bg}")
        if tc.upper() != "#0B2D52":
            failures.append(f"manifest theme_color expected #0B2D52, got {tc}")
        if not start_url.startswith("./"):
            failures.append(f"manifest start_url must be relative ./, got {start_url}")
        if not scope.startswith("./"):
            failures.append(f"manifest scope must be relative ./, got {scope}")
        if len(icons) < 3:
            failures.append(f"manifest expected >=3 icon entries, got {len(icons)}")
        for src in icon_srcs:
            if not src.startswith("./"):
                failures.append(f"manifest icon src must be relative ./, got {src}")
    return results


def measure_modal_footer(page: Page, vp_h: int, vp_w: int) -> dict[str, Any]:
    return page.evaluate(
        """({ vpW, vpH }) => {
          const footer = document.querySelector('.modal-footer');
          const cta = document.querySelector('.modal-footer .btn-cta') || document.querySelector('.modal-footer button');
          const body = document.querySelector('.modal-body');
          const card = document.querySelector('.modal-card');
          const doc = document.documentElement;
          const rOf = (el) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return {
              top: Math.round(r.top * 10) / 10,
              bottom: Math.round(r.bottom * 10) / 10,
              left: Math.round(r.left * 10) / 10,
              right: Math.round(r.right * 10) / 10,
              width: Math.round(r.width * 10) / 10,
              height: Math.round(r.height * 10) / 10,
            };
          };
          const fr = rOf(footer);
          const cr = rOf(cta);
          const br = rOf(body);
          const bcs = body ? getComputedStyle(body) : null;
          return {
            docOverflowX: Math.max(0, doc.scrollWidth - doc.clientWidth),
            card: rOf(card),
            body: br ? {
              ...br,
              overflowY: bcs ? bcs.overflowY : null,
              scrollHeight: body.scrollHeight,
              clientHeight: body.clientHeight,
              scrollTop: Math.round(body.scrollTop * 10) / 10,
              scrollable: body.scrollHeight > body.clientHeight + 1,
            } : null,
            footer: fr,
            footerInViewport: fr ? (fr.top >= -0.5 && fr.bottom <= vpH + 0.5 && fr.left >= -0.5 && fr.right <= vpW + 0.5) : false,
            cta: cr,
            ctaText: cta ? (cta.textContent || '').trim() : null,
            ctaInViewport: cr ? (cr.top >= -0.5 && cr.bottom <= vpH + 0.5 && cr.left >= -0.5 && cr.right <= vpW + 0.5) : false,
          };
        }""",
        {"vpW": vp_w, "vpH": vp_h},
    )


def verify_bottom_toggle_reachable(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => {
          const body = document.querySelector('.modal-body');
          const toggle = document.querySelector('button[aria-label="Neutral Market (0/0)"]');
          if (!body || !toggle) return { found: false };
          const br = body.getBoundingClientRect();
          const tr = toggle.getBoundingClientRect();
          return {
            found: true,
            bodyTop: Math.round(br.top * 10) / 10,
            bodyBottom: Math.round(br.bottom * 10) / 10,
            toggleTop: Math.round(tr.top * 10) / 10,
            toggleBottom: Math.round(tr.bottom * 10) / 10,
            unclippedInsideBody: tr.top >= br.top - 1 && tr.bottom <= br.bottom + 1,
            scrollTop: Math.round(body.scrollTop * 10) / 10,
          };
        }"""
    )


def check_scroll_container(
    page: Page,
    container_sel: str,
    close_sel: str,
    vp_w: int,
    vp_h: int,
    label: str,
    failures: list[str],
    footer_sel: str | None = None,
) -> dict[str, Any]:
    info = page.evaluate(
        """({ containerSel, closeSel, footerSel, vpW, vpH }) => {
          const c = document.querySelector(containerSel);
          const closeBtn = document.querySelector(closeSel);
          const footer = footerSel ? document.querySelector(footerSel) : null;
          const doc = document.documentElement;
          const rOf = (el) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return {
              top: Math.round(r.top * 10) / 10,
              bottom: Math.round(r.bottom * 10) / 10,
              left: Math.round(r.left * 10) / 10,
              right: Math.round(r.right * 10) / 10,
              height: Math.round(r.height * 10) / 10,
            };
          };
          const cs = c ? getComputedStyle(c) : null;
          const clR = rOf(closeBtn);
          const ftR = rOf(footer);
          return {
            docOverflowX: Math.max(0, doc.scrollWidth - doc.clientWidth),
            found: !!c,
            overflowY: cs ? cs.overflowY : null,
            scrollHeight: c ? c.scrollHeight : 0,
            clientHeight: c ? c.clientHeight : 0,
            scrollable: c ? c.scrollHeight > c.clientHeight + 1 : false,
            closeRect: clR,
            closeInViewport: clR ? (clR.top >= -0.5 && clR.bottom <= vpH + 0.5 && clR.left >= -0.5 && clR.right <= vpW + 0.5) : false,
            footerRect: ftR,
            footerInViewport: footer ? (ftR.top >= -0.5 && ftR.bottom <= vpH + 0.5 && ftR.left >= -0.5 && ftR.right <= vpW + 0.5) : null,
          };
        }""",
        {"containerSel": container_sel, "closeSel": close_sel, "footerSel": footer_sel, "vpW": vp_w, "vpH": vp_h},
    )

    if not info["found"]:
        failures.append(f"{label}: container {container_sel} not found")
        return info
    if info["docOverflowX"] > 0:
        failures.append(f"{label}: docOverflowX={info['docOverflowX']}px")
    if info["overflowY"] not in ("auto", "scroll"):
        failures.append(f"{label}: overflowY={info['overflowY']} (expected auto/scroll)")
    if not info["closeInViewport"]:
        failures.append(f"{label}: close button outside viewport: {info['closeRect']}")
    if footer_sel and info["footerInViewport"] is not True:
        failures.append(f"{label}: footer outside viewport: {info['footerRect']}")

    if info["scrollable"]:
        # Test real mouse wheel AND scrollTop
        box = page.locator(container_sel).first.bounding_box()
        if box:
            page.mouse.move(box["x"] + box["width"] / 2, box["y"] + min(box["height"] / 2, 120))
            page.mouse.wheel(0, 400)
            page.wait_for_timeout(150)
        wheel_top = page.evaluate(
            "(sel) => Math.round((document.querySelector(sel)?.scrollTop || 0) * 10) / 10",
            container_sel,
        )
        prog_top = page.evaluate(
            """(sel) => {
              const el = document.querySelector(sel);
              if (!el) return 0;
              el.scrollTop = 0;
              el.scrollTop = el.scrollHeight;
              return Math.round(el.scrollTop * 10) / 10;
            }""",
            container_sel,
        )
        info["wheel_scroll_top"] = wheel_top
        info["prog_scroll_top"] = prog_top
        if wheel_top <= 0:
            failures.append(f"{label}: mouse wheel did not scroll {container_sel} (scrollTop={wheel_top})")
        if prog_top <= 0:
            failures.append(f"{label}: programmatic scrollTop failed on {container_sel}")
    return info


def run_viewport_audit(
    page: Page,
    base_url: str,
    vp: dict[str, Any],
    out_dir: Path,
    failures: list[str],
) -> dict[str, Any]:
    vp_name = vp["name"]
    vp_w = vp["width"]
    vp_h = vp["height"]
    vp_res: dict[str, Any] = {"width": vp_w, "height": vp_h}

    page.goto(base_url, wait_until="domcontentloaded")
    wait_settled(page, 900)
    from responsive_audit import pass_enter_exchange_gate
    pass_enter_exchange_gate(page)

    # Title screen logo check
    logo_info = page.evaluate(
        """() => {
          const imgs = Array.from(document.querySelectorAll('img'));
          const logo = document.querySelector('img[alt="Nasdaqia Logo"]');
          const doc = document.documentElement;
          return {
            docOverflowX: Math.max(0, doc.scrollWidth - doc.clientWidth),
            logoFound: !!logo,
            logoSrc: logo ? logo.getAttribute('src') : null,
            logoComplete: logo ? logo.complete : false,
            logoNaturalWidth: logo ? logo.naturalWidth : 0,
            logoNaturalHeight: logo ? logo.naturalHeight : 0,
            logoRect: logo ? (() => {
              const r = logo.getBoundingClientRect();
              return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), left: Math.round(r.left) };
            })() : null,
            brokenImgs: imgs
              .filter(img => {
                const r = img.getBoundingClientRect();
                return r.width > 0 && r.height > 0 && (!img.complete || img.naturalWidth === 0);
              })
              .map(i => i.getAttribute('src') || i.alt || '?'),
          };
        }"""
    )
    vp_res["title_logo"] = logo_info
    if not logo_info["logoFound"] or logo_info["logoNaturalWidth"] <= 0:
        failures.append(f"[{vp_name}] Title official logo img failed to load: {logo_info}")
    if logo_info["docOverflowX"] > 0:
        failures.append(f"[{vp_name}] Title screen horizontal overflow: {logo_info['docOverflowX']}px")
    if logo_info["brokenImgs"]:
        failures.append(f"[{vp_name}] Title screen broken images: {logo_info['brokenImgs']}")

    if vp_name == "1280x720":
        page.screenshot(path=str(out_dir / "title_with_logo_1280.png"))

    # Open Skirmish / Match Setup Modal via CONFIGURE DRAFT -> button
    page.locator("button:has-text('CONFIGURE DRAFT')").first.click()
    wait_settled(page, 500)

    # Check modal appeared
    if page.locator(".modal-card").count() == 0:
        failures.append(f"[{vp_name}] Match Setup Modal did not open")
        return vp_res

    top_state = measure_modal_footer(page, vp_h, vp_w)
    vp_res["setup_modal_top"] = top_state

    if vp_name == "1280x720":
        page.screenshot(path=str(out_dir / "setup_modal_1280x720.png"))
    elif vp_name == "390x844":
        page.screenshot(path=str(out_dir / "setup_modal_top_390x844.png"))
    elif vp_name == "844x390":
        page.screenshot(path=str(out_dir / "setup_modal_844x390.png"))

    if top_state["docOverflowX"] > 0:
        failures.append(f"[{vp_name}] Match Setup modal horizontal overflow: {top_state['docOverflowX']}px")
    body_info = top_state["body"]
    if not body_info or body_info["overflowY"] not in ("auto", "scroll"):
        failures.append(f"[{vp_name}] .modal-body overflowY invalid: {body_info}")
    if not top_state["footerInViewport"]:
        failures.append(f"[{vp_name}] .modal-footer outside viewport at top: {top_state['footer']}")
    if not top_state["ctaInViewport"] or not top_state["cta"] or top_state["cta"]["height"] < 44:
        failures.append(f"[{vp_name}] CTA button invalid at top: {top_state['cta']}")

    # Verify all 3 tiers (Small, Medium Ranked, Large)
    tier_checks: dict[str, Any] = {}
    for tier_label in ("Small", "Large", "Medium Ranked"):
        page.locator(f".tier-picker-grid button:has-text('{tier_label}')").first.click()
        page.wait_for_timeout(200)
        tier_metrics = measure_modal_footer(page, vp_h, vp_w)
        map_count = page.locator(".map-thumb-card").count()
        t_res: dict[str, Any] = {
            "map_count": map_count,
            "overflowY": tier_metrics["body"]["overflowY"] if tier_metrics["body"] else None,
            "scrollHeight": tier_metrics["body"]["scrollHeight"] if tier_metrics["body"] else 0,
            "clientHeight": tier_metrics["body"]["clientHeight"] if tier_metrics["body"] else 0,
            "scrollable": tier_metrics["body"]["scrollable"] if tier_metrics["body"] else False,
            "scrollTop_after_tier_switch": tier_metrics["body"]["scrollTop"] if tier_metrics["body"] else -1,
            "footerInViewport": tier_metrics["footerInViewport"],
            "docOverflowX": tier_metrics["docOverflowX"],
        }
        if (tier_label == "Medium Ranked" and map_count < 3) or (tier_label != "Medium Ranked" and map_count != 3):
            failures.append(f"[{vp_name}] Tier {tier_label}: unexpected map count {map_count}")
        if not tier_metrics["footerInViewport"]:
            failures.append(f"[{vp_name}] Tier {tier_label}: footer outside viewport")
        if tier_metrics["docOverflowX"] > 0:
            failures.append(f"[{vp_name}] Tier {tier_label}: docOverflowX={tier_metrics['docOverflowX']}")

        if tier_metrics["body"] and tier_metrics["body"]["scrollable"]:
            body_box = page.locator(".modal-body").first.bounding_box()
            if body_box:
                page.mouse.move(
                    body_box["x"] + body_box["width"] / 2,
                    body_box["y"] + min(body_box["height"] / 2, 120),
                )
                page.mouse.wheel(0, 500)
                page.wait_for_timeout(180)
            wheel_top = page.evaluate(
                "() => Math.round((document.querySelector('.modal-body')?.scrollTop || 0) * 10) / 10"
            )
            prog_top = page.evaluate(
                """() => {
                  const el = document.querySelector('.modal-body');
                  if (!el) return 0;
                  el.scrollTop = 0;
                  el.scrollTop = el.scrollHeight;
                  return Math.round(el.scrollTop * 10) / 10;
                }"""
            )
            bottom_state = measure_modal_footer(page, vp_h, vp_w)
            toggle_state = verify_bottom_toggle_reachable(page)
            t_res["wheel_scroll_top"] = wheel_top
            t_res["prog_scroll_top"] = prog_top
            t_res["footerInViewportAtBottom"] = bottom_state["footerInViewport"]
            t_res["bottom_toggle"] = toggle_state
            if wheel_top <= 0:
                failures.append(f"[{vp_name}] Tier {tier_label}: mouse wheel did not scroll .modal-body")
            if prog_top <= 0:
                failures.append(f"[{vp_name}] Tier {tier_label}: scrollTop did not scroll .modal-body")
            if not bottom_state["footerInViewport"]:
                failures.append(f"[{vp_name}] Tier {tier_label}: footer outside viewport after scroll")
            if not toggle_state.get("unclippedInsideBody"):
                failures.append(f"[{vp_name}] Tier {tier_label}: bottom toggle clipped after scroll: {toggle_state}")
        tier_checks[tier_label] = t_res
    vp_res["tier_checks"] = tier_checks

    # On Medium Ranked (currently active), capture scrolled screenshot for 390x844
    body_scrollable = tier_checks["Medium Ranked"]["scrollable"]
    if body_scrollable:
        page.evaluate(
            """() => {
              const el = document.querySelector('.modal-body');
              if (el) el.scrollTop = el.scrollHeight;
            }"""
        )
        page.wait_for_timeout(150)
    if vp_name == "390x844":
        page.screenshot(path=str(out_dir / "setup_modal_scrolled_390x844.png"))

    # Scroll map #3 into view, click map #3, verify selection + footer hint, click Enter Blind Pick ▶
    map3 = page.locator(".map-thumb-card").nth(2)
    map3.scroll_into_view_if_needed()
    page.wait_for_timeout(120)
    map3_name = (map3.locator("strong").first.text_content() or "").strip()
    map3.click()
    page.wait_for_timeout(180)
    map3_selected = page.evaluate(
        """() => {
          const card = document.querySelectorAll('.map-thumb-card')[2];
          const hint = document.querySelector('.modal-footer-hint');
          return {
            hasSelectedClass: card ? card.classList.contains('is-selected') : false,
            footerHint: hint ? (hint.textContent || '').trim() : null,
          };
        }"""
    )
    if not map3_selected["hasSelectedClass"]:
        failures.append(f"[{vp_name}] Map #3 ({map3_name}) did not gain .is-selected after click")

    # Click Enter Blind Pick ▶ and verify Blind Goddess Pick screen opens cleanly
    page.locator(".modal-footer button:has-text('Enter Blind Pick')").first.click()
    wait_settled(page, 900)
    blind_pick = page.evaluate(
        """() => {
          const cards = document.querySelectorAll('.goddess-card').length;
          const doc = document.documentElement;
          return {
            goddessCards: cards,
            heading: (document.querySelector('h1')?.textContent || '').trim(),
            docOverflowX: Math.max(0, doc.scrollWidth - doc.clientWidth),
          };
        }"""
    )
    vp_res["map3_and_launch"] = {
        "map3_name": map3_name,
        "map3_selected": map3_selected,
        "blind_pick": blind_pick,
    }
    if blind_pick["goddessCards"] == 0:
        failures.append(f"[{vp_name}] Blind Goddess Pick did not open cleanly: {blind_pick}")
    if blind_pick["docOverflowX"] > 0:
        failures.append(f"[{vp_name}] Blind Goddess Pick overflowX={blind_pick['docOverflowX']}px")

    # Check Other Modals / Drawers on 390x844 and 844x390
    if vp_name in ("390x844", "844x390"):
        page.goto(base_url, wait_until="domcontentloaded")
        wait_settled(page, 700)
        pass_enter_exchange_gate(page)

        # HelpModal (opened via SettingsDrawer)
        page.locator("button[aria-label='Settings']").first.click()
        help_btn = page.locator("button[aria-label='Help and keybindings']").first
        help_btn.wait_for(state="visible", timeout=5000)
        help_btn.click()
        page.locator(".modal-body").first.wait_for(state="visible", timeout=5000)
        page.wait_for_timeout(260)
        vp_res["help_modal"] = check_scroll_container(
            page,
            ".modal-body",
            "button[aria-label='Close help']",
            vp_w,
            vp_h,
            f"[{vp_name}] HelpModal",
            failures,
            footer_sel=".modal-footer",
        )
        page.locator("button[aria-label='Close help']").first.click()
        page.wait_for_timeout(180)

        # OnlineLobbyModal
        page.locator("button:has-text('OPEN LOBBY')").first.click()
        page.locator(".modal-body").first.wait_for(state="visible", timeout=5000)
        page.wait_for_timeout(260)
        vp_res["online_lobby_modal"] = check_scroll_container(
            page,
            ".modal-body",
            "button[aria-label='Close online lobby']",
            vp_w,
            vp_h,
            f"[{vp_name}] OnlineLobbyModal",
            failures,
            footer_sel=".modal-footer",
        )
        page.locator("button[aria-label='Close online lobby']").first.click()
        page.wait_for_timeout(180)

        # SettingsDrawer
        page.locator("button[aria-label='Settings']").first.click()
        page.locator(".drawer-body").first.wait_for(state="visible", timeout=5000)
        page.wait_for_timeout(260)
        vp_res["settings_drawer"] = check_scroll_container(
            page,
            ".drawer-body",
            "button[aria-label='Close settings']",
            vp_w,
            vp_h,
            f"[{vp_name}] SettingsDrawer",
            failures,
            footer_sel=None,
        )
        page.locator("button[aria-label='Close settings']").first.click()
        page.wait_for_timeout(180)

    return vp_res


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dist", type=Path, default=DEFAULT_DIST_DIR)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--subpath", type=str, default=DEFAULT_SUBPATH)
    args = parser.parse_args()

    out_dir: Path = args.out
    out_dir.mkdir(parents=True, exist_ok=True)

    server, port = start_server(args.dist, args.subpath)
    prefix = "/" + args.subpath.strip("/") + "/" if args.subpath.strip("/") else "/"
    base_url = f"http://127.0.0.1:{port}{prefix}"

    failures: list[str] = []
    report: dict[str, Any] = {
        "base_url": base_url,
        "subpath": prefix,
        "icons_and_manifest": {},
        "viewports": {},
        "failures": failures,
        "console_errors": [],
        "page_errors": [],
        "failed_local_requests": [],
        "external_warnings": [],
    }

    try:
        report["icons_and_manifest"] = check_icons_and_manifest(base_url, failures)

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
            for vp in VIEWPORTS:
                ctx = browser.new_context(
                    viewport={"width": vp["width"], "height": vp["height"]},
                    has_touch=vp["mobile"],
                    is_mobile=vp["mobile"],
                    device_scale_factor=1,
                )
                page = ctx.new_page()
                attach_listeners(page, base_url, report)
                report["viewports"][vp["name"]] = run_viewport_audit(
                    page, base_url, vp, out_dir, failures
                )
                ctx.close()
            browser.close()
    finally:
        server.shutdown()

    report["external_warnings"] = sorted(set(report["external_warnings"]))
    if report["console_errors"]:
        failures.append(f"console_errors: {report['console_errors']}")
    if report["page_errors"]:
        failures.append(f"page_errors: {report['page_errors']}")
    if report["failed_local_requests"]:
        failures.append(f"failed_local_requests: {report['failed_local_requests']}")

    out_json = out_dir / "modal_scroll_and_icons_report.json"
    out_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
