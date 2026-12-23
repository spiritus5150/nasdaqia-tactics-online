#!/usr/bin/env python3
"""
Nasdaqia Tactics Online — Daily Market State Fetcher (v1.2 Schema)

Fetches delayed public quotes for:
  AAPL (appla), MSFT (micro), GOOGL (alpha), META (metty), NVDA (nivi), and ^VIX
via `yfinance` (primary) with automatic fallback to Yahoo Finance's public v8 chart
endpoint (`urllib.request`) and per-symbol carryover from an existing snapshot.

Computes:
  - daily_change_pct, trend_5d_pct, buff_tier
  - vix.regime
  - market_session ('open' | 'closed' | 'weekend_closed' | 'holiday_closed')
  - fog_of_war_active (False ONLY when market_session == 'open')

Strictly validates output against Nasdaqia's Draft-07 market_state.schema.json
(`additionalProperties: false`) using `jsonschema` when installed or an equivalent
built-in strict validator when running offline without third-party packages.

Usage:
  python3 scripts/fetch_market.py --mode auto --output public/data/market_state.json --skip-if-unchanged
  python3 scripts/fetch_market.py --mode close --dry-run
  python3 scripts/fetch_market.py --fixture path/to/raw_fixture.json --dry-run
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

try:
    from jsonschema import Draft7Validator, FormatChecker  # type: ignore
except ImportError:  # pragma: no cover - local minimal Python fallback
    Draft7Validator = None
    FormatChecker = None

NY_TZ = ZoneInfo("America/New_York")

SCHEMA_VERSION = "1.1.0"
STALE_AFTER_HOURS = 78
UNCHANGED_REFRESH_HOURS = 20.0

TICKER_MAP: Dict[str, str] = {
    "appla": "AAPL",
    "micro": "MSFT",
    "alpha": "GOOGL",
    "metty": "META",
    "nivi": "NVDA",
}
VIX_SYMBOL = "^VIX"

FALLBACK_DEFAULTS: Dict[str, Any] = {
    "vix_close": 18.0,
    "vix_regime": "normal",
    "daily_change_pct": 0.0,
    "trend_5d_pct": 0.0,
    "buff_tier": "neutral_day",
}

VALID_VIX_REGIMES = {"calm", "normal", "elevated", "panic"}
VALID_BUFF_TIERS = {"bull_surge", "green_day", "neutral_day", "red_day", "bear_crash"}
VALID_SESSIONS = {"open", "closed", "weekend_closed", "holiday_closed"}

# Exact v1.2 market_state.schema.json (draft-07, additionalProperties: false)
EMBEDDED_SCHEMA: Dict[str, Any] = {
    "$schema": "http://json-schema.org/draft-07/schema#",
    "$id": "https://nasdaqia-tactics.division6.net/schemas/market_state.schema.json",
    "title": "Nasdaqia Tactics Online Daily Market State Snapshot",
    "type": "object",
    "additionalProperties": False,
    "required": [
        "schema_version",
        "updated_at_iso",
        "market_date",
        "source",
        "is_market_holiday",
        "stale_after_hours",
        "vix",
        "tickers",
        "fallback_defaults",
        "market_session",
        "fog_of_war_active",
    ],
    "properties": {
        "schema_version": {"type": "string", "pattern": r"^\d+\.\d+\.\d+$"},
        "updated_at_iso": {"type": "string", "format": "date-time"},
        "market_date": {"type": "string", "pattern": r"^\d{4}-\d{2}-\d{2}$"},
        "source": {"type": "string", "minLength": 1},
        "is_market_holiday": {"type": "boolean"},
        "stale_after_hours": {"type": "number", "minimum": 1, "default": 78},
        "vix": {
            "type": "object",
            "additionalProperties": False,
            "required": ["close", "prev_close", "change_pct", "regime"],
            "properties": {
                "close": {"type": "number", "minimum": 0},
                "prev_close": {"type": "number", "minimum": 0},
                "change_pct": {"type": "number"},
                "regime": {
                    "type": "string",
                    "enum": ["calm", "normal", "elevated", "panic"],
                },
            },
        },
        "tickers": {
            "type": "object",
            "additionalProperties": False,
            "required": ["appla", "micro", "alpha", "metty", "nivi"],
            "properties": {
                "appla": {
                    "allOf": [
                        {"$ref": "#/definitions/ticker_snapshot"},
                        {"properties": {"symbol": {"const": "AAPL"}}},
                    ]
                },
                "micro": {
                    "allOf": [
                        {"$ref": "#/definitions/ticker_snapshot"},
                        {"properties": {"symbol": {"const": "MSFT"}}},
                    ]
                },
                "alpha": {
                    "allOf": [
                        {"$ref": "#/definitions/ticker_snapshot"},
                        {"properties": {"symbol": {"const": "GOOGL"}}},
                    ]
                },
                "metty": {
                    "allOf": [
                        {"$ref": "#/definitions/ticker_snapshot"},
                        {"properties": {"symbol": {"const": "META"}}},
                    ]
                },
                "nivi": {
                    "allOf": [
                        {"$ref": "#/definitions/ticker_snapshot"},
                        {"properties": {"symbol": {"const": "NVDA"}}},
                    ]
                },
            },
        },
        "fallback_defaults": {
            "type": "object",
            "additionalProperties": False,
            "required": [
                "vix_close",
                "vix_regime",
                "daily_change_pct",
                "trend_5d_pct",
                "buff_tier",
            ],
            "properties": {
                "vix_close": {"type": "number", "const": 18.0},
                "vix_regime": {"type": "string", "const": "normal"},
                "daily_change_pct": {"type": "number", "const": 0.0},
                "trend_5d_pct": {"type": "number", "const": 0.0},
                "buff_tier": {"type": "string", "const": "neutral_day"},
            },
        },
        "market_session": {
            "type": "string",
            "enum": ["open", "closed", "weekend_closed", "holiday_closed"],
        },
        "fog_of_war_active": {"type": "boolean"},
    },
    "definitions": {
        "ticker_snapshot": {
            "type": "object",
            "additionalProperties": False,
            "required": [
                "symbol",
                "close",
                "prev_close",
                "daily_change_pct",
                "trend_5d_pct",
                "buff_tier",
            ],
            "properties": {
                "symbol": {
                    "type": "string",
                    "enum": ["AAPL", "MSFT", "GOOGL", "META", "NVDA"],
                },
                "close": {"type": "number", "exclusiveMinimum": 0},
                "prev_close": {"type": "number", "exclusiveMinimum": 0},
                "daily_change_pct": {"type": "number"},
                "trend_5d_pct": {"type": "number"},
                "buff_tier": {
                    "type": "string",
                    "enum": [
                        "bull_surge",
                        "green_day",
                        "neutral_day",
                        "red_day",
                        "bear_crash",
                    ],
                },
            },
        }
    },
}


def _easter_sunday(year: int) -> dt.date:
    """Anonymous Gregorian algorithm for Easter Sunday."""
    a = year % 19
    b = year // 100
    c = year % 100
    d = b // 4
    e = b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i = c // 4
    k = c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month = (h + l - 7 * m + 114) // 31
    day = ((h + l - 7 * m + 114) % 31) + 1
    return dt.date(year, month, day)


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> dt.date:
    """Return the n-th (1-indexed) occurrence of weekday (0=Mon..6=Sun) in month."""
    first = dt.date(year, month, 1)
    offset = (weekday - first.weekday()) % 7
    return first + dt.timedelta(days=offset + 7 * (n - 1))


def _last_weekday(year: int, month: int, weekday: int) -> dt.date:
    """Return the last occurrence of weekday (0=Mon..6=Sun) in month."""
    if month == 12:
        last = dt.date(year, 12, 31)
    else:
        last = dt.date(year, month + 1, 1) - dt.timedelta(days=1)
    offset = (last.weekday() - weekday) % 7
    return last - dt.timedelta(days=offset)


def _observed(date: dt.date) -> dt.date:
    """NYSE observed date shift: Saturday -> Friday, Sunday -> Monday."""
    if date.weekday() == 5:
        return date - dt.timedelta(days=1)
    if date.weekday() == 6:
        return date + dt.timedelta(days=1)
    return date


def get_nyse_holidays(year: int) -> set[dt.date]:
    """Return the set of full-day US NYSE/NASDAQ market holidays for a given year."""
    easter = _easter_sunday(year)
    holidays = {
        _observed(dt.date(year, 1, 1)),            # New Year's Day
        _nth_weekday(year, 1, 0, 3),               # Martin Luther King Jr. Day
        _nth_weekday(year, 2, 0, 3),               # Presidents' Day (Washington's Birthday)
        easter - dt.timedelta(days=2),             # Good Friday
        _last_weekday(year, 5, 0),                 # Memorial Day
        _observed(dt.date(year, 6, 19)),           # Juneteenth National Independence Day
        _observed(dt.date(year, 7, 4)),            # Independence Day
        _nth_weekday(year, 9, 0, 1),               # Labor Day
        _nth_weekday(year, 11, 3, 4),              # Thanksgiving Day
        _observed(dt.date(year, 12, 25)),          # Christmas Day
    }
    return holidays


def is_nyse_holiday(date: dt.date) -> bool:
    return date in get_nyse_holidays(date.year)


def determine_session(now_ny: dt.datetime, mode: str) -> Tuple[str, bool, bool]:
    """
    Determine (market_session, fog_of_war_active, is_market_holiday).

    - Weekends (Sat/Sun): ('weekend_closed', True, False) — NOT a holiday.
    - Weekday NYSE holidays: ('holiday_closed', True, True).
    - Friday post-close (>= 16:00 ET in auto mode, or mode == 'close'):
      ('weekend_closed', True, False) so the weekend meta starts cleanly.
    - Non-holiday weekday regular hours (09:30 <= ET < 16:00) or mode == 'open':
      ('open', False, False).
    - Otherwise: ('closed', True, False).
    """
    today = now_ny.date()
    weekday = today.weekday()  # 0=Mon .. 6=Sun

    if weekday >= 5:
        return "weekend_closed", True, False

    if is_nyse_holiday(today):
        return "holiday_closed", True, True

    if mode == "open":
        return "open", False, False
    if mode == "close":
        if weekday == 4:
            return "weekend_closed", True, False
        return "closed", True, False

    # mode == 'auto': NYSE regular trading hours are 09:30–16:00 ET
    open_time = now_ny.replace(hour=9, minute=30, second=0, microsecond=0)
    close_time = now_ny.replace(hour=16, minute=0, second=0, microsecond=0)
    if open_time <= now_ny < close_time:
        return "open", False, False
    if weekday == 4 and now_ny >= close_time:
        return "weekend_closed", True, False
    return "closed", True, False


def compute_buff_tier(daily_change_pct: float) -> str:
    """Canonical Nasdaqia Tactics buff tier mapping."""
    if daily_change_pct >= 3.00:
        return "bull_surge"
    if daily_change_pct >= 0.75:
        return "green_day"
    if daily_change_pct <= -3.00:
        return "bear_crash"
    if daily_change_pct <= -0.75:
        return "red_day"
    return "neutral_day"


def compute_vix_regime(vix_close: float) -> str:
    """Macro volatility bucket: calm (<15), normal (15-20), elevated (>20-30), panic (>30)."""
    if vix_close < 15.0:
        return "calm"
    if vix_close <= 20.0:
        return "normal"
    if vix_close <= 30.0:
        return "elevated"
    return "panic"


def pct_change(current: float, previous: float) -> float:
    if previous == 0:
        return 0.0
    return round(((current - previous) / previous) * 100.0, 2)


def _dedupe_et_pairs(pairs: List[Tuple[str, float]]) -> Tuple[List[float], str]:
    """Deduplicate (YYYY-MM-DD, close) pairs by ET calendar date, keeping the latest close per day."""
    deduped: List[Tuple[str, float]] = []
    for date_str, close_val in pairs:
        if not (isinstance(close_val, (int, float)) and math.isfinite(close_val) and close_val > 0):
            continue
        if deduped and deduped[-1][0] == date_str:
            deduped[-1] = (date_str, float(close_val))
        else:
            deduped.append((date_str, float(close_val)))
    if len(deduped) < 2:
        raise RuntimeError(f"Insufficient valid daily closes ({len(deduped)} rows).")
    return [c for _, c in deduped], deduped[-1][0]


def fetch_series_via_yfinance(symbol: str, retries: int = 2) -> Tuple[List[float], str]:
    """Fetch recent daily closing prices for `symbol` using yfinance with ET date deduplication."""
    try:
        import yfinance as yf  # type: ignore
    except ImportError as exc:
        raise RuntimeError(
            "yfinance is not installed. Run `pip install yfinance` or pass --fixture for offline testing."
        ) from exc

    last_exc: Optional[Exception] = None
    for attempt in range(retries + 1):
        try:
            ticker = yf.Ticker(symbol)
            hist = ticker.history(period="15d", interval="1d", auto_adjust=False)
            if hist is None or hist.empty or "Close" not in hist:
                raise RuntimeError(f"yfinance returned empty history for {symbol}.")

            pairs: List[Tuple[str, float]] = []
            for idx_ts, row in hist.iterrows():
                val = row.get("Close")
                if val is None or (isinstance(val, float) and math.isnan(val)):
                    continue
                if hasattr(idx_ts, "tz_convert") and idx_ts.tzinfo is not None:
                    et_date = idx_ts.tz_convert(NY_TZ).strftime("%Y-%m-%d")
                elif hasattr(idx_ts, "strftime"):
                    et_date = idx_ts.strftime("%Y-%m-%d")
                else:
                    et_date = str(idx_ts)[:10]
                pairs.append((et_date, float(val)))
            return _dedupe_et_pairs(pairs)
        except Exception as exc:
            last_exc = exc
            if attempt < retries:
                time.sleep(1.0 * (attempt + 1))
    raise RuntimeError(f"yfinance failed for {symbol}: {last_exc}") from last_exc


def _first_positive_finite(*values: Any) -> Optional[float]:
    for val in values:
        if isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val) and val > 0:
            return float(val)
    return None


def _fetch_yahoo_chart_result(symbol: str, range_str: str, timeout_sec: float = 12.0) -> Dict[str, Any]:
    encoded = urllib.parse.quote(symbol, safe="")
    url = (
        f"https://query1.finance.yahoo.com/v8/finance/chart/{encoded}"
        f"?range={range_str}&interval=1d&includePrePost=false"
    )
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (compatible; NasdaqiaTacticsBot/1.0)",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        if resp.status != 200:
            raise RuntimeError(f"Yahoo chart API HTTP {resp.status} for {symbol}")
        payload = json.loads(resp.read().decode("utf-8"))

    result = (payload.get("chart", {}).get("result") or [None])[0]
    if not result:
        raise RuntimeError(f"Yahoo chart API missing chart.result[0] for {symbol}")
    return result


def _fetch_one_day_previous_close(symbol: str, timeout_sec: float = 12.0) -> Optional[float]:
    try:
        result = _fetch_yahoo_chart_result(symbol, "1d", timeout_sec=timeout_sec)
        meta = result.get("meta") if isinstance(result.get("meta"), dict) else {}
        direct_prev = _first_positive_finite(
            meta.get("regularMarketPreviousClose"),
            meta.get("previousClose"),
        )
        if direct_prev is not None:
            return direct_prev
        if not meta.get("range") or meta.get("range") == "1d":
            return _first_positive_finite(meta.get("chartPreviousClose"))
        return None
    except Exception:
        return None


def fetch_series_via_yahoo_chart_api(symbol: str, timeout_sec: float = 12.0) -> Tuple[List[float], str]:
    """Fallback direct fetch against Yahoo Finance's public v8 chart endpoint (stdlib only)."""
    result = _fetch_yahoo_chart_result(symbol, "15d", timeout_sec=timeout_sec)
    meta = result.get("meta") if isinstance(result.get("meta"), dict) else {}
    timestamps = result.get("timestamp") or []
    raw_closes = ((result.get("indicators", {}).get("quote") or [{}])[0]).get("close") or []

    deduped_bars: List[List[Any]] = []
    for ts, close_val in zip(timestamps, raw_closes):
        if ts is None or not isinstance(ts, (int, float)) or not math.isfinite(ts):
            continue
        et_date = dt.datetime.fromtimestamp(int(ts), tz=NY_TZ).strftime("%Y-%m-%d")
        valid_close = _first_positive_finite(close_val)
        if deduped_bars and deduped_bars[-1][0] == et_date:
            if valid_close is not None:
                deduped_bars[-1][1] = valid_close
        else:
            deduped_bars.append([et_date, valid_close])

    meta_price = _first_positive_finite(meta.get("regularMarketPrice"))
    meta_time = meta.get("regularMarketTime")
    if (
        meta_price is not None
        and isinstance(meta_time, (int, float))
        and not isinstance(meta_time, bool)
        and math.isfinite(meta_time)
        and deduped_bars
    ):
        meta_market_date = dt.datetime.fromtimestamp(int(meta_time), tz=NY_TZ).strftime("%Y-%m-%d")
        last_bar = deduped_bars[-1]
        if meta_market_date > last_bar[0]:
            deduped_bars.append([meta_market_date, meta_price])
        elif meta_market_date == last_bar[0]:
            last_bar[1] = meta_price

    last_valid_idx = -1
    prev_valid_idx = -1
    for i in range(len(deduped_bars) - 1, -1, -1):
        if deduped_bars[i][1] is not None:
            if last_valid_idx == -1:
                last_valid_idx = i
            else:
                prev_valid_idx = i
                break

    valid_bars = [b for b in deduped_bars if b[1] is not None]
    has_gap_before_latest = (
        last_valid_idx >= 0 and prev_valid_idx >= 0 and (last_valid_idx - prev_valid_idx > 1)
    )

    direct_meta_prev = _first_positive_finite(
        meta.get("regularMarketPreviousClose"),
        meta.get("previousClose"),
    )
    meta_chg_pct = meta.get("regularMarketChangePercent")
    implied_prev_from_meta: Optional[float] = None
    if (
        meta_price is not None
        and isinstance(meta_chg_pct, (int, float))
        and not isinstance(meta_chg_pct, bool)
        and math.isfinite(meta_chg_pct)
        and (1.0 + float(meta_chg_pct) / 100.0) > 0
    ):
        implied_prev_from_meta = round(meta_price / (1.0 + float(meta_chg_pct) / 100.0), 2)

    bar_prev_close: Optional[float] = valid_bars[-2][1] if len(valid_bars) >= 2 else None
    prev_bar_disagrees = bar_prev_close is None or (
        implied_prev_from_meta is not None
        and implied_prev_from_meta > 0
        and abs(bar_prev_close - implied_prev_from_meta) / implied_prev_from_meta > 0.002
    )
    needs_prev_recovery = direct_meta_prev is None and (has_gap_before_latest or prev_bar_disagrees)

    if direct_meta_prev is not None:
        resolved_prev_close: Optional[float] = direct_meta_prev
    elif needs_prev_recovery:
        one_day_prev = _fetch_one_day_previous_close(symbol, timeout_sec=timeout_sec)
        resolved_prev_close = (
            one_day_prev
            if one_day_prev is not None
            else (implied_prev_from_meta if implied_prev_from_meta is not None else bar_prev_close)
        )
    else:
        resolved_prev_close = bar_prev_close

    closes = [float(b[1]) for b in valid_bars]
    latest_date = str(valid_bars[-1][0]) if valid_bars else ""

    if len(valid_bars) == 1 and resolved_prev_close is not None and resolved_prev_close > 0:
        closes.insert(0, float(resolved_prev_close))
    elif len(valid_bars) >= 2 and resolved_prev_close is not None and resolved_prev_close > 0:
        if has_gap_before_latest:
            closes.insert(len(closes) - 1, float(resolved_prev_close))
        elif abs(closes[-2] - resolved_prev_close) > 0.005:
            closes[-2] = float(resolved_prev_close)

    if len(closes) < 2 or not latest_date:
        raise RuntimeError(f"Insufficient valid daily closes for {symbol} ({len(closes)} rows).")
    return closes, latest_date


def fetch_symbol_with_fallback(symbol: str) -> Tuple[List[float], str]:
    """Try yfinance first, then Yahoo Finance v8 chart API."""
    errors: List[str] = []
    try:
        return fetch_series_via_yfinance(symbol)
    except Exception as exc:
        errors.append(f"yfinance: {exc}")
    try:
        return fetch_series_via_yahoo_chart_api(symbol)
    except Exception as exc:
        errors.append(f"yahoo_chart_api: {exc}")
    raise RuntimeError(f"All live sources failed for {symbol} ({'; '.join(errors)})")


def load_fixture_series(fixture_path: Path) -> Tuple[Dict[str, List[float]], str]:
    """
    Load fixture JSON mapping ticker symbols (AAPL, MSFT, GOOGL, META, NVDA, ^VIX)
    to arrays of chronological daily closing prices (at least 2 values; 6+ for true 5d trend).
    """
    raw = json.loads(fixture_path.read_text(encoding="utf-8"))
    series = raw.get("series", raw)
    market_date = raw.get("market_date", dt.datetime.now(NY_TZ).strftime("%Y-%m-%d"))
    return series, market_date


def read_previous_snapshot(path: Path) -> Optional[Dict[str, Any]]:
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except Exception as exc:
        print(f"[WARN] Could not parse existing snapshot {path}: {exc}", file=sys.stderr)
        return None


def _compute_stats(closes: List[float], symbol: str) -> Tuple[float, float, float, float]:
    if len(closes) < 2:
        raise ValueError(f"Need at least 2 closes for {symbol}, got {len(closes)}")
    latest = round(float(closes[-1]), 2)
    prev = round(float(closes[-2]), 2)
    daily_pct = pct_change(latest, prev)
    base_5d = float(closes[-6]) if len(closes) >= 6 else float(closes[0])
    trend_5d = pct_change(latest, base_5d)
    return latest, prev, daily_pct, trend_5d


def build_snapshot(
    series_by_symbol: Dict[str, List[float]],
    market_date: str,
    now_ny: dt.datetime,
    mode: str,
    source: str,
    previous_snapshot: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    market_session, fog_of_war_active, is_holiday = determine_session(now_ny, mode)

    if VIX_SYMBOL in series_by_symbol:
        vix_close, vix_prev, vix_change_pct, _ = _compute_stats(
            series_by_symbol[VIX_SYMBOL], VIX_SYMBOL
        )
        vix_obj = {
            "close": vix_close,
            "prev_close": vix_prev,
            "change_pct": vix_change_pct,
            "regime": compute_vix_regime(vix_close),
        }
    elif previous_snapshot and isinstance(previous_snapshot.get("vix"), dict):
        vix_obj = dict(previous_snapshot["vix"])
    else:
        raise ValueError("Missing ^VIX series and no valid previous snapshot available.")

    tickers: Dict[str, Dict[str, Any]] = {}
    prev_tickers = (
        previous_snapshot.get("tickers", {})
        if isinstance(previous_snapshot, dict)
        else {}
    )
    for faction_key, symbol in TICKER_MAP.items():
        if symbol in series_by_symbol:
            close, prev_close, daily_pct, trend_5d = _compute_stats(
                series_by_symbol[symbol], symbol
            )
            tickers[faction_key] = {
                "symbol": symbol,
                "close": close,
                "prev_close": prev_close,
                "daily_change_pct": daily_pct,
                "trend_5d_pct": trend_5d,
                "buff_tier": compute_buff_tier(daily_pct),
            }
        elif isinstance(prev_tickers.get(faction_key), dict):
            tickers[faction_key] = dict(prev_tickers[faction_key])
        else:
            raise ValueError(
                f"Missing series for {symbol} ({faction_key}) and no previous snapshot available."
            )

    return {
        "schema_version": SCHEMA_VERSION,
        "updated_at_iso": now_ny.isoformat(timespec="seconds"),
        "market_date": market_date,
        "source": source,
        "is_market_holiday": is_holiday,
        "stale_after_hours": STALE_AFTER_HOURS,
        "vix": vix_obj,
        "tickers": tickers,
        "fallback_defaults": dict(FALLBACK_DEFAULTS),
        "market_session": market_session,
        "fog_of_war_active": fog_of_war_active,
    }


def _is_finite_number(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val)


def _builtin_validate_snapshot(snapshot: Dict[str, Any]) -> None:
    """Strict structural validator mirroring market_state.schema.json (used when jsonschema is absent)."""
    errors: List[str] = []
    expected_top = {
        "schema_version",
        "updated_at_iso",
        "market_date",
        "source",
        "is_market_holiday",
        "stale_after_hours",
        "vix",
        "tickers",
        "fallback_defaults",
        "market_session",
        "fog_of_war_active",
    }
    if not isinstance(snapshot, dict):
        raise ValueError("market_state.json root must be a JSON object")

    missing = expected_top - set(snapshot.keys())
    extra = set(snapshot.keys()) - expected_top
    if missing:
        errors.append(f"Missing top-level keys: {sorted(missing)}")
    if extra:
        errors.append(f"Unexpected additionalProperties at root: {sorted(extra)}")

    if not isinstance(snapshot.get("schema_version"), str) or not re.match(
        r"^\d+\.\d+\.\d+$", snapshot["schema_version"]
    ):
        errors.append("Invalid schema_version")
    try:
        dt.datetime.fromisoformat(str(snapshot.get("updated_at_iso", "")).replace("Z", "+00:00"))
    except ValueError:
        errors.append("Invalid updated_at_iso")
    if not isinstance(snapshot.get("market_date"), str) or not re.match(
        r"^\d{4}-\d{2}-\d{2}$", snapshot["market_date"]
    ):
        errors.append("Invalid market_date")
    if not isinstance(snapshot.get("source"), str) or len(snapshot["source"]) == 0:
        errors.append("Invalid source")
    if not isinstance(snapshot.get("is_market_holiday"), bool):
        errors.append("Invalid is_market_holiday")
    if not _is_finite_number(snapshot.get("stale_after_hours")) or snapshot["stale_after_hours"] < 1:
        errors.append("Invalid stale_after_hours")
    if snapshot.get("market_session") not in VALID_SESSIONS:
        errors.append("Invalid market_session")
    if not isinstance(snapshot.get("fog_of_war_active"), bool):
        errors.append("Invalid fog_of_war_active")

    vix = snapshot.get("vix")
    if not isinstance(vix, dict) or set(vix.keys()) != {"close", "prev_close", "change_pct", "regime"}:
        errors.append("Invalid vix keys")
    else:
        if (
            not _is_finite_number(vix["close"])
            or vix["close"] < 0
            or not _is_finite_number(vix["prev_close"])
            or vix["prev_close"] < 0
            or not _is_finite_number(vix["change_pct"])
            or vix["regime"] not in VALID_VIX_REGIMES
        ):
            errors.append("Invalid vix values")

    tickers = snapshot.get("tickers")
    if not isinstance(tickers, dict) or set(tickers.keys()) != set(TICKER_MAP.keys()):
        errors.append("Invalid tickers keys")
    else:
        req_tkeys = {"symbol", "close", "prev_close", "daily_change_pct", "trend_5d_pct", "buff_tier"}
        for fk, sym in TICKER_MAP.items():
            t = tickers.get(fk)
            if not isinstance(t, dict) or set(t.keys()) != req_tkeys:
                errors.append(f"Invalid ticker keys for {fk}")
                continue
            if (
                t["symbol"] != sym
                or not _is_finite_number(t["close"])
                or t["close"] <= 0
                or not _is_finite_number(t["prev_close"])
                or t["prev_close"] <= 0
                or not _is_finite_number(t["daily_change_pct"])
                or not _is_finite_number(t["trend_5d_pct"])
                or t["buff_tier"] not in VALID_BUFF_TIERS
            ):
                errors.append(f"Invalid ticker values for {fk}")

    fb = snapshot.get("fallback_defaults")
    if fb != FALLBACK_DEFAULTS:
        errors.append("Invalid fallback_defaults")

    if errors:
        raise ValueError("market_state.json failed strict validation:\n  - " + "\n  - ".join(errors))


def validate_snapshot(snapshot: Dict[str, Any], schema: Dict[str, Any]) -> None:
    if Draft7Validator is not None and FormatChecker is not None:
        validator = Draft7Validator(schema, format_checker=FormatChecker())
        errors = sorted(validator.iter_errors(snapshot), key=lambda e: list(e.path))
        if errors:
            formatted = "\n".join(
                f"  - [{'/'.join(str(p) for p in err.path) or '<root>'}] {err.message}"
                for err in errors
            )
            raise ValueError(f"market_state.json failed Draft-07 schema validation:\n{formatted}")
    else:
        _builtin_validate_snapshot(snapshot)


def should_skip_unchanged(
    existing: Optional[Dict[str, Any]],
    candidate: Dict[str, Any],
    now_ny: dt.datetime,
    max_unchanged_hours: float = UNCHANGED_REFRESH_HOURS,
) -> Tuple[bool, str]:
    """
    Returns (True, reason) when `existing` has identical semantic market fields
    AND its `updated_at_iso` is fresher than `max_unchanged_hours` (20h).
    Ensures off-DST duplicate cron runs stay silent while holiday carryovers still
    refresh daily well inside the 78h `stale_after_hours` window.
    """
    if not existing or not isinstance(existing, dict):
        return False, "no existing snapshot"

    semantic_keys = (
        "market_date",
        "market_session",
        "fog_of_war_active",
        "is_market_holiday",
        "vix",
        "tickers",
    )
    for k in semantic_keys:
        if existing.get(k) != candidate.get(k):
            return False, f"field '{k}' changed"

    raw_ts = existing.get("updated_at_iso")
    if not isinstance(raw_ts, str):
        return False, "missing existing updated_at_iso"
    try:
        prev_dt = dt.datetime.fromisoformat(raw_ts.replace("Z", "+00:00"))
        if prev_dt.tzinfo is None:
            prev_dt = prev_dt.replace(tzinfo=dt.timezone.utc)
        age_hours = (now_ny.astimezone(dt.timezone.utc) - prev_dt.astimezone(dt.timezone.utc)).total_seconds() / 3600.0
    except ValueError:
        return False, "unparseable existing updated_at_iso"

    if age_hours < 0 or age_hours >= max_unchanged_hours:
        return False, f"refresh due (age={age_hours:.1f}h >= {max_unchanged_hours:.1f}h)"

    return True, f"semantic fields identical & age={age_hours:.1f}h < {max_unchanged_hours:.1f}h"


def parse_args(argv: Optional[List[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Fetch and validate Nasdaqia Tactics market_state.json."
    )
    parser.add_argument(
        "--mode",
        choices=["open", "close", "auto"],
        default="auto",
        help="Market session mode override (default: auto).",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("public/data/market_state.json"),
        help="Destination path for market_state.json.",
    )
    parser.add_argument(
        "--schema",
        type=Path,
        default=None,
        help="Optional external path to market_state.schema.json (defaults to embedded v1.2 schema).",
    )
    parser.add_argument(
        "--fixture",
        type=Path,
        default=None,
        help="Optional JSON fixture of closing price series for offline/sandbox testing.",
    )
    parser.add_argument(
        "--source",
        default="github_actions_cron",
        help="Origin identifier written to the snapshot's `source` field.",
    )
    parser.add_argument(
        "--skip-if-unchanged",
        action="store_true",
        help="Skip rewriting --output if semantic fields are unchanged and age < 20h.",
    )
    parser.add_argument(
        "--now-iso",
        default=None,
        help="Optional ISO-8601 timestamp override for deterministic testing.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate and print snapshot JSON to stdout without writing to disk.",
    )
    return parser.parse_args(argv)


def main(argv: Optional[List[str]] = None) -> int:
    args = parse_args(argv)
    if args.now_iso:
        parsed_now = dt.datetime.fromisoformat(args.now_iso.replace("Z", "+00:00"))
        if parsed_now.tzinfo is None:
            parsed_now = parsed_now.replace(tzinfo=NY_TZ)
        now_ny = parsed_now.astimezone(NY_TZ)
    else:
        now_ny = dt.datetime.now(NY_TZ)

    schema = (
        json.loads(args.schema.read_text(encoding="utf-8"))
        if args.schema is not None
        else EMBEDDED_SCHEMA
    )
    previous = read_previous_snapshot(args.output)

    try:
        if args.fixture is not None:
            series_by_symbol, market_date = load_fixture_series(args.fixture)
            source = "fixture_test" if args.source == "github_actions_cron" else args.source
        else:
            symbols = list(TICKER_MAP.values()) + [VIX_SYMBOL]
            series_by_symbol = {}
            latest_date: Optional[str] = None
            for sym in symbols:
                try:
                    closes, last_date = fetch_symbol_with_fallback(sym)
                    series_by_symbol[sym] = closes
                    if sym != VIX_SYMBOL and (latest_date is None or last_date > latest_date):
                        latest_date = last_date
                except Exception as sym_exc:
                    if previous is not None:
                        print(
                            f"[WARN] Live fetch failed for {sym}; preserving previous snapshot entry: {sym_exc}",
                            file=sys.stderr,
                        )
                    else:
                        raise
            market_date = (
                latest_date
                or (previous.get("market_date") if isinstance(previous, dict) else None)
                or now_ny.strftime("%Y-%m-%d")
            )
            source = args.source

        snapshot = build_snapshot(
            series_by_symbol=series_by_symbol,
            market_date=str(market_date),
            now_ny=now_ny,
            mode=args.mode,
            source=source,
            previous_snapshot=previous,
        )
        validate_snapshot(snapshot, schema)
    except Exception as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        print(
            "[NOTE] If outbound Yahoo Finance access is blocked or yfinance is not installed, "
            "run with --fixture <path> to validate offline.",
            file=sys.stderr,
        )
        return 1

    if args.skip_if_unchanged and not args.dry_run:
        skip, reason = should_skip_unchanged(previous, snapshot, now_ny)
        if skip:
            print(f"[SKIP] Market state unchanged and fresh ({reason}); leaving {args.output} untouched.")
            return 0

    rendered = json.dumps(snapshot, indent=2) + "\n"
    if args.dry_run:
        sys.stdout.write(rendered)
        return 0

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(rendered, encoding="utf-8")
    print(
        f"[OK] Wrote schema-valid market state to {args.output} "
        f"(date={snapshot['market_date']}, session={snapshot['market_session']}, "
        f"holiday={snapshot['is_market_holiday']}, fog_of_war={snapshot['fog_of_war_active']}, "
        f"vix={snapshot['vix']['close']}/{snapshot['vix']['regime']})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
