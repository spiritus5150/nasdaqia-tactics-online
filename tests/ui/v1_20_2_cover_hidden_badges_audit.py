#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.20.2 — Diegetic Cover & Hidden Status Badges Visual & Functional Audit.

Verifies against built `dist/` served under `/nasdaqia-tactics-online/`:
  1. `v1.20.2` on EnterExchangeScreen; WebGL active; 0 console/page errors; 0 local HTTP >=400s;
     0 Unicode emojis; 0 horizontal overflow; both badge .webp icons loaded (HTTP 200, 128x128).
  2. Scenario A — Forecast of War (`fow`) on Cloud Campus (Day):
     - Move/select a P1 unit on a `grove` or `rubble` tile far from enemies.
     - Assert `coverStatus === 'hidden'`, `coverBadgeVisible === true`,
       DOM `[data-testid="unit-cover-status-badge"][data-cover-status="hidden"]` shows "Hidden (Cover)"
       and `hidden_cover_badge.webp` (`naturalWidth === 128`).
     - Verify `coverBadgeClient` centered directly above `hpBadgeClient` at yaw 0°, 90°, 180°, 270°,
       and Top-Down (`1:Top`).
  3. Scenario B — Forecast of War Adjacent Enemy Reveal (`hidden` -> `cover` live swap):
     - In Local Hotseat (`medium_ipo_trading_floor`, inheriting `fow`), move a P1 unit onto a cover tile
       outside all Exchange Point reveal zones, verify P1 sees `hidden`.
     - End turn -> P2 confirms privacy curtain -> verify hidden P1 unit is absent from P2's telemetry
       while all P2 units are >= 2 tiles away.
     - Advance a P2 unit along the road lane until Manhattan distance === 1 from the hidden P1 unit.
     - Verify the P1 unit immediately reveals in P2's telemetry with `coverStatus === 'cover'` and
       `coverBadgeVisible === true`, and clicking it shows "In Cover" with `cover_shield_badge.webp`.
  4. Scenario C — Open Market (`open`) on Cloud Campus (Day):
     - Move/select a P1 unit on a `grove` or `rubble` tile (enemies far away).
     - Assert `coverStatus === 'cover'`, `coverBadgeVisible === true`,
       DOM `[data-testid="unit-cover-status-badge"][data-cover-status="cover"]` shows "In Cover"
       and `cover_shield_badge.webp` (`naturalWidth === 128`).
     - Verify badge alignment and capture screenshots at 0°, 180°, and Top-Down.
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
    set_yaw,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/v1_20_2_audit"
)


def enter_exchange_v1202(page: Page, assert_version: bool = False) -> None:
    btn = page.locator('[data-testid="enter-exchange-btn"]')
    title_card = page.locator(".title-hero-card")
    try:
        btn.first.wait_for(state="visible", timeout=8000)
    except Exception:
        pass
    if btn.count() > 0 and btn.first.is_visible():
        if assert_version:
            subtag = page.locator(".enter-exchange-subtag").inner_text()
            assert "v1.20.2" in subtag.lower(), f"Expected v1.20.2, got {subtag!r}"
        btn.first.click()
    title_card.wait_for(state="visible", timeout=12000)
    time.sleep(0.35)


def load_ascii_grid(map_filename: str) -> list[str]:
    data = json.loads((REPO_ROOT / "public" / "data" / "maps" / map_filename).read_text())
    return data["ascii_grid"]


def find_cover_tiles(grid: list[str]) -> list[tuple[int, int, str]]:
    out = []
    for y, row in enumerate(grid):
        for x, ch in enumerate(row):
            if ch in ("G", "R"):
                out.append((x, y, ch))
    return out


def launch_skirmish_mode(
    page: Page, tier_idx: int, map_name: str, faction_key: str, market_label: str, lighting: str = "Day"
) -> None:
    if page.locator(".title-hero-card").count() == 0 or not page.locator(".title-hero-card").first.is_visible():
        page.goto(page.url, wait_until="networkidle", timeout=30000)
        enter_exchange_v1202(page)

    page.get_by_role("button", name="PLAY SKIRMISH").first.click()
    page.locator(".modal-card").first.wait_for(state="visible", timeout=8000)
    page.locator(".tier-picker-grid button").nth(tier_idx).click()
    time.sleep(0.3)

    m_btn = page.get_by_role("button", name=market_label, exact=True)
    m_btn.scroll_into_view_if_needed()
    m_btn.click()
    time.sleep(0.15)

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
    time.sleep(0.2)
    page.get_by_role("button", name="Confirm Blind Pick").first.click()

    my_army_tab = page.locator('button:has-text("My Army")').first
    if (
        page.get_by_role("button", name="Lock Army").count() == 0
        or not page.get_by_role("button", name="Lock Army").first.is_visible()
    ) and my_army_tab.count() > 0 and my_army_tab.is_visible():
        my_army_tab.click()
        time.sleep(0.35)

    lock_btn = page.get_by_role("button", name="Lock Army").first
    lock_btn.wait_for(state="visible", timeout=15000)
    time.sleep(0.3)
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


def launch_hotseat_fow(page: Page) -> None:
    if page.locator(".title-hero-card").count() == 0 or not page.locator(".title-hero-card").first.is_visible():
        page.goto(page.url, wait_until="networkidle", timeout=30000)
        enter_exchange_v1202(page)

    # Set marketMode to Forecast of War in MatchSetupModal (persisted in store for Local Hotseat)
    page.get_by_role("button", name="PLAY SKIRMISH").first.click()
    page.locator(".modal-card").first.wait_for(state="visible", timeout=8000)
    fow_btn = page.get_by_role("button", name="Forecast of War", exact=True)
    fow_btn.scroll_into_view_if_needed()
    fow_btn.click()
    time.sleep(0.15)
    # Also select Day for crisp visibility
    day_btn = page.get_by_role("button", name="Day", exact=True)
    if day_btn.count() > 0 and day_btn.first.is_visible():
        day_btn.first.click()
        time.sleep(0.1)
    page.locator(".drawer-close-btn").first.click()
    time.sleep(0.25)

    # Click Local Hotseat card
    page.locator('.mode-card:has-text("Local Hotseat")').first.click()

    # P1 Blind Pick -> P2 Blind Pick -> Army -> Deploy (auto-dismiss privacy curtain if shown)
    for step in range(24):
        time.sleep(0.45)
        if page.locator("canvas").count() > 0 and page.locator("canvas").first.is_visible():
            # Check if still in deploy or curtain
            curtain_btn = page.locator('.privacy-curtain button:has-text("Reveal")')
            if curtain_btn.count() > 0 and curtain_btn.first.is_visible():
                curtain_btn.first.click()
                time.sleep(0.4)
                continue
            deploy_btn = page.get_by_role("button", name="Lock Deploy")
            if deploy_btn.count() > 0 and deploy_btn.first.is_visible():
                deploy_btn.first.click()
                time.sleep(0.5)
                continue
            end_turn_btn = page.get_by_role("button", name="END TURN")
            if end_turn_btn.count() > 0 and end_turn_btn.first.is_visible():
                break
        curtain_btn = page.locator('.privacy-curtain button:has-text("Reveal")')
        if curtain_btn.count() > 0 and curtain_btn.first.is_visible():
            curtain_btn.first.click()
            continue
        g_card = page.locator('.goddess-card[data-faction="micro"]')
        if g_card.count() == 0 or not g_card.first.is_visible():
            g_card = page.locator('.goddess-card[data-faction="metty"]')
        if g_card.count() > 0 and g_card.first.is_visible():
            title_txt = page.locator('h2, .modal-header, .draft-header').first.inner_text() if page.locator('h2, .modal-header, .draft-header').count() > 0 else ""
            fac = "metty" if "P2" in title_txt else "micro"
            pick = page.locator(f'.goddess-card[data-faction="{fac}"]').first
            if pick.count() > 0 and pick.is_visible():
                pick.click()
            else:
                g_card.first.click()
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


def click_tile(page: Page, tx: int, ty: int, wait_s: float = 0.28) -> bool:
    pt = page.evaluate("([x, y]) => window.__NASDAQIA_CAMERA__.projectTileToClient(x, y)", [tx, ty])
    if not pt:
        return False
    page.mouse.click(pt["x"], pt["y"])
    time.sleep(wait_s)
    return True


def click_unit_screen(page: Page, unit: dict[str, Any], wait_s: float = 0.35) -> None:
    pt = unit.get("clientPos") or page.evaluate(
        "([x, y]) => window.__NASDAQIA_CAMERA__.projectTileToClient(x, y)",
        [unit["x"], unit["y"]],
    )
    page.mouse.click(pt["x"], pt["y"])
    time.sleep(wait_s)


def get_units(page: Page) -> list[dict[str, Any]]:
    return page.evaluate("() => window.__NASDAQIA_CAMERA__.getUnitTelemetry()")


def move_any_unit_to_cover(
    page: Page, owner: str, grid: list[str], preferred_tiles: list[tuple[int, int]] | None = None
) -> dict[str, Any] | None:
    """Click a friendly unit and attempt to move it onto a nearby G/R cover tile (or return one already on cover)."""
    units = [u for u in get_units(page) if u["owner"] == owner]
    # First check if a unit already sits on a cover tile
    for u in units:
        if grid[u["y"]][u["x"]] in ("G", "R"):
            return u

    cover_coords = preferred_tiles if preferred_tiles is not None else [(x, y) for x, y, _ in find_cover_tiles(grid)]
    candidates: list[tuple[int, dict[str, Any], int, int]] = []
    occupied = {(u["x"], u["y"]) for u in get_units(page)}
    for u in units:
        for cx, cy in cover_coords:
            if (cx, cy) in occupied:
                continue
            d = abs(u["x"] - cx) + abs(u["y"] - cy)
            if 1 <= d <= 4:
                candidates.append((d, u, cx, cy))
    candidates.sort(key=lambda item: item[0])

    for d, u, cx, cy in candidates[:12]:
        # Click the unit to select it, then click the target cover tile
        click_unit_screen(page, u, wait_s=0.3)
        click_tile(page, cx, cy, wait_s=0.45)
        now = get_units(page)
        moved = next((nu for nu in now if nu["instanceId"] == u["instanceId"]), None)
        if moved and (moved["x"], moved["y"]) == (cx, cy):
            return moved
    return None


def assert_badge_dom(page: Page, expected_status: str, expected_text: str, expected_icon: str, label: str, failures: list[str]) -> None:
    chip = page.locator('[data-testid="unit-cover-status-badge"]')
    if chip.count() == 0 or not chip.first.is_visible():
        failures.append(f"{label}: unit-cover-status-badge not visible")
        return
    status_attr = chip.first.get_attribute("data-cover-status")
    text = chip.first.inner_text().strip()
    if status_attr != expected_status:
        failures.append(f"{label}: expected data-cover-status={expected_status!r}, got {status_attr!r}")
    if expected_text not in text:
        failures.append(f"{label}: expected text {expected_text!r} in {text!r}")
    img_info = chip.first.locator("img").evaluate(
        "el => ({ src: el.currentSrc || el.src || '', complete: el.complete, naturalWidth: el.naturalWidth, naturalHeight: el.naturalHeight })"
    )
    if expected_icon not in img_info["src"] or not img_info["complete"] or img_info["naturalWidth"] != 128:
        failures.append(f"{label}: bad icon img {img_info}")


def assert_badge_alignment(page: Page, unit_id: str, expected_status: str, label: str, failures: list[str]) -> None:
    units = get_units(page)
    u = next((item for item in units if item["instanceId"] == unit_id), None)
    if not u:
        failures.append(f"{label}: unit {unit_id} missing from telemetry")
        return
    if u.get("coverStatus") != expected_status or not u.get("coverBadgeVisible"):
        failures.append(f"{label}: telemetry mismatch coverStatus={u.get('coverStatus')} visible={u.get('coverBadgeVisible')}")
        return
    hp_pt = u.get("hpBadgeClient")
    cv_pt = u.get("coverBadgeClient")
    if not hp_pt or not cv_pt:
        failures.append(f"{label}: missing projected badge points hp={hp_pt} cover={cv_pt}")
        return
    dx = abs(cv_pt["x"] - hp_pt["x"])
    dy = cv_pt["y"] - hp_pt["y"]  # must be negative (strictly above HP bar on screen)
    if dx > 5.0:
        failures.append(f"{label}: cover badge horizontal drift dx={dx:.2f}px (hp={hp_pt}, cover={cv_pt})")
    if dy >= -4.0:
        failures.append(f"{label}: cover badge not above HP bar dy={dy:.2f}px (hp={hp_pt}, cover={cv_pt})")


def end_turn_and_reveal(page: Page) -> None:
    btn = page.get_by_role("button", name="END TURN").first
    btn.click()
    time.sleep(0.45)
    curtain_btn = page.locator('.privacy-curtain button:has-text("Reveal")')
    if curtain_btn.count() > 0 and curtain_btn.first.is_visible():
        curtain_btn.first.click()
        time.sleep(0.6)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    url = f"http://127.0.0.1:{port}{SUBPATH}"

    failures: list[str] = []
    report: dict[str, Any] = {
        "scenarios": {},
        "badge_http_statuses": {},
        "console_errors": [],
        "page_errors": [],
        "failed_assets": [],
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
            install_fixed_date(ctx, "2026-12-20T18:00:00Z")
            page = ctx.new_page()
            page.on("pageerror", lambda e: report["page_errors"].append(str(e)))
            page.on(
                "console",
                lambda m: report["console_errors"].append(m.text)
                if m.type == "error" and "ERR_CERT_AUTHORITY_INVALID" not in m.text
                else None,
            )

            def on_resp(r: Any) -> None:
                if "127.0.0.1" in r.url:
                    if r.status >= 400:
                        report["failed_assets"].append(f"{r.status} {r.url}")
                    if "hidden_cover_badge.webp" in r.url or "cover_shield_badge.webp" in r.url:
                        report["badge_http_statuses"][Path(r.url).name] = r.status

            page.on("response", on_resp)

            # 1. Load & verify v1.20.2
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_v1202(page, assert_version=True)

            if "--only-c" not in sys.argv:
                # 2. Scenario A — Forecast of War on Cloud Campus (grove/rubble hidden eye badge)
                # Use 'micro' (not 'alpha', whose exec Demmy has Zero Privacy auto-revealing his entire flank).
                cc_grid = load_ascii_grid("medium_cloud_campus.json")
                launch_skirmish_mode(page, 1, "Cloud Campus", "micro", "Forecast of War", "Day")
                ensure_webgl(page, "CloudCampus_FoW")
                set_yaw(page, 0)
                moved_fow = move_any_unit_to_cover(page, "p1", cc_grid)
                assert moved_fow is not None, "Failed to place P1 unit into cover on Cloud Campus (FoW)"
                click_unit_screen(page, moved_fow, wait_s=0.45)
                check_clean(page, "CloudCampus_FoW", failures)
                assert_badge_dom(page, "hidden", "Hidden (Cover)", "hidden_cover_badge.webp", "CloudCampus_FoW", failures)

                fow_angles: dict[str, Any] = {"unit": moved_fow["instanceId"], "pos": [moved_fow["x"], moved_fow["y"]], "tile": cc_grid[moved_fow["y"]][moved_fow["x"]]}
                for deg in [0, 90, 180, 270]:
                    set_yaw(page, deg)
                    time.sleep(0.25)
                    assert_badge_alignment(page, moved_fow["instanceId"], "hidden", f"CloudCampus_FoW_{deg}", failures)
                    page.screenshot(path=str(OUT_DIR / f"fow_cloud_campus_hidden_{deg}.png"))
                    u_now = next(u for u in get_units(page) if u["instanceId"] == moved_fow["instanceId"])
                    fow_angles[f"yaw_{deg}"] = {"hp": u_now.get("hpBadgeClient"), "cover": u_now.get("coverBadgeClient")}

                # Top-Down check
                set_yaw(page, 0)
                td_btn = page.get_by_role("button", name="1:Top").first
                if td_btn.count() > 0 and td_btn.is_visible():
                    td_btn.click()
                else:
                    page.keyboard.press("1")
                time.sleep(0.85)
                assert_badge_alignment(page, moved_fow["instanceId"], "hidden", "CloudCampus_FoW_topdown", failures)
                page.screenshot(path=str(OUT_DIR / "fow_cloud_campus_hidden_topdown.png"))
                report["scenarios"]["A_fow_cloud_campus"] = fow_angles
                print(f"Scenario A done: unit {moved_fow['defId']} at ({moved_fow['x']},{moved_fow['y']}) tile={fow_angles['tile']}", flush=True)

                # 3. Scenario B — Open Market on Cloud Campus (immediate shield badge)
                launch_skirmish_mode(page, 1, "Cloud Campus", "micro", "Open Market", "Day")
                ensure_webgl(page, "CloudCampus_Open")
                set_yaw(page, 0)
                moved_open = move_any_unit_to_cover(page, "p1", cc_grid)
                assert moved_open is not None, "Failed to place P1 unit into cover on Cloud Campus (Open)"
                click_unit_screen(page, moved_open, wait_s=0.45)
                check_clean(page, "CloudCampus_Open", failures)
                assert_badge_dom(page, "cover", "In Cover", "cover_shield_badge.webp", "CloudCampus_Open", failures)

                open_angles: dict[str, Any] = {"unit": moved_open["instanceId"], "pos": [moved_open["x"], moved_open["y"]], "tile": cc_grid[moved_open["y"]][moved_open["x"]]}
                for deg in [0, 180]:
                    set_yaw(page, deg)
                    time.sleep(0.25)
                    assert_badge_alignment(page, moved_open["instanceId"], "cover", f"CloudCampus_Open_{deg}", failures)
                    page.screenshot(path=str(OUT_DIR / f"open_cloud_campus_cover_{deg}.png"))
                    u_now = next(u for u in get_units(page) if u["instanceId"] == moved_open["instanceId"])
                    open_angles[f"yaw_{deg}"] = {"hp": u_now.get("hpBadgeClient"), "cover": u_now.get("coverBadgeClient")}

                set_yaw(page, 0)
                td_btn = page.get_by_role("button", name="1:Top").first
                if td_btn.count() > 0 and td_btn.is_visible():
                    td_btn.click()
                else:
                    page.keyboard.press("1")
                time.sleep(0.85)
                assert_badge_alignment(page, moved_open["instanceId"], "cover", "CloudCampus_Open_topdown", failures)
                page.screenshot(path=str(OUT_DIR / "open_cloud_campus_cover_topdown.png"))
                report["scenarios"]["B_open_cloud_campus"] = open_angles
                print(f"Scenario B done: unit {moved_open['defId']} at ({moved_open['x']},{moved_open['y']}) tile={open_angles['tile']}", flush=True)

            # 4. Scenario C — Forecast of War Live Adjacent Enemy Reveal (hidden -> cover) in Local Hotseat
            # On medium_ipo_trading_floor, road col=1 runs vertically from y=3..16, well outside XP_CENTER (7..10).
            # Target cover tile (3, 12) 'R' is outside XP_CENTER and avoids outer EPs.
            ipo_grid = load_ascii_grid("medium_ipo_trading_floor.json")
            launch_hotseat_fow(page)
            ensure_webgl(page, "Hotseat_IPO_FoW")
            set_yaw(page, 0)
            target_x, target_y = 3, 12  # 'R' rubble tile

            def bfs_next_steps(start_x: int, start_y: int, dest_x: int, dest_y: int, occupied_now: set[tuple[int, int]]) -> list[tuple[int, int]]:
                from collections import deque
                h, w = len(ipo_grid), len(ipo_grid[0])
                dist_map: dict[tuple[int, int], int] = {(dest_x, dest_y): 0}
                q = deque([(dest_x, dest_y)])
                while q:
                    cx, cy = q.popleft()
                    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        nx, ny = cx + dx, cy + dy
                        if 0 <= nx < w and 0 <= ny < h and (nx, ny) not in dist_map:
                            ch = ipo_grid[ny][nx]
                            if ch in ("#", "~", "$", "!"):
                                continue
                            dist_map[(nx, ny)] = dist_map[(cx, cy)] + 1
                            q.append((nx, ny))
                cur_d = dist_map.get((start_x, start_y), 999)
                candidates = []
                for (nx, ny), d_to_goal in dist_map.items():
                    if (nx, ny) == (start_x, start_y) or (nx, ny) in occupied_now:
                        continue
                    step_manhattan = abs(nx - start_x) + abs(ny - start_y)
                    if 1 <= step_manhattan <= 4 and d_to_goal < cur_d:
                        candidates.append((d_to_goal, -step_manhattan, nx, ny))
                candidates.sort()
                return [(nx, ny) for _, _, nx, ny in candidates[:12]]

            def advance_unit_toward(unit_id: str, dest_x: int, dest_y: int) -> tuple[int, int] | None:
                units_now = get_units(page)
                u = next((item for item in units_now if item["instanceId"] == unit_id), None)
                if not u:
                    return None
                occupied_now = {(item["x"], item["y"]) for item in units_now}
                for nx, ny in bfs_next_steps(u["x"], u["y"], dest_x, dest_y, occupied_now):
                    click_unit_screen(page, u, wait_s=0.22)
                    click_tile(page, nx, ny, wait_s=0.35)
                    after = get_units(page)
                    au = next((item for item in after if item["instanceId"] == unit_id), None)
                    if au and (au["x"], au["y"]) != (u["x"], u["y"]):
                        print(f"    moved {unit_id}: ({u['x']},{u['y']}) -> ({au['x']},{au['y']})", flush=True)
                        return (au["x"], au["y"])
                print(f"    stuck {unit_id} at ({u['x']},{u['y']}) toward ({dest_x},{dest_y})", flush=True)
                return (u["x"], u["y"])

            # Pick leftmost non-Signature 1x1 P1 unit to march to (3,12)
            p1_units = [u for u in get_units(page) if u["owner"] == "p1" and "-SIG-" not in u["defId"]]
            p1_units.sort(key=lambda u: abs(u["x"] - 1) + abs(u["y"] - target_y))
            p1_scout = p1_units[0]["instanceId"]
            p1_pos = (p1_units[0]["x"], p1_units[0]["y"])
            print(f"Scenario C scout={p1_scout} ({p1_units[0]['defId']}) start={p1_pos}", flush=True)
            for t in range(8):
                if p1_pos == (target_x, target_y):
                    break
                p1_pos = advance_unit_toward(p1_scout, target_x, target_y) or p1_pos
                if p1_pos == (target_x, target_y):
                    break
                end_turn_and_reveal(page)  # P2
                end_turn_and_reveal(page)  # P1

            scout_now = next((u for u in get_units(page) if u["instanceId"] == p1_scout), None)
            if not scout_now or (scout_now["x"], scout_now["y"]) != (target_x, target_y):
                failures.append(f"Scenario C: failed to reach rubble ({target_x},{target_y}), ended at {p1_pos}")
            else:
                # Confirm P1 sees own scout as 'hidden'
                click_unit_screen(page, scout_now, wait_s=0.35)
                assert_badge_dom(page, "hidden", "Hidden (Cover)", "hidden_cover_badge.webp", "Hotseat_P1_Hidden", failures)
                assert_badge_alignment(page, p1_scout, "hidden", "Hotseat_P1_Hidden", failures)
                page.screenshot(path=str(OUT_DIR / "fow_hotseat_p1_hidden.png"))
                print("Scenario C: captured fow_hotseat_p1_hidden.png", flush=True)

                # Hand off to P2: verify P1 scout is CONCEALED (not in P2 telemetry) while P2 units are >= 2 away
                end_turn_and_reveal(page)
                p2_view = get_units(page)
                if any(u["instanceId"] == p1_scout for u in p2_view):
                    failures.append("Scenario C: P1 scout in rubble leaked into P2 telemetry before adjacency!")
                p2_candidates = [u for u in p2_view if u["owner"] == "p2" and "-SIG-" not in u["defId"]]
                p2_candidates.sort(key=lambda u: abs(u["x"] - 1) + abs(u["y"] - 12))
                p2_spotter = p2_candidates[0]["instanceId"]
                print(f"Scenario C spotter={p2_spotter} ({p2_candidates[0]['defId']}) start=({p2_candidates[0]['x']},{p2_candidates[0]['y']})", flush=True)

                revealed_by_adj = False
                for t in range(10):
                    cur_pos = advance_unit_toward(p2_spotter, 2, 12)
                    p2_view = get_units(page)
                    p1_seen = next((u for u in p2_view if u["instanceId"] == p1_scout), None)
                    spotter_obj = next((u for u in p2_view if u["instanceId"] == p2_spotter), None)
                    dist = abs(spotter_obj["x"] - target_x) + abs(spotter_obj["y"] - target_y) if spotter_obj else 99
                    if dist == 1:
                        if not p1_seen:
                            failures.append("Scenario C: P1 scout NOT revealed when P2 moved adjacent (dist=1)!")
                        else:
                            revealed_by_adj = True
                            # Deselect P2 spotter so clicking the adjacent P1 scout inspects it instead of attacking!
                            page.keyboard.press("Escape")
                            time.sleep(0.25)
                            click_tile(page, 0, 0, wait_s=0.2)
                            click_unit_screen(page, p1_seen, wait_s=0.45)
                            assert_badge_alignment(page, p1_scout, "cover", "Hotseat_P2_AdjacentReveal", failures)
                            assert_badge_dom(page, "cover", "In Cover", "cover_shield_badge.webp", "Hotseat_P2_AdjacentReveal", failures)
                            page.screenshot(path=str(OUT_DIR / "fow_hotseat_p2_revealed_shield.png"))
                            print("Scenario C: captured fow_hotseat_p2_revealed_shield.png", flush=True)
                        break
                    else:
                        if p1_seen:
                            failures.append(f"Scenario C: P1 scout revealed prematurely at dist={dist} (spotter at {cur_pos})!")
                            break
                    end_turn_and_reveal(page)  # P1
                    end_turn_and_reveal(page)  # P2

                report["scenarios"]["C_fow_adjacent_reveal"] = {
                    "p1_scout_pos": [target_x, target_y],
                    "revealed_by_adj": revealed_by_adj,
                }
                print(f"Scenario C done: revealed_by_adj={revealed_by_adj}", flush=True)

            # Confirm both icon files loaded with HTTP 200
            for icon in ("hidden_cover_badge.webp", "cover_shield_badge.webp"):
                status = report["badge_http_statuses"].get(icon)
                if status != 200:
                    failures.append(f"Icon {icon} HTTP status={status}, expected 200")

            if report["console_errors"]:
                failures.append(f"Console errors: {report['console_errors']}")
            if report["page_errors"]:
                failures.append(f"Page errors: {report['page_errors']}")
            if report["failed_assets"]:
                failures.append(f"Failed local assets: {report['failed_assets']}")

            browser.close()
    finally:
        server.shutdown()

    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2))
    print("Report:", json.dumps(report, indent=2))
    if failures:
        print("\nFAILURES:")
        for f in failures:
            print("  -", f)
        return 1
    print("\nALL v1.20.2 PLAYWRIGHT AUDIT CHECKS PASSED!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
