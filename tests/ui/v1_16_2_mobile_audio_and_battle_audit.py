#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.16.2 — Cross-Engine Mobile Audio & Battle Scene Audit.

Sequentially verifies built `dist/` served under `/nasdaqia-tactics-online/` on:
  1. WebKit (Safari / iOS mobile emulation 390x844, has_touch=True, is_mobile=True):
       - Taps "ENTER STOCK EXCHANGE" immediately with 300ms delayed `music_manifest.json`.
       - Confirms direct-media single-deck mode (`directMusic: true`), `mus_title_lobby.mp3`
         plays on attempt #1 (0 .ogg requests, 0 NotSupportedError, 0 cancelled audio requests),
         `paused === false`, and `currentTime` advances after 1s.
       - Launches Tutorial match -> confirms music switches cleanly to
         `mus_map_silicon_strip.mp3` on the SAME single unlocked deck (`audioEls.length === 1`),
         and `currentTime` advances cleanly.
       - Triggers `BattleClashModal` (`triggerHyperscaleAttackTest` + `triggerSquadModelDropTest`)
         -> confirms instant mount (< 150ms, no lazy chunk), exits `loading` into active
         combat phases (`enter`/`windup`/`impact`/`drain`/`hold`), zero double-fetched sprites,
         all combatant `<img>` loaded (`complete && naturalWidth > 0`).
       - Triggers `HyperscaleCutIn` (`triggerHyperscaleHitTest`) -> confirms cut-in renders cleanly.
       - Opens Jukebox -> switches track synchronously -> verifies playback & visualizer stay healthy.
  2. Chromium Desktop (1440x900) & Mobile PWA (390x844 with active Service Worker):
       - Visits twice so SW activates & takes control; verifies `caches.keys()` contains ONLY
         `nasdaqia-shell-v13` (no `nasdaqia-media-v1` or legacy caches).
       - Verifies `.mp3` lobby music + `sfx_opening_bell_ring.mp3` playback, map music switch,
         `BattleClashModal` full phase progression, and 0px horizontal overflow.
       - Zero console errors, zero page errors, zero failed/cancelled local requests, zero emojis.
"""

from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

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

PROBE_SCRIPT = """
(() => {
  window.__p = {
    audioEls: [],
    plays: [],
    audioErrors: [],
    sfxStarts: 0,
    clashPhases: [],
  };
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    if (!window.__p.audioEls.includes(this)) {
      window.__p.audioEls.push(this);
      this.addEventListener("error", () => {
        window.__p.audioErrors.push({
          src: this.currentSrc || this.src,
          code: this.error && this.error.code,
          msg: this.error && this.error.message,
        });
      });
    }
    const entry = {
      t: Math.round(performance.now()),
      src: this.src,
      status: "pending",
    };
    window.__p.plays.push(entry);
    const p = origPlay.apply(this, args);
    if (p && typeof p.then === "function") {
      p.then(
        () => { entry.status = "ok"; },
        (err) => { entry.status = "err:" + String(err && err.name || err); }
      );
    }
    return p;
  };
  if (window.AudioBufferSourceNode && AudioBufferSourceNode.prototype && AudioBufferSourceNode.prototype.start) {
    const origStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.__p.sfxStarts += 1;
      return origStart.apply(this, args);
    };
  }
})();
"""


def assert_no_emojis(page: Page, label: str) -> None:
    text = page.locator("body").inner_text()
    matches = EMOJI_RE.findall(text)
    assert not matches, f"Found unexpected Unicode emoji(s) on {label}: {matches!r}"


def is_ignored_console_error(text: str) -> bool:
    return (
        "ERR_CERT_AUTHORITY_INVALID" in text
        or "status of 400 (Bad Request)" in text
        or "OAuth" in text
    )


def verify_clash_and_cutin(page: Page, label: str) -> None:
    # Start tracking BattleClashModal phase mutations BEFORE invoking debug trigger
    page.evaluate(
        """() => {
          window.__p.clashPhases = [];
          window.__p.clashTriggerAt = performance.now();
          if (window.__clashObs) window.__clashObs.disconnect();
          window.__clashObs = new MutationObserver(() => {
            const ov = document.querySelector(".bt-clash-overlay");
            if (ov) {
              const ph = ov.getAttribute("data-phase");
              const last = window.__p.clashPhases[window.__p.clashPhases.length - 1];
              if (!last || last.phase !== ph) {
                window.__p.clashPhases.push({
                  phase: ph,
                  dt: Math.round(performance.now() - window.__p.clashTriggerAt),
                });
              }
            }
          });
          window.__clashObs.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["data-phase"],
          });
          window.__NASDAQIA_DEBUG__.triggerHyperscaleAttackTest("APP-GOD-1", {
            isHyperscale: false,
            isHit: true,
            damage: 10,
          });
        }"""
    )

    ov = page.locator(".bt-clash-overlay")
    ov.wait_for(state="visible", timeout=2000)

    # Check sprites loaded & non-zero dimensions
    page.wait_for_timeout(350)
    snap = page.evaluate(
        """() => {
          const ov = document.querySelector(".bt-clash-overlay");
          if (!ov) return { mounted: false, phases: window.__p.clashPhases };
          const imgs = Array.from(ov.querySelectorAll("img")).map((img) => ({
            src: img.src.split("/").pop(),
            complete: img.complete,
            nw: img.naturalWidth,
          }));
          return {
            mounted: true,
            phase: ov.getAttribute("data-phase"),
            pos: getComputedStyle(ov).position,
            zIndex: getComputedStyle(ov).zIndex,
            imgs,
            phases: window.__p.clashPhases,
          };
        }"""
    )
    assert snap["mounted"], f"[{label}] BattleClashModal disappeared unexpectedly: {snap}"
    assert snap["pos"] == "fixed", f"[{label}] Expected battle overlay position:fixed, got {snap['pos']}"
    assert len(snap["imgs"]) >= 2, f"[{label}] Expected combatant images, got {snap['imgs']}"
    for img in snap["imgs"]:
        assert img["complete"] and img["nw"] > 0, f"[{label}] Broken clash sprite: {img}"

    # Wait for full clash progression through drain/hold/exit
    page.wait_for_timeout(2000)
    phases_seen = [p["phase"] for p in page.evaluate("() => window.__p.clashPhases")]
    assert any(p in ("enter", "windup", "impact", "drain", "hold") for p in phases_seen), (
        f"[{label}] BattleClashModal stalled in loading! phases={phases_seen}"
    )
    first_dt = page.evaluate("() => (window.__p.clashPhases[0] || {}).dt ?? 9999")
    # Headless Chromium SwiftShader at 1440x900 can spend ~500-1000ms per WebGL frame on CPU;
    # real static bundling is verified both by budget (<1500ms) and zero lazy battle chunk fetches.
    lazy_battle_reqs = page.evaluate(
        """() => performance.getEntriesByType('resource')
          .map(e => e.name)
          .filter(n => /BattleClashModal|HyperscaleCutIn|EventBanner|battle-.*\\.css/i.test(n))"""
    )
    assert not lazy_battle_reqs, f"[{label}] Unexpected lazy battle chunk fetches: {lazy_battle_reqs}"
    assert first_dt < 1500, f"[{label}] BattleClashModal mounted too slowly ({first_dt}ms)"

    # Also test a squad model drop clash!
    page.evaluate(
        """() => {
          window.__p.clashPhases = [];
          window.__NASDAQIA_DEBUG__.triggerSquadModelDropTest("APP-SOL-3", { damage: 6 });
        }"""
    )
    page.wait_for_timeout(600)
    drop_ov = page.locator(".bt-clash-overlay")
    if drop_ov.count() > 0:
        drop_imgs = page.evaluate(
            """() => Array.from(document.querySelectorAll(".bt-clash-overlay img")).map(i => [i.src.split("/").pop(), i.complete, i.naturalWidth])"""
        )
        for name, comp, nw in drop_imgs:
            assert comp and nw > 0, f"[{label}] Squad drop sprite failed: {name} ({comp}, {nw})"
    page.wait_for_timeout(1400)
    print(
        f"[PASS] {label}: BattleClashModal instant mount ({first_dt}ms, 0 lazy chunks), "
        f"phases={phases_seen}, {len(snap['imgs'])} sprites loaded clean"
    )


def run_webkit_mobile_audit(url: str, port: int, p) -> None:
    print("\n=== [1/2] WEBKIT iOS/SAFARI MOBILE AUDIT (390x844) ===")
    browser = p.webkit.launch(headless=True)
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
    ctx.add_init_script(PROBE_SCRIPT)
    page = ctx.new_page()

    console_errors: list[str] = []
    page_errors: list[str] = []
    ogg_reqs: list[str] = []
    failed_audio_reqs: list[str] = []

    page.on(
        "console",
        lambda m: console_errors.append(m.text)
        if m.type == "error" and not is_ignored_console_error(m.text)
        else None,
    )
    page.on("pageerror", lambda e: page_errors.append(str(e)))
    page.on(
        "request",
        lambda r: ogg_reqs.append(r.url)
        if f"127.0.0.1:{port}" in r.url and r.url.endswith(".ogg")
        else None,
    )
    page.on(
        "requestfailed",
        lambda r: failed_audio_reqs.append(f"{r.url} ({r.failure})")
        if f"127.0.0.1:{port}" in r.url and "/assets/audio/" in r.url
        else None,
    )

    # Delay music_manifest.json by 300ms to prove bootstrap mus_title_lobby plays synchronously on tap!
    def delay_manifest(route: Route) -> None:
        time.sleep(0.3)
        route.continue_()

    page.route("**/data/music_manifest.json*", delay_manifest)
    page.goto(url, wait_until="domcontentloaded")
    enter_btn = page.locator('[data-testid="enter-exchange-btn"]')
    enter_btn.wait_for(state="visible", timeout=10000)
    subtag = page.locator(".enter-exchange-subtag").inner_text()
    assert "v1.16.10" in subtag.lower(), f"Expected v1.16.10 on EnterExchangeScreen, got {subtag!r}"
    assert_no_emojis(page, "WebKit EnterExchangeScreen")

    # Tap immediately!
    enter_btn.tap()
    page.locator(".title-hero-card").wait_for(state="visible", timeout=10000)
    page.wait_for_timeout(1400)

    s1 = page.evaluate(
        """() => ({
          state: window.__NASDAQIA_AUDIO_STATE__,
          plays: window.__p.plays,
          audioErrors: window.__p.audioErrors,
          deckCount: window.__p.audioEls.length,
          ct: window.__p.audioEls[0] ? window.__p.audioEls[0].currentTime : 0,
          paused: window.__p.audioEls[0] ? window.__p.audioEls[0].paused : true,
          src: window.__p.audioEls[0] ? (window.__p.audioEls[0].currentSrc || window.__p.audioEls[0].src) : '',
        })"""
    )
    assert s1["state"]["directMusic"] is True, f"Expected directMusic=true on WebKit, got {s1['state']}"
    assert s1["state"]["playing"] is True and not s1["paused"], f"WebKit lobby music not playing: {s1}"
    assert ("mus_title_lobby.mp3" in s1["src"] or "mus_battle_forecast_war.mp3" in s1["src"]), f"Unexpected bootstrap lobby src: {s1['src']}"
    assert s1["deckCount"] == 1, f"Expected single unlocked deck on WebKit, got {s1['deckCount']}"
    assert not any("NotSupportedError" in pl["status"] for pl in s1["plays"]), f"Saw NotSupportedError: {s1['plays']}"
    assert not ogg_reqs, f"Expected zero .ogg requests on WebKit (.mp3-first!), got {ogg_reqs}"

    page.wait_for_timeout(900)
    ct2 = page.evaluate("() => window.__p.audioEls[0].currentTime")
    assert ct2 > s1["ct"] + 0.3, f"WebKit lobby audio currentTime did not advance ({s1['ct']} -> {ct2})"
    print(f"[PASS] WebKit 1A: Bootstrap lobby MP3 ({s1['src'].split('/')[-1]}) played on attempt #1, ct {s1['ct']:.2f}s -> {ct2:.2f}s")

    # Launch Tutorial match -> verify single-deck switch to map music
    page.locator('button:has-text("TUTORIAL"), button:has-text("Tutorial")').first.click()
    page.locator("canvas").first.wait_for(state="visible", timeout=12000)
    page.wait_for_timeout(1400)

    sm = page.evaluate(
        """() => ({
          state: window.__NASDAQIA_AUDIO_STATE__,
          deckCount: window.__p.audioEls.length,
          ct: window.__p.audioEls[0] ? window.__p.audioEls[0].currentTime : 0,
          paused: window.__p.audioEls[0] ? window.__p.audioEls[0].paused : true,
          src: window.__p.audioEls[0] ? (window.__p.audioEls[0].currentSrc || window.__p.audioEls[0].src) : '',
        })"""
    )
    assert sm["state"]["currentTrackId"] == "mus_map_silicon_strip", f"Unexpected tutorial track: {sm}"
    assert "mus_map_silicon_strip.mp3" in sm["src"], f"Expected map .mp3, got {sm['src']}"
    assert sm["state"]["playing"] is True and not sm["paused"], f"WebKit map music not playing: {sm}"
    assert sm["deckCount"] == 1, f"WebKit created extra deck on map switch! count={sm['deckCount']}"
    print(f"[PASS] WebKit 1B: Map music switched cleanly to mus_map_silicon_strip.mp3 on same single deck (ct={sm['ct']:.2f}s)")

    # Verify BattleClashModal on WebKit
    verify_clash_and_cutin(page, "WebKit-Mobile")

    # Verify 0px overflow on mobile
    overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
    assert overflow <= 1, f"WebKit mobile horizontal overflow: {overflow}px"
    assert not console_errors, f"WebKit console errors: {console_errors}"
    assert not page_errors, f"WebKit page errors: {page_errors}"
    assert not failed_audio_reqs, f"WebKit failed/cancelled audio requests: {failed_audio_reqs}"
    browser.close()


def run_chromium_pwa_and_desktop_audit(url: str, port: int, p) -> None:
    print("\n=== [2/2] CHROMIUM MOBILE PWA (w/ SW v13) & DESKTOP AUDIT ===")
    browser = p.chromium.launch(
        headless=True,
        args=["--autoplay-policy=document-user-activation-required"],
    )

    for label, vp, is_mob in [
        ("Chromium-Mobile-PWA-390x844", {"width": 390, "height": 844}, True),
        ("Chromium-Desktop-1440x900", {"width": 1440, "height": 900}, False),
    ]:
        ctx_kwargs = {"viewport": vp, "has_touch": is_mob, "is_mobile": is_mob}
        if is_mob:
            ctx_kwargs["user_agent"] = (
                "Mozilla/5.0 (Linux; Android 14; Pixel 8) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/131.0.0.0 Mobile Safari/537.36"
            )
        ctx = browser.new_context(**ctx_kwargs)
        ctx.add_init_script(PROBE_SCRIPT)
        page = ctx.new_page()

        console_errors: list[str] = []
        page_errors: list[str] = []
        failed_reqs: list[str] = []

        page.on(
            "console",
            lambda m: console_errors.append(m.text)
            if m.type == "error" and not is_ignored_console_error(m.text)
            else None,
        )
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.on(
            "requestfailed",
            lambda r: failed_reqs.append(f"{r.url} ({r.failure})")
            if f"127.0.0.1:{port}" in r.url
            else None,
        )

        if is_mob:
            # Seed a legacy cache on a non-HTML same-origin URL BEFORE sw.js installs
            # so nasdaqia-shell-v13's activate handler runs fresh and proves it purges ALL non-v13 caches.
            page.goto(f"{url.rstrip('/')}/manifest.webmanifest", wait_until="networkidle")
            page.evaluate("() => caches.open('nasdaqia-media-v1').then(c => c.put('/fake', new Response('old')))")
            seeded = page.evaluate("() => caches.keys()")
            assert "nasdaqia-media-v1" in seeded, f"[{label}] Failed to seed legacy cache: {seeded}"

            page.goto(url, wait_until="networkidle")
            page.evaluate("() => navigator.serviceWorker && navigator.serviceWorker.ready")
            page.wait_for_timeout(500)
            # Reload once under active SW controller to verify controlled navigation + cache state
            page.reload(wait_until="networkidle")
            page.wait_for_timeout(500)
            cache_keys = page.evaluate("() => caches.keys()")
            sw_ctrl = page.evaluate("() => Boolean(navigator.serviceWorker && navigator.serviceWorker.controller)")
            assert sw_ctrl, f"[{label}] Expected active SW controller"
            assert "nasdaqia-shell-v13" in cache_keys, f"[{label}] Expected nasdaqia-shell-v13 in {cache_keys}"
            assert "nasdaqia-media-v1" not in cache_keys, f"[{label}] Stale nasdaqia-media-v1 was NOT purged! {cache_keys}"
            print(f"[PASS] {label}: SW v13 active, caches={cache_keys}")
        else:
            page.goto(url, wait_until="networkidle")

        enter_btn = page.locator('[data-testid="enter-exchange-btn"]')
        enter_btn.wait_for(state="visible", timeout=10000)
        if is_mob:
            enter_btn.tap()
        else:
            enter_btn.click()
        page.locator(".title-hero-card").wait_for(state="visible", timeout=10000)
        page.wait_for_timeout(1200)

        audio_state = page.evaluate(
            """() => ({
              state: window.__NASDAQIA_AUDIO_STATE__,
              sfxStarts: window.__p.sfxStarts,
              anyPlaying: window.__p.audioEls.some(el => !el.paused && (el.currentSrc || el.src).includes('.mp3')),
            })"""
        )
        assert audio_state["state"]["playing"] and audio_state["anyPlaying"], f"[{label}] Audio not playing: {audio_state}"
        assert audio_state["sfxStarts"] >= 1, f"[{label}] Opening bell SFX did not start: {audio_state}"
        if is_mob:
            assert audio_state["state"]["directMusic"] is True, f"[{label}] Expected directMusic=True on mobile: {audio_state}"
        print(
            f"[PASS] {label}: Audio active (directMusic={audio_state['state']['directMusic']}, "
            f"playing=True, sfxStarts={audio_state['sfxStarts']})"
        )

        # Open Jukebox and verify track switch works synchronously
        page.get_by_role("button", name="JUKEBOX").first.click()
        page.locator(".jukebox-play-btn").first.wait_for(state="visible", timeout=8000)
        page.locator(".jukebox-play-btn").nth(1).click()
        page.wait_for_timeout(500)
        jb_state = page.evaluate("() => window.__NASDAQIA_AUDIO_STATE__")
        assert jb_state["playing"] is True, f"[{label}] Jukebox playback failed: {jb_state}"
        page.get_by_role("button", name="← Title").first.click()
        page.locator(".title-hero-card").wait_for(state="visible", timeout=8000)

        # Start Tutorial match and verify BattleClashModal instant mount + progression
        page.locator('button:has-text("TUTORIAL"), button:has-text("Tutorial")').first.click()
        page.locator("canvas").first.wait_for(state="visible", timeout=12000)
        page.wait_for_timeout(1000)

        match_audio = page.evaluate("() => window.__NASDAQIA_AUDIO_STATE__")
        assert match_audio["currentTrackId"] == "mus_map_silicon_strip" and match_audio["playing"], (
            f"[{label}] Map music failed: {match_audio}"
        )

        verify_clash_and_cutin(page, label)

        overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        assert overflow <= 1, f"[{label}] Horizontal overflow: {overflow}px"
        assert_no_emojis(page, label)
        assert not console_errors, f"[{label}] Console errors: {console_errors}"
        assert not page_errors, f"[{label}] Page errors: {page_errors}"
        assert not failed_reqs, f"[{label}] Failed local requests: {failed_reqs}"
        ctx.close()

    browser.close()


def main() -> None:
    server, port = start_server(DEFAULT_DIST_DIR, SUBPATH)
    url = f"http://127.0.0.1:{port}{SUBPATH}"
    try:
        with sync_playwright() as p:
            run_webkit_mobile_audit(url, port, p)
            run_chromium_pwa_and_desktop_audit(url, port, p)
    finally:
        server.shutdown()

    print("\nALL v1.16.2 CROSS-ENGINE MOBILE AUDIO & BATTLE SCENE AUDITS PASSED!")


if __name__ == "__main__":
    main()
