#!/usr/bin/env python3
"""Offline unit tests for scripts/fetch_market.py."""

from __future__ import annotations

import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "scripts"))

import fetch_market as fm  # noqa: E402


SAMPLE_SERIES = {
    "AAPL": [220.0, 222.0, 224.0, 226.0, 228.0, 236.0],   # +3.51% -> bull_surge
    "MSFT": [440.0, 442.0, 444.0, 445.0, 446.0, 452.0],   # +1.35% -> green_day
    "GOOGL": [280.0, 281.0, 280.5, 281.0, 281.0, 281.5],  # +0.18% -> neutral_day
    "META": [710.0, 708.0, 706.0, 704.0, 702.0, 692.0],   # -1.42% -> red_day
    "NVDA": [150.0, 149.0, 148.0, 147.0, 146.0, 140.0],   # -4.11% -> bear_crash
    "^VIX": [19.0, 19.5, 20.0, 21.0, 22.0, 24.5],         # elevated
}


class FetchMarketTests(unittest.TestCase):
    def test_determine_session_calendar_cases(self) -> None:
        # Wed 10:00 ET -> open
        wed_open = dt.datetime(2026, 12, 16, 10, 0, tzinfo=fm.NY_TZ)
        self.assertEqual(fm.determine_session(wed_open, "auto"), ("open", False, False))

        # Wed 16:15 ET -> closed (after-hours)
        wed_close = dt.datetime(2026, 12, 16, 16, 15, tzinfo=fm.NY_TZ)
        self.assertEqual(fm.determine_session(wed_close, "auto"), ("closed", True, False))

        # Fri 16:15 ET -> weekend_closed (NOT holiday)
        fri_close = dt.datetime(2026, 12, 18, 16, 15, tzinfo=fm.NY_TZ)
        self.assertEqual(fm.determine_session(fri_close, "auto"), ("weekend_closed", True, False))
        self.assertEqual(fm.determine_session(fri_close, "close"), ("weekend_closed", True, False))

        # Sat / Sun -> weekend_closed (NOT holiday!)
        sat = dt.datetime(2026, 12, 19, 12, 0, tzinfo=fm.NY_TZ)
        sun = dt.datetime(2026, 12, 20, 12, 0, tzinfo=fm.NY_TZ)
        self.assertEqual(fm.determine_session(sat, "auto"), ("weekend_closed", True, False))
        self.assertEqual(fm.determine_session(sun, "auto"), ("weekend_closed", True, False))

        # Christmas 2026 (Fri Dec 25) & Observed Independence Day 2026 (Fri Jul 3) -> holiday_closed
        xmas = dt.datetime(2026, 12, 25, 11, 0, tzinfo=fm.NY_TZ)
        july4_obs = dt.datetime(2026, 7, 3, 11, 0, tzinfo=fm.NY_TZ)
        self.assertEqual(fm.determine_session(xmas, "auto"), ("holiday_closed", True, True))
        self.assertEqual(fm.determine_session(july4_obs, "auto"), ("holiday_closed", True, True))

    def test_fixture_snapshot_tiers_and_validation(self) -> None:
        now_ny = dt.datetime(2026, 12, 16, 10, 0, tzinfo=fm.NY_TZ)
        snap = fm.build_snapshot(
            series_by_symbol=SAMPLE_SERIES,
            market_date="2026-12-16",
            now_ny=now_ny,
            mode="auto",
            source="fixture_test",
        )
        schema = json.loads((REPO_ROOT / "public/data/market_state.schema.json").read_text(encoding="utf-8"))
        fm.validate_snapshot(snap, schema)

        self.assertEqual(snap["market_session"], "open")
        self.assertFalse(snap["fog_of_war_active"])
        self.assertFalse(snap["is_market_holiday"])
        self.assertEqual(snap["vix"]["regime"], "elevated")
        self.assertEqual(snap["tickers"]["appla"]["buff_tier"], "bull_surge")
        self.assertEqual(snap["tickers"]["micro"]["buff_tier"], "green_day")
        self.assertEqual(snap["tickers"]["alpha"]["buff_tier"], "neutral_day")
        self.assertEqual(snap["tickers"]["metty"]["buff_tier"], "red_day")
        self.assertEqual(snap["tickers"]["nivi"]["buff_tier"], "bear_crash")

    def test_skip_if_unchanged_idempotency(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            fixture_path = tmp_dir / "fixture.json"
            out_path = tmp_dir / "market_state.json"
            fixture_path.write_text(
                json.dumps({"market_date": "2026-12-16", "series": SAMPLE_SERIES}),
                encoding="utf-8",
            )

            # 1. Initial write at 16:15 ET
            rc = fm.main([
                "--fixture", str(fixture_path),
                "--output", str(out_path),
                "--now-iso", "2026-12-16T16:15:00-05:00",
                "--skip-if-unchanged",
            ])
            self.assertEqual(rc, 0)
            first_content = out_path.read_text(encoding="utf-8")
            self.assertIn("2026-12-16T16:15:00-05:00", first_content)

            # 2. Re-run 1 hour later with identical prices & session -> must SKIP rewrite
            rc = fm.main([
                "--fixture", str(fixture_path),
                "--output", str(out_path),
                "--now-iso", "2026-12-16T17:15:00-05:00",
                "--skip-if-unchanged",
            ])
            self.assertEqual(rc, 0)
            self.assertEqual(out_path.read_text(encoding="utf-8"), first_content)

            # 3. Re-run 22 hours later (holiday carryover refresh window >= 20h) -> must REWRITE
            rc = fm.main([
                "--fixture", str(fixture_path),
                "--output", str(out_path),
                "--now-iso", "2026-12-17T14:15:00-05:00",
                "--skip-if-unchanged",
            ])
            self.assertEqual(rc, 0)
            third_content = out_path.read_text(encoding="utf-8")
            self.assertIn("2026-12-17T14:15:00-05:00", third_content)
            self.assertNotEqual(third_content, first_content)

            # 4. Re-run 1 hour later with a changed price -> must REWRITE
            changed = {k: list(v) for k, v in SAMPLE_SERIES.items()}
            changed["AAPL"][-1] = 240.0
            fixture_path.write_text(
                json.dumps({"market_date": "2026-12-17", "series": changed}),
                encoding="utf-8",
            )
            rc = fm.main([
                "--fixture", str(fixture_path),
                "--output", str(out_path),
                "--now-iso", "2026-12-17T15:15:00-05:00",
                "--skip-if-unchanged",
            ])
            self.assertEqual(rc, 0)
            fourth_content = out_path.read_text(encoding="utf-8")
            self.assertIn("240.0", fourth_content)
            self.assertIn("2026-12-17T15:15:00-05:00", fourth_content)


if __name__ == "__main__":
    unittest.main()
