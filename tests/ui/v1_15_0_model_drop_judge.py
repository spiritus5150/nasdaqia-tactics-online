#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1.15.0 — Independent Gameplay, Math & Live UI Judge
Verifies against built dist/ served under /nasdaqia-tactics-online/:
  (a) data/sprite_index.json has modelVariants for all 105 multi-model units
      (75 three-model units with '2' & '1', 30 two-model units with '1') and
      sample HTTP 200 checks across all 5 factions.
  (b) Live Skirmish match: pick a 3-model unit and a 2-model unit on the board,
      step HP across exact breakpoints via window.__NASDAQIA_DEBUG__.setUnitHpForTest:
        - 3-model: 100% -> 67% (3m) -> 66% (2m) -> 34% (2m) -> 33% (1m)
        - 2-model: 100% -> 51% (2m) -> 50% (1m)
      Assert board standee liveModels + sprite texture swap (_m2.webp / _m1.webp),
      Selected Unit HUD live models + scaled ATK vs max ATK, and capture screenshots.
  (c) Hover an enemy target to open CombatForecastCard: assert MODEL KO (-1) badge
      appears when attack drops a model, and attacker reduced-ATK chip appears when
      attacker is damaged. Capture screenshot.
  (d) Trigger window.__NASDAQIA_DEBUG__.triggerSquadModelDropTest for:
        - 3-model unit dropping 3 -> 2
        - 3-model unit dropping 2 -> 1
        - 2-model unit dropping 2 -> 1 with a damaged 1/2-model attacker at 50% ATK
      Assert BattleClashModal swaps defender cutout from before -> after reduced-model
      sprite (complete === true && naturalWidth > 0), displays -1 MODEL & reduced
      output % callout, and displays attacker's scaled ATK % readout. Capture impact
      + drain/hold screenshots.
  (e) Open Codex for a 3-model unit and a 2-model unit, toggle model count
      3 -> 2 -> 1 (and 2 -> 1) across Idle / Attack / Reaction, verify images load
      cleanly (naturalWidth > 0) and capture screenshots.
  (f) Assert 0 console errors, 0 page errors, 0 failed local asset requests, and
      0 Unicode emojis in visible DOM text.
"""

from __future__ import annotations

import json
import math
import re
import sys
import urllib.request
from pathlib import Path

from playwright.sync_api import Page, sync_playwright

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "tests" / "ui"))
from responsive_audit import start_server  # noqa: E402

DIST_DIR = REPO_ROOT / "dist"
MOUNT_PREFIX = "/nasdaqia-tactics-online/"
SCRATCH_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/model_drops/ui_judge"
)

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


def verify_sprite_index_and_http(base_url: str) -> dict[str, dict]:
    """Gate 4(a): Verify modelVariants for all 105 multi-model units + HTTP 200 samples across all 5 factions."""
    u_status, u_raw = http_get_bytes(f"{base_url}data/units.json")
    assert u_status == 200, f"units.json HTTP {u_status}"
    units_data = json.loads(u_raw.decode("utf-8"))
    units_list = units_data.get("units", units_data)
    units_by_id = {u["id"]: u for u in units_list}

    s_status, s_raw = http_get_bytes(f"{base_url}data/sprite_index.json")
    assert s_status == 200, f"sprite_index.json HTTP {s_status}"
    sprite_index = json.loads(s_raw.decode("utf-8"))
    sprites_map = sprite_index.get("sprites", sprite_index)

    three_model_units = [u for u in units_list if u.get("models") == 3]
    two_model_units = [u for u in units_list if u.get("models") == 2]
    assert len(three_model_units) == 75, f"Expected 75 3-model units, got {len(three_model_units)}"
    assert len(two_model_units) == 30, f"Expected 30 2-model units, got {len(two_model_units)}"

    total_refs = 0
    for u in three_model_units:
        uid = u["id"]
        entry = sprites_map.get(uid)
        assert entry is not None, f"Missing {uid} in sprite_index.json"
        mv = entry.get("modelVariants")
        assert isinstance(mv, dict), f"Missing modelVariants for 3-model unit {uid}"
        for k in ("2", "1"):
            assert k in mv, f"Missing modelVariants['{k}'] for {uid}"
            for pose, prefix in (("idle", ""), ("attack", "atk_"), ("reaction", "rct_")):
                expected = f"assets/sprites/models/{prefix}{uid}_m{k}.webp"
                actual = mv[k].get(pose)
                assert actual == expected, f"{uid} modelVariants['{k}'].{pose}: got {actual!r}, expected {expected!r}"
                total_refs += 1

    for u in two_model_units:
        uid = u["id"]
        entry = sprites_map.get(uid)
        assert entry is not None, f"Missing {uid} in sprite_index.json"
        mv = entry.get("modelVariants")
        assert isinstance(mv, dict), f"Missing modelVariants for 2-model unit {uid}"
        assert "1" in mv, f"Missing modelVariants['1'] for 2-model unit {uid}"
        for pose, prefix in (("idle", ""), ("attack", "atk_"), ("reaction", "rct_")):
            expected = f"assets/sprites/models/{prefix}{uid}_m1.webp"
            actual = mv["1"].get(pose)
            assert actual == expected, f"{uid} modelVariants['1'].{pose}: got {actual!r}, expected {expected!r}"
            total_refs += 1

    assert total_refs == 540, f"Expected 540 total modelVariant refs, got {total_refs}"

    # Sample HTTP 200 checks across all 5 factions (1 three-model + 1 two-model per faction, all poses)
    factions = ["Appla", "Micro", "Alpha", "Metty", "Nivi"]
    http_checked = 0
    for fac in factions:
        u3 = next(u for u in three_model_units if u["faction"] == fac)
        u2 = next(u for u in two_model_units if u["faction"] == fac)
        for uid, keys in ((u3["id"], ("2", "1")), (u2["id"], ("1",))):
            mv = sprites_map[uid]["modelVariants"]
            for k in keys:
                for pose in ("idle", "attack", "reaction"):
                    rel = mv[k][pose]
                    st, body = http_get_bytes(f"{base_url}{rel}")
                    assert st == 200 and len(body) > 500, f"Bad HTTP {st} / {len(body)}B for {rel}"
                    http_checked += 1

    print(
        f"[judge] Gate 4(a) PASS: 105 multi-model units (75x3m + 30x2m = 540 refs) verified; "
        f"{http_checked} sample WebPs HTTP 200 OK across all 5 factions."
    )
    return units_by_id


def start_skirmish_match(page: Page) -> None:
    """Start a Small-map Open Market (no FoW) Skirmish match and complete deployment."""
    page.get_by_role("button", name="PLAY SKIRMISH").first.click()
    page.wait_for_timeout(400)

    # Select Small (16x16) and Open Market (no Fog of War) so enemies are visible and quickly in range
    small_btn = page.locator(".modal-card button:has-text('Small')").first
    if small_btn.count() > 0 and small_btn.is_visible():
        small_btn.click()
        page.wait_for_timeout(150)
    open_btn = page.locator(".modal-card button:has-text('Open Market')").first
    if open_btn.count() > 0 and open_btn.is_visible():
        open_btn.click()
        page.wait_for_timeout(150)

    enter_pick = page.locator("button:has-text('Enter Blind Pick')").first
    enter_pick.wait_for(state="visible", timeout=8000)
    enter_pick.click()
    page.wait_for_timeout(600)

    # Lock first Goddess
    lock_g = page.locator(".goddess-card button:has-text('Lock ')").first
    lock_g.wait_for(state="visible", timeout=8000)
    lock_g.click()
    page.wait_for_timeout(600)

    # Lock Army & Deploy
    lock_army = page.locator("button:has-text('Lock Army & Deploy')").first
    lock_army.wait_for(state="visible", timeout=8000)
    lock_army.click()
    page.wait_for_timeout(900)

    # Auto-place & Lock Deploy
    deploy_banner = page.locator("#deploy-banner")
    deploy_banner.wait_for(state="visible", timeout=10000)
    deploy_banner.locator("button:has-text('Auto')").first.click()
    page.wait_for_timeout(350)
    deploy_banner.locator("button:has-text('Lock Deploy')").first.click()
    page.wait_for_timeout(1200)

    # Wait for standee stats to populate
    page.wait_for_function(
        "() => Array.isArray(window.__NASDAQIA_STANDEE_STATS__) && window.__NASDAQIA_STANDEE_STATS__.length >= 4",
        timeout=10000,
    )


def select_p1_unit_by_models(page: Page, target_base_models: int, units_by_id: dict[str, dict]) -> dict:
    """Cycle with Tab until a p1 unit with target_base_models is selected in #unit-dock."""
    stats = page.evaluate("() => window.__NASDAQIA_STANDEE_STATS__ || []")
    p1_candidates = [
        s for s in stats
        if str(s["instanceId"]).startswith("p1") and s["baseModels"] == target_base_models
    ]
    assert p1_candidates, f"No p1 unit with baseModels={target_base_models} found on board: {stats}"

    for _ in range(25):
        page.keyboard.press("Tab")
        page.wait_for_timeout(200)
        dock_info = page.evaluate(
            """() => {
                const dock = document.querySelector('#unit-dock');
                if (!dock) return null;
                const nameEl = dock.querySelector('.dock-unit-name');
                const modelsPill = dock.querySelector('[data-testid="unit-models-pill"]');
                const atkEl = dock.querySelector('[data-testid="dock-stat-atk"]');
                const portrait = dock.querySelector('.dock-portrait img');
                const hpChip = Array.from(dock.querySelectorAll('.dock-stat-chip'))
                    .find(el => (el.textContent || '').trim().startsWith('HP'));
                return {
                    name: nameEl ? nameEl.textContent.trim() : '',
                    modelsText: modelsPill ? modelsPill.textContent.trim() : '',
                    atkText: atkEl ? atkEl.textContent.trim() : '',
                    hpText: hpChip ? hpChip.textContent.trim() : '',
                    portraitSrc: portrait ? portrait.getAttribute('src') : '',
                };
            }"""
        )
        if dock_info and f"/{target_base_models}" in dock_info["modelsText"]:
            # Match instanceId by defId name
            for cand in p1_candidates:
                u_def = units_by_id.get(cand["defId"], {})
                if u_def.get("name") == dock_info["name"]:
                    return {
                        "instanceId": cand["instanceId"],
                        "defId": cand["defId"],
                        "name": dock_info["name"],
                        "maxHp": u_def["hp"],
                        "baseAtk": u_def["atk"],
                        "baseModels": target_base_models,
                    }
    raise AssertionError(f"Could not Tab-select a p1 {target_base_models}-model unit")


def read_hud_and_standee(page: Page, instance_id: str) -> dict:
    return page.evaluate(
        """(uid) => {
            const stats = window.__NASDAQIA_STANDEE_STATS__ || [];
            const st = stats.find(s => s.instanceId === uid) || null;
            const dock = document.querySelector('#unit-dock');
            const modelsPill = dock ? dock.querySelector('[data-testid="unit-models-pill"]') : null;
            const atkEl = dock ? dock.querySelector('[data-testid="dock-stat-atk"]') : null;
            const portrait = dock ? dock.querySelector('.dock-portrait img') : null;
            return {
                standee: st,
                modelsText: modelsPill ? modelsPill.textContent.trim() : '',
                modelsClass: modelsPill ? modelsPill.className : '',
                atkText: atkEl ? atkEl.textContent.trim() : '',
                portraitSrc: portrait ? portrait.getAttribute('src') || '' : '',
                portraitLoaded: portrait ? (portrait.complete && portrait.naturalWidth > 0) : false,
                dockText: dock ? dock.innerText : '',
            };
        }""",
        instance_id,
    )


def verify_board_and_hud_breakpoints(
    page: Page, units_by_id: dict[str, dict], loaded_model_urls: set[str]
) -> tuple[dict, dict]:
    """Gate 4(b): Step 3-model and 2-model units across exact HP breakpoints."""
    # Switch to top-down or orbit cam so standees are large and clear in screenshots
    page.keyboard.press("2")
    page.wait_for_timeout(500)

    # --- 3-MODEL UNIT ---
    u3 = select_p1_unit_by_models(page, 3, units_by_id)
    max_hp = u3["maxHp"]
    uid = u3["instanceId"]
    def_id = u3["defId"]
    print(f"[judge] Selected 3-model unit: {uid} ({def_id} - {u3['name']}, maxHp={max_hp}, baseAtk={u3['baseAtk']})")

    # Exact breakpoints: 100% -> 67% (3m) -> 66% (2m) -> 34% (2m) -> 33% (1m)
    hp_100 = max_hp
    hp_67 = math.ceil(max_hp * 0.67)
    hp_66 = hp_67 - 1
    hp_34 = math.ceil(max_hp * 0.34)
    hp_33 = hp_34 - 1

    steps_3m = [
        ("100%", hp_100, 3, "100% ATK", None, "board_hud_3m_full.png"),
        ("67%", hp_67, 3, "100% ATK", None, None),
        ("66%", hp_66, 2, "67% ATK", f"{def_id}_m2.webp", "board_hud_3m_to_2m.png"),
        ("34%", hp_34, 2, "67% ATK", f"{def_id}_m2.webp", None),
        ("33%", hp_33, 1, "33% ATK", f"{def_id}_m1.webp", "board_hud_3m_to_1m.png"),
    ]

    for label, hp_val, exp_models, exp_atk_pct, exp_suffix, shot_name in steps_3m:
        ok = page.evaluate("([id, hp]) => window.__NASDAQIA_DEBUG__.setUnitHpForTest(id, hp)", [uid, hp_val])
        assert ok is True, f"setUnitHpForTest({uid}, {hp_val}) returned {ok}"
        page.wait_for_timeout(350)
        info = read_hud_and_standee(page, uid)
        assert info["standee"] is not None, f"Standee {uid} missing"
        assert info["standee"]["liveModels"] == exp_models, (
            f"3m step {label} (hp={hp_val}/{max_hp}): standee liveModels={info['standee']['liveModels']}, expected {exp_models}"
        )
        assert f"MODELS {exp_models}/3 ({exp_atk_pct})" in info["modelsText"], (
            f"3m step {label}: HUD pill mismatch: {info['modelsText']!r}"
        )
        assert info["portraitLoaded"], f"3m step {label}: HUD portrait not loaded: {info['portraitSrc']}"
        if exp_suffix:
            assert info["portraitSrc"].endswith(exp_suffix), (
                f"3m step {label}: expected HUD portrait suffix {exp_suffix}, got {info['portraitSrc']!r}"
            )
            assert any(url.endswith(exp_suffix) for url in loaded_model_urls), (
                f"3m step {label}: expected board/HUD texture request ending with {exp_suffix}"
            )
            assert "pill-warn" in info["modelsClass"], f"3m step {label}: expected pill-warn class on damaged unit"
        else:
            assert "pill-bull" in info["modelsClass"], f"3m step {label}: expected pill-bull class on full-model unit"

        assert_no_emojis(info["dockText"], f"HUD 3m {label}")
        if shot_name:
            page.screenshot(path=str(SCRATCH_DIR / shot_name))
        print(
            f"[judge] 3m {label} (HP {hp_val}/{max_hp}): liveModels={exp_models}, "
            f"HUD={info['modelsText']!r}, ATK={info['atkText']!r}, portrait={Path(info['portraitSrc']).name}"
        )

    # Restore 3-model unit to 2m (or full) before checking 2-model unit
    page.evaluate("([id, hp]) => window.__NASDAQIA_DEBUG__.setUnitHpForTest(id, hp)", [uid, max_hp])
    page.wait_for_timeout(200)

    # --- 2-MODEL UNIT ---
    u2 = select_p1_unit_by_models(page, 2, units_by_id)
    max_hp2 = u2["maxHp"]
    uid2 = u2["instanceId"]
    def_id2 = u2["defId"]
    print(f"[judge] Selected 2-model unit: {uid2} ({def_id2} - {u2['name']}, maxHp={max_hp2}, baseAtk={u2['baseAtk']})")

    hp2_100 = max_hp2
    hp2_51 = math.ceil(max_hp2 * 0.51)
    hp2_50 = hp2_51 - 1

    steps_2m = [
        ("100%", hp2_100, 2, "100% ATK", None, None),
        ("51%", hp2_51, 2, "100% ATK", None, None),
        ("50%", hp2_50, 1, "50% ATK", f"{def_id2}_m1.webp", "board_hud_2m_to_1m.png"),
    ]

    for label, hp_val, exp_models, exp_atk_pct, exp_suffix, shot_name in steps_2m:
        ok = page.evaluate("([id, hp]) => window.__NASDAQIA_DEBUG__.setUnitHpForTest(id, hp)", [uid2, hp_val])
        assert ok is True, f"setUnitHpForTest({uid2}, {hp_val}) returned {ok}"
        page.wait_for_timeout(350)
        info = read_hud_and_standee(page, uid2)
        assert info["standee"] is not None, f"Standee {uid2} missing"
        assert info["standee"]["liveModels"] == exp_models, (
            f"2m step {label} (hp={hp_val}/{max_hp2}): standee liveModels={info['standee']['liveModels']}, expected {exp_models}"
        )
        assert f"MODELS {exp_models}/2 ({exp_atk_pct})" in info["modelsText"], (
            f"2m step {label}: HUD pill mismatch: {info['modelsText']!r}"
        )
        assert info["portraitLoaded"], f"2m step {label}: HUD portrait not loaded: {info['portraitSrc']}"
        if exp_suffix:
            assert info["portraitSrc"].endswith(exp_suffix), (
                f"2m step {label}: expected HUD portrait suffix {exp_suffix}, got {info['portraitSrc']!r}"
            )
            assert any(url.endswith(exp_suffix) for url in loaded_model_urls), (
                f"2m step {label}: expected board/HUD texture request ending with {exp_suffix}"
            )
        assert_no_emojis(info["dockText"], f"HUD 2m {label}")
        if shot_name:
            page.screenshot(path=str(SCRATCH_DIR / shot_name))
        print(
            f"[judge] 2m {label} (HP {hp_val}/{max_hp2}): liveModels={exp_models}, "
            f"HUD={info['modelsText']!r}, ATK={info['atkText']!r}, portrait={Path(info['portraitSrc']).name}"
        )

    print("[judge] Gate 4(b) PASS: 3-model & 2-model board standee swaps + HUD breakpoints verified.")
    return u3, u2


def verify_combat_forecast_card(page: Page, units_by_id: dict[str, dict]) -> None:
    """Gate 4(c): Advance turns if needed so an enemy is in range, hover to open CombatForecastCard,
    assert MODEL KO (-1) pill and damaged attacker SQUAD X/Y · Z% ATK chip."""
    # Switch to top-down camera (1) for predictable canvas hover scanning
    page.keyboard.press("1")
    page.wait_for_timeout(500)

    def scan_for_forecast() -> dict | None:
        return page.evaluate(
            """async () => {
                const canvas = document.querySelector('canvas');
                if (!canvas) return null;
                const box = canvas.getBoundingClientRect();
                const cols = 10;
                const rows = 7;
                for (let r = 1; r < rows; r++) {
                    for (let c = 1; c < cols; c++) {
                        const x = box.left + box.width * (c / cols);
                        const y = box.top + box.height * (r / rows);
                        canvas.dispatchEvent(new PointerEvent('pointermove', {
                            clientX: x,
                            clientY: y,
                            bubbles: true,
                            pointerType: 'mouse',
                        }));
                        await new Promise(res => setTimeout(res, 5));
                        const card = document.querySelector('.forecast-card');
                        if (card && card.getBoundingClientRect().width > 0) {
                            const text = card.innerText || '';
                            if (text.includes('MODELS ')) {
                                return { x, y, text };
                            }
                        }
                    }
                }
                return null;
            }"""
        )

    def advance_one_turn(round_idx: int) -> None:
        end_btn = page.locator("button.btn-endturn").first
        if not end_btn.is_enabled():
            return
        print(f"[judge] Advancing turn {round_idx} so AI units march into attack range...")
        end_btn.click()
        # Wait for AI turn to begin and then finish (dismissing any battle clash modals)
        page.wait_for_timeout(1200)
        page.wait_for_function(
            """() => {
                const clash = document.querySelector('.bt-clash-overlay');
                if (clash) clash.click();
                const btn = document.querySelector('button.btn-endturn');
                return btn && !btn.disabled && (btn.textContent || '').includes('END TURN');
            }""",
            timeout=35000,
        )
        page.wait_for_timeout(300)

    found = None
    # Advance 2 turns first so AI units march into attack range on Small 16x16 Open Market
    advance_one_turn(1)
    advance_one_turn(2)

    for turn_attempt in range(4):
        stats = page.evaluate("() => window.__NASDAQIA_STANDEE_STATS__ || []")
        p1_multi = [s for s in stats if str(s["instanceId"]).startswith("p1") and s["baseModels"] > 1]
        print(f"[judge] Scanning {len(p1_multi)} p1 multi-model units for attackable enemy (attempt {turn_attempt + 1})...")
        for _ in range(min(5, max(2, len(p1_multi)))):
            page.keyboard.press("Tab")
            page.wait_for_timeout(120)
            dock_models = page.evaluate(
                """() => document.querySelector('#unit-dock [data-testid="unit-models-pill"]')?.textContent?.trim() || ''"""
            )
            if not dock_models:
                continue
            found = scan_for_forecast()
            if found:
                break
        if found:
            break
        advance_one_turn(turn_attempt + 3)

    assert found is not None, "Could not open CombatForecastCard against a multi-model enemy in Skirmish"

    # Now identify the currently selected attacker and the hovered defender so we can tune HP if needed
    # to guarantee BOTH: (1) attacker is damaged (reduced ATK chip) and (2) defender drops a model non-lethally (MODEL KO (-1))
    atk_name = page.evaluate(
        "() => document.querySelector('#unit-dock .dock-unit-name')?.textContent?.trim() || ''"
    )
    stats = page.evaluate("() => window.__NASDAQIA_STANDEE_STATS__ || []")
    atk_stat = next(
        (
            s for s in stats
            if str(s["instanceId"]).startswith("p1")
            and units_by_id.get(s["defId"], {}).get("name") == atk_name
        ),
        None,
    )
    assert atk_stat is not None, f"Could not resolve selected attacker {atk_name!r} in standee stats"
    atk_def = units_by_id[atk_stat["defId"]]
    # Damage attacker to 1 model down (e.g. 66% for 3m, 50% for 2m)
    atk_dmg_hp = (
        math.ceil(atk_def["hp"] * 0.67) - 1
        if atk_def["models"] == 3
        else math.ceil(atk_def["hp"] * 0.51) - 1
    )
    page.evaluate(
        "([id, hp]) => window.__NASDAQIA_DEBUG__.setUnitHpForTest(id, hp)",
        [atk_stat["instanceId"], atk_dmg_hp],
    )
    page.wait_for_timeout(200)

    # Re-hover to read updated forecast card and identify defender
    page.mouse.move(found["x"] + 1, found["y"] + 1)
    page.mouse.move(found["x"], found["y"])
    page.wait_for_timeout(250)

    def read_forecast() -> dict:
        return page.evaluate(
            """() => {
                const card = document.querySelector('.forecast-card');
                if (!card) return null;
                const ko = card.querySelector('[data-testid="forecast-model-ko-pill"]');
                const delta = card.querySelector('[data-testid="forecast-models-delta"]');
                const atkChip = card.querySelector('[data-testid="forecast-attacker-squad-chip"]');
                const strongs = Array.from(card.querySelectorAll('strong')).map(s => (s.textContent || '').trim());
                return {
                    text: card.innerText || '',
                    koText: ko ? ko.textContent.trim() : '',
                    deltaText: delta ? delta.textContent.trim() : '',
                    atkChipText: atkChip ? atkChip.textContent.trim() : '',
                    strongs,
                };
            }"""
        )

    fc = read_forecast()
    assert fc is not None, "Forecast card disappeared after damaging attacker"

    # If MODEL KO (-1) isn't already triggered (e.g. damage was too small or lethal), set defender HP right at the upper breakpoint
    if "MODEL KO (-" not in fc["koText"]:
        def_name = fc["strongs"][1] if len(fc["strongs"]) >= 2 else ""
        def_stat = next(
            (
                s for s in stats
                if str(s["instanceId"]).startswith("p2")
                and units_by_id.get(s["defId"], {}).get("name") == def_name
            ),
            None,
        )
        if def_stat:
            def_def = units_by_id[def_stat["defId"]]
            # Set defender HP just above its first model-drop threshold so even 1+ non-lethal damage drops a model
            def_bp_hp = (
                math.ceil(def_def["hp"] * 0.67)
                if def_def["models"] == 3
                else math.ceil(def_def["hp"] * 0.51)
            )
            page.evaluate(
                "([id, hp]) => window.__NASDAQIA_DEBUG__.setUnitHpForTest(id, hp)",
                [def_stat["instanceId"], def_bp_hp],
            )
            page.wait_for_timeout(200)
            page.mouse.move(found["x"] + 1, found["y"] + 1)
            page.mouse.move(found["x"], found["y"])
            page.wait_for_timeout(250)
            fc = read_forecast()

    assert fc is not None, "Forecast card not visible for final assertion"
    assert "MODEL KO (-" in fc["koText"], f"Expected MODEL KO pill in forecast card, got: {fc}"
    assert "SQUAD " in fc["atkChipText"] and "% ATK" in fc["atkChipText"], (
        f"Expected attacker reduced-ATK chip in forecast card, got: {fc}"
    )
    assert "MODELS " in fc["deltaText"], f"Expected MODELS delta in forecast card, got: {fc}"
    assert_no_emojis(fc["text"], "CombatForecastCard")

    page.screenshot(path=str(SCRATCH_DIR / "combat_forecast_model_ko.png"))
    print(
        f"[judge] Gate 4(c) PASS: CombatForecastCard verified — "
        f"delta={fc['deltaText']!r}, ko={fc['koText']!r}, atkChip={fc['atkChipText']!r}"
    )


def verify_battle_clash_model_drops(page: Page, base_url: str, units_by_id: dict[str, dict]) -> None:
    """Gate 4(d): Test BattleClashModal via triggerSquadModelDropTest for 3->2, 2->1 (3m),
    and 2->1 (2m) with damaged 1/2-model attacker at 50% ATK (on TitleScreen to avoid WebGL frame contention)."""
    page.goto(base_url, wait_until="networkidle")
    page.wait_for_function(
        "() => Boolean(window.__NASDAQIA_DEBUG__ && window.__NASDAQIA_DEBUG__.getSpriteIndex())",
        timeout=15000,
    )
    enter_btn = page.get_by_role("button", name=re.compile(r"Enter|Exchange|Start|Play", re.I)).first
    if enter_btn.is_visible() and "SKIRMISH" not in (enter_btn.inner_text() or "").upper():
        enter_btn.click()
    page.wait_for_selector("button:has-text('Codex')", timeout=10000)

    u_app3 = units_by_id["APP-SOL-1"]
    u_mic3 = units_by_id["MIC-SOL-1"]
    u_niv2 = next(u for u in units_by_id.values() if u["faction"] == "Nivi" and u["models"] == 2)
    u_alp2 = next(u for u in units_by_id.values() if u["faction"] == "Alpha" and u["models"] == 2)
    assert u_app3["models"] == 3 and u_mic3["models"] == 3
    assert u_niv2["models"] == 2 and u_alp2["models"] == 2

    cases = [
        {
            "label": "3m_3to2",
            "defId": u_app3["id"],
            "opts": {
                "atkDefId": "NIV-SOL-3",
                "defHpBefore": u_app3["hp"],
                "damage": u_app3["hp"] - (math.ceil(u_app3["hp"] * 0.67) - 1),
                "isHit": True,
            },
            "exp_def_after_suffix": "_m2.webp",
            "exp_drop_badge": "-1 MODEL · 67% ATK",
            "exp_atk_chip_substr": "100%",
            "impact_shot": "clash_3to2_impact.png",
            "drain_shot": "clash_3to2_drain.png",
        },
        {
            "label": "3m_2to1",
            "defId": u_mic3["id"],
            "opts": {
                "atkDefId": "APP-SOL-3",
                "defHpBefore": math.ceil(u_mic3["hp"] * 0.67) - 1,
                "damage": (math.ceil(u_mic3["hp"] * 0.67) - 1) - (math.ceil(u_mic3["hp"] * 0.34) - 1),
                "isHit": True,
            },
            "exp_def_after_suffix": "_m1.webp",
            "exp_drop_badge": "-1 MODEL · 33% ATK",
            "exp_atk_chip_substr": "100%",
            "impact_shot": None,
            "drain_shot": "clash_2to1_from3_drain.png",
        },
        {
            "label": "2m_2to1_damaged_atk",
            "defId": u_niv2["id"],
            "opts": {
                "atkDefId": u_alp2["id"],
                "atkHp": math.ceil(u_alp2["hp"] * 0.51) - 1,
                "defHpBefore": u_niv2["hp"],
                "damage": u_niv2["hp"] - (math.ceil(u_niv2["hp"] * 0.51) - 1),
                "isHit": True,
            },
            "exp_def_after_suffix": "_m1.webp",
            "exp_drop_badge": "-1 MODEL · 50% ATK",
            "exp_atk_chip_substr": "50%",
            "impact_shot": None,
            "drain_shot": "clash_2model_2to1_damaged_atk_drain.png",
        },
    ]

    for case in cases:
        # If an impact screenshot is requested, trigger once specifically to capture windup/impact
        if case["impact_shot"]:
            res_imp = page.evaluate(
                "([defId, opts]) => window.__NASDAQIA_DEBUG__.triggerSquadModelDropTest(defId, opts)",
                [case["defId"], case["opts"]],
            )
            assert res_imp is not None, f"triggerSquadModelDropTest (impact) returned null for {case['label']}"
            page.wait_for_function(
                """() => {
                    const ov = document.querySelector('.bt-clash-overlay');
                    if (!ov) return false;
                    const ph = ov.getAttribute('data-phase');
                    return ph === 'windup' || ph === 'impact';
                }""",
                polling=20,
                timeout=8000,
            )
            page.screenshot(path=str(SCRATCH_DIR / case["impact_shot"]))
            if page.locator(".bt-clash-overlay").count() > 0:
                page.keyboard.press("Escape")
            page.wait_for_selector(".bt-clash-overlay", state="detached", timeout=8000)
            page.wait_for_timeout(150)

        # Trigger clash for drain/hold model-drop verification
        res = page.evaluate(
            "([defId, opts]) => window.__NASDAQIA_DEBUG__.triggerSquadModelDropTest(defId, opts)",
            [case["defId"], case["opts"]],
        )
        assert res is not None, f"triggerSquadModelDropTest returned null for {case['label']}"

        # Wait for drain/hold phase where defender swaps to reduced-model cutout & displays drop badge
        page.wait_for_function(
            """(afterSuffix) => {
                const ov = document.querySelector('.bt-clash-overlay');
                if (!ov) return false;
                const ph = ov.getAttribute('data-phase');
                if (ph !== 'drain' && ph !== 'hold') return false;
                const img = ov.querySelector('.bt-clash-side--defender img.bt-sprite-active');
                const badge = ov.querySelector('.bt-clash-side--defender .bt-model-drop-badge');
                return Boolean(
                    img && img.src.endsWith(afterSuffix) && img.complete && img.naturalWidth > 0 && badge
                );
            }""",
            arg=case["exp_def_after_suffix"],
            polling=20,
            timeout=10000,
        )

        info = page.evaluate(
            """() => {
                const ov = document.querySelector('.bt-clash-overlay');
                const defImg = ov.querySelector('.bt-clash-side--defender img.bt-sprite-active');
                const atkImg = ov.querySelector('.bt-clash-side--attacker img.bt-sprite-active');
                const badge = ov.querySelector('.bt-clash-side--defender .bt-model-drop-badge');
                const atkChip = ov.querySelector('.bt-clash-side--attacker .bt-atk-power-chip');
                return {
                    phase: ov.getAttribute('data-phase'),
                    defSrc: defImg ? defImg.src : '',
                    defLoaded: defImg ? (defImg.complete && defImg.naturalWidth > 0) : false,
                    defDim: defImg ? [defImg.naturalWidth, defImg.naturalHeight] : [0, 0],
                    atkSrc: atkImg ? atkImg.src : '',
                    atkLoaded: atkImg ? (atkImg.complete && atkImg.naturalWidth > 0) : false,
                    badgeText: badge ? badge.textContent.trim() : '',
                    atkChipText: atkChip ? atkChip.textContent.trim() : '',
                    text: ov.innerText || '',
                };
            }"""
        )
        assert info["defLoaded"] and info["defSrc"].endswith(case["exp_def_after_suffix"]), (
            f"{case['label']}: defender cutout mismatch: {info}"
        )
        assert info["atkLoaded"], f"{case['label']}: attacker cutout not loaded: {info}"
        assert case["exp_drop_badge"] in info["badgeText"], (
            f"{case['label']}: expected drop badge {case['exp_drop_badge']!r}, got {info['badgeText']!r}"
        )
        assert case["exp_atk_chip_substr"] in info["atkChipText"], (
            f"{case['label']}: expected attacker ATK chip containing {case['exp_atk_chip_substr']!r}, got {info['atkChipText']!r}"
        )
        assert_no_emojis(info["text"], f"BattleClashModal {case['label']}")

        page.screenshot(path=str(SCRATCH_DIR / case["drain_shot"]))
        print(
            f"[judge] Clash {case['label']} PASS: phase={info['phase']}, "
            f"def={Path(info['defSrc']).name} ({info['defDim'][0]}x{info['defDim'][1]}), "
            f"badge={info['badgeText']!r}, atkChip={info['atkChipText']!r}"
        )

        # Dismiss modal if still mounted and wait for unmount
        if page.locator(".bt-clash-overlay").count() > 0:
            page.keyboard.press("Escape")
        page.wait_for_selector(".bt-clash-overlay", state="detached", timeout=8000)
        page.wait_for_timeout(150)

    print("[judge] Gate 4(d) PASS: All 3 BattleClashModal squad model drop scenes verified.")


def verify_codex_model_toggles(page: Page, base_url: str, units_by_id: dict[str, dict]) -> None:
    """Gate 4(e): Open Codex for a 3-model unit and a 2-model unit, toggle 3->2->1 across Idle/Attack/Reaction."""
    page.wait_for_selector("button:has-text('Codex')", timeout=10000)
    page.locator("button:has-text('Codex')").first.click()
    page.wait_for_timeout(600)

    def check_codex_unit(unit_id: str, unit_name: str, model_counts: list[int], shot_target: tuple[int, str, str]) -> None:
        # Use search input if present, else click matching list item
        search = page.locator("input[placeholder*='Search'], input[type='search']").first
        if search.count() > 0 and search.is_visible():
            search.fill(unit_name)
            page.wait_for_timeout(250)
        # Click the unit entry in the codex list
        item = page.locator(f"button:has-text('{unit_name}')").first
        item.wait_for(state="visible", timeout=8000)
        item.click()
        page.wait_for_timeout(300)

        for pose_label in ("Idle", "Attack", "Reaction"):
            pose_btn = page.get_by_role("button", name=re.compile(rf"^{pose_label}$", re.I)).first
            pose_btn.click()
            page.wait_for_timeout(200)
            for mc in model_counts:
                m_label = "1 Model" if mc == 1 else f"{mc} Models"
                m_btn = page.locator(f"button:has-text('{m_label}')").first
                m_btn.wait_for(state="visible", timeout=5000)
                m_btn.click()
                page.wait_for_timeout(250)

                # Verify main preview image (largest rendered sprite img, not sidebar thumbnail)
                img_info = page.evaluate(
                    """() => {
                        const imgs = Array.from(document.querySelectorAll('img')).filter(img => {
                            const r = img.getBoundingClientRect();
                            return r.width >= 96 && r.height >= 96 && (img.src || '').includes('/sprites/');
                        }).sort((a, b) => {
                            const ra = a.getBoundingClientRect();
                            const rb = b.getBoundingClientRect();
                            return (rb.width * rb.height) - (ra.width * ra.height);
                        });
                        const img = imgs[0] || null;
                        return img ? {
                            src: img.src,
                            complete: img.complete,
                            naturalWidth: img.naturalWidth,
                            naturalHeight: img.naturalHeight,
                        } : null;
                    }"""
                )
                assert img_info is not None, f"Codex {unit_id} {pose_label} {m_label}: no preview sprite img found"
                assert img_info["complete"] and img_info["naturalWidth"] > 0, (
                    f"Codex {unit_id} {pose_label} {m_label}: broken img {img_info}"
                )
                if mc < max(model_counts):
                    assert f"_m{mc}.webp" in img_info["src"], (
                        f"Codex {unit_id} {pose_label} {m_label}: expected _m{mc}.webp, got {img_info['src']}"
                    )

                if (mc, pose_label) == (shot_target[0], shot_target[1]):
                    page.screenshot(path=str(SCRATCH_DIR / shot_target[2]))

        body_text = page.evaluate("() => document.body.innerText || ''")
        assert_no_emojis(body_text, f"Codex {unit_id}")
        print(f"[judge] Codex {unit_id} ({unit_name}, {model_counts}) x Idle/Attack/Reaction PASS")

    u3 = units_by_id["APP-SOL-1"]
    u2 = next(u for u in units_by_id.values() if u["faction"] == "Nivi" and u["models"] == 2)
    check_codex_unit(u3["id"], u3["name"], [3, 2, 1], (1, "Attack", "codex_3m_1model_attack.png"))
    check_codex_unit(u2["id"], u2["name"], [2, 1], (1, "Reaction", "codex_2m_1model_reaction.png"))

    print("[judge] Gate 4(e) PASS: Codex 3-model & 2-model toggles across Idle/Attack/Reaction verified.")


def main() -> int:
    SCRATCH_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_server(DIST_DIR, mount_prefix=MOUNT_PREFIX)
    base_url = f"http://127.0.0.1:{port}{MOUNT_PREFIX}"
    print(f"[judge] Serving {DIST_DIR} at {base_url}")

    try:
        # Gate 4(a)
        units_by_id = verify_sprite_index_and_http(base_url)

        console_errors: list[str] = []
        external_warnings: list[str] = []
        page_errors: list[str] = []
        failed_requests: list[str] = []
        loaded_model_urls: set[str] = set()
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

            def on_response(resp: object) -> None:
                url = getattr(resp, "url", "")
                status = getattr(resp, "status", 0)
                if url.startswith(local_host):
                    if status >= 400:
                        failed_requests.append(f"HTTP {status}: {url}")
                    elif "/assets/sprites/models/" in url and status == 200:
                        loaded_model_urls.add(url)

            page.on("console", on_console)
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on(
                "requestfailed",
                lambda req: failed_requests.append(f"{req.url}: {req.failure}")
                if req.url.startswith(local_host)
                else None,
            )
            page.on("response", on_response)

            page.goto(base_url, wait_until="networkidle")
            page.wait_for_function(
                "() => Boolean(window.__NASDAQIA_DEBUG__ && window.__NASDAQIA_DEBUG__.getSpriteIndex())",
                timeout=15000,
            )
            # Dismiss splash gate if visible
            enter_btn = page.get_by_role("button", name=re.compile(r"Enter|Exchange|Start|Play", re.I)).first
            if enter_btn.is_visible() and "SKIRMISH" not in (enter_btn.inner_text() or "").upper():
                enter_btn.click()
                page.wait_for_timeout(400)

            # Gate 4(b): Live Skirmish board + HUD breakpoints
            start_skirmish_match(page)
            verify_board_and_hud_breakpoints(page, units_by_id, loaded_model_urls)

            # Gate 4(c): CombatForecastCard with MODEL KO (-1) + damaged attacker chip
            verify_combat_forecast_card(page, units_by_id)

            # Gate 4(d): BattleClashModal squad model drops
            verify_battle_clash_model_drops(page, base_url, units_by_id)

            # Gate 4(e): Codex model count toggles
            verify_codex_model_toggles(page, base_url, units_by_id)

            browser.close()

        # Gate 4(f): Zero console errors, page errors, failed local requests
        if external_warnings:
            print(f"[judge] Ignored {len(external_warnings)} external/font warnings")
        assert not console_errors, f"Console errors: {console_errors}"
        assert not page_errors, f"Page errors: {page_errors}"
        assert not failed_requests, f"Failed local requests: {failed_requests}"

        print(
            f"[judge] Gate 4(f) PASS: 0 console errors, 0 page errors, 0 failed local requests, "
            f"0 Unicode emojis ({len(loaded_model_urls)} unique model-variant WebPs loaded live)."
        )
        print("[judge] ALL GATE 4 CHECKS PASSED.")
        return 0
    finally:
        server.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
