#!/usr/bin/env node
/**
 * Fetches daily closes & 5-day trends for AAPL, MSFT, GOOGL, META, NVDA, and ^VIX
 * from Yahoo Finance's public chart endpoint (zero API key), validates against
 * Nasdaqia Tactics Online's market_state.schema.json contract, and writes
 * public/data/market_state.json.
 *
 * On US market holidays or transient upstream errors, gracefully preserves prior
 * closes, sets is_market_holiday appropriately, refreshes updated_at_iso, and
 * validates strictly before overwriting.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(REPO_ROOT, 'public', 'data', 'market_state.json');

const FACTION_TICKERS = [
  { key: 'appla', symbol: 'AAPL' },
  { key: 'micro', symbol: 'MSFT' },
  { key: 'alpha', symbol: 'GOOGL' },
  { key: 'metty', symbol: 'META' },
  { key: 'nivi', symbol: 'NVDA' },
];

const FALLBACK_DEFAULTS = {
  vix_close: 18.0,
  vix_regime: 'normal',
  daily_change_pct: 0.0,
  trend_5d_pct: 0.0,
  buff_tier: 'neutral_day',
};

function round2(n) {
  return Math.round(n * 100) / 100;
}

function classifyBuffTier(dailyChangePct) {
  if (dailyChangePct >= 3.0) return 'bull_surge';
  if (dailyChangePct >= 0.75) return 'green_day';
  if (dailyChangePct <= -3.0) return 'bear_crash';
  if (dailyChangePct <= -0.75) return 'red_day';
  return 'neutral_day';
}

function classifyVixRegime(vixClose) {
  if (vixClose < 15.0) return 'calm';
  if (vixClose <= 20.0) return 'normal';
  if (vixClose <= 30.0) return 'elevated';
  return 'panic';
}

function getEasternParts(date) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const map = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const hour = map.hour === '24' ? 0 : Number(map.hour);
  const minute = Number(map.minute);
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    weekday: map.weekday,
    minutesOfDay: hour * 60 + minute,
  };
}

function getSessionFromDate(date, isHoliday) {
  const et = getEasternParts(date);
  if (et.weekday === 'Sat' || et.weekday === 'Sun') {
    return { market_session: 'weekend_closed', fog_of_war_active: true, etDateStr: et.dateStr };
  }
  if (isHoliday) {
    return { market_session: 'holiday_closed', fog_of_war_active: true, etDateStr: et.dateStr };
  }
  // Open window: Mon-Fri 09:30 (570) - 16:00 (960) ET
  if (et.minutesOfDay >= 570 && et.minutesOfDay < 960) {
    return { market_session: 'open', fog_of_war_active: false, etDateStr: et.dateStr };
  }
  // Friday post-close transitions cleanly to weekend_closed for the weekend meta
  if (et.weekday === 'Fri' && et.minutesOfDay >= 960) {
    return { market_session: 'weekend_closed', fog_of_war_active: true, etDateStr: et.dateStr };
  }
  return { market_session: 'closed', fog_of_war_active: true, etDateStr: et.dateStr };
}

async function fetchYahooSeries(symbol) {
  const encoded = encodeURIComponent(symbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?range=15d&interval=1d&includePrePost=false`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NasdaqiaTacticsBot/1.0)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${symbol}`);
    }
    const json = await res.json();
    const result = json?.chart?.result?.[0];
    if (!result) {
      throw new Error(`Missing chart.result[0] for ${symbol}`);
    }

    const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
    const closes = result.indicators?.quote?.[0]?.close ?? [];
    const pairs = [];
    for (let i = 0; i < Math.min(timestamps.length, closes.length); i++) {
      const c = closes[i];
      if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
        const etDate = getEasternParts(new Date(timestamps[i] * 1000)).dateStr;
        // Deduplicate same ET calendar date (Yahoo occasionally appends intraday bar)
        if (pairs.length > 0 && pairs[pairs.length - 1].date === etDate) {
          pairs[pairs.length - 1] = { date: etDate, close: c };
        } else {
          pairs.push({ date: etDate, close: c });
        }
      }
    }

    if (pairs.length < 2) {
      throw new Error(`Insufficient valid daily closes (${pairs.length}) for ${symbol}`);
    }

    const latest = pairs[pairs.length - 1];
    const prev = pairs[pairs.length - 2];
    const ref5Idx = Math.max(0, pairs.length - 6);
    const ref5 = pairs[ref5Idx];

    const close = round2(latest.close);
    const prevClose = round2(prev.close);
    const dailyChangePct = round2(((latest.close - prev.close) / prev.close) * 100);
    const trend5dPct = round2(((latest.close - ref5.close) / ref5.close) * 100);

    return {
      symbol,
      marketDate: latest.date,
      close,
      prev_close: prevClose,
      daily_change_pct: dailyChangePct,
      trend_5d_pct: trend5dPct,
    };
  } finally {
    clearTimeout(timeout);
  }
}

function readPreviousSnapshot() {
  try {
    if (!fs.existsSync(OUTPUT_PATH)) return null;
    return JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8'));
  } catch (err) {
    console.warn('[fetch_market_state] Could not read previous snapshot:', err.message);
    return null;
  }
}

function validateSnapshot(snap) {
  const errors = [];
  const requiredTop = [
    'schema_version',
    'updated_at_iso',
    'market_date',
    'source',
    'is_market_holiday',
    'stale_after_hours',
    'vix',
    'tickers',
    'fallback_defaults',
    'market_session',
    'fog_of_war_active',
  ];
  for (const k of requiredTop) {
    if (!(k in snap)) errors.push(`Missing top-level field: ${k}`);
  }
  if (!/^\d+\.\d+\.\d+$/.test(snap.schema_version)) errors.push('Invalid schema_version');
  if (Number.isNaN(Date.parse(snap.updated_at_iso))) errors.push('Invalid updated_at_iso');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(snap.market_date)) errors.push('Invalid market_date');
  if (typeof snap.is_market_holiday !== 'boolean') errors.push('Invalid is_market_holiday');
  if (typeof snap.stale_after_hours !== 'number' || snap.stale_after_hours < 1) {
    errors.push('Invalid stale_after_hours');
  }
  if (!['open', 'closed', 'weekend_closed', 'holiday_closed'].includes(snap.market_session)) {
    errors.push('Invalid market_session');
  }
  if (typeof snap.fog_of_war_active !== 'boolean') errors.push('Invalid fog_of_war_active');

  const validRegimes = ['calm', 'normal', 'elevated', 'panic'];
  if (
    !snap.vix ||
    typeof snap.vix.close !== 'number' ||
    snap.vix.close < 0 ||
    typeof snap.vix.prev_close !== 'number' ||
    snap.vix.prev_close < 0 ||
    typeof snap.vix.change_pct !== 'number' ||
    !validRegimes.includes(snap.vix.regime)
  ) {
    errors.push('Invalid vix object');
  }

  const validTiers = ['bull_surge', 'green_day', 'neutral_day', 'red_day', 'bear_crash'];
  for (const { key, symbol } of FACTION_TICKERS) {
    const t = snap.tickers?.[key];
    if (
      !t ||
      t.symbol !== symbol ||
      typeof t.close !== 'number' ||
      t.close <= 0 ||
      typeof t.prev_close !== 'number' ||
      t.prev_close <= 0 ||
      typeof t.daily_change_pct !== 'number' ||
      typeof t.trend_5d_pct !== 'number' ||
      !validTiers.includes(t.buff_tier)
    ) {
      errors.push(`Invalid ticker entry for ${key} (${symbol})`);
    }
  }

  if (
    !snap.fallback_defaults ||
    snap.fallback_defaults.vix_close !== 18.0 ||
    snap.fallback_defaults.vix_regime !== 'normal' ||
    snap.fallback_defaults.daily_change_pct !== 0.0 ||
    snap.fallback_defaults.trend_5d_pct !== 0.0 ||
    snap.fallback_defaults.buff_tier !== 'neutral_day'
  ) {
    errors.push('Invalid fallback_defaults');
  }

  if (errors.length > 0) {
    throw new Error(`market_state validation failed:\n- ${errors.join('\n- ')}`);
  }
}

async function main() {
  const now = new Date();
  const prev = readPreviousSnapshot();
  const etNow = getEasternParts(now);
  const isWeekday = etNow.weekday !== 'Sat' && etNow.weekday !== 'Sun';

  let fetchedAnyFailure = false;
  let fetchedTickers = {};
  let fetchedVix = null;
  let latestMarketDate = null;

  for (const { key, symbol } of FACTION_TICKERS) {
    try {
      const series = await fetchYahooSeries(symbol);
      fetchedTickers[key] = {
        symbol,
        close: series.close,
        prev_close: series.prev_close,
        daily_change_pct: series.daily_change_pct,
        trend_5d_pct: series.trend_5d_pct,
        buff_tier: classifyBuffTier(series.daily_change_pct),
      };
      if (!latestMarketDate || series.marketDate > latestMarketDate) {
        latestMarketDate = series.marketDate;
      }
    } catch (err) {
      fetchedAnyFailure = true;
      console.warn(`[fetch_market_state] Failed to fetch ${symbol}:`, err.message);
      if (prev?.tickers?.[key]) {
        fetchedTickers[key] = { ...prev.tickers[key] };
      } else {
        throw new Error(`No fallback ticker data available for ${symbol}`);
      }
    }
  }

  try {
    const vixSeries = await fetchYahooSeries('^VIX');
    fetchedVix = {
      close: vixSeries.close,
      prev_close: vixSeries.prev_close,
      change_pct: vixSeries.daily_change_pct,
      regime: classifyVixRegime(vixSeries.close),
    };
  } catch (err) {
    fetchedAnyFailure = true;
    console.warn('[fetch_market_state] Failed to fetch ^VIX:', err.message);
    if (prev?.vix) {
      fetchedVix = { ...prev.vix };
    } else {
      fetchedVix = {
        close: FALLBACK_DEFAULTS.vix_close,
        prev_close: FALLBACK_DEFAULTS.vix_close,
        change_pct: 0.0,
        regime: FALLBACK_DEFAULTS.vix_regime,
      };
    }
  }

  const effectiveMarketDate = latestMarketDate || prev?.market_date || etNow.dateStr;
  // Detect weekday market holiday: cron ran on Mon-Fri after close (or any weekday),
  // but Yahoo's latest regular-session date is strictly older than today ET.
  const isMarketHoliday =
    isWeekday && latestMarketDate !== null && latestMarketDate < etNow.dateStr
      ? true
      : fetchedAnyFailure && Boolean(prev?.is_market_holiday);

  const { market_session, fog_of_war_active } = getSessionFromDate(now, isMarketHoliday);

  const nextSnapshot = {
    schema_version: '1.1.0',
    updated_at_iso: now.toISOString(),
    market_date: effectiveMarketDate,
    source: 'github_actions_cron',
    is_market_holiday: isMarketHoliday,
    stale_after_hours: 78,
    vix: fetchedVix,
    tickers: fetchedTickers,
    fallback_defaults: FALLBACK_DEFAULTS,
    market_session,
    fog_of_war_active,
  };

  validateSnapshot(nextSnapshot);

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(nextSnapshot, null, 2) + '\n', 'utf8');

  console.log(
    `[fetch_market_state] Wrote ${OUTPUT_PATH} (date=${effectiveMarketDate}, session=${market_session}, holiday=${isMarketHoliday}, vix=${fetchedVix.close}/${fetchedVix.regime}, partial_fallback=${fetchedAnyFailure})`
  );
}

main().catch((err) => {
  console.error('[fetch_market_state] Fatal error, preserving existing file:', err);
  process.exitCode = 1;
});
