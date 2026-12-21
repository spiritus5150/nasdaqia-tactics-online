#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.15.1 — Permanent Trader Handle Lock & Unified Version Audit.

Verifies against built dist/ served under /nasdaqia-tactics-online/:
1. EnterExchangeScreen displays v1.15.1 (not v1.4).
2. TitleScreen displays v1.15.1 (not v1.12).
3. RankingsModal (Leaderboard menu) displays v1.15.1 (not v1.1.0).
4. AccountModal unlocked flow:
   - Shows permanent handle warning banner.
   - Submitting a handle opens confirmation box (`trader-handle-confirm-box`) with warning.
   - Clicking `Go Back` returns to editable input without locking.
   - Re-submitting and clicking `Confirm Permanent Handle` locks the handle (`trader-handle-locked` with `LOCKED` badge) and removes the edit form.
5. Zero console errors, zero page errors, zero failed local asset requests, zero Unicode emojis.
"""

import http.server
import os
import re
import socketserver
import sys
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parents[2]
DIST_DIR = REPO_ROOT / "dist"
SCRATCH_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/v1_15_1"
)
SCRATCH_DIR.mkdir(parents=True, exist_ok=True)

EMOJI_RE = re.compile(r"[\U0001F300-\U0001FAFF\u2600-\u27BF]")


class SubpathHandler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path: str) -> str:
        clean = path.split("?", 1)[0].split("#", 1)[0]
        prefix = "/nasdaqia-tactics-online"
        if clean == prefix or clean == prefix + "/":
            rel = "index.html"
        elif clean.startswith(prefix + "/"):
            rel = clean[len(prefix) + 1 :]
        else:
            rel = clean.lstrip("/")
        return str((DIST_DIR / rel).resolve())

    def log_message(self, format: str, *args) -> None:
        pass


def start_server():
    httpd = socketserver.TCPServer(("127.0.0.1", 0), SubpathHandler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


def assert_no_emojis(page, context_label: str) -> None:
    text = page.evaluate("() => document.body.innerText || ''")
    m = EMOJI_RE.search(text)
    assert not m, f"Found unexpected Unicode emoji {m.group(0)!r} in {context_label}"


def main() -> int:
    assert DIST_DIR.is_dir(), f"dist/ missing at {DIST_DIR}; run build first"
    httpd, port = start_server()
    base_url = f"http://127.0.0.1:{port}/nasdaqia-tactics-online/"

    console_errors: list[str] = []
    page_errors: list[str] = []
    failed_local: list[str] = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(
                viewport={"width": 1280, "height": 800},
                ignore_https_errors=True,
            )
            page = context.new_page()

            # Keep headless audit strictly self-contained against local dist/
            page.route(
                re.compile(r"^https?://(?!127\.0\.0\.1)"),
                lambda route: route.fulfill(status=204, body=""),
            )

            page.on(
                "console",
                lambda msg: console_errors.append(msg.text)
                if msg.type == "error"
                else None,
            )
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on(
                "response",
                lambda res: failed_local.append(f"{res.status} {res.url}")
                if res.url.startswith(f"http://127.0.0.1:{port}/") and res.status >= 400
                else None,
            )

            # 1. Enter Stock Exchange screen -> v1.15.1
            page.goto(base_url, wait_until="networkidle")
            page.wait_for_selector('[data-testid="enter-exchange-btn"]', timeout=15000)
            enter_subtag = page.locator(".enter-exchange-subtag").inner_text().strip()
            print(f"[EnterExchange] subtag = {enter_subtag!r}")
            assert "v1.15.1" in enter_subtag.lower(), f"Expected v1.15.1 on EnterExchangeScreen, got {enter_subtag!r}"
            assert "v1.4" not in enter_subtag.lower()
            assert_no_emojis(page, "EnterExchangeScreen")
            page.screenshot(path=str(SCRATCH_DIR / "01_enter_exchange.png"))

            # 2. Enter main menu -> TitleScreen displays v1.15.1
            page.click('[data-testid="enter-exchange-muted-btn"]')
            page.wait_for_selector('[data-testid="title-rank-pill"]', timeout=15000)
            title_subtag = page.locator(".title-subtag").inner_text().strip()
            print(f"[TitleScreen] subtag = {title_subtag!r}")
            assert "v1.15.1" in title_subtag.lower(), f"Expected v1.15.1 on TitleScreen, got {title_subtag!r}"
            assert "v1.12" not in title_subtag.lower()
            assert_no_emojis(page, "TitleScreen")

            # 3. Open Rankings / Leaderboard modal -> displays v1.15.1 (not v1.1.0)
            page.click('[data-testid="title-rank-pill"]')
            page.wait_for_selector('[data-testid="rankings-modal"]', timeout=10000)
            rankings_text = page.locator('[data-testid="rankings-modal"]').inner_text()
            assert "v1.15.1" in rankings_text.lower(), "Expected v1.15.1 in RankingsModal"
            assert "v1.1.0" not in rankings_text.lower(), "Stale v1.1.0 still shown in RankingsModal"
            print("[RankingsModal] Verified v1.15.1 (no v1.1.0)")
            assert_no_emojis(page, "RankingsModal")
            page.screenshot(path=str(SCRATCH_DIR / "02_rankings_modal.png"))
            page.keyboard.press("Escape")
            page.wait_for_selector('[data-testid="rankings-modal"]', state="detached", timeout=5000)

            # 4. Simulate signed-in user with unlocked handle via debug helper
            ok = page.evaluate(
                "() => window.__NASDAQIA_DEBUG__.setMockAccountForTest({ signedIn: true, handle: 'NewTrader', handleLocked: false })"
            )
            assert ok is True, "setMockAccountForTest failed"

            page.click('[data-testid="title-account-btn"]')
            page.wait_for_selector('[data-testid="account-modal"]', timeout=10000)
            account_text = page.locator('[data-testid="account-modal"]').inner_text()
            assert "v1.15.1" in account_text, "Expected v1.15.1 in AccountModal"
            assert "permanent for now" in account_text.lower(), "Missing permanent handle warning banner"
            assert page.locator('[data-testid="trader-handle-form"]').is_visible()
            assert page.locator('[data-testid="trader-handle-locked"]').count() == 0
            page.screenshot(path=str(SCRATCH_DIR / "03_account_unlocked.png"))

            # Step 4a: Enter handle and click Continue -> confirmation box appears
            page.fill('[data-testid="trader-handle-input"]', "AlphaBull_99")
            page.click('[data-testid="trader-handle-save-btn"]')
            page.wait_for_selector('[data-testid="trader-handle-confirm-box"]', timeout=5000)
            confirm_text = page.locator('[data-testid="trader-handle-confirm-box"]').inner_text()
            assert "@AlphaBull_99" in confirm_text
            assert "permanent for now" in confirm_text.lower()
            print("[AccountModal] Confirmation dialog visible with @AlphaBull_99")
            assert_no_emojis(page, "AccountModal confirm")
            page.screenshot(path=str(SCRATCH_DIR / "04_account_confirm.png"))

            # Step 4b: Click Go Back -> editable form returns
            page.click('[data-testid="trader-handle-cancel-btn"]')
            page.wait_for_selector('[data-testid="trader-handle-form"]', timeout=5000)
            assert page.locator('[data-testid="trader-handle-confirm-box"]').count() == 0

            # Step 4c: Change handle and confirm permanently -> locks and removes form
            page.fill('[data-testid="trader-handle-input"]', "WallSt_Legend")
            page.click('[data-testid="trader-handle-save-btn"]')
            page.wait_for_selector('[data-testid="trader-handle-confirm-box"]', timeout=5000)
            page.click('[data-testid="trader-handle-confirm-btn"]')
            page.wait_for_selector('[data-testid="trader-handle-locked"]', timeout=5000)

            assert page.locator('[data-testid="trader-handle-form"]').count() == 0, "Form should be removed after lock"
            assert page.locator('[data-testid="trader-handle-input"]').count() == 0, "Input should be removed after lock"
            locked_text = page.locator('[data-testid="trader-handle-locked"]').inner_text()
            assert "LOCKED" in locked_text
            assert "@WallSt_Legend" in locked_text
            assert "permanently locked" in locked_text.lower()
            print("[AccountModal] Handle permanently locked as @WallSt_Legend with LOCKED badge")
            assert_no_emojis(page, "AccountModal locked")
            page.screenshot(path=str(SCRATCH_DIR / "05_account_locked.png"))

            browser.close()
    finally:
        httpd.shutdown()

    assert not console_errors, f"Console errors: {console_errors}"
    assert not page_errors, f"Page errors: {page_errors}"
    assert not failed_local, f"Failed local requests: {failed_local}"
    print("PASS: v1.15.1 permanent Trader Handle lock & unified version audit passed with 0 errors!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
