#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.14.3 — Independent Cutout & Battle Scene Judge
Verifies against built dist/ served under /nasdaqia-tactics-online/:
  (a) All 5 goddess_*_hyper_atk.webp return HTTP 200 and match data/sprite_index.json "hyperscaleAttack"
  (b) Live BattleClashModal ATTACK scenes (isHyperscale: true) for all 5 Hyperscale Goddesses:
      attacker active <img> switches to goddess_<faction>_hyper_atk.webp during windup/impact
      with complete === true && naturalWidth > 0 matching the new WebP dimensions,
      and captures attack-frame screenshots to scratch
  (c) Live BattleClashModal Human Form ATTACK scene (isHyperscale: false) on APP-GOD-1:
      attacker uses goddess_appla_human_atk.webp (NOT hyperscaleAttack)
  (d) Codex "HS Attack" preview renders the new sprite cleanly with 0 emojis
  (e) Zero console errors, zero page errors, zero failed local requests, zero emojis
"""

from __future__ import annotations

import json
import re
import sys
import urllib.request
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "tests" / "ui"))
from responsive_audit import start_server  # noqa: E402

DIST_DIR = REPO_ROOT / "dist"
MOUNT_PREFIX = "/nasdaqia-tactics-online/"
SCRATCH_JUDGE_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/hyperscale_atk/judge"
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
        # (a) Verify data/sprite_index.json and HTTP 200 for all 5 WebPs, plus expected dimensions
        status, raw = http_get_bytes(f"{base_url}data/sprite_index.json")
        assert status == 200, f"sprite_index.json HTTP {status}"
        sprite_index = json.loads(raw.decode("utf-8"))
        sprites_map = sprite_index.get("sprites", sprite_index)
        expected_dims: dict[str, tuple[int, int]] = {}
        for def_id, faction in GODDESSES:
            entry = sprites_map.get(def_id)
            assert entry is not None, f"Missing {def_id} in sprite_index.json"
            expected_rel = f"assets/sprites/goddess_{faction}_hyper_atk.webp"
            actual_rel = entry.get("hyperscaleAttack")
            assert actual_rel == expected_rel, (
                f"{def_id} hyperscaleAttack mismatch: got {actual_rel!r}, expected {expected_rel!r}"
            )
            w_status, w_bytes = http_get_bytes(f"{base_url}{expected_rel}")
            assert w_status == 200 and len(w_bytes) > 10000, (
                f"HTTP {w_status} / size {len(w_bytes)} for {expected_rel}"
            )
            disk_path = REPO_ROOT / "public" / expected_rel
            with Image.open(disk_path) as im:
                expected_dims[def_id] = im.size
            print(
                f"[judge] HTTP 200 OK: {expected_rel} ({len(w_bytes)} bytes, "
                f"{expected_dims[def_id][0]}x{expected_dims[def_id][1]})"
            )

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

            # (b) Trigger live BattleClashModal ATTACK scenes (isHyperscale: true) for ALL 5 Goddesses
            for def_id, faction in GODDESSES:
                expected_suffix = f"goddess_{faction}_hyper_atk.webp"
                exp_w, exp_h = expected_dims[def_id]
                result = page.evaluate(
                    "([id]) => window.__NASDAQIA_DEBUG__.triggerHyperscaleAttackTest(id, { isHyperscale: true, isHit: true, damage: 18 })",
                    [def_id],
                )
                assert result is not None, f"triggerHyperscaleAttackTest returned null for {def_id}"

                # Wait until modal enters windup or impact phase with attack sprite active on attacker side
                page.wait_for_function(
                    """(suffix) => {
                        const ov = document.querySelector('.bt-clash-overlay');
                        if (!ov) return false;
                        const phase = ov.getAttribute('data-phase');
                        if (phase !== 'windup' && phase !== 'impact') return false;
                        const img = ov.querySelector('.bt-clash-side--attacker img.bt-sprite-active');
                        return Boolean(img && img.src.endsWith(suffix) && img.complete && img.naturalWidth > 0);
                    }""",
                    arg=expected_suffix,
                    timeout=8000,
                )

                info = page.evaluate(
                    """() => {
                        const ov = document.querySelector('.bt-clash-overlay');
                        const img = ov.querySelector('.bt-clash-side--attacker img.bt-sprite-active');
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
                    f"{def_id} ATTACK expected {expected_suffix}, got {info['src']}"
                )
                assert info["complete"] and info["naturalWidth"] > 0, f"{def_id} image not loaded: {info}"
                assert (info["naturalWidth"], info["naturalHeight"]) == (exp_w, exp_h), (
                    f"{def_id} dim mismatch: got {info['naturalWidth']}x{info['naturalHeight']}, "
                    f"expected {exp_w}x{exp_h}"
                )
                assert_no_emojis(info["text"], f"BattleClashModal HYPER ATTACK {def_id}")

                out_png = SCRATCH_JUDGE_DIR / f"atk_{faction}.png"
                page.screenshot(path=str(out_png))
                print(
                    f"[judge] HYPER ATTACK PASS {def_id} ({faction}): phase={info['phase']} "
                    f"dim={info['naturalWidth']}x{info['naturalHeight']} -> {out_png.name}"
                )

                # Dismiss modal cleanly and wait for it to unmount before next clash
                page.keyboard.press("Escape")
                page.wait_for_selector(".bt-clash-overlay", state="detached", timeout=8000)

            # (c) Trigger Human Form attack (isHyperscale: false) on APP-GOD-1
            human_def_id, human_faction = "APP-GOD-1", "appla"
            expected_human_atk = f"goddess_{human_faction}_human_atk.webp"
            forbidden_hyper_atk = f"goddess_{human_faction}_hyper_atk.webp"
            h_res = page.evaluate(
                "([id]) => window.__NASDAQIA_DEBUG__.triggerHyperscaleAttackTest(id, { isHyperscale: false, isHit: true, damage: 12 })",
                [human_def_id],
            )
            assert h_res is not None, f"triggerHyperscaleAttackTest(isHyperscale=false) returned null for {human_def_id}"

            page.wait_for_function(
                """(suffix) => {
                    const ov = document.querySelector('.bt-clash-overlay');
                    if (!ov) return false;
                    const phase = ov.getAttribute('data-phase');
                    if (phase !== 'windup' && phase !== 'impact') return false;
                    const img = ov.querySelector('.bt-clash-side--attacker img.bt-sprite-active');
                    return Boolean(img && img.src.endsWith(suffix) && img.complete && img.naturalWidth > 0);
                }""",
                arg=expected_human_atk,
                timeout=8000,
            )
            human_info = page.evaluate(
                """() => {
                    const ov = document.querySelector('.bt-clash-overlay');
                    const img = ov.querySelector('.bt-clash-side--attacker img.bt-sprite-active');
                    return {
                        phase: ov.getAttribute('data-phase'),
                        src: img ? img.src : null,
                        complete: img ? img.complete : false,
                        naturalWidth: img ? img.naturalWidth : 0,
                        naturalHeight: img ? img.naturalHeight : 0,
                        text: ov.innerText || '',
                    };
                }"""
            )
            assert human_info["src"] and human_info["src"].endswith(expected_human_atk), (
                f"Human Form attack expected {expected_human_atk}, got {human_info['src']}"
            )
            assert not human_info["src"].endswith(forbidden_hyper_atk), (
                f"Human Form attack wrongly used Hyperscale sprite: {human_info['src']}"
            )
            assert human_info["complete"] and human_info["naturalWidth"] > 0
            assert_no_emojis(human_info["text"], "BattleClashModal HUMAN ATTACK")
            print(
                f"[judge] HUMAN ATTACK PASS {human_def_id}: used {expected_human_atk} "
                f"(phase={human_info['phase']}, dim={human_info['naturalWidth']}x{human_info['naturalHeight']})"
            )
            page.keyboard.press("Escape")
            page.wait_for_selector(".bt-clash-overlay", state="detached", timeout=8000)

            # (e) Verify Codex "HS Attack" preview renders the new sprite cleanly with 0 emojis
            codex_btn = page.get_by_role("button", name=re.compile(r"Codex", re.I)).first
            codex_btn.click()
            hs_atk_btn = page.get_by_role("button", name=re.compile(r"HS Attack|Hyper Attack", re.I)).first
            hs_atk_btn.wait_for(state="visible", timeout=8000)
            hs_atk_btn.click()
            page.wait_for_function(
                """() => {
                    const imgs = Array.from(document.querySelectorAll('img'));
                    return imgs.some(
                        (im) => /goddess_[a-z]+_hyper_atk\\.webp$/.test(im.src) && im.complete && im.naturalWidth > 0
                    );
                }""",
                timeout=8000,
            )
            codex_text = page.locator("body").inner_text()
            assert_no_emojis(codex_text, "CodexScreen HS Attack")
            codex_img_info = page.evaluate(
                """() => {
                    const im = Array.from(document.querySelectorAll('img')).find((i) =>
                        /goddess_[a-z]+_hyper_atk\\.webp$/.test(i.src)
                    );
                    return im ? { src: im.src, w: im.naturalWidth, h: im.naturalHeight } : null;
                }"""
            )
            print(f"[judge] CODEX PASS: HS Attack rendered {codex_img_info}")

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
