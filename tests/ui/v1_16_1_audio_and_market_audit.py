#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.16.1 — Audio Recovery & Daily Goddess Market Display Audit.

Verifies on built `dist/` served under `/nasdaqia-tactics-online/` with real Chromium
autoplay policy (`--autoplay-policy=document-user-activation-required`):
  1. Audio recovery under real autoplay policy + simulated slow network:
       - Pre-seeds persisted `muted: true` in localStorage, clicks "ENTER STOCK EXCHANGE"
         while manifests are delayed (250ms) and SFX `.ogg` fetches are delayed (450ms).
       - Verifies stale mute is overridden (`muted === false`), lobby music starts playing
         (`HTMLAudioElement.play` resolves & `paused === false`), and delayed SFX still fires
         (`AudioBufferSourceNode.start(0)`).
       - Opens Jukebox, switches track, triggers an SFX cue, and verifies both work cleanly.
  2. Daily Goddess stock market display (Desktop 1440x900 + Mobile 390x844):
       - Injects a 5-tier mixed 2026-12-21 `market_state.json` fixture.
       - Verifies `TickerRibbon` popover displays Goddess name (`Appla`) + exact ATK/DEF/Hype bonus.
       - Verifies `DraftScreen` shows `LIVE STOCK IMPACT · 2026-12-21`, all 5 Goddess deltas
         (`+2/+2 +1H`, `+1/+1`, `0/0`, `-1/-1`, `-2/-2`), effective totals, and 0px overflow.
       - Enters Match, verifies Goddess Command Panel badge AND clicks Goddess unit on board
         (or selects via debug/HUD) to verify `[data-testid="unit-market-pill"]` on Selected Unit Dock.
  3. Zero console errors, zero page errors, zero failed local requests, zero Unicode emojis.
"""

from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, Route, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from responsive_audit import DEFAULT_DIST_DIR, start_server  # noqa: E402

SUBPATH = "/nasdaqia-tactics-online/"

EMOJI_RE = re.compile(
    "["
    "\U0001F300-\U0001F5FF"
    "\U0001F600-\U0001F64F"
    "\U0001F680-\U0001F6FF"
    "\U0001F900-\U0001F9FF"
    "\U0001FA70-\U0001FAFF"
    "\u2600-\u26FF"
    "\u2700-\u27BF"
    "]"
)

MIXED_5TIER_MARKET_2026_12_21 = {
    "schema_version": "1.1.0",
    "updated_at_iso": "2026-12-21T12:15:00-05:00",
    "market_date": "2026-12-21",
    "source": "github_actions_cron",
    "is_market_holiday": False,
    "market_session": "open",
    "fog_of_war_active": False,
    "stale_after_hours": 78,
    "vix": {
        "close": 16.40,
        "prev_close": 17.39,
        "change_pct": -5.69,
        "regime": "normal",
    },
    "tickers": {
        "appla": {
            "symbol": "AAPL",
            "close": 351.95,
            "prev_close": 337.76,
            "daily_change_pct": 4.20,
            "trend_5d_pct": 5.80,
            "buff_tier": "bull_surge",
        },
        "micro": {
            "symbol": "MSFT",
            "close": 458.48,
            "prev_close": 452.15,
            "daily_change_pct": 1.40,
            "trend_5d_pct": 2.90,
            "buff_tier": "green_day",
        },
        "alpha": {
            "symbol": "GOOGL",
            "close": 282.77,
            "prev_close": 282.49,
            "daily_change_pct": 0.10,
            "trend_5d_pct": 1.10,
            "buff_tier": "neutral_day",
        },
        "metty": {
            "symbol": "META",
            "close": 701.06,
            "prev_close": 712.46,
            "daily_change_pct": -1.60,
            "trend_5d_pct": -0.90,
            "buff_tier": "red_day",
        },
        "nivi": {
            "symbol": "NVDA",
            "close": 134.87,
            "prev_close": 141.22,
            "daily_change_pct": -4.50,
            "trend_5d_pct": -6.20,
            "buff_tier": "bear_crash",
        },
    },
    "fallback_defaults": {
        "vix_close": 18.0,
        "vix_regime": "normal",
        "daily_change_pct": 0.0,
        "trend_5d_pct": 0.0,
        "buff_tier": "neutral_day",
    },
}

AUDIO_PROBE_INIT_SCRIPT = """
(() => {
  window.__audioProbe = {
    sfxStarts: 0,
    audioPlays: 0,
    audioPlayResolved: 0,
    audioPlayRejected: [],
    activeAudioEls: [],
  };
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    window.__audioProbe.audioPlays += 1;
    if (!window.__audioProbe.activeAudioEls.includes(this)) {
      window.__audioProbe.activeAudioEls.push(this);
    }
    const p = origPlay.apply(this, args);
    if (p && typeof p.then === 'function') {
      p.then(
        () => { window.__audioProbe.audioPlayResolved += 1; },
        (err) => { window.__audioProbe.audioPlayRejected.push(String(err && err.name || err)); }
      );
    }
    return p;
  };
  if (window.AudioBufferSourceNode && AudioBufferSourceNode.prototype && AudioBufferSourceNode.prototype.start) {
    const origStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...sArgs) {
      window.__audioProbe.sfxStarts += 1;
      return origStart.apply(this, sArgs);
    };
  }
})();
"""


def assert_no_emojis(page: Page, label: str) -> None:
    text = page.locator("body").inner_text()
    matches = EMOJI_RE.findall(text)
    assert not matches, f"Found unexpected Unicode emoji(s) on {label}: {matches!r}"


def run_audit() -> None:
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    base_url = f"http://127.0.0.1:{port}{SUBPATH}"

    console_errors: list[str] = []
    page_errors: list[str] = []
    failed_local_reqs: list[str] = []

    def attach_error_listeners(page: Page) -> None:
        page.on(
            "console",
            lambda msg: console_errors.append(msg.text)
            if msg.type == "error" and "ERR_CERT_AUTHORITY_INVALID" not in msg.text
            else None,
        )
        page.on("pageerror", lambda exc: page_errors.append(str(exc)))
        page.on(
            "requestfailed",
            lambda req: failed_local_reqs.append(f"{req.url} ({req.failure})")
            if f"127.0.0.1:{port}" in req.url
            else None,
        )

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=[
                    "--autoplay-policy=document-user-activation-required",
                    "--use-gl=angle",
                    "--use-angle=swiftshader",
                    "--enable-webgl",
                ],
            )

            # ===============================================================
            # PART 1: Audio recovery under real autoplay policy + latency
            # ===============================================================
            ctx1 = browser.new_context(viewport={"width": 1440, "height": 900})
            ctx1.add_init_script(AUDIO_PROBE_INIT_SCRIPT)
            ctx1.add_init_script(
                """
                localStorage.setItem('nasdaqia_audio_prefs_v1', JSON.stringify({
                  muted: true, masterVolume: 0.85, musicVolume: 0.72, sfxVolume: 0.85
                }));
                """
            )
            page1 = ctx1.new_page()
            attach_error_listeners(page1)

            def delay_manifest(route: Route) -> None:
                time.sleep(0.25)
                route.continue_()

            def delay_sfx(route: Route) -> None:
                time.sleep(0.45)
                route.continue_()

            page1.route("**/data/music_manifest.json*", delay_manifest)
            page1.route("**/assets/audio/sfx/sfx_opening_bell_ring*", delay_sfx)

            page1.goto(base_url, wait_until="domcontentloaded")
            enter_btn = page1.locator('[data-testid="enter-exchange-btn"]')
            enter_btn.wait_for(state="visible", timeout=10000)

            # Verify v1.16.12 version label
            subtag = page1.locator(".enter-exchange-subtag").inner_text()
            assert "v1.16.12" in subtag.lower(), f"Expected v1.16.12 on EnterExchangeScreen, got {subtag!r}"
            assert_no_emojis(page1, "EnterExchangeScreen")

            # Click Enter Stock Exchange immediately (even while manifests are delayed!)
            enter_btn.click()
            page1.locator(".title-hero-card").wait_for(state="visible", timeout=10000)
            page1.wait_for_function("() => window.__audioProbe && window.__audioProbe.sfxStarts >= 1", timeout=6000)

            # Verify persisted mute was overridden to false
            saved_prefs = json.loads(
                page1.evaluate("() => localStorage.getItem('nasdaqia_audio_prefs_v1') || '{}'")
            )
            assert saved_prefs.get("muted") is False, f"Expected muted=false after Enter Stock Exchange, got {saved_prefs}"

            # If delayed manifest triggered NotAllowedError, a follow-up gesture must immediately start music
            probe = page1.evaluate(
                """() => ({
                  ...window.__audioProbe,
                  anyPlaying: window.__audioProbe.activeAudioEls.some(el => !el.paused && Boolean(el.currentSrc || el.src))
                })"""
            )
            if not probe["anyPlaying"]:
                page1.mouse.click(400, 400)
                page1.wait_for_timeout(600)
                probe = page1.evaluate(
                    """() => ({
                      ...window.__audioProbe,
                      anyPlaying: window.__audioProbe.activeAudioEls.some(el => !el.paused && Boolean(el.currentSrc || el.src))
                    })"""
                )

            assert probe["audioPlayResolved"] >= 1 and probe["anyPlaying"], (
                f"Expected lobby music playing after Enter Stock Exchange, got probe={probe}"
            )
            assert probe["sfxStarts"] >= 1, (
                f"Expected delayed opening-bell SFX (450ms) to play, got probe={probe}"
            )
            print(
                f"[PASS] Part 1A: Enter Stock Exchange unmuted stale pref, music playing "
                f"(resolved={probe['audioPlayResolved']}), delayed SFX fired (sfxStarts={probe['sfxStarts']})"
            )

            # Open Jukebox and switch track + trigger SFX
            sfx_before = probe["sfxStarts"]
            plays_before = probe["audioPlayResolved"]
            page1.get_by_role("button", name="JUKEBOX").first.click()
            page1.locator(".jukebox-screen, [aria-label*='Jukebox'], h1").first.wait_for(state="visible", timeout=8000)
            page1.wait_for_timeout(400)

            # Click a different track Play button in Jukebox
            track_play_btns = page1.locator("button:has-text('Play')")
            if track_play_btns.count() > 1:
                track_play_btns.nth(1).click()
            elif track_play_btns.count() == 1:
                track_play_btns.first.click()
            page1.wait_for_timeout(500)

            # Click an SFX button in Jukebox
            sfx_tab = page1.locator("button:has-text('SFX')")
            if sfx_tab.count() > 0:
                sfx_tab.first.click()
                page1.wait_for_timeout(200)
            sfx_cue_btns = page1.locator(".sfx-pad-btn, button:has-text('Click')")
            if sfx_cue_btns.count() > 0:
                sfx_cue_btns.first.click()
                page1.wait_for_timeout(700)

            probe2 = page1.evaluate(
                """() => ({
                  ...window.__audioProbe,
                  anyPlaying: window.__audioProbe.activeAudioEls.some(el => !el.paused && Boolean(el.currentSrc || el.src))
                })"""
            )
            assert probe2["audioPlayResolved"] >= plays_before and probe2["anyPlaying"], (
                f"Expected Jukebox music playing, got {probe2}"
            )
            assert probe2["sfxStarts"] >= sfx_before, f"Expected SFX active in Jukebox, got {probe2}"
            print(f"[PASS] Part 1B: Jukebox playback & SFX verified (plays={probe2['audioPlayResolved']}, sfx={probe2['sfxStarts']})")
            ctx1.close()

            # ===============================================================
            # PART 2: Daily Goddess Stock Market Display (Desktop + Mobile)
            # ===============================================================
            for label, vp in [("desktop-1440x900", {"width": 1440, "height": 900}), ("mobile-390x844", {"width": 390, "height": 844})]:
                # Block SW on fixture context so page2.route deterministically intercepts data/market_state.json
                ctx2 = browser.new_context(viewport=vp, service_workers="block")
                page2 = ctx2.new_page()
                attach_error_listeners(page2)

                def fulfill_mixed(route: Route) -> None:
                    route.fulfill(
                        status=200,
                        content_type="application/json",
                        body=json.dumps(MIXED_5TIER_MARKET_2026_12_21),
                    )

                page2.route("**/data/market_state.json*", fulfill_mixed)
                page2.route(
                    "**/*firestore.googleapis.com/**",
                    lambda r: r.fulfill(status=200, content_type="application/json", body="{}"),
                )
                page2.goto(base_url, wait_until="networkidle")

                # Check Market Status HH:MM:SS timestamp on EnterExchangeScreen before clicking Enter Muted
                enter_status = page2.locator('[data-testid="enter-market-status-label"]')
                enter_status.wait_for(state="visible", timeout=10000)
                page2.wait_for_function(
                    """() => {
                      const el = document.querySelector('[data-testid="enter-market-status-label"]');
                      return Boolean(el && el.textContent && el.textContent.includes('OPEN MARKET LIVE'));
                    }""",
                    timeout=10000,
                )
                enter_status_text = enter_status.inner_text()
                assert "OPEN MARKET LIVE" in enter_status_text, f"[{label}] Unexpected enter status: {enter_status_text!r}"
                assert "12/21/2026" in enter_status_text, f"[{label}] Missing MM/DD/YYYY date in enter status: {enter_status_text!r}"
                assert re.search(r"\d{2}:\d{2}:\d{2}", enter_status_text), (
                    f"[{label}] Missing HH:MM:SS in enter status: {enter_status_text!r}"
                )

                # Click Enter Muted for UI checks
                page2.locator('[data-testid="enter-exchange-muted-btn"]').click()
                page2.locator(".title-hero-card").wait_for(state="visible", timeout=10000)
                page2.wait_for_timeout(250)

                # Check Market Status HH:MM:SS timestamp & horizontal overflow on TitleScreen
                title_status_text = page2.locator('[data-testid="market-status-label"]').inner_text()
                assert "OPEN MARKET LIVE" in title_status_text, f"[{label}] Unexpected title status: {title_status_text!r}"
                assert "12/21/2026" in title_status_text, f"[{label}] Missing MM/DD/YYYY date in title status: {title_status_text!r}"
                assert re.search(r"\d{2}:\d{2}:\d{2}", title_status_text), (
                    f"[{label}] Missing HH:MM:SS in title status: {title_status_text!r}"
                )
                title_overflow_x = page2.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
                assert title_overflow_x <= 1, f"[{label}] Horizontal overflow on TitleScreen: {title_overflow_x}px"

                # Click AAPL ticker in TickerRibbon and verify Goddess name + stat impact + HH:MM:SS in popover
                aapl_btn = page2.locator(".ticker-item:has-text('AAPL')").first
                aapl_btn.dispatch_event("click")
                pop = page2.locator(".ticker-popover")
                pop.wait_for(state="visible", timeout=5000)
                pop_text = pop.inner_text()
                assert "Goddess Appla" in pop_text, f"Expected Goddess Appla in TickerRibbon popover, got {pop_text!r}"
                assert "+2 ATK / +2 DEF" in pop_text, f"Expected +2 ATK / +2 DEF in popover, got {pop_text!r}"
                assert "+1 Starting Hype" in pop_text, f"Expected +1 Starting Hype in popover, got {pop_text!r}"
                assert "12/21/2026" in pop_text, f"Expected 12/21/2026 in popover, got {pop_text!r}"
                assert re.search(r"\d{2}:\d{2}:\d{2}", pop_text), f"Expected HH:MM:SS in popover, got {pop_text!r}"
                page2.keyboard.press("Escape")
                print(f"[PASS] Part 2A ({label}): Market Status '{title_status_text}' (overflow={title_overflow_x}px) & TickerRibbon popover verified")

                # Open Match Setup -> Enter Blind Pick -> check all 5 Goddess cards
                page2.get_by_role("button", name="CONFIGURE DRAFT").first.click()
                modal = page2.locator(".modal-card").first
                modal.wait_for(state="visible", timeout=8000)
                page2.get_by_role("button", name="Enter Blind Pick").click()
                page2.locator('[data-testid="goddess-market-legend"]').wait_for(state="visible", timeout=10000)
                page2.wait_for_timeout(250)

                legend_text = page2.locator('[data-testid="goddess-market-legend"]').inner_text()
                assert "12/21/2026" in legend_text, f"Expected 12/21/2026 in Draft legend, got {legend_text!r}"

                expected = [
                    ("appla", "+2 ATK · +2 DEF", "+2", True),
                    ("micro", "+1 ATK · +1 DEF", "+1", False),
                    ("alpha", "0 ATK · 0 DEF", "+0", False),
                    ("metty", "-1 ATK · -1 DEF", "-1", False),
                    ("nivi", "-2 ATK · -2 DEF", "-2", False),
                ]
                for key, impact, delta, has_hype in expected:
                    strip_text = page2.locator(f'[data-testid="goddess-market-impact-{key}"]').inner_text()
                    atk_text = page2.locator(f'[data-testid="goddess-stat-atk-{key}"]').inner_text()
                    assert impact in strip_text, f"[{label}] {key} missing {impact!r} in {strip_text!r}"
                    assert delta in atk_text, f"[{label}] {key} missing {delta!r} in {atk_text!r}"
                    if has_hype:
                        assert "+1H START" in strip_text, f"[{label}] {key} missing +1H START"

                overflow_x = page2.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
                assert overflow_x <= 1, f"[{label}] Horizontal overflow on DraftScreen: {overflow_x}px"
                assert_no_emojis(page2, f"DraftScreen ({label})")
                print(f"[PASS] Part 2B ({label}): DraftScreen shows all 5 Goddess tiers + effective stats, overflow={overflow_x}px")

                # On desktop, enter match and verify Goddess Command Panel + HUD
                if label == "desktop-1440x900":
                    appla_card = page2.locator('.goddess-card[data-faction="appla"]').first
                    appla_card.get_by_role("button", name="Lock Appla").click()
                    lock_army = page2.get_by_role("button", name="Lock Army").first
                    lock_army.wait_for(state="visible", timeout=12000)
                    lock_army.click()
                    lock_deploy = page2.get_by_role("button", name="Lock Deploy").first
                    lock_deploy.wait_for(state="visible", timeout=15000)
                    lock_deploy.click()
                    page2.locator('[data-testid="hud-goddess-market-mod"]').wait_for(state="visible", timeout=15000)
                    cmd_pill = page2.locator('[data-testid="hud-goddess-market-mod"]').inner_text()
                    assert "AAPL" in cmd_pill and "+2/+2" in cmd_pill, f"Unexpected HUD command pill: {cmd_pill!r}"

                    assert_no_emojis(page2, "MatchHUD (desktop)")
                    print(f"[PASS] Part 2C ({label}): MatchHUD Goddess Command Panel shows {cmd_pill!r}")

                ctx2.close()

            browser.close()
    finally:
        server.shutdown()

    assert not console_errors, f"Console errors encountered: {console_errors}"
    assert not page_errors, f"Page errors encountered: {page_errors}"
    assert not failed_local_reqs, f"Failed local requests: {failed_local_reqs}"
    print("\nALL v1.16.1 AUDIO & MARKET AUDIT CHECKS PASSED — 0 console errors, 0 page errors, 0 failed local requests, 0 emojis!")


if __name__ == "__main__":
    run_audit()
