#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.19.0 — Holiday Maps Master v1.1 Trio Playwright Visual & Asset Audit.

Verifies against built `dist/` served under `/nasdaqia-tactics-online/`:
  1. `v1.19.0` displayed on EnterExchangeScreen; 0 Unicode emojis; 0 horizontal overflow (desktop & mobile)
  2. December 24 banner lists strictly 3 maps: small_christmas_village, medium_polar_express_depot, large_north_pole
     with ZERO "Winter Bell" remnants
  3. Deterministic random pick across the 3 maps: 0.1 -> Christmas Village Square, 0.5 -> Polar Express Depot, 0.9 -> North Pole Holiday Arena
  4. Locked rotation across Small/Mid/Large in RankedPlaylistModal + MatchSetupModal entries
  5. Off-season Jan 2 hides all 3 December holiday maps
  6. Captures ALL 3 holiday maps × {2.5D Day, Top-Down Day} + 2.5D Night for CV & PE (8 board shots + menu shots)
     into scratch/holiday-maps-v1.1/renders/ with 0 console errors, 0 page errors, 0 local HTTP 404s.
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
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/holiday-maps-v1.1/renders"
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
        btn.first.wait_for(state="visible", timeout=6000)
    except Exception:
        pass
    if btn.count() > 0 and btn.first.is_visible():
        if assert_version:
            subtag = page.locator(".enter-exchange-subtag").inner_text()
            assert "v1.19.0" in subtag.lower(), f"Expected v1.19.0, got {subtag!r}"
        btn.first.click()
    title_card.wait_for(state="visible", timeout=12000)
    time.sleep(0.35)


def check_clean(page: Page, label: str, failures: list[str]) -> int:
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
    if "winter bell" in info["text"].lower():
        failures.append(f"{label}: stale 'Winter Bell' text visible!")
    return int(info["overflowX"])


def set_lighting(page: Page, mode: str) -> None:
    dialog = page.locator('[role="dialog"][aria-label="Settings"]')
    if dialog.count() == 0 or not dialog.first.is_visible():
        page.get_by_role("button", name="Settings").first.click()
        dialog.first.wait_for(state="visible", timeout=5000)
        time.sleep(0.2)
    btn = dialog.get_by_role("button", name=mode, exact=True).first
    if btn.count() > 0 and btn.is_visible():
        btn.click()
        time.sleep(0.55)
    close_btn = dialog.locator(".drawer-close-btn, .drawer-header button").first
    if close_btn.count() > 0 and close_btn.is_visible():
        close_btn.click()
    else:
        page.keyboard.press("Escape")
    try:
        dialog.first.wait_for(state="hidden", timeout=4000)
    except Exception:
        page.keyboard.press("Escape")
    time.sleep(0.4)


def launch_map(page: Page, tier_idx: int, map_name: str, lighting: str = "Day") -> None:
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

    page.locator(".goddess-card").first.wait_for(state="visible", timeout=15000)
    page.locator(".goddess-card").first.click()
    page.get_by_role("button", name="Confirm Blind Pick").click()

    lock_btn = page.get_by_role("button", name="Lock Army").first
    lock_btn.wait_for(state="visible", timeout=15000)
    lock_btn.click()

    deploy_btn = page.get_by_role("button", name="Lock Deploy").first
    deploy_btn.wait_for(state="visible", timeout=15000)
    deploy_btn.click()

    page.locator("canvas").first.wait_for(state="visible", timeout=15000)
    time.sleep(1.7)

    banner = page.locator(".bt-banner-overlay").first
    if banner.count() > 0 and banner.is_visible():
        banner.click()
        time.sleep(0.3)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    url = f"http://127.0.0.1:{port}{SUBPATH}"

    failures: list[str] = []
    report: dict[str, Any] = {
        "banner": {},
        "random_pick": {},
        "off_season": {},
        "maps": {},
        "console_errors": [],
        "page_errors": [],
        "failed_assets": [],
    }

    def attach(page: Page, label: str, hits: set[str] | None = None) -> None:
        page.on("pageerror", lambda e: report["page_errors"].append(f"{label}: {e}"))
        page.on(
            "console",
            lambda m: report["console_errors"].append(f"{label}: {m.text}")
            if m.type == "error" and "ERR_CERT_AUTHORITY_INVALID" not in m.text
            else None,
        )

        def on_resp(resp: Any) -> None:
            u = resp.url
            if resp.status == 200 and hits is not None and (
                "/assets/tiles/holiday_v1_1/" in u
                or "/assets/tiles/north_pole/" in u
                or "/assets/maps/" in u
            ):
                hits.add("/".join(u.split("?")[0].split("/")[-2:]))
            if resp.status >= 400 and "127.0.0.1" in u:
                report["failed_assets"].append(f"{label}: {resp.status} {u}")

        page.on("response", on_resp)

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # 1. Desktop December 24 — Banner, Ranked Online locked trio, MatchSetupModal Small/Mid/Large
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            install_fixed_date(ctx, "2026-12-24T18:00:00Z")
            page = ctx.new_page()
            attach(page, "desktop_menu")
            page.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(page, assert_version=True)

            banner = page.locator('[data-testid="holiday-board-announcement"]')
            banner.wait_for(state="visible", timeout=10000)
            map_ids = banner.get_attribute("data-map-ids") or ""
            banner_txt = banner.inner_text()
            report["banner"] = {"map_ids": map_ids, "text": banner_txt}
            if map_ids != "small_christmas_village,medium_polar_express_depot,large_north_pole":
                failures.append(f"Banner map IDs mismatch: {map_ids!r}")
            check_clean(page, "desktop_menu", failures)
            page.screenshot(path=str(OUT_DIR / "menu_dec24_desktop.png"))

            # Ranked Online locked trio
            page.locator('[data-testid="btn-limited-board-ranked-online"]').click()
            page.locator('[data-testid="ranked-playlist-modal"]').wait_for(state="visible", timeout=8000)
            time.sleep(0.25)
            for tid in [
                "ranked-christmas-village-map-chip",
                "ranked-holiday-map-chip",
                "ranked-north-pole-map-chip",
            ]:
                cls = page.locator(f'[data-testid="{tid}"]').get_attribute("class") or ""
                if "is-locked-target" not in cls:
                    failures.append(f"{tid} missing is-locked-target: {cls!r}")
            check_clean(page, "desktop_ranked_online_locked", failures)
            page.screenshot(path=str(OUT_DIR / "ranked_online_locked_trio.png"))
            page.keyboard.press("Escape")
            time.sleep(0.2)

            # MatchSetupModal checks for Small (4) & Medium (4 in Dec non-NYE)
            page.get_by_role("button", name="PLAY SKIRMISH").first.click()
            page.locator(".modal-card").first.wait_for(state="visible", timeout=8000)
            for idx, expected_name in [(0, "Christmas Village Square"), (1, "Polar Express Depot"), (2, "North Pole Holiday Arena")]:
                page.locator(".tier-picker-grid button").nth(idx).click()
                time.sleep(0.3)
                txt = page.locator(".modal-card").first.inner_text()
                if expected_name not in txt:
                    failures.append(f"MatchSetupModal tier {idx} missing {expected_name!r}")
                check_clean(page, f"match_setup_tier_{idx}", failures)
                if idx == 1:
                    page.screenshot(path=str(OUT_DIR / "match_setup_polar_express.png"))
            ctx.close()

            # 2. Mobile December 24 — overflow & emoji check
            mctx = browser.new_context(viewport={"width": 390, "height": 844})
            install_fixed_date(mctx, "2026-12-24T18:00:00Z")
            mpage = mctx.new_page()
            attach(mpage, "mobile_menu")
            mpage.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(mpage)
            check_clean(mpage, "mobile_menu", failures)
            mpage.screenshot(path=str(OUT_DIR / "menu_dec24_mobile.png"))
            mctx.close()

            # 3. Random pick 0.1 / 0.5 / 0.9
            for rng_val, badge_tid, expected_title in [
                ("0.1", "draft-christmas-village-badge", "Christmas Village Square"),
                ("0.5", "draft-holiday-badge", "Polar Express Depot"),
                ("0.9", "draft-north-pole-badge", "North Pole Holiday Arena"),
            ]:
                rctx = browser.new_context(viewport={"width": 1440, "height": 900})
                install_fixed_date(rctx, "2026-12-24T18:00:00Z")
                rctx.add_init_script(f"Math.random = () => {rng_val};")
                rp = rctx.new_page()
                attach(rp, f"rng_{rng_val}")
                rp.goto(url, wait_until="networkidle", timeout=30000)
                enter_exchange_if_gated(rp)
                rp.locator('[data-testid="btn-limited-board-ranked-skirmish"]').click()
                rp.locator(f'[data-testid="{badge_tid}"]').wait_for(state="visible", timeout=12000)
                hdr = rp.locator(".screen-header-bar").first.inner_text()
                report["random_pick"][rng_val] = hdr
                if expected_title not in hdr:
                    failures.append(f"rng={rng_val} expected {expected_title}, got {hdr!r}")
                check_clean(rp, f"rng_{rng_val}", failures)
                rctx.close()

            # 4. Off-season Jan 2 — all 3 Dec maps hidden
            jctx = browser.new_context(viewport={"width": 1440, "height": 900})
            install_fixed_date(jctx, "2027-01-02T18:00:00Z")
            jp = jctx.new_page()
            attach(jp, "jan2_off_season")
            jp.goto(url, wait_until="networkidle", timeout=30000)
            enter_exchange_if_gated(jp)
            has_holiday_banner = jp.locator('[data-testid="holiday-board-announcement"]').count() > 0
            jp.get_by_role("button", name="PLAY SKIRMISH").first.click()
            jp.locator(".modal-card").first.wait_for(state="visible", timeout=8000)
            hidden_ok = True
            for idx, forbidden in [(0, "Christmas Village Square"), (1, "Polar Express Depot"), (2, "North Pole Holiday Arena")]:
                jp.locator(".tier-picker-grid button").nth(idx).click()
                time.sleep(0.25)
                if forbidden in jp.locator(".modal-card").first.inner_text():
                    hidden_ok = False
                    failures.append(f"Jan 2 off-season leaked {forbidden!r}")
            report["off_season"] = {"banner_hidden": not has_holiday_banner, "maps_hidden": hidden_ok}
            if has_holiday_banner:
                failures.append("Jan 2 off-season still displayed holiday banner")
            jctx.close()

            # 5. Live 3D Board Captures for ALL 3 Holiday Maps
            for tier_idx, map_id, map_name, capture_night in [
                (0, "small_christmas_village", "Christmas Village Square", True),
                (1, "medium_polar_express_depot", "Polar Express Depot", True),
                (2, "large_north_pole", "North Pole Holiday Arena", False),
            ]:
                print(f"[HOLIDAY AUDIT] Capturing {map_id}...", flush=True)
                hits: set[str] = set()
                bctx = browser.new_context(viewport={"width": 1440, "height": 900})
                install_fixed_date(bctx, "2026-12-24T18:00:00Z")
                bp = bctx.new_page()
                attach(bp, map_id, hits)
                bp.goto(url, wait_until="networkidle", timeout=30000)
                enter_exchange_if_gated(bp)
                launch_map(bp, tier_idx, map_name, "Day")
                set_lighting(bp, "Day")
                time.sleep(1.1)

                shot_25d = OUT_DIR / f"{map_id}_25d_day.png"
                bp.screenshot(path=str(shot_25d))
                check_clean(bp, f"{map_id}_25d_day", failures)

                if capture_night:
                    set_lighting(bp, "Night")
                    time.sleep(1.1)
                    shot_night = OUT_DIR / f"{map_id}_25d_night.png"
                    bp.screenshot(path=str(shot_night))
                    set_lighting(bp, "Day")
                    time.sleep(0.9)

                top_btn = bp.locator('button:has-text("1:Top")').first
                top_btn.wait_for(state="visible", timeout=5000)
                top_btn.click()
                time.sleep(1.4)
                shot_top = OUT_DIR / f"{map_id}_topdown_day.png"
                bp.screenshot(path=str(shot_top))

                # Also capture crisp center detail crop for CV & PE
                if map_id in ("small_christmas_village", "medium_polar_express_depot"):
                    from PIL import Image
                    im = Image.open(shot_25d).convert("RGB")
                    iw, ih = im.size
                    im.crop((int(iw * 0.22), int(ih * 0.18), int(iw * 0.78), int(ih * 0.80))).save(
                        OUT_DIR / f"{map_id}_detail_crop.png"
                    )

                report["maps"][map_id] = {
                    "loaded_count": len(hits),
                    "loaded_sample": sorted(hits)[:30],
                }
                if len(hits) < 6:
                    failures.append(f"{map_id}: unexpectedly few textures loaded ({len(hits)})")
                bctx.close()

            browser.close()
    finally:
        server.shutdown()

    if report["console_errors"]:
        failures.append(f"Console errors: {report['console_errors']}")
    if report["page_errors"]:
        failures.append(f"Page errors: {report['page_errors']}")
    if report["failed_assets"]:
        failures.append(f"Failed local assets: {report['failed_assets']}")

    report["failures"] = failures
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0 if not failures else 1


if __name__ == "__main__":
    raise SystemExit(main())
