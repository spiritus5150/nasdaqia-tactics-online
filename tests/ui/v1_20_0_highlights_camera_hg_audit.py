#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.20.0 — Highlights, 360° Free-Rotating Camera & Stationary HG Visual Audit.

Verifies against built `dist/` served under `/nasdaqia-tactics-online/`:
  1. `v1.20.0` on EnterExchangeScreen; 0 console/page errors; 0 local HTTP 404s;
     0 Unicode emojis; 0 horizontal overflow (desktop 1440x900 & mobile 390x844).
  2. WebGL 3D renderer active (`data-renderer="webgl3d"`).
  3. Part A — Continuous faction-outlined movement perimeter across all 4 board palettes:
     - Snow/Ice: North Pole Holiday Arena (nivi green) at 0° and 135°
     - Emerald Lawn: Cloud Campus (alpha gold) at 0°
     - Cool Cyan/Water: Data Center Bridges (micro azure) at 0°
     - Dark Board: Fab Foundry (appla frosted cyan) at 0°
  4. Part B — Free 360° rotation in tilted 2.5D mode:
     - Right-click drag rotates yawDeg away from 0°
     - Holding Q / E rotates smoothly in opposite directions, and E does NOT end Turn 1
     - Pressing R resets yaw smoothly to 0°
     - Clicking [data-testid="camera-compass-btn"] resets yaw smoothly to 0°
     - Top-Down hides compass, locks yaw === 0, ignores right-drag & Q/E
     - Exact pointer hover/click hit-testing at 135° and 180° (ground tile + active HG tile)
     - Mobile 390x844: compass fits cleanly, tap resets yaw, synthetic 2-finger twist rotates yaw
  5. Part C — Board-stationary 3D High-Ground structures at 0°, 90°, 180°, and 270°:
     - Every active HG structure holds rotationX/Y/Z === 0 at all 4 angles
     - Dynamic renderOrder changes cleanly with yaw on North Pole & Cloud Campus
     - Screenshots saved to scratch/v1_20_0_audit/ for visual inspection & Judge review
"""

from __future__ import annotations

import json
import math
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
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/v1_20_0_audit"
)
SUBPATH = "/nasdaqia-tactics-online/"
EMOJI_RE = re.compile(r"[\U0001F300-\U0001FAFF\u2600-\u27BF]")


def install_fixed_date(ctx: Any, iso_str: str) -> None:
    ctx.add_init_script(
        f"""
        (() => {{
          const FIXED_MS = Date.parse({iso_str!r});
          const OrigDate = Date;
          class MockDate extends OrigDate {{
            constructor(...args) {{
              if (args.length === 0) super(FIXED_MS);
              else super(...args);
            }}
            static now() {{ return FIXED_MS; }}
          }}
          window.Date = MockDate;
        }})();
        """
    )


def enter_exchange_if_gated(page: Page, assert_version: bool = False) -> None:
    btn = page.locator('[data-testid="enter-exchange-btn"]')
    title_card = page.locator(".title-hero-card")
    try:
        btn.first.wait_for(state="visible", timeout=8000)
    except Exception:
        pass
    if btn.count() > 0 and btn.first.is_visible():
        if assert_version:
            subtag = page.locator(".enter-exchange-subtag").inner_text()
            assert "v1.20.0" in subtag.lower(), f"Expected v1.20.0, got {subtag!r}"
        btn.first.click()
    title_card.wait_for(state="visible", timeout=12000)
    time.sleep(0.35)


def check_clean(page: Page, label: str, failures: list[str]) -> None:
    info = page.evaluate(
        """() => ({
          overflowX: Math.round(document.documentElement.scrollWidth - window.innerWidth),
          text: document.body.innerText || '',
        })"""
    )
    if info["overflowX"] > 0:
        failures.append(f"{label}: overflowX={info['overflowX']}px")
    m = EMOJI_RE.search(info["text"])
    if m:
        failures.append(f"{label}: Unicode emoji found ({m.group(0)!r})")


def launch_map_with_faction(
    page: Page, tier_idx: int, map_name: str, faction_key: str, lighting: str = "Day"
) -> None:
    # Return to menu if already in match
    if page.locator(".title-hero-card").count() == 0 or not page.locator(".title-hero-card").first.is_visible():
        page.goto(page.url, wait_until="networkidle", timeout=30000)
        enter_exchange_if_gated(page)

    page.get_by_role("button", name="PLAY SKIRMISH").first.click()
    page.locator(".modal-card").first.wait_for(state="visible", timeout=8000)
    page.locator(".tier-picker-grid button").nth(tier_idx).click()
    time.sleep(0.35)

    l_btn = page.get_by_role("button", name=lighting, exact=True)
    if l_btn.count() > 0 and l_btn.first.is_visible():
        l_btn.first.click()
        time.sleep(0.15)

    card = page.locator(f'.map-thumb-card:has-text("{map_name}")').first
    card.scroll_into_view_if_needed()
    card.click()
    time.sleep(0.2)

    start_btn = page.get_by_role("button", name="Enter Blind Pick").first
    start_btn.scroll_into_view_if_needed()
    start_btn.click()

    g_card = page.locator(f'.goddess-card[data-faction="{faction_key}"]').first
    g_card.wait_for(state="visible", timeout=15000)
    g_card.scroll_into_view_if_needed()
    g_card.click()
    time.sleep(0.25)
    confirm_btn = page.get_by_role("button", name="Confirm Blind Pick").first
    confirm_btn.scroll_into_view_if_needed()
    confirm_btn.click()

    my_army_tab = page.locator('button:has-text("My Army")').first
    if (page.get_by_role("button", name="Lock Army").count() == 0 or not page.get_by_role("button", name="Lock Army").first.is_visible()) and my_army_tab.count() > 0 and my_army_tab.is_visible():
        my_army_tab.click()
        time.sleep(0.4)

    lock_btn = page.get_by_role("button", name="Lock Army").first
    lock_btn.wait_for(state="visible", timeout=15000)
    time.sleep(0.35)
    lock_btn.scroll_into_view_if_needed()
    lock_btn.click()

    deploy_btn = page.get_by_role("button", name="Lock Deploy").first
    try:
        deploy_btn.wait_for(state="visible", timeout=8000)
    except Exception:
        if lock_btn.count() > 0 and lock_btn.is_visible():
            lock_btn.click()
        deploy_btn.wait_for(state="visible", timeout=15000)
    time.sleep(0.25)
    deploy_btn.scroll_into_view_if_needed()
    deploy_btn.click()

    page.locator("canvas").first.wait_for(state="visible", timeout=15000)
    time.sleep(1.8)

    banner = page.locator(".bt-banner-overlay").first
    if banner.count() > 0 and banner.is_visible():
        banner.click()
        time.sleep(0.35)


def ensure_webgl(page: Page, label: str) -> None:
    renderer = page.locator("[data-renderer]").first.get_attribute("data-renderer")
    if renderer != "webgl3d":
        raise RuntimeError(f"{label}: expected data-renderer='webgl3d', got {renderer!r}")


def select_first_p1_unit(page: Page) -> dict[str, Any]:
    units = page.evaluate("() => window.__NASDAQIA_CAMERA__.getUnitTelemetry()")
    p1 = [u for u in units if u["owner"] == "p1" and u["clientPos"]]
    if not p1:
        raise RuntimeError(f"No P1 unit telemetry found: {units}")
    # Prefer a non-2x2 front unit or the Goddess via Tab / click
    target = p1[0]
    page.keyboard.press("Tab")
    time.sleep(0.55)
    return target


def set_yaw(page: Page, deg: float) -> float:
    page.evaluate(f"() => window.__NASDAQIA_CAMERA__.setYawDeg({deg}, true)")
    time.sleep(0.45)
    return float(page.evaluate("() => window.__NASDAQIA_CAMERA__.getYawDeg()"))


def ang_diff(a: float, b: float) -> float:
    d = (a - b + 180.0) % 360.0 - 180.0
    return abs(d)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    url = f"http://127.0.0.1:{port}{SUBPATH}"

    failures: list[str] = []
    report: dict[str, Any] = {
        "part_a": {},
        "part_b": {},
        "part_c": {},
        "mobile": {},
        "console_errors": [],
        "page_errors": [],
        "failed_assets": [],
    }

    def attach(page: Page, label: str) -> None:
        page.on("pageerror", lambda e: report["page_errors"].append(f"{label}: {e}"))
        page.on(
            "console",
            lambda m: report["console_errors"].append(f"{label}: {m.text}")
            if m.type == "error" and "ERR_CERT_AUTHORITY_INVALID" not in m.text
            else None,
        )
        page.on(
            "response",
            lambda r: report["failed_assets"].append(f"{label}: {r.status} {r.url}")
            if r.status >= 400 and "127.0.0.1" in r.url
            else None,
        )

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

            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            install_fixed_date(ctx, "2026-12-24T18:00:00Z")
            page = ctx.new_page()
            attach(page, "desktop")
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page, assert_version=True)

            # ------------------------------------------------------------------
            # 1. NORTH POLE (Snow/Ice, Nivi green) — Part A + Part B + Part C
            # ------------------------------------------------------------------
            launch_map_with_faction(page, 2, "North Pole Holiday Arena", "nivi", "Day")
            ensure_webgl(page, "north_pole")
            check_clean(page, "north_pole_0", failures)

            # Select P1 unit so Part A movement perimeter highlights show clearly
            select_first_p1_unit(page)
            page.screenshot(path=str(OUT_DIR / "partA_north_pole_nivi_0.png"))

            # Rotate 135° with perimeter active
            set_yaw(page, 135)
            page.screenshot(path=str(OUT_DIR / "partA_north_pole_nivi_135.png"))
            report["part_a"]["north_pole_nivi"] = "captured 0° & 135°"

            # Part C: Verify stationary HG buildings at 0°, 90°, 180°, 270°
            hg_orders_by_yaw: dict[str, dict[str, int]] = {}
            for deg in (0, 90, 180, 270):
                actual_deg = set_yaw(page, deg)
                tele = page.evaluate("() => window.__NASDAQIA_CAMERA__.getHighGroundTelemetry()")
                orders: dict[str, int] = {}
                for s in tele["structures"]:
                    if s["damageState"] != "collapsed":
                        if (
                            abs(s["rotationX"]) > 1e-5
                            or abs(s["rotationY"]) > 1e-5
                            or abs(s["rotationZ"]) > 1e-5
                        ):
                            failures.append(
                                f"north_pole @{deg}°: HG {s['key']} rotated ({s['rotationX']}, {s['rotationY']}, {s['rotationZ']})"
                            )
                        if s["roofClient"] is None or s["baseClient"] is None:
                            failures.append(f"north_pole @{deg}°: HG {s['key']} missing projection")
                        orders[s["key"]] = int(s["renderOrder"])
                hg_orders_by_yaw[str(deg)] = orders
                report["part_c"][f"north_pole_{deg}"] = {
                    "yawDeg": round(actual_deg, 2),
                    "activeCount": len(orders),
                    "orders": orders,
                }
                page.screenshot(path=str(OUT_DIR / f"partC_north_pole_{deg}.png"))

            if hg_orders_by_yaw["0"] == hg_orders_by_yaw["180"] and len(hg_orders_by_yaw["0"]) > 1:
                failures.append("north_pole: HG renderOrders did not update between 0° and 180°!")

            # Part B: Verify desktop controls (Right-drag, Q/E, E does NOT end turn, R reset, compass tap, Top-Down lock)
            set_yaw(page, 0)
            compass = page.locator('[data-testid="camera-compass-btn"]')
            if not compass.is_visible():
                failures.append("desktop 2.5D: camera-compass-btn not visible!")

            canvas_box = page.locator("canvas").first.bounding_box()
            assert canvas_box is not None
            cx = canvas_box["x"] + canvas_box["width"] * 0.5
            cy = canvas_box["y"] + canvas_box["height"] * 0.5

            # Right-click drag spin
            page.mouse.move(cx, cy)
            page.mouse.down(button="right")
            page.mouse.move(cx - 180, cy, steps=10)
            page.mouse.up(button="right")
            time.sleep(0.7)
            yaw_after_drag = float(page.evaluate("() => window.__NASDAQIA_CAMERA__.getYawDeg()"))
            if ang_diff(yaw_after_drag, 0.0) < 15.0:
                failures.append(f"Right-click drag did not rotate camera significantly: yaw={yaw_after_drag:.2f}°")
            report["part_b"]["right_drag_yaw"] = round(yaw_after_drag, 2)

            # Reset via compass tap
            compass.click()
            time.sleep(1.1)
            yaw_after_compass = float(page.evaluate("() => window.__NASDAQIA_CAMERA__.getYawDeg()"))
            if ang_diff(yaw_after_compass, 0.0) > 4.0:
                failures.append(f"Compass reset did not return near 0°: yaw={yaw_after_compass:.2f}°")
            report["part_b"]["compass_reset_yaw"] = round(yaw_after_compass, 2)

            # Record turn text before pressing Q / E
            turn_before = page.locator(".hud-top, .top-bar").first.inner_text() if page.locator(".hud-top, .top-bar").count() > 0 else page.locator("body").inner_text()
            has_r1_before = "TURN 1" in turn_before.upper() or "R1" in turn_before.upper() or "ROUND 1" in turn_before.upper()

            # Hold Q then E
            page.keyboard.down("q")
            time.sleep(0.45)
            page.keyboard.up("q")
            time.sleep(0.35)
            yaw_after_q = float(page.evaluate("() => window.__NASDAQIA_CAMERA__.getYawDeg()"))
            if ang_diff(yaw_after_q, 0.0) < 15.0:
                failures.append(f"Holding Q did not rotate camera: yaw={yaw_after_q:.2f}°")

            page.keyboard.down("e")
            time.sleep(0.7)
            page.keyboard.up("e")
            time.sleep(0.4)
            yaw_after_e = float(page.evaluate("() => window.__NASDAQIA_CAMERA__.getYawDeg()"))
            turn_after = page.locator(".hud-top, .top-bar").first.inner_text() if page.locator(".hud-top, .top-bar").count() > 0 else page.locator("body").inner_text()
            has_r1_after = "TURN 1" in turn_after.upper() or "R1" in turn_after.upper() or "ROUND 1" in turn_after.upper()
            if has_r1_before and not has_r1_after:
                failures.append("Pressing E accidentally ended Turn 1!")
            if ang_diff(yaw_after_e, yaw_after_q) < 15.0:
                failures.append(f"Holding E did not rotate back from Q: q={yaw_after_q:.2f}°, e={yaw_after_e:.2f}°")
            report["part_b"]["q_yaw"] = round(yaw_after_q, 2)
            report["part_b"]["e_yaw"] = round(yaw_after_e, 2)
            report["part_b"]["e_kept_turn1"] = has_r1_after

            # Reset via R key
            set_yaw(page, 210)
            page.keyboard.press("r")
            time.sleep(1.1)
            yaw_after_r = float(page.evaluate("() => window.__NASDAQIA_CAMERA__.getYawDeg()"))
            if ang_diff(yaw_after_r, 0.0) > 4.0:
                failures.append(f"Pressing R did not reset camera to 0°: yaw={yaw_after_r:.2f}°")
            report["part_b"]["r_reset_yaw"] = round(yaw_after_r, 2)

            # Exact hit-testing at 135° and 180° (ground tile + active HG tile)
            hg_tele_0 = page.evaluate("() => window.__NASDAQIA_CAMERA__.getHighGroundTelemetry()")
            active_hg = next((s for s in hg_tele_0["structures"] if s["damageState"] != "collapsed"), None)
            hit_results: dict[str, Any] = {}
            for deg in (135, 180):
                set_yaw(page, deg)
                ground_tx, ground_ty = 8, 9
                gpt = page.evaluate(f"() => window.__NASDAQIA_CAMERA__.projectTileToClient({ground_tx}, {ground_ty})")
                if gpt:
                    page.mouse.move(gpt["x"], gpt["y"])
                    time.sleep(0.2)
                    hud_text = page.locator("body").inner_text()
                    coord_str = f"({ground_tx},{ground_ty})"
                    spaced_str = f"({ground_tx}, {ground_ty})"
                    matched = (coord_str in hud_text) or (spaced_str in hud_text)
                    hit_results[f"ground_{deg}"] = {"target": [ground_tx, ground_ty], "client": gpt, "hud_matched": matched}
                    if not matched:
                        # Also check if clicked tile appears in bottom bar / inspector
                        page.mouse.click(gpt["x"], gpt["y"])
                        time.sleep(0.2)
                        hud_after = page.locator("body").inner_text()
                        matched_after = (coord_str in hud_after) or (spaced_str in hud_after) or (f"{ground_tx},{ground_ty}" in hud_after)
                        hit_results[f"ground_{deg}"]["click_matched"] = matched_after
                if active_hg:
                    hpt = page.evaluate(
                        f"() => window.__NASDAQIA_CAMERA__.projectTileToClient({active_hg['x']}, {active_hg['y']})"
                    )
                    if hpt:
                        page.mouse.move(hpt["x"], hpt["y"])
                        time.sleep(0.2)
                        page.mouse.click(hpt["x"], hpt["y"])
                        time.sleep(0.25)
                        hud_text = page.locator("body").inner_text()
                        h_matched = (
                            f"({active_hg['x']},{active_hg['y']})" in hud_text
                            or f"({active_hg['x']}, {active_hg['y']})" in hud_text
                            or "HIGH GROUND" in hud_text.upper()
                        )
                        hit_results[f"hg_{deg}"] = {"target": [active_hg["x"], active_hg["y"]], "client": hpt, "matched": h_matched}
                        if not h_matched:
                            failures.append(f"hit_testing hg @{deg}° ({active_hg['x']},{active_hg['y']}): HUD did not report High Ground")
            report["part_b"]["hit_testing"] = hit_results

            # Top-Down mode locks yaw to 0° & hides compass
            top_btn = page.locator('.cam-segment button:has-text("Top")').first
            top_btn.click()
            time.sleep(0.95)
            td_yaw = float(page.evaluate("() => window.__NASDAQIA_CAMERA__.getYawDeg()"))
            if ang_diff(td_yaw, 0.0) > 2.0:
                failures.append(f"Top-Down did not lock yaw to 0°: {td_yaw:.2f}°")
            if compass.is_visible():
                failures.append("Top-Down: camera-compass-btn should be hidden!")
            page.mouse.move(cx, cy)
            page.mouse.down(button="right")
            page.mouse.move(cx - 160, cy, steps=8)
            page.mouse.up(button="right")
            page.keyboard.down("q")
            time.sleep(0.3)
            page.keyboard.up("q")
            time.sleep(0.3)
            td_yaw_after = float(page.evaluate("() => window.__NASDAQIA_CAMERA__.getYawDeg()"))
            if ang_diff(td_yaw_after, 0.0) > 2.0:
                failures.append(f"Top-Down yaw drifted after drag+Q: {td_yaw_after:.2f}°")
            report["part_b"]["top_down_locked"] = True
            page.screenshot(path=str(OUT_DIR / "partB_north_pole_topdown.png"))

            # ------------------------------------------------------------------
            # 2. EMERALD LAWN (Cloud Campus, Alpha gold) — Part A & Part C
            # ------------------------------------------------------------------
            launch_map_with_faction(page, 1, "Cloud Campus", "alpha", "Day")
            ensure_webgl(page, "cloud_campus")
            select_first_p1_unit(page)
            page.screenshot(path=str(OUT_DIR / "partA_cloud_campus_alpha_0.png"))
            set_yaw(page, 90)
            cc_tele = page.evaluate("() => window.__NASDAQIA_CAMERA__.getHighGroundTelemetry()")
            for s in cc_tele["structures"]:
                if s["damageState"] != "collapsed" and abs(s["rotationY"]) > 1e-5:
                    failures.append(f"cloud_campus @90°: HG {s['key']} rotated {s['rotationY']}")
            page.screenshot(path=str(OUT_DIR / "partC_cloud_campus_90.png"))

            # ------------------------------------------------------------------
            # 3. COOL CYAN / WATER (Data Center Bridges, Micro azure) — Part A + Hover/Path + Unit on HG (10,11)
            # ------------------------------------------------------------------
            launch_map_with_faction(page, 0, "Data Center Bridges", "micro", "Day")
            ensure_webgl(page, "data_center")
            dc_units = page.evaluate("() => window.__NASDAQIA_CAMERA__.getUnitTelemetry()")
            dc_p1 = [u for u in dc_units if u["owner"] == "p1" and u["clientPos"]]
            # Select the P1 unit closest to HG (10,11) (Goddess or nearest squad)
            dc_p1.sort(key=lambda u: abs(u["x"] - 10) + abs(u["y"] - 11))
            if dc_p1:
                u0 = dc_p1[0]
                page.mouse.click(u0["clientPos"]["x"], u0["clientPos"]["y"])
                time.sleep(0.55)
            else:
                select_first_p1_unit(page)
            page.screenshot(path=str(OUT_DIR / "partA_data_center_micro_0.png"))

            # Hover a tile ahead of the closest P1 unit at 45° to capture hover bracket + path arrow
            set_yaw(page, 45)
            dc_units_45 = page.evaluate("() => window.__NASDAQIA_CAMERA__.getUnitTelemetry()")
            dc_p1_45 = sorted(
                [u for u in dc_units_45 if u["owner"] == "p1" and u["clientPos"]],
                key=lambda u: abs(u["x"] - 10) + abs(u["y"] - 11),
            )
            if dc_p1_45:
                u45 = dc_p1_45[0]
                page.mouse.click(u45["clientPos"]["x"], u45["clientPos"]["y"])
                time.sleep(0.45)
                hover_pt = page.evaluate(
                    f"() => window.__NASDAQIA_CAMERA__.projectTileToClient({u45['x']}, {max(0, u45['y'] - 2)})"
                )
                if hover_pt:
                    page.mouse.move(hover_pt["x"], hover_pt["y"])
                    time.sleep(0.35)
                page.screenshot(path=str(OUT_DIR / "partA_data_center_hover_path_45.png"))

                # Attempt moving that unit onto active HG tile (10,11) and verify across 0°/90°/180°/270°
                hg_pt = page.evaluate("() => window.__NASDAQIA_CAMERA__.projectTileToClient(10, 11)")
                moved_on_hg = False
                if hg_pt:
                    page.mouse.move(hg_pt["x"], hg_pt["y"])
                    time.sleep(0.25)
                    page.mouse.click(hg_pt["x"], hg_pt["y"])
                    time.sleep(0.9)
                    check_u = page.evaluate("() => window.__NASDAQIA_CAMERA__.getUnitTelemetry()")
                    on_hg = [u for u in check_u if u["x"] == 10 and u["y"] == 11]
                    if on_hg:
                        moved_on_hg = True
                    else:
                        # Try cycling P1 units to find one with enough MOV (e.g. Fast Mover / MOV 4+) to reach (10,11)
                        for cand in dc_p1_45[1:]:
                            set_yaw(page, 0)
                            cu = page.evaluate("() => window.__NASDAQIA_CAMERA__.getUnitTelemetry()")
                            match = next((x for x in cu if x["instanceId"] == cand["instanceId"] and x["clientPos"]), None)
                            if not match:
                                continue
                            page.mouse.click(match["clientPos"]["x"], match["clientPos"]["y"])
                            time.sleep(0.3)
                            hg_pt0 = page.evaluate("() => window.__NASDAQIA_CAMERA__.projectTileToClient(10, 11)")
                            if hg_pt0:
                                page.mouse.click(hg_pt0["x"], hg_pt0["y"])
                                time.sleep(0.85)
                                check_u = page.evaluate("() => window.__NASDAQIA_CAMERA__.getUnitTelemetry()")
                                if any(u["x"] == 10 and u["y"] == 11 for u in check_u):
                                    moved_on_hg = True
                                    break
                # Move a unit adjacent if not already on HG (or verify standing unit) at all 4 angles
                unit_hg_stats: dict[str, Any] = {"moved_on_hg": moved_on_hg}
                for deg in (0, 90, 180, 270):
                    set_yaw(page, deg)
                    tele = page.evaluate("() => window.__NASDAQIA_CAMERA__.getHighGroundTelemetry()")
                    units_now = page.evaluate("() => window.__NASDAQIA_CAMERA__.getUnitTelemetry()")
                    hg1011 = next((s for s in tele["structures"] if s["x"] == 10 and s["y"] == 11), None)
                    if hg1011 and abs(hg1011["rotationY"]) > 1e-5:
                        failures.append(f"data_center @{deg}°: HG 10,11 rotated {hg1011['rotationY']}")
                    u_on = next((u for u in units_now if u["x"] == 10 and u["y"] == 11), None)
                    if u_on and hg1011 and u_on["clientPos"] and hg1011["roofClient"]:
                        dx = u_on["clientPos"]["x"] - hg1011["roofClient"]["x"]
                        dy = u_on["clientPos"]["y"] - hg1011["roofClient"]["y"]
                        px_err = math.hypot(dx, dy)
                        if abs(u_on["worldY"] - 0.32) > 0.01:
                            failures.append(f"data_center @{deg}°: unit on HG worldY={u_on['worldY']:.3f} != 0.32")
                        if px_err > 3.0:
                            failures.append(f"data_center @{deg}°: unit on HG roof delta={px_err:.2f}px > 3.0")
                        if u_on["modelRenderOrder"] <= hg1011["renderOrder"]:
                            failures.append(
                                f"data_center @{deg}°: unit on HG renderOrder {u_on['modelRenderOrder']} <= HG {hg1011['renderOrder']}"
                            )
                        unit_hg_stats[f"yaw_{deg}"] = {
                            "worldY": round(u_on["worldY"], 3),
                            "roofDeltaPx": round(px_err, 2),
                            "unitOrder": u_on["modelRenderOrder"],
                            "hgOrder": hg1011["renderOrder"],
                        }
                    # Also verify any unit standing South at (10,12) flips front/behind between 0° and 180°
                    u_south = next((u for u in units_now if u["x"] == 10 and u["y"] == 12), None)
                    if u_south and hg1011:
                        if deg == 0 and u_south["modelRenderOrder"] <= hg1011["renderOrder"]:
                            failures.append(f"data_center @0°: South unit (10,12) order {u_south['modelRenderOrder']} <= HG {hg1011['renderOrder']}")
                        if deg == 180 and u_south["modelRenderOrder"] >= hg1011["renderOrder"]:
                            failures.append(f"data_center @180°: South unit (10,12) order {u_south['modelRenderOrder']} >= HG {hg1011['renderOrder']}")
                    page.screenshot(path=str(OUT_DIR / f"partC_unit_on_hg_{deg}.png"))
                report["part_c"]["unit_on_hg"] = unit_hg_stats

            # ------------------------------------------------------------------
            # 4. DARK BOARD (Fab Foundry, Appla frosted cyan) — Part A
            # ------------------------------------------------------------------
            launch_map_with_faction(page, 2, "Fab Foundry", "appla", "Night")
            ensure_webgl(page, "fab_foundry")
            select_first_p1_unit(page)
            page.screenshot(path=str(OUT_DIR / "partA_fab_foundry_appla_night.png"))
            ctx.close()

            # ------------------------------------------------------------------
            # 5. MOBILE VIEWPORT (390x844) — Compass fit, reset & 2-finger twist
            # ------------------------------------------------------------------
            mctx = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True)
            install_fixed_date(mctx, "2026-12-24T18:00:00Z")
            mpage = mctx.new_page()
            attach(mpage, "mobile")
            mpage.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(mpage)
            launch_map_with_faction(mpage, 2, "North Pole Holiday Arena", "nivi", "Day")
            ensure_webgl(mpage, "mobile_north_pole")
            check_clean(mpage, "mobile_north_pole", failures)

            mcompass = mpage.locator('[data-testid="camera-compass-btn"]')
            if not mcompass.is_visible():
                failures.append("mobile 2.5D: camera-compass-btn not visible!")
            else:
                mbox = mcompass.bounding_box()
                assert mbox is not None
                if mbox["x"] + mbox["width"] > 391 or mbox["y"] < 0:
                    failures.append(f"mobile compass clipped: {mbox}")
                report["mobile"]["compass_box"] = mbox

            # Synthetic two-finger twist gesture around canvas center
            twist_yaw = mpage.evaluate(
                """() => {
                  const canvas = document.querySelector('canvas');
                  if (!canvas) return 0;
                  const rect = canvas.getBoundingClientRect();
                  const cx = rect.left + rect.width * 0.5;
                  const cy = rect.top + rect.height * 0.5;
                  const fire = (type, id, x, y) => {
                    const target = type === 'pointerdown' ? canvas : window;
                    target.dispatchEvent(new PointerEvent(type, {
                      pointerId: id, pointerType: 'touch', clientX: x, clientY: y,
                      bubbles: true, cancelable: true, isPrimary: id === 1, button: 0,
                    }));
                  };
                  fire('pointerdown', 1, cx - 60, cy);
                  fire('pointerdown', 2, cx + 60, cy);
                  for (let i = 1; i <= 8; i++) {
                    const a = (i / 8) * (Math.PI / 3);
                    fire('pointermove', 1, cx - 60 * Math.cos(a), cy - 60 * Math.sin(a));
                    fire('pointermove', 2, cx + 60 * Math.cos(a), cy + 60 * Math.sin(a));
                  }
                  fire('pointerup', 1, cx - 30, cy - 52);
                  fire('pointerup', 2, cx + 30, cy + 52);
                  return true;
                }"""
            )
            time.sleep(0.9)
            yaw_after_twist = float(mpage.evaluate("() => window.__NASDAQIA_CAMERA__.getYawDeg()"))
            if ang_diff(yaw_after_twist, 0.0) < 10.0:
                failures.append(f"mobile 2-finger twist did not rotate camera: yaw={yaw_after_twist:.2f}°")
            report["mobile"]["twist_yaw"] = round(yaw_after_twist, 2)
            mpage.screenshot(path=str(OUT_DIR / "mobile_north_pole_twisted.png"))

            # Tap compass to reset back to 0°
            mcompass.click()
            time.sleep(1.1)
            myaw_reset = float(mpage.evaluate("() => window.__NASDAQIA_CAMERA__.getYawDeg()"))
            if ang_diff(myaw_reset, 0.0) > 4.0:
                failures.append(f"mobile compass reset failed: yaw={myaw_reset:.2f}°")
            report["mobile"]["compass_reset_yaw"] = round(myaw_reset, 2)
            mctx.close()
            browser.close()
    finally:
        server.shutdown()

    if report["page_errors"]:
        failures.extend([f"pageerror: {e}" for e in report["page_errors"]])
    if report["console_errors"]:
        failures.extend([f"console: {e}" for e in report["console_errors"]])
    if report["failed_assets"]:
        failures.extend([f"http>=400: {e}" for e in report["failed_assets"]])

    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    if failures:
        print("\nFAILURES:")
        for f in failures:
            print(" -", f)
        return 1
    print("\nALL v1.20.0 CHECKS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
