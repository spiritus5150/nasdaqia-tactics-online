#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.14.2 — Independent Cutout & Battle Scene Judge (Human Form Goddess Hit Reactions)
Verifies against built dist/ served under /nasdaqia-tactics-online/:
  (a) All 5 goddess_*_human_rct.webp return HTTP 200 and match data/sprite_index.json "reaction"
  (b) Live BattleClashModal HIT scenes (isHit: true) for all 5 Human Form Goddesses:
      defender active <img> switches to goddess_<faction>_human_rct.webp during impact/drain
      with complete === true && naturalWidth > 0, and captures impact-frame screenshots
  (c) Live BattleClashModal MISS scene (isHit: false) keeps goddess_<faction>_human.webp
  (d) Codex "Reaction" button renders cleanly for a Human Form Goddess with 0 emojis
  (e) Zero console errors, zero page errors, zero failed local requests, zero emojis
"""

from __future__ import annotations

import json
import re
import sys
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "tests" / "ui"))
from responsive_audit import start_server  # noqa: E402

DIST_DIR = REPO_ROOT / "dist"
MOUNT_PREFIX = "/nasdaqia-tactics-online/"
SCRATCH_JUDGE_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/human_hit_rct/judge"
)

GODDESSES = [
    ("APP-GOD-1", "appla"),
    ("MIC-GOD-1", "micro"),
    ("ALP-GOD-1", "alpha"),
    ("MET-GOD-1", "metty"),
    ("NIV-GOD-1", "nivi"),
]

# Detect Unicode emojis / pictographs (excluding standard UI punctuation/arrows/symbols)
EMOJI_RE = re.compile(
    "["
    "\U0001F300-\U0001F9FF"
    "\U0001FA00-\U0001FAFF"
    "\U00002600-\U000026FF"
    "\U00002700-\U000027BF"
    "]"
)


def assert_no_emojis(text: str, label: str) -> None:
    found = EMOJI_RE.findall(text)
    if found:
        raise AssertionError(f"Found emojis in {label}: {found!r}")


def http_get_bytes(url: str) -> tuple[int, bytes]:
    req = urllib.request.Request(url, method="GET")
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status, resp.read()


def main() -> int:
    SCRATCH_JUDGE_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DIST_DIR, mount_prefix=MOUNT_PREFIX)
    base_url = f"http://127.0.0.1:{port}{MOUNT_PREFIX}"
    print(f"[judge] Serving {DIST_DIR} at {base_url}")

    try:
        # (a) Verify data/sprite_index.json and HTTP 200 for all 5 WebPs
        status, raw = http_get_bytes(f"{base_url}data/sprite_index.json")
        assert status == 200, f"sprite_index.json HTTP {status}"
        sprite_index = json.loads(raw.decode("utf-8"))
        sprites_map = sprite_index.get("sprites", sprite_index)
        for def_id, faction in GODDESSES:
            entry = sprites_map.get(def_id)
            assert entry is not None, f"Missing {def_id} in sprite_index.json"
            expected_rel = f"assets/sprites/goddess_{faction}_human_rct.webp"
            actual_rel = entry.get("reaction")
            assert actual_rel == expected_rel, (
                f"{def_id} reaction mismatch: got {actual_rel!r}, expected {expected_rel!r}"
            )
            w_status, w_bytes = http_get_bytes(f"{base_url}{expected_rel}")
            assert w_status == 200 and len(w_bytes) > 10000, (
                f"HTTP {w_status} / size {len(w_bytes)} for {expected_rel}"
            )
            print(f"[judge] HTTP 200 OK: {expected_rel} ({len(w_bytes)} bytes)")

        console_errors: list[str] = []
        external_warnings: list[str] = []
        page_errors: list[str] = []
        failed_requests: list[str] = []
        local_host = f"http://127.0.0.1:{port}"

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 1280, "height": 720})
            page = context.new_page()

            def on_console(msg: object) -> None:
                if getattr(msg, "type", None) != "error":
                    return
                text = getattr(msg, "text", "")
                loc = getattr(msg, "location", None) or {}
                loc_url = loc.get("url", "") if isinstance(loc, dict) else ""
                if (
                    "fonts.googleapis.com" in text
                    or "fonts.gstatic.com" in text
                    or "ERR_CERT_AUTHORITY_INVALID" in text
                    or (loc_url and not loc_url.startswith(local_host))
                ):
                    external_warnings.append(f"{text} [{loc_url}]" if loc_url else text)
                else:
                    console_errors.append(f"{text} [{loc_url}]" if loc_url else text)

            page.on("console", on_console)
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on(
                "requestfailed",
                lambda req: failed_requests.append(f"{req.url}: {req.failure}")
                if req.url.startswith(local_host)
                else None,
            )
            page.on(
                "response",
                lambda resp: failed_requests.append(f"HTTP {resp.status}: {resp.url}")
                if resp.url.startswith(local_host) and resp.status >= 400
                else None,
            )

            page.goto(base_url, wait_until="networkidle")
            page.wait_for_function(
                "() => Boolean(window.__NASDAQIA_DEBUG__ && window.__NASDAQIA_DEBUG__.getSpriteIndex())",
                timeout=15000,
            )
            # Dismiss the Enter Exchange splash screen so TitleScreen & BattleClashModal are mounted
            enter_btn = page.get_by_role("button", name=re.compile(r"Enter|Exchange|Start|Play", re.I)).first
            if enter_btn.is_visible():
                enter_btn.click()
            page.wait_for_selector("button:has-text('Codex')", timeout=10000)
            print("[judge] App loaded, entered exchange, and window.__NASDAQIA_DEBUG__ ready")

            # (b) Trigger live BattleClashModal HIT scenes for ALL 5 Human Form Goddesses
            for def_id, faction in GODDESSES:
                expected_suffix = f"goddess_{faction}_human_rct.webp"
                result = page.evaluate(
                    "([id]) => window.__NASDAQIA_DEBUG__.triggerHumanHitTest(id, { isHit: true, damage: 18 })",
                    [def_id],
                )
                assert result is not None, f"triggerHumanHitTest returned null for {def_id}"

                # Wait until modal enters impact or drain phase with reaction sprite active
                page.wait_for_function(
                    """(suffix) => {
                        const ov = document.querySelector('.bt-clash-overlay');
                        if (!ov) return false;
                        const phase = ov.getAttribute('data-phase');
                        if (phase !== 'impact' && phase !== 'drain') return false;
                        const img = ov.querySelector('.bt-clash-side--defender img.bt-sprite-active');
                        return Boolean(img && img.src.endsWith(suffix) && img.complete && img.naturalWidth > 0);
                    }""",
                    arg=expected_suffix,
                    timeout=8000,
                )

                info = page.evaluate(
                    """() => {
                        const ov = document.querySelector('.bt-clash-overlay');
                        const img = ov.querySelector('.bt-clash-side--defender img.bt-sprite-active');
                        return {
                            phase: ov.getAttribute('data-phase'),
                            isHit: ov.getAttribute('data-hit'),
                            src: img ? img.src : null,
                            complete: img ? img.complete : false,
                            naturalWidth: img ? img.naturalWidth : 0,
                            naturalHeight: img ? img.naturalHeight : 0,
                            text: ov.innerText || '',
                        };
                    }"""
                )
                assert info["src"] and info["src"].endswith(expected_suffix), (
                    f"{def_id} HIT expected {expected_suffix}, got {info['src']}"
                )
                assert info["complete"] and info["naturalWidth"] > 0, f"{def_id} image not loaded: {info}"
                assert_no_emojis(info["text"], f"BattleClashModal HIT {def_id}")

                out_png = SCRATCH_JUDGE_DIR / f"hit_{faction}.png"
                page.screenshot(path=str(out_png))
                print(
                    f"[judge] HIT PASS {def_id} ({faction}): phase={info['phase']} "
                    f"dim={info['naturalWidth']}x{info['naturalHeight']} -> {out_png.name}"
                )

                # Dismiss modal cleanly and wait for it to unmount before next clash
                page.keyboard.press("Escape")
                page.wait_for_selector(".bt-clash-overlay", state="detached", timeout=8000)

            # (c) Trigger live BattleClashModal MISS scene (isHit: false)
            miss_def_id, miss_faction = "ALP-GOD-1", "alpha"
            expected_idle_suffix = f"goddess_{miss_faction}_human.webp"
            forbidden_rct_suffix = f"goddess_{miss_faction}_human_rct.webp"
            page.evaluate(
                "([id]) => window.__NASDAQIA_DEBUG__.triggerHumanHitTest(id, { isHit: false, damage: 0 })",
                [miss_def_id],
            )
            page.wait_for_function(
                """() => {
                    const ov = document.querySelector('.bt-clash-overlay');
                    if (!ov) return false;
                    const phase = ov.getAttribute('data-phase');
                    return phase === 'impact' || phase === 'drain';
                }""",
                timeout=8000,
            )
            miss_info = page.evaluate(
                """() => {
                    const ov = document.querySelector('.bt-clash-overlay');
                    const img = ov.querySelector('.bt-clash-side--defender img.bt-sprite-active');
                    return {
                        phase: ov.getAttribute('data-phase'),
                        isHit: ov.getAttribute('data-hit'),
                        src: img ? img.src : null,
                        complete: img ? img.complete : false,
                        naturalWidth: img ? img.naturalWidth : 0,
                        text: ov.innerText || '',
                    };
                }"""
            )
            assert miss_info["isHit"] == "false", f"MISS data-hit expected false, got {miss_info}"
            assert miss_info["src"] and miss_info["src"].endswith(expected_idle_suffix), (
                f"MISS expected idle {expected_idle_suffix}, got {miss_info['src']}"
            )
            assert not miss_info["src"].endswith(forbidden_rct_suffix), (
                f"MISS wrongly swapped to reaction sprite: {miss_info['src']}"
            )
            assert miss_info["complete"] and miss_info["naturalWidth"] > 0
            assert_no_emojis(miss_info["text"], "BattleClashModal MISS")
            print(
                f"[judge] MISS PASS {miss_def_id}: kept {expected_idle_suffix} "
                f"(phase={miss_info['phase']}, dim={miss_info['naturalWidth']})"
            )
            page.keyboard.press("Escape")
            page.wait_for_selector(".bt-clash-overlay", state="detached", timeout=8000)

            # (d) Verify Codex "Reaction" button renders cleanly for a Human Form Goddess with 0 emojis
            codex_btn = page.get_by_role("button", name=re.compile(r"Codex", re.I)).first
            codex_btn.click()
            reaction_btn = page.get_by_role("button", name="Reaction", exact=True)
            reaction_btn.wait_for(state="visible", timeout=8000)
            reaction_btn.click()
            page.wait_for_function(
                """() => {
                    const imgs = Array.from(document.querySelectorAll('img'));
                    return imgs.some(
                        (im) => /goddess_[a-z]+_human_rct\\.webp$/.test(im.src) && im.complete && im.naturalWidth > 0
                    );
                }""",
                timeout=8000,
            )
            codex_text = page.locator("body").inner_text()
            assert_no_emojis(codex_text, "CodexScreen Reaction")
            codex_img_src = page.evaluate(
                """() => {
                    const im = Array.from(document.querySelectorAll('img')).find((i) =>
                        /goddess_[a-z]+_human_rct\\.webp$/.test(i.src)
                    );
                    return im ? { src: im.src, w: im.naturalWidth, h: im.naturalHeight } : null;
                }"""
            )
            print(f"[judge] CODEX PASS: Reaction rendered {codex_img_src}")

            browser.close()

        assert not console_errors, f"Console errors: {console_errors}"
        assert not page_errors, f"Page errors: {page_errors}"
        assert not failed_requests, f"Failed local requests: {failed_requests}"
        print("[judge] ALL CHECKS PASSED (0 console errors, 0 page errors, 0 failed requests, 0 emojis)")
        return 0
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    raise SystemExit(main())
