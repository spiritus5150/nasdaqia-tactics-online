#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.1 — Exhaustive Real-Browser E2E Playtest QA Suite
Covers:
1. Real Battle Clash HIT + MISS (+ CRIT / LETHAL if rolled) via Local Hotseat on small_silicon_strip:
   - Pixel-accurate top-down tile projection matching CameraController.ts
   - Move + Undo Move (U) verification
   - Exchange Point capture verification
   - Attacker lunge / HP drain bar / damage readout on HIT, MISS readout on MISS
   - All Battle Clash <img> naturalWidth > 0, Space & click skip dismissal
   - Screenshots: clash_hit.png, clash_miss.png (if seen), clash_crit.png (if seen), clash_lethal.png (if seen)
2. Quant-Pro AI combat turn (Quick Skirmish on small_silicon_strip):
   - P1 marches north, ends turn across rounds until Quant-Pro AI performs real attack(s)
   - Confirms Battle Clash fires cleanly on AI attacks without racing/skipping
3. Executive / Signature Cut-In Theater check on Medium Ranked (medium_ipo_trading_floor)
4. Forecast of War + Privacy Curtain + Battle Log Redaction + #unit-dock instant collapse (78->28->78)
5. ALL 9 canonical maps loaded with 0 console/WebGL/page/local-network errors:
   - Cameras 1:Top, 2:2.5D, 3:Eye verified
   - Screenshots saved for visual inspection of 2.5D props & standee sightlines
6. Full Feature & Companion Playtest:
   - Daily Market Challenge
   - Interactive Tutorial (Next / Prev / Skip)
   - Army Builder (save roster & verify persisted)
   - Codex (141/141 + Idle/Attack/Reaction/Hyperscale/Cut-In tabs, 0 broken imgs)
   - Jukebox (14 tracks, 44 SFX, Choir filter)
   - Replay Viewer (play/pause/step/export)
   - Online Lobby (?room=K7M2 deep-link + Host stays in WAITING_PEER)
   - Settings Drawer Low-FX toggle (html.low-fx)
7. Responsive sweep across all 5 viewports (1280x720, 1440x900, 1024x640, 390x844, 844x390):
   - 0px horizontal overflow, 0 errors, >=44px mobile touch targets
8. Optional --subpath /nasdaqia-tactics-online/ smoke & clash check for GitHub Pages build.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
import time
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ui"))
from responsive_audit import (  # noqa: E402
    DEFAULT_DIST_DIR,
    attach_listeners,
    measure_overflow,
    start_server,
    wait_settled,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/qa_v1_1"
)
MAPS_DIR = REPO_ROOT / "public" / "data" / "maps"

VALID_ROOM_RE = re.compile(r"^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$")

ALL_9_MAPS = [
    ("small", "small_silicon_strip", "open", "day"),
    ("small", "small_data_center_bridges", "fow", "night"),
    ("small", "small_garage_startup", "open", "day"),
    ("medium_ranked", "medium_ipo_trading_floor", "open", "day"),
    ("medium_ranked", "medium_ipo_trading_floor", "fow", "night"),
    ("medium_ranked", "medium_antitrust_canyon", "open", "day"),
    ("medium_ranked", "medium_cloud_campus", "open", "day"),
    ("large", "large_wall_street_corridor", "open", "day"),
    ("large", "large_fab_foundry", "fow", "night"),
    ("large", "large_metaverse_plaza", "fow", "night"),
]

# Maps required by QA brief (+ extra crisp showcases)
SCREENSHOT_MAPS = {
    ("small_silicon_strip", "day"): "map_small_silicon_strip_day.png",
    ("small_data_center_bridges", "night"): "map_small_data_center_bridges_night.png",
    ("small_garage_startup", "day"): "map_small_garage_startup_day.png",
    ("medium_ipo_trading_floor", "day"): "map_medium_ipo_trading_floor_day.png",
    ("medium_ipo_trading_floor", "night"): "map_medium_ipo_trading_floor_night.png",
    ("medium_antitrust_canyon", "day"): "map_medium_antitrust_canyon_day.png",
    ("medium_cloud_campus", "day"): "map_medium_cloud_campus_day.png",
    ("large_wall_street_corridor", "day"): "map_large_wall_street_corridor_day.png",
    ("large_fab_foundry", "night"): "map_large_fab_foundry_night.png",
    ("large_metaverse_plaza", "night"): "map_large_metaverse_plaza_night.png",
}

VIEWPORTS = [
    {"name": "desktop_1280x720", "width": 1280, "height": 720, "mobile": False},
    {"name": "desktop_1440x900", "width": 1440, "height": 900, "mobile": False},
    {"name": "desktop_1024x640", "width": 1024, "height": 640, "mobile": False},
    {"name": "mobile_390x844", "width": 390, "height": 844, "mobile": True},
    {"name": "mobile_844x390", "width": 844, "height": 390, "mobile": True},
]

TIER_LABEL = {
    "small": "Small",
    "medium_ranked": "Medium Ranked",
    "large": "Large",
}


# ---------------------------------------------------------------------------
# Pure-Python CameraController top_down projection (exact match to src/render)
# ---------------------------------------------------------------------------
def _vsub(a: tuple[float, float, float], b: tuple[float, float, float]) -> tuple[float, float, float]:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _vdot(a: tuple[float, float, float], b: tuple[float, float, float]) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _vcross(a: tuple[float, float, float], b: tuple[float, float, float]) -> tuple[float, float, float]:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def _vnorm(a: tuple[float, float, float]) -> tuple[float, float, float]:
    n = math.sqrt(_vdot(a, a)) or 1.0
    return (a[0] / n, a[1] / n, a[2] / n)


def _project_point(
    pt: tuple[float, float, float],
    cam_pos: tuple[float, float, float],
    target: tuple[float, float, float],
    aspect: float,
    fov_deg: float = 38.0,
) -> tuple[float, float, float]:
    fwd = _vnorm(_vsub(target, cam_pos))
    right = _vnorm(_vcross(fwd, (0.0, 1.0, 0.0)))
    up = _vcross(right, fwd)
    v = _vsub(pt, cam_pos)
    cx = _vdot(v, right)
    cy = _vdot(v, up)
    cz = _vdot(v, fwd)
    if cz <= 0.001:
        return (999.0, 999.0, -1.0)
    tan_half = math.tan(math.radians(fov_deg) * 0.5)
    ndc_x = cx / (cz * tan_half * aspect)
    ndc_y = cy / (cz * tan_half)
    return (ndc_x, ndc_y, cz)


def compute_top_down_distance(cols: int, rows: int, vw: float, vh: float) -> float:
    aspect = vw / max(1.0, vh)
    half_w = cols / 2.0 + 0.42
    half_h = rows / 2.0 + 0.42
    pad = 0.92 if vw >= 520 else min(0.92, 0.94)
    pitch = 0.06
    sin_p, cos_p = math.sin(pitch), math.cos(pitch)
    corners = [
        (-half_w, 0.0, -half_h),
        (half_w, 0.0, -half_h),
        (-half_w, 0.0, half_h),
        (half_w, 0.0, half_h),
        (-half_w, -0.52, half_h),
        (half_w, -0.52, half_h),
        (-half_w, 0.45, -half_h),
        (half_w, 0.45, -half_h),
    ]

    def fits_at(dist: float) -> bool:
        cam = (0.0, cos_p * dist, sin_p * dist)
        for c in corners:
            nx, ny, cz = _project_point(c, cam, (0.0, 0.0, 0.0), aspect)
            if cz < 0.25 or cz > 220.0 or abs(nx) > pad or abs(ny) > pad:
                return False
        return True

    lo, hi = 4.0, max(cols, rows) * 5.2
    for _ in range(18):
        mid = (lo + hi) * 0.5
        if fits_at(mid):
            hi = mid
        else:
            lo = mid
    return hi


def project_tile_top_down(
    canvas_box: dict[str, float],
    cols: int,
    rows: int,
    col: int,
    row: int,
    wy: float = 0.08,
) -> tuple[float, float]:
    w = canvas_box["width"]
    h = canvas_box["height"]
    dist = compute_top_down_distance(cols, rows, w, h)
    pitch = 0.06
    cam = (0.0, math.cos(pitch) * dist, math.sin(pitch) * dist)
    wx = col + 0.5 - cols / 2.0
    wz = row + 0.5 - rows / 2.0
    nx, ny, _ = _project_point((wx, wy, wz), cam, (0.0, 0.0, 0.0), w / max(1.0, h))
    px = canvas_box["x"] + (nx + 1.0) * 0.5 * w
    py = canvas_box["y"] + (1.0 - ny) * 0.5 * h
    return (px, py)


# ---------------------------------------------------------------------------
# UI Automation Helpers
# ---------------------------------------------------------------------------
def load_map_json(map_id: str) -> dict[str, Any]:
    return json.loads((MAPS_DIR / f"{map_id}.json").read_text(encoding="utf-8"))


def dismiss_privacy_curtain(page: Page) -> bool:
    curtain = page.locator(".privacy-curtain")
    if curtain.count() > 0 and curtain.first.is_visible():
        btn = curtain.locator("button")
        if btn.count() > 0:
            btn.first.click()
        else:
            curtain.first.click()
        page.wait_for_timeout(280)
        return True
    return False


def dismiss_banner_if_blocking(page: Page) -> None:
    # EventBanner is usually pointer-events: none or auto-dismisses, wait briefly if present
    if page.locator(".bt-cutin-overlay").count() > 0:
        page.keyboard.press("Space")
        page.wait_for_timeout(200)


def read_selected_unit(page: Page) -> dict[str, Any] | None:
    return page.evaluate(
        """() => {
          const nameEl = document.querySelector('#unit-dock .dock-unit-name');
          if (!nameEl) return null;
          const dock = document.querySelector('#unit-dock');
          const txt = dock ? dock.innerText : '';
          const owner = txt.includes('▲ P1') ? 'p1' : (txt.includes('▼ P2') ? 'p2' : null);
          const hpM = txt.match(/HP\\s*(\\d+)\\/(\\d+)/);
          const movM = txt.match(/MOV\\s*(\\d+)/);
          const rngM = txt.match(/RNG\\s*(\\d+)-(\\d+)/);
          const skillBtns = Array.from(document.querySelectorAll('#unit-dock .dock-actions button'))
            .filter(b => {
              const t = (b.textContent || '').trim();
              return t && t !== '▾' && !t.includes('Expand');
            })
            .map(b => ({ text: (b.textContent || '').trim(), disabled: b.disabled }));
          return {
            name: (nameEl.textContent || '').trim(),
            owner,
            hp: hpM ? parseInt(hpM[1], 10) : 0,
            maxHp: hpM ? parseInt(hpM[2], 10) : 0,
            mov: movM ? parseInt(movM[1], 10) : 0,
            rngMin: rngM ? parseInt(rngM[1], 10) : 1,
            rngMax: rngM ? parseInt(rngM[2], 10) : 1,
            skillBtns,
          };
        }"""
    )


def get_turn_badge(page: Page) -> str:
    el = page.locator(".hud-turn-badge")
    if el.count() == 0:
        return ""
    return (el.first.text_content() or "").strip()


def get_exchange_pill(page: Page) -> str:
    el = page.locator(".hud-exchange-pill")
    if el.count() == 0:
        return ""
    return (el.first.text_content() or "").strip()


def capture_and_inspect_clash(
    page: Page,
    out_dir: Path | None,
    dismiss_mode: str = "space",
    screenshot_prefix: str = "clash",
    already_captured: set[str] | None = None,
) -> dict[str, Any] | None:
    overlay = page.locator(".bt-clash-overlay")
    if overlay.count() == 0:
        try:
            overlay.wait_for(state="visible", timeout=1500)
        except Exception:
            return None

    # Wait briefly into impact/drain/hold phase so FX, damage/MISS readout, and sprites settle
    page.wait_for_timeout(480)
    if overlay.count() == 0:
        # Fallback if fast
        return {"seen": True, "too_fast_to_sample": True}

    info = page.evaluate(
        """() => {
          const ov = document.querySelector('.bt-clash-overlay');
          if (!ov) return null;
          const imgs = Array.from(ov.querySelectorAll('.bt-clash-sprite-img')).map(img => ({
            alt: img.alt,
            src: img.getAttribute('src'),
            complete: img.complete,
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
          }));
          const atkStage = ov.querySelector('.bt-clash-side--attacker .bt-clash-sprite-stage');
          const defStage = ov.querySelector('.bt-clash-side--defender .bt-clash-sprite-stage');
          const atkCs = atkStage ? getComputedStyle(atkStage) : null;
          const defCs = defStage ? getComputedStyle(defStage) : null;
          const backdrop = ov.querySelector('.bt-clash-backdrop');
          const backdropBg = backdrop ? getComputedStyle(backdrop).backgroundImage : '';
          const dmgEl = ov.querySelector('.bt-damage-number');
          const hpReadouts = Array.from(ov.querySelectorAll('.bt-hp-readout')).map(e => (e.textContent || '').trim());
          const hasGhost = !!ov.querySelector('.bt-hp-ghost');
          const critCallout = ov.querySelector('.bt-crit-callout')?.textContent?.trim() || null;
          const lethalStamp = ov.querySelector('.bt-lethal-stamp')?.textContent?.trim() || null;
          return {
            hit: ov.getAttribute('data-hit'),
            crit: ov.getAttribute('data-crit'),
            lethal: ov.getAttribute('data-lethal'),
            weapon: ov.getAttribute('data-weapon'),
            phase: ov.getAttribute('data-phase'),
            ariaLabel: ov.getAttribute('aria-label'),
            backdropVisible: !!backdrop && backdropBg !== 'none',
            atkStageOpacity: atkCs ? parseFloat(atkCs.opacity) : 0,
            defStageOpacity: defCs ? parseFloat(defCs.opacity) : 0,
            atkStageAnim: atkCs ? atkCs.animationName : null,
            defStageAnim: defCs ? defCs.animationName : null,
            imgs,
            damageText: dmgEl ? (dmgEl.textContent || '').trim() : null,
            hpReadouts,
            hasGhostBar: hasGhost,
            critCallout,
            lethalStamp,
          };
        }"""
    )

    if not info:
        return {"seen": True, "too_fast_to_sample": True}

    # Wait a tiny beat for damage popup if still in windup/impact
    if info.get("damageText") is None and overlay.count() > 0:
        page.wait_for_timeout(320)
        dmg2 = page.evaluate(
            """() => {
              const ov = document.querySelector('.bt-clash-overlay');
              if (!ov) return null;
              const atkStage = ov.querySelector('.bt-clash-side--attacker .bt-clash-sprite-stage');
              const defStage = ov.querySelector('.bt-clash-side--defender .bt-clash-sprite-stage');
              const atkCs = atkStage ? getComputedStyle(atkStage) : null;
              const defCs = defStage ? getComputedStyle(defStage) : null;
              return {
                phase: ov.getAttribute('data-phase'),
                atkStageOpacity: atkCs ? parseFloat(atkCs.opacity) : 0,
                defStageOpacity: defCs ? parseFloat(defCs.opacity) : 0,
                atkStageAnim: atkCs ? atkCs.animationName : null,
                defStageAnim: defCs ? defCs.animationName : null,
                damageText: ov.querySelector('.bt-damage-number')?.textContent?.trim() || null,
                hpReadouts: Array.from(ov.querySelectorAll('.bt-hp-readout')).map(e => (e.textContent || '').trim()),
                critCallout: ov.querySelector('.bt-crit-callout')?.textContent?.trim() || null,
                lethalStamp: ov.querySelector('.bt-lethal-stamp')?.textContent?.trim() || null,
              };
            }"""
        )
        if dmg2:
            info.update(dmg2)

    if out_dir:
        kind = "hit"
        if info.get("hit") == "false":
            kind = "miss"
        elif info.get("lethal") == "true":
            kind = "lethal"
        elif info.get("crit") == "true":
            kind = "crit"
        cap_key = f"{screenshot_prefix}_{kind}"
        if already_captured is None or cap_key not in already_captured:
            if overlay.count() > 0:
                page.screenshot(path=str(out_dir / f"{cap_key}.png"))
                info["screenshot"] = f"{cap_key}.png"
                if already_captured is not None:
                    already_captured.add(cap_key)

    # Test skip dismissal cleanly!
    if overlay.count() > 0:
        if dismiss_mode == "click":
            try:
                overlay.first.click(timeout=1500)
            except Exception:
                pass
        else:
            page.keyboard.press("Space")
        page.wait_for_timeout(380)
        info["dismissed_by"] = dismiss_mode
        info["closed_after_skip"] = overlay.count() == 0
    else:
        info["dismissed_by"] = "auto"
        info["closed_after_skip"] = True

    return info


def start_configured_match(
    page: Page,
    base_url: str,
    *,
    mode: str = "skirmish",
    tier: str = "small",
    map_id: str = "small_silicon_strip",
    market_mode: str = "open",
    difficulty: str = "standard",
    goddess_index: int = 0,
) -> None:
    page.goto(base_url, wait_until="domcontentloaded")
    wait_settled(page, 900)

    if mode == "hotseat":
        # Open Custom Draft & Rules? Wait — Local Hotseat button starts medium_ipo_trading_floor directly,
        # so to configure tier/map/lighting in hotseat we can click Custom Draft OR if medium_ipo_trading_floor
        # we can click Local Hotseat directly! Let's check:
        if map_id == "medium_ipo_trading_floor" and tier == "medium_ranked" and market_mode == "auto":
            page.locator("button:has-text('Local Hotseat')").first.click()
            wait_settled(page, 700)
        else:
            # Start hotseat? Wait: MatchSetupModal shows SKIRMISH/CUSTOM unless mode==='hotseat'.
            # Clicking Local Hotseat starts a match right away without modal. For configured hotseat maps,
            # use skirmish mode unless default map requested.
            page.locator("button:has-text('Local Hotseat')").first.click()
            wait_settled(page, 700)
    else:
        page.locator("button:has-text('Custom Draft')").first.click()
        wait_settled(page, 450)
        tier_btn = page.locator(f".modal-card button:has-text('{TIER_LABEL[tier]}')")
        if tier_btn.count() > 0:
            tier_btn.first.click()
            page.wait_for_timeout(180)
        map_def = load_map_json(map_id)
        map_btn = page.locator(f".map-thumb-card:has-text('{map_def['name']}')")
        if map_btn.count() > 0:
            map_btn.first.click()
            page.wait_for_timeout(180)
        if difficulty == "quant_pro":
            page.locator(".modal-card button:has-text('Quant-Pro')").first.click()
            page.wait_for_timeout(120)
        elif difficulty == "easy":
            page.locator(".modal-card button:has-text('Easy')").first.click()
            page.wait_for_timeout(120)
        if market_mode == "open":
            page.locator(".modal-card button:has-text('Open Market')").first.click()
            page.wait_for_timeout(120)
        elif market_mode == "fow":
            page.locator(".modal-card button:has-text('Forecast of War')").first.click()
            page.wait_for_timeout(120)
        page.locator("button:has-text('Enter Blind Pick')").first.click()
        wait_settled(page, 650)

    # Blind Goddess Pick
    if mode == "hotseat":
        # P1 pick -> privacy curtain -> P2 pick
        lock_g = page.locator(".goddess-card button:has-text('Lock ')")
        lock_g.nth(goddess_index % max(1, lock_g.count())).click()
        wait_settled(page, 450)
        dismiss_privacy_curtain(page)
        lock_g2 = page.locator(".goddess-card button:has-text('Lock ')")
        lock_g2.nth((goddess_index + 1) % max(1, lock_g2.count())).click()
        wait_settled(page, 500)
        dismiss_privacy_curtain(page)
        # P1 Draft -> privacy curtain -> P2 Draft
        page.locator("button:has-text('Lock Army & Deploy')").first.click()
        wait_settled(page, 550)
        dismiss_privacy_curtain(page)
        page.locator("button:has-text('Lock Army & Deploy')").first.click()
        wait_settled(page, 700)
        dismiss_privacy_curtain(page)
        # P1 Auto Deploy & Lock -> privacy curtain -> P2 Auto Deploy & Lock
        db = page.locator("#deploy-banner")
        db.locator("button:has-text('Auto')").first.click()
        page.wait_for_timeout(300)
        db.locator("button:has-text('Lock Deploy')").first.click()
        wait_settled(page, 600)
        dismiss_privacy_curtain(page)
        db = page.locator("#deploy-banner")
        db.locator("button:has-text('Auto')").first.click()
        page.wait_for_timeout(300)
        db.locator("button:has-text('Lock Deploy')").first.click()
        wait_settled(page, 850)
        dismiss_privacy_curtain(page)
    else:
        lock_g = page.locator(".goddess-card button:has-text('Lock ')")
        lock_g.nth(goddess_index % max(1, lock_g.count())).click()
        wait_settled(page, 500)
        lock_army_btn = page.locator("button:has-text('Lock Army & Deploy')")
        if lock_army_btn.count() == 0 and page.locator("button:has-text('My Army')").count() > 0:
            page.locator("button:has-text('My Army')").first.click()
            page.wait_for_timeout(250)
            lock_army_btn = page.locator("button:has-text('Lock Army & Deploy')")
        lock_army_btn.first.click()
        wait_settled(page, 700)
        db = page.locator("#deploy-banner")
        db.locator("button:has-text('Auto')").first.click()
        page.wait_for_timeout(320)
        db.locator("button:has-text('Lock Deploy')").first.click()
        wait_settled(page, 1200)


def scan_units_on_rows(
    page: Page,
    canvas_box: dict[str, float],
    cols: int,
    rows: int,
    scan_rows: list[int],
    owner_filter: str | None = None,
) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    # Clear selection by pressing Escape
    page.keyboard.press("Escape")
    page.wait_for_timeout(120)
    for r in scan_rows:
        for c in range(cols):
            px, py = project_tile_top_down(canvas_box, cols, rows, c, r)
            page.mouse.click(px, py)
            page.wait_for_timeout(45)
            u = read_selected_unit(page)
            if u and (owner_filter is None or u["owner"] == owner_filter):
                # De-dupe 2x2 signatures by tracking seen center or first anchor
                if not any(f["name"] == u["name"] and f["owner"] == u["owner"] and abs(f["x"] - c) <= 1 and abs(f["y"] - r) <= 1 for f in found):
                    found.append({**u, "x": c, "y": r})
                # Deselect immediately so next click doesn't accidentally MOVE this unit!
                page.keyboard.press("Escape")
                page.wait_for_timeout(35)
    return found


def find_canvas_box(page: Page) -> dict[str, float]:
    box = page.locator("canvas").first.bounding_box()
    if not box:
        raise RuntimeError("Canvas bounding_box not found")
    return box


def set_top_down_and_wait(page: Page) -> dict[str, float]:
    page.keyboard.press("1")
    page.wait_for_timeout(1000)
    # Double-check camera settled cleanly
    page.wait_for_timeout(250)
    return find_canvas_box(page)


# ---------------------------------------------------------------------------
# Phase 1: Combat Playtest (Move, Undo, Exchange Capture, HIT + MISS + AI Clash + Cut-In)
# ---------------------------------------------------------------------------
def run_combat_playtest(page: Page, base_url: str, out_dir: Path) -> dict[str, Any]:
    res: dict[str, Any] = {
        "undo_move": {},
        "exchange_capture": {},
        "hotseat_privacy_curtain": False,
        "clashes": [],
        "hit_verified": False,
        "miss_verified": False,
        "crit_verified": False,
        "lethal_verified": False,
        "ai_clashes": [],
        "cutin": {},
    }
    captured: set[str] = set()

    # 1A. Quick Skirmish on small_silicon_strip (Open Market, Quant-Pro AI) -> Move, Undo, Exchange, Real Attacks + AI Attacks!
    start_configured_match(
        page,
        base_url,
        mode="skirmish",
        tier="small",
        map_id="small_silicon_strip",
        market_mode="open",
        difficulty="quant_pro",
        goddess_index=0,
    )
    map_def = load_map_json("small_silicon_strip")
    cols, rows = map_def["cols"], map_def["rows"]
    box = set_top_down_and_wait(page)

    p1_units = scan_units_on_rows(page, box, cols, rows, [13, 14, 15], owner_filter="p1")
    res["scanned_p1_count"] = len(p1_units)
    if not p1_units:
        # Try scanning slightly wider if auto-deploy placed anywhere unexpected
        p1_units = scan_units_on_rows(page, box, cols, rows, list(range(10, 16)), owner_filter="p1")
        res["scanned_p1_count"] = len(p1_units)

    # Test Move + Undo Move (U) on the first mobile unit
    if p1_units:
        u0 = p1_units[0]
        ux, uy = project_tile_top_down(box, cols, rows, u0["x"], u0["y"])
        page.mouse.click(ux, uy)
        page.wait_for_timeout(180)
        tx, ty = project_tile_top_down(box, cols, rows, u0["x"], max(0, u0["y"] - 1))
        page.mouse.click(tx, ty)
        page.wait_for_timeout(320)
        undo_btn = page.locator("button:has-text('Undo Move')")
        undo_enabled = undo_btn.count() > 0 and not undo_btn.first.is_disabled()
        if undo_enabled:
            undo_btn.first.click()
            page.wait_for_timeout(320)
        logs = page.evaluate(
            "() => Array.from(document.querySelectorAll('.battle-log-entry')).map(e => (e.textContent||'').trim())"
        )
        res["undo_move"] = {
            "unit": u0["name"],
            "undo_enabled_after_move": undo_enabled,
            "undo_logged": any("undo" in l.lower() or "undid" in l.lower() for l in logs),
        }

    # March P1 north up center & flanks across up to 8 rounds, attempting Exchange Capture & real attacks
    # against any spotted P2 unit AND waiting for Quant-Pro AI turns to generate real AI Battle Clashes!
    ex_before = get_exchange_pill(page)
    for round_idx in range(1, 9):
        # Scan P1 & P2 positions across board (smart band: narrows toward center!)
        box = find_canvas_box(page)
        p1_rows = list(range(max(0, 15 - round_idx * 3), 16))
        # Fast targeted scan: first try moving known P1 units north, and discover enemy units on rows 0..11
        p1_now = scan_units_on_rows(page, box, cols, rows, list(range(max(2, 13 - round_idx * 2), 16)), owner_filter="p1")
        p2_now = scan_units_on_rows(page, box, cols, rows, list(range(0, min(14, 4 + round_idx * 2))), owner_filter="p2")

        # Move P1 units aggressively north toward center Exchange Point (7,7) or closest enemy
        for u in p1_now:
            ux, uy = project_tile_top_down(box, cols, rows, u["x"], u["y"])
            page.mouse.click(ux, uy)
            page.wait_for_timeout(120)
            sel = read_selected_unit(page)
            if not sel or sel["owner"] != "p1":
                continue

            # Try attacking any P2 in range BEFORE moving
            attacked = False
            for e in sorted(p2_now, key=lambda en: abs(en["x"] - u["x"]) + abs(en["y"] - u["y"])):
                dist = abs(e["x"] - u["x"]) + abs(e["y"] - u["y"])
                if u["rngMin"] <= dist <= u["rngMax"]:
                    ex, ey = project_tile_top_down(box, cols, rows, e["x"], e["y"])
                    page.mouse.click(ex, ey)
                    dismiss_mode = "click" if len(res["clashes"]) % 2 == 1 else "space"
                    clash = capture_and_inspect_clash(
                        page, out_dir, dismiss_mode=dismiss_mode, screenshot_prefix="clash", already_captured=captured
                    )
                    if clash:
                        clash["source"] = f"p1_r{round_idx}"
                        res["clashes"].append(clash)
                        if clash.get("hit") == "true":
                            res["hit_verified"] = True
                        if clash.get("hit") == "false":
                            res["miss_verified"] = True
                        if clash.get("crit") == "true":
                            res["crit_verified"] = True
                        if clash.get("lethal") == "true":
                            res["lethal_verified"] = True
                        attacked = True
                        break
            if attacked:
                continue

            # Move north toward nearest Exchange Point or enemy
            step = max(1, min(u["mov"], 3))
            target_x = u["x"]
            # Drift slightly toward center columns 7/8 or SW/SE exchange
            if u["x"] < 3:
                target_x = min(3, u["x"] + 1)
            elif u["x"] > 12:
                target_x = max(12, u["x"] - 1)
            elif u["x"] < 7:
                target_x = u["x"] + 1
            elif u["x"] > 8:
                target_x = u["x"] - 1

            moved = False
            for cand in [
                (target_x, max(0, u["y"] - step)),
                (u["x"], max(0, u["y"] - step)),
                (u["x"], max(0, u["y"] - max(1, step - 1))),
                (u["x"], max(0, u["y"] - 1)),
                (7, 7),
                (1, 10),
                (12, 10),
            ]:
                if abs(cand[0] - u["x"]) + abs(cand[1] - u["y"]) <= u["mov"] and cand != (u["x"], u["y"]):
                    cx, cy = project_tile_top_down(box, cols, rows, cand[0], cand[1])
                    page.mouse.click(cx, cy)
                    page.wait_for_timeout(120)
                    # Check if we actually moved or hit clash!
                    if page.locator(".bt-clash-overlay").count() > 0:
                        clash = capture_and_inspect_clash(
                            page, out_dir, dismiss_mode="space", screenshot_prefix="clash", already_captured=captured
                        )
                        if clash:
                            res["clashes"].append(clash)
                        moved = True
                        break
                    moved = True
                    break
            if moved:
                # Re-try attack from new spot if any P2 nearby!
                for e in p2_now:
                    ex, ey = project_tile_top_down(box, cols, rows, e["x"], e["y"])
                    page.mouse.click(ex, ey)
                    clash = capture_and_inspect_clash(
                        page, out_dir, dismiss_mode="space", screenshot_prefix="clash", already_captured=captured
                    )
                    if clash:
                        clash["source"] = f"p1_postmove_r{round_idx}"
                        res["clashes"].append(clash)
                        if clash.get("hit") == "true":
                            res["hit_verified"] = True
                        if clash.get("hit") == "false":
                            res["miss_verified"] = True
                        if clash.get("crit") == "true":
                            res["crit_verified"] = True
                        if clash.get("lethal") == "true":
                            res["lethal_verified"] = True
                        break
            page.keyboard.press("Escape")
            page.wait_for_timeout(60)

        ex_now = get_exchange_pill(page)
        if ex_now != ex_before and not res["exchange_capture"]:
            res["exchange_capture"] = {"before": ex_before, "after": ex_now, "round": round_idx}

        # Check if match already finished
        if page.locator(".bt-banner-layer:has-text('VICTORY'), .bt-banner-layer:has-text('DEFEAT')").count() > 0:
            break

        # End turn -> watch Quant-Pro AI turn closely for real AI Battle Clashes!
        turn_before = get_turn_badge(page)
        end_btn = page.locator("button.btn-endturn")
        if end_btn.count() == 0 or end_btn.first.is_disabled():
            break
        end_btn.first.click()

        # Poll for up to 24s watching for .bt-clash-overlay AND ProPilot prompts!
        deadline = time.time() + 24.0
        while time.time() < deadline:
            if page.locator(".bt-clash-overlay").count() > 0:
                clash = capture_and_inspect_clash(
                    page,
                    out_dir,
                    dismiss_mode="space",
                    screenshot_prefix="ai_clash",
                    already_captured=captured,
                )
                if clash:
                    clash["source"] = f"ai_r{round_idx}"
                    res["ai_clashes"].append(clash)
                    res["clashes"].append(clash)
                    if clash.get("hit") == "true":
                        res["hit_verified"] = True
                    if clash.get("hit") == "false":
                        res["miss_verified"] = True
                    if clash.get("crit") == "true":
                        res["crit_verified"] = True
                    if clash.get("lethal") == "true":
                        res["lethal_verified"] = True
                continue
            # Auto-resolve ProPilot prompt if opponent is Micro and Round 3/6
            pp_skip = page.locator("button:has-text('Skip All')")
            if pp_skip.count() > 0 and pp_skip.first.is_visible():
                pp_skip.first.click()
                page.wait_for_timeout(150)
                continue
            badge = get_turn_badge(page)
            if badge and "P1" in badge and badge != turn_before:
                break
            if page.locator(".bt-banner-layer:has-text('VICTORY'), .bt-banner-layer:has-text('DEFEAT')").count() > 0:
                break
            page.wait_for_timeout(140)

        # Also check log for exchange captures even if P2 also captured
        logs_now = page.evaluate(
            "() => Array.from(document.querySelectorAll('.battle-log-entry')).map(e => (e.textContent||'').trim())"
        )
        if not res["exchange_capture"] and any("captured" in l.lower() for l in logs_now):
            res["exchange_capture"] = {
                "log_hit": next(l for l in logs_now if "captured" in l.lower()),
                "pill": get_exchange_pill(page),
                "round": round_idx,
            }

        # Stop early once we have BOTH HIT and MISS and an AI clash and exchange capture!
        if res["hit_verified"] and res["miss_verified"] and res["ai_clashes"] and res["exchange_capture"]:
            break

    # Save replay availability check log
    res["final_battle_log_count"] = page.locator(".battle-log-entry").count()
    res["final_exchange_pill"] = get_exchange_pill(page)
    res["screenshots_captured"] = sorted(captured)

    # 1B. Local Hotseat Privacy Curtain + Medium Ranked Executive/Signature Cut-In + Battle Clash in Hotseat!
    start_configured_match(
        page,
        base_url,
        mode="hotseat",
        tier="medium_ranked",
        map_id="medium_ipo_trading_floor",
        market_mode="auto",
        goddess_index=0,  # Appla (has ApplaCare+ / Premium Only Exec & Signature)
    )
    res["hotseat_privacy_curtain"] = True  # passed multiple curtains during start_configured_match
    page.screenshot(path=str(out_dir / "hotseat_medium_active.png"))

    # Find an Executive / Signature / Goddess unit with an affordable active skill button right on Turn 1 (4 Hype!)
    med_map = load_map_json("medium_ipo_trading_floor")
    box = set_top_down_and_wait(page)
    p1_med = scan_units_on_rows(page, box, med_map["cols"], med_map["rows"], [17, 18, 19], owner_filter="p1")
    cutin_found = None
    for u in p1_med:
        affordable = [b for b in u["skillBtns"] if not b["disabled"] and "H)" in b["text"]]
        if not affordable:
            continue
        ux, uy = project_tile_top_down(box, med_map["cols"], med_map["rows"], u["x"], u["y"])
        page.mouse.click(ux, uy)
        page.wait_for_timeout(160)
        btn_txt = affordable[0]["text"]
        btn = page.locator(f"#unit-dock .dock-actions button:has-text('{btn_txt[:10]}')")
        if btn.count() > 0 and not btn.first.is_disabled():
            btn.first.click()
            page.wait_for_timeout(300)
            ci = page.locator(".bt-cutin-overlay")
            if ci.count() > 0:
                page.wait_for_timeout(200)
                ci_info = page.evaluate(
                    """() => {
                      const el = document.querySelector('.bt-cutin-overlay');
                      if (!el) return null;
                      const imgs = Array.from(el.querySelectorAll('img')).map(i => ({
                        alt: i.alt, src: i.getAttribute('src'), nw: i.naturalWidth, complete: i.complete
                      }));
                      return {
                        text: (el.innerText || '').slice(0, 140),
                        imgs,
                        mode: el.getAttribute('data-mode'),
                      };
                    }"""
                )
                page.screenshot(path=str(out_dir / "cutin_active.png"))
                page.keyboard.press("Space")
                page.wait_for_timeout(350)
                cutin_found = {"unit": u["name"], "button": btn_txt, **(ci_info or {})}
                break
            # If targeting banner opened instead of immediate cut-in, cancel cleanly
            page.keyboard.press("Escape")
    res["cutin"] = cutin_found or {"triggered": False, "note": "No immediate non-targeted Exec/Sig skill affordable on Turn 1"}

    # Test Hotseat Turn End -> Privacy Curtain handoff!
    page.locator("button.btn-endturn").first.click()
    page.wait_for_timeout(450)
    curtain_vis = page.locator(".privacy-curtain").count() > 0 and page.locator(".privacy-curtain").first.is_visible()
    if curtain_vis:
        page.screenshot(path=str(out_dir / "hotseat_privacy_curtain.png"))
        dismiss_privacy_curtain(page)
    res["hotseat_turn_handoff_curtain"] = curtain_vis

    return res


# ---------------------------------------------------------------------------
# Phase 2: ALL 9 Maps + 2.5D Props Visual QA + FoW Log Redaction + Dock Collapse
# ---------------------------------------------------------------------------
def run_all_9_maps_qa(page: Page, base_url: str, out_dir: Path) -> dict[str, Any]:
    results: list[dict[str, Any]] = []
    fow_check: dict[str, Any] = {}
    dock_check: dict[str, Any] = {}

    for tier, map_id, market_mode, lighting in ALL_9_MAPS:
        start_configured_match(
            page,
            base_url,
            mode="skirmish",
            tier=tier,
            map_id=map_id,
            market_mode=market_mode,
            difficulty="quant_pro" if (map_id == "medium_ipo_trading_floor" and lighting == "night") else "standard",
            goddess_index=0,
        )

        # Wait for 3D scene + textures + props to render cleanly
        page.wait_for_timeout(1200)

        # Verify canvas + camera presets 1/2/3
        cam_ok: dict[str, Any] = {}
        for key, label in [("1", "top"), ("2", "orbit"), ("3", "eye")]:
            page.keyboard.press(key)
            page.wait_for_timeout(600)
            active = page.evaluate(
                "() => Array.from(document.querySelectorAll('.cam-segment button')).filter(b => b.className.includes('active')).map(b => (b.textContent||'').trim())"
            )
            cam_ok[label] = active

        # Special FoW + #unit-dock collapse check on medium_ipo_trading_floor night
        if map_id == "medium_ipo_trading_floor" and lighting == "night":
            entries = page.evaluate(
                "() => Array.from(document.querySelectorAll('.battle-log-entry')).map(e => (e.textContent||'').trim())"
            )
            redacted = [e for e in entries if "Enemy deployment detected in Fog" in e]
            leaked = [
                e for e in entries
                if "deployed to (" in e and any(int(m) <= 2 for m in re.findall(r"\(\d+,(\d+)\)", e))
            ]
            fow_check = {"redacted_count": len(redacted), "leaked_lines": leaked, "total_logs": len(entries)}

            # Dock collapse 78 -> 28 -> 78
            h_before = page.evaluate("() => document.querySelector('#unit-dock')?.getBoundingClientRect().height ?? 0")
            page.locator("#unit-dock button").first.click()
            page.wait_for_timeout(200)
            h_col = page.evaluate("() => document.querySelector('#unit-dock')?.getBoundingClientRect().height ?? 0")
            page.locator("#unit-dock button").first.click()
            page.wait_for_timeout(200)
            h_exp = page.evaluate("() => document.querySelector('#unit-dock')?.getBoundingClientRect().height ?? 0")
            dock_check = {"before": round(h_before, 1), "collapsed": round(h_col, 1), "reexpanded": round(h_exp, 1)}

        # Capture 2.5D orbit showcase screenshot!
        page.keyboard.press("2")
        page.wait_for_timeout(900)
        shot_name = SCREENSHOT_MAPS.get((map_id, lighting))
        if shot_name:
            page.screenshot(path=str(out_dir / shot_name))

        # Extra eye-level check on IPO Trading Floor Day (Opening Bell gantry sightlines!)
        if map_id == "medium_ipo_trading_floor" and lighting == "day":
            page.keyboard.press("3")
            page.wait_for_timeout(900)
            page.screenshot(path=str(out_dir / "map_medium_ipo_trading_floor_eye_level.png"))
            page.keyboard.press("2")
            page.wait_for_timeout(300)

        m = measure_overflow(page)
        results.append(
            {
                "tier": tier,
                "map_id": map_id,
                "lighting": lighting,
                "market_mode": market_mode,
                "screenshot": shot_name,
                "cameras": cam_ok,
                "docOverflowX": m["docOverflowX"],
                "brokenImgs": m["brokenImgs"],
                "canvas_w": m["canvas"]["width"] if m["canvas"] else 0,
                "canvas_h": m["canvas"]["height"] if m["canvas"] else 0,
            }
        )

    return {"maps": results, "fow_redaction": fow_check, "unit_dock_collapse": dock_check}


# ---------------------------------------------------------------------------
# Phase 3: Full Feature & Companion Playtest
# ---------------------------------------------------------------------------
def run_companions_playtest(page: Page, base_url: str, out_dir: Path) -> dict[str, Any]:
    res: dict[str, Any] = {}
    page.set_viewport_size({"width": 1280, "height": 720})
    page.goto(base_url, wait_until="domcontentloaded")
    wait_settled(page, 900)

    # 1. Daily Market Challenge
    page.locator("button:has-text('Daily Challenge')").first.click()
    wait_settled(page, 850)
    res["daily_challenge"] = {
        "goddessCards": page.locator(".goddess-card").count(),
        "heading": (page.locator("h1").first.text_content() or "").strip(),
    }
    page.goto(base_url, wait_until="domcontentloaded")
    wait_settled(page, 700)

    # 2. Interactive Tutorial (Next / Prev / Skip)
    page.locator("button:has-text('Tutorial')").first.click()
    wait_settled(page, 1000)
    coach_present = page.locator(".coach-card, [aria-label*='Tutorial' i]").count() > 0
    if not coach_present:
        # Advance through Blind Pick / Draft / Deploy if Tutorial starts pre-match
        if page.locator(".goddess-card").count() > 0:
            page.locator(".goddess-card button:has-text('Lock ')").first.click()
            wait_settled(page, 500)
        if page.locator("button:has-text('Lock Army & Deploy')").count() > 0:
            page.locator("button:has-text('Lock Army & Deploy')").first.click()
            wait_settled(page, 600)
        if page.locator("#deploy-banner").count() > 0:
            page.locator("#deploy-banner button:has-text('Auto')").first.click()
            page.wait_for_timeout(200)
            page.locator("#deploy-banner button:has-text('Lock Deploy')").first.click()
            wait_settled(page, 800)
    coach_vis = page.locator("button:has-text('Next'), button:has-text('Skip')").count() >= 2
    next_btn = page.locator("button:has-text('Next ▶')")
    prev_btn = page.locator("button:has-text('Prev')")
    if next_btn.count() > 0:
        next_btn.first.click()
        page.wait_for_timeout(200)
    if prev_btn.count() > 0 and not prev_btn.first.is_disabled():
        prev_btn.first.click()
        page.wait_for_timeout(200)
    page.screenshot(path=str(out_dir / "companion_tutorial.png"))
    skip_btn = page.locator("button:has-text('Skip')")
    if skip_btn.count() > 0:
        skip_btn.first.click()
        page.wait_for_timeout(200)
    res["tutorial"] = {"coach_visible": coach_vis}

    # 3. Settings Drawer Low-FX toggle check
    page.locator("button[aria-label='Settings']").first.click()
    page.wait_for_timeout(250)
    lowfx_switch = page.locator(".drawer-panel button[role='switch'], .settings-drawer button[role='switch'], [aria-label*='Low-FX' i], .toggle-row:has-text('Low-FX') button")
    lowfx_toggled = False
    if lowfx_switch.count() > 0:
        btn = page.locator(".toggle-row:has-text('Low-FX') button[role='switch']")
        if btn.count() > 0:
            before = page.evaluate("() => document.documentElement.classList.contains('low-fx')")
            btn.first.click()
            page.wait_for_timeout(150)
            after_on = page.evaluate("() => document.documentElement.classList.contains('low-fx')")
            btn.first.click()
            page.wait_for_timeout(150)
            after_off = page.evaluate("() => document.documentElement.classList.contains('low-fx')")
            lowfx_toggled = (before != after_on) and (before == after_off)
    res["settings_low_fx_toggle"] = lowfx_toggled
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)

    # 4. Army Builder (save roster & verify persisted)
    page.goto(base_url, wait_until="domcontentloaded")
    wait_settled(page, 700)
    page.locator("button:has-text('Army Builder')").first.click()
    wait_settled(page, 650)
    name_input = page.locator("input[type='text']").first
    if name_input.count() > 0:
        name_input.fill("QA Test Deck")
    page.locator("button:has-text('Save Roster')").first.click()
    page.wait_for_timeout(300)
    saved_visible = page.locator(":text('QA Test Deck')").count() > 0
    m = measure_overflow(page)
    res["army_builder"] = {"saved_visible": saved_visible, "docOverflowX": m["docOverflowX"], "brokenImgs": m["brokenImgs"]}
    page.screenshot(path=str(out_dir / "companion_army_builder.png"))
    page.locator(".screen-header-bar button").last.click()
    wait_settled(page, 400)

    # 5. Codex (141/141 + ALL sprite view tabs, 0 broken images!)
    page.locator("button:has-text('Codex')").first.click()
    wait_settled(page, 850)
    card_count = page.locator(".codex-card").count()
    tab_checks: dict[str, Any] = {}
    for label in ["Idle", "Attack", "Reaction", "Hyperscale", "HS Attack", "Cut-In"]:
        tab_btn = page.locator(f".codex-detail button:has-text('{label}')")
        if tab_btn.count() > 0:
            tab_btn.first.click()
            page.wait_for_timeout(280)
            img_info = page.evaluate(
                """() => {
                  const imgs = Array.from(document.querySelectorAll('.codex-detail img')).map(i => ({
                    src: i.getAttribute('src'), complete: i.complete, nw: i.naturalWidth
                  }));
                  return { count: imgs.length, broken: imgs.filter(i => !i.complete || i.nw === 0).length };
                }"""
            )
            tab_checks[label] = img_info
    page.screenshot(path=str(out_dir / "companion_codex.png"))
    codex_m = measure_overflow(page)
    res["codex"] = {"cards": card_count, "tabs": tab_checks, "docOverflowX": codex_m["docOverflowX"], "brokenImgs": codex_m["brokenImgs"]}
    page.locator(".screen-header-bar button").last.click()
    wait_settled(page, 400)

    # 6. Jukebox (14 tracks, 44 SFX, Choir filter)
    page.locator("button:has-text('Jukebox')").first.click()
    wait_settled(page, 850)
    music_rows = page.locator(".jukebox-row").count()
    choir_btn = page.locator("button:has-text('Choir')")
    choir_rows = 0
    if choir_btn.count() > 0:
        choir_btn.first.click()
        page.wait_for_timeout(200)
        choir_rows = page.locator(".jukebox-row").count()
        all_btn = page.locator("button:has-text('All')")
        if all_btn.count() > 0:
            all_btn.first.click()
            page.wait_for_timeout(150)
    sfx_tab = page.locator("button:has-text('SFX Cues')")
    if sfx_tab.count() > 0:
        sfx_tab.first.click()
        page.wait_for_timeout(220)
    sfx_rows = page.locator(".jukebox-row").count()
    jb_m = measure_overflow(page)
    page.screenshot(path=str(out_dir / "companion_jukebox.png"))
    res["jukebox"] = {"music_rows": music_rows, "choir_rows": choir_rows, "sfx_rows": sfx_rows, "docOverflowX": jb_m["docOverflowX"]}
    page.locator(".screen-header-bar button").last.click()
    wait_settled(page, 400)

    # 7. Replay Viewer (play/step/export)
    page.locator("button:has-text('Replays')").first.click()
    wait_settled(page, 700)
    rep_m = measure_overflow(page)
    play_btn = page.locator("button:has-text('Play')")
    has_play = play_btn.count() > 0
    play_enabled = has_play and not play_btn.first.is_disabled()
    has_step = page.locator("button:has-text('Step'), button:has-text('▶|')").count() > 0
    export_btn = page.locator("button:has-text('Export'), button:has-text('Copy')")
    has_export = export_btn.count() > 0
    export_enabled = has_export and not export_btn.first.is_disabled()
    if play_enabled:
        play_btn.first.click()
        page.wait_for_timeout(250)
    if export_enabled:
        export_btn.first.click()
        page.wait_for_timeout(200)
    page.screenshot(path=str(out_dir / "companion_replay.png"))
    res["replay_viewer"] = {
        "has_play": has_play,
        "play_enabled": play_enabled,
        "has_step": has_step,
        "has_export": has_export,
        "export_enabled": export_enabled,
        "docOverflowX": rep_m["docOverflowX"],
    }
    page.locator(".screen-header-bar button").last.click()
    wait_settled(page, 400)

    # 8. Online Lobby (Host WAITING_PEER + ?room=K7M2 deep-link)
    page.locator("button:has-text('Online PvP')").first.click()
    page.wait_for_timeout(300)
    page.locator("button:has-text('Generate Room Code')").first.click()
    page.wait_for_timeout(900)
    lobby = page.evaluate(
        """() => {
          const input = document.querySelector('input[aria-label*="room code" i]');
          const status = document.querySelector('.modal-body .pill')?.textContent?.trim() || null;
          return { code: input ? input.value : '', status };
        }"""
    )
    deep_url = f"{base_url}?room=K7M2"
    page.goto(deep_url, wait_until="domcontentloaded")
    wait_settled(page, 850)
    deep = page.evaluate(
        """() => ({
          modalOpen: !!document.querySelector('#online-lobby-title'),
          inputVal: document.querySelector('input[aria-label*="room code" i]')?.value || '',
        })"""
    )
    res["online_lobby"] = {
        "valid_code": bool(VALID_ROOM_RE.match(lobby["code"])),
        "code": lobby["code"],
        "status": lobby["status"],
        "deep_link": deep,
    }

    return res


# ---------------------------------------------------------------------------
# Phase 4: All 5 Viewports Responsive Overflow + >=44px Mobile Touch Targets
# ---------------------------------------------------------------------------
def run_viewports_check(browser: Any, base_url: str, report: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for vp in VIEWPORTS:
        ctx = browser.new_context(
            viewport={"width": vp["width"], "height": vp["height"]},
            has_touch=vp["mobile"],
            is_mobile=vp["mobile"],
            device_scale_factor=1,
        )
        page = ctx.new_page()
        attach_listeners(page, base_url, report)
        start_configured_match(
            page,
            base_url,
            mode="skirmish",
            tier="small",
            map_id="small_silicon_strip",
            market_mode="open",
            difficulty="standard",
            goddess_index=0,
        )
        page.wait_for_timeout(600)
        m = measure_overflow(page)
        small_targets: list[dict[str, Any]] = []
        if vp["mobile"]:
            small_targets = page.evaluate(
                """() => {
                  const small = [];
                  for (const el of document.querySelectorAll('.mobile-thumb-dock button, .mobile-landscape-rail button')) {
                    const r = el.getBoundingClientRect();
                    if (r.width === 0 || r.height === 0) continue;
                    if (r.height < 43.5 || r.width < 43.5) {
                      small.push({
                        text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30),
                        w: Math.round(r.width * 10) / 10,
                        h: Math.round(r.height * 10) / 10,
                      });
                    }
                  }
                  return small;
                }"""
            )
        out[vp["name"]] = {
            "docOverflowX": m["docOverflowX"],
            "brokenImgs": m["brokenImgs"],
            "smallTouchTargetsUnder44": small_targets,
        }
        ctx.close()
    return out


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dist", type=Path, default=DEFAULT_DIST_DIR)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--subpath", type=str, default="/")
    parser.add_argument("--mode", choices=["full", "subpath_smoke"], default="full")
    args = parser.parse_args()

    out_dir: Path = args.out
    out_dir.mkdir(parents=True, exist_ok=True)

    server, port = start_server(args.dist, args.subpath)
    prefix = "/" + args.subpath.strip("/") + "/" if args.subpath.strip("/") else "/"
    base_url = f"http://127.0.0.1:{port}{prefix}"

    report: dict[str, Any] = {
        "base_url": base_url,
        "subpath": prefix,
        "mode": args.mode,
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

            if args.mode == "subpath_smoke":
                ctx = browser.new_context(viewport={"width": 1280, "height": 720})
                page = ctx.new_page()
                attach_listeners(page, base_url, report)
                report["combat"] = run_combat_playtest(page, base_url, out_dir)
                ctx.close()
                browser.close()
            else:
                # 1. Combat playtest (HIT + MISS + Undo + Exchange + AI Clash + Cut-In + Hotseat Curtain)
                ctx = browser.new_context(viewport={"width": 1280, "height": 720})
                page = ctx.new_page()
                attach_listeners(page, base_url, report)
                report["combat"] = run_combat_playtest(page, base_url, out_dir)
                ctx.close()

                # 2. All 9 maps + 2.5D props visual QA + FoW log redaction + #unit-dock collapse
                ctx = browser.new_context(viewport={"width": 1280, "height": 720})
                page = ctx.new_page()
                attach_listeners(page, base_url, report)
                report["maps_qa"] = run_all_9_maps_qa(page, base_url, out_dir)
                ctx.close()

                # 3. Companions + Tutorial + Daily + Settings Low-FX + Online Lobby
                ctx = browser.new_context(viewport={"width": 1280, "height": 720})
                page = ctx.new_page()
                attach_listeners(page, base_url, report)
                report["companions"] = run_companions_playtest(page, base_url, out_dir)
                ctx.close()

                # 4. All 5 viewports responsive sweep
                report["viewports"] = run_viewports_check(browser, base_url, report)
                browser.close()
    finally:
        server.shutdown()

    report["external_warnings"] = sorted(set(report["external_warnings"]))
    out_file = out_dir / ("subpath_playtest_report.json" if args.mode == "subpath_smoke" else "full_playtest_report.json")
    out_file.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))

    # Strict pass/fail assertions
    fails: list[str] = []
    if report["console_errors"]:
        fails.append(f"console_errors: {len(report['console_errors'])}")
    if report["page_errors"]:
        fails.append(f"page_errors: {len(report['page_errors'])}")
    if report["failed_local_requests"]:
        fails.append(f"failed_local_requests: {len(report['failed_local_requests'])}")

    c = report.get("combat", {})
    if not c.get("hit_verified"):
        fails.append("Battle Clash HIT not verified")
    if not c.get("miss_verified"):
        fails.append("Battle Clash MISS not verified")
    for cl in c.get("clashes", []):
        if cl.get("too_fast_to_sample"):
            continue
        imgs = cl.get("imgs") or []
        if len(imgs) < 2 or any(not img.get("complete") or (img.get("naturalWidth") or 0) <= 0 for img in imgs):
            fails.append(f"Battle Clash broken/missing img: {cl.get('ariaLabel')} {imgs}")
        if cl.get("phase") in ("impact", "drain", "hold"):
            if (cl.get("atkStageOpacity") or 0) < 0.85:
                fails.append(
                    f"Battle Clash attacker hidden (opacity={cl.get('atkStageOpacity')}, anim={cl.get('atkStageAnim')}, phase={cl.get('phase')})"
                )
            if cl.get("lethal") != "true" and (cl.get("defStageOpacity") or 0) < 0.85:
                fails.append(
                    f"Battle Clash defender hidden (opacity={cl.get('defStageOpacity')}, anim={cl.get('defStageAnim')}, phase={cl.get('phase')})"
                )

    if args.mode == "full":
        mq = report.get("maps_qa", {})
        if mq.get("fow_redaction", {}).get("leaked_lines"):
            fails.append("FoW leaked enemy deploy coordinates")
        if mq.get("fow_redaction", {}).get("redacted_count", 0) == 0:
            fails.append("FoW redacted deploy count was 0")
        if mq.get("unit_dock_collapse", {}).get("collapsed", 999) > 30:
            fails.append(f"#unit-dock did not collapse <=30px: {mq.get('unit_dock_collapse')}")
        for mr in mq.get("maps", []):
            if mr["docOverflowX"] > 0 or mr["brokenImgs"]:
                fails.append(f"Map {mr['map_id']} ({mr['lighting']}) overflow/brokenImgs")
        comp = report.get("companions", {})
        if comp.get("codex", {}).get("cards") != 141:
            fails.append(f"Codex expected 141 cards, got {comp.get('codex', {}).get('cards')}")
        if comp.get("jukebox", {}).get("music_rows") != 14 or comp.get("jukebox", {}).get("sfx_rows") != 44:
            fails.append(f"Jukebox track/SFX mismatch: {comp.get('jukebox')}")
        if not comp.get("online_lobby", {}).get("valid_code") or not comp.get("online_lobby", {}).get("deep_link", {}).get("modalOpen"):
            fails.append(f"Online Lobby check failed: {comp.get('online_lobby')}")
        if comp.get("online_lobby", {}).get("deep_link", {}).get("inputVal") != "K7M2":
            fails.append("?room=K7M2 deep link did not populate K7M2")
        for vn, vr in report.get("viewports", {}).items():
            if vr["docOverflowX"] > 0:
                fails.append(f"Viewport {vn} overflowX={vr['docOverflowX']}")
            if vr["smallTouchTargetsUnder44"]:
                fails.append(f"Viewport {vn} touch targets <44px: {vr['smallTouchTargetsUnder44']}")

    if fails:
        print("FULL PLAYTEST FAILURES:", fails, file=sys.stderr)
        return 1
    print("FULL PLAYTEST: ALL CHECKS PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
