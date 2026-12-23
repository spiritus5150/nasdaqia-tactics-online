/**
 * Nasdaqia Tactics Online — Firebase Cloud Functions v2 Scheduled Market Feed
 *
 * Replaces the GitHub Actions cron with 4 evenly spaced weekday runs across
 * 3 `onSchedule` jobs in `America/Los_Angeles` (stays strictly within Google
 * Cloud Scheduler's 3 free jobs/month per billing account):
 *   - syncMarketOpen   : Mon–Fri 6:55 AM PT (55 6 * * 1-5)
 *   - syncMarketMidday : Mon–Fri 9:15 AM & 11:15 AM PT Intraday (15 9,11 * * 1-5)
 *   - syncMarketClose  : Mon–Fri 1:15 PM PT (15 13 * * 1-5)
 *
 * Plus an IAM-authenticated manual HTTP trigger (`syncMarketNow`) for live checks.
 * Writes exact schema v1.1.0 directly to Firestore `config/market_state` in the
 * named database `nasdaqia-tactics-db`.
 */

import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onRequest } from 'firebase-functions/v2/https';

export const REGION = 'us-east1';
export const TIME_ZONE = 'America/Los_Angeles';
export const FIRESTORE_DB_ID = process.env.NASDAQIA_FIRESTORE_DB || 'nasdaqia-tactics-db';
export const MARKET_DOC_PATH = 'config/market_state';
export const SCHEMA_VERSION = '1.1.0';
export const STALE_AFTER_HOURS = 78;

export const TICKER_MAP = Object.freeze({
  appla: 'AAPL',
  micro: 'MSFT',
  alpha: 'GOOGL',
  metty: 'META',
  nivi: 'NVDA',
});

export const VIX_SYMBOL = '^VIX';

export const FALLBACK_DEFAULTS = Object.freeze({
  vix_close: 18.0,
  vix_regime: 'normal',
  daily_change_pct: 0.0,
  trend_5d_pct: 0.0,
  buff_tier: 'neutral_day',
});

const NEUTRAL_FALLBACK_PRICE = Object.freeze({
  AAPL: 225.0,
  MSFT: 420.0,
  GOOGL: 175.0,
  META: 580.0,
  NVDA: 135.0,
});

const VALID_SESSIONS = new Set(['open', 'closed', 'weekend_closed', 'holiday_closed']);
const VALID_BUFF_TIERS = new Set(['bull_surge', 'green_day', 'neutral_day', 'red_day', 'bear_crash']);
const VALID_VIX_REGIMES = new Set(['calm', 'normal', 'elevated', 'panic']);
const VALID_SYNC_MODES = new Set(['auto', 'open', 'midday', 'close']);

const YAHOO_HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
const FETCH_TIMEOUT_MS = 12_000;

let cachedDb = null;

function getDb() {
  if (getApps().length === 0) {
    initializeApp();
  }
  if (!cachedDb) {
    cachedDb = getFirestore(undefined, FIRESTORE_DB_ID);
  }
  return cachedDb;
}

// ---------------------------------------------------------------------------
// US NYSE/NASDAQ Calendar & Holiday Helpers (ported 1:1 from scripts/fetch_market.py)
// ---------------------------------------------------------------------------

function easterSunday(year) {
  // Anonymous Gregorian algorithm (Meeus/Jones/Butcher)
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function addUtcDays(date, days) {
  return new Date(date.getTime() + days * 86_400_000);
}

function formatUtcDate(date) {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function nthWeekdayUtc(year, monthIndex0, targetUtcDay, n) {
  // targetUtcDay: 0=Sun, 1=Mon, ..., 4=Thu, ..., 6=Sat
  const first = new Date(Date.UTC(year, monthIndex0, 1));
  const offset = (targetUtcDay - first.getUTCDay() + 7) % 7;
  return new Date(Date.UTC(year, monthIndex0, 1 + offset + 7 * (n - 1)));
}

function lastWeekdayUtc(year, monthIndex0, targetUtcDay) {
  const last = new Date(Date.UTC(year, monthIndex0 + 1, 0));
  const offset = (last.getUTCDay() - targetUtcDay + 7) % 7;
  return new Date(Date.UTC(year, monthIndex0, last.getUTCDate() - offset));
}

function observedNyseDate(year, monthIndex0, day) {
  const d = new Date(Date.UTC(year, monthIndex0, day));
  const dow = d.getUTCDay();
  if (dow === 6) return addUtcDays(d, -1); // Saturday -> Friday
  if (dow === 0) return addUtcDays(d, 1); // Sunday -> Monday
  return d;
}

export function getNyseHolidays(year) {
  const easter = easterSunday(year);
  return new Set([
    formatUtcDate(observedNyseDate(year, 0, 1)), // New Year's Day
    formatUtcDate(nthWeekdayUtc(year, 0, 1, 3)), // MLK Jr. Day (3rd Mon Jan)
    formatUtcDate(nthWeekdayUtc(year, 1, 1, 3)), // Presidents' Day (3rd Mon Feb)
    formatUtcDate(addUtcDays(easter, -2)), // Good Friday
    formatUtcDate(lastWeekdayUtc(year, 4, 1)), // Memorial Day (last Mon May)
    formatUtcDate(observedNyseDate(year, 5, 19)), // Juneteenth
    formatUtcDate(observedNyseDate(year, 6, 4)), // Independence Day
    formatUtcDate(nthWeekdayUtc(year, 8, 1, 1)), // Labor Day (1st Mon Sep)
    formatUtcDate(nthWeekdayUtc(year, 10, 4, 4)), // Thanksgiving (4th Thu Nov)
    formatUtcDate(observedNyseDate(year, 11, 25)), // Christmas Day
  ]);
}

export function isNyseHoliday(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const year = Number(dateStr.slice(0, 4));
  // Check adjacent year too in case New Year's observed falls on Dec 31
  return getNyseHolidays(year).has(dateStr) || getNyseHolidays(year + 1).has(dateStr);
}

function normalizeShortOffset(rawOffset) {
  // e.g. "GMT-5" -> "-05:00", "GMT-04:00" -> "-04:00", "GMT" -> "+00:00"
  if (!rawOffset || rawOffset === 'GMT' || rawOffset === 'UTC') return '+00:00';
  const match = rawOffset.match(/(?:GMT|UTC)([+-])(\d{1,2})(?::?(\d{2}))?/i);
  if (!match) return '-05:00';
  const sign = match[1];
  const hh = match[2].padStart(2, '0');
  const mm = (match[3] || '00').padStart(2, '0');
  return `${sign}${hh}:${mm}`;
}

export function getEasternParts(now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZoneName: 'shortOffset',
  });
  const map = {};
  for (const part of fmt.formatToParts(now)) {
    map[part.type] = part.value;
  }
  const year = map.year;
  const month = map.month;
  const day = map.day;
  const hourStr = map.hour === '24' ? '00' : String(map.hour || '00').padStart(2, '0');
  const minStr = String(map.minute || '00').padStart(2, '0');
  const secStr = String(map.second || '00').padStart(2, '0');
  const isoOffset = normalizeShortOffset(map.timeZoneName);
  const dateStr = `${year}-${month}-${day}`;
  const hour = Number(hourStr);
  const minute = Number(minStr);
  const second = Number(secStr);
  return {
    dateStr,
    weekday: map.weekday,
    hour,
    minute,
    second,
    minutesOfDay: hour * 60 + minute,
    isoOffset,
    updatedAtIso: `${dateStr}T${hourStr}:${minStr}:${secStr}${isoOffset}`,
  };
}

export function determineSession(now = new Date(), mode = 'auto') {
  const et = getEasternParts(now);

  if (et.weekday === 'Sat' || et.weekday === 'Sun') {
    return {
      market_session: 'weekend_closed',
      fog_of_war_active: true,
      is_market_holiday: false,
      etDateStr: et.dateStr,
    };
  }

  if (isNyseHoliday(et.dateStr)) {
    return {
      market_session: 'holiday_closed',
      fog_of_war_active: true,
      is_market_holiday: true,
      etDateStr: et.dateStr,
    };
  }

  if (mode === 'open' || mode === 'midday') {
    return {
      market_session: 'open',
      fog_of_war_active: false,
      is_market_holiday: false,
      etDateStr: et.dateStr,
    };
  }

  if (mode === 'close') {
    return {
      market_session: et.weekday === 'Fri' ? 'weekend_closed' : 'closed',
      fog_of_war_active: true,
      is_market_holiday: false,
      etDateStr: et.dateStr,
    };
  }

  // mode === 'auto': regular US equity hours 09:30 <= ET < 16:00
  if (et.minutesOfDay >= 9 * 60 + 30 && et.minutesOfDay < 16 * 60) {
    return {
      market_session: 'open',
      fog_of_war_active: false,
      is_market_holiday: false,
      etDateStr: et.dateStr,
    };
  }

  return {
    market_session: et.weekday === 'Fri' ? 'weekend_closed' : 'closed',
    fog_of_war_active: true,
    is_market_holiday: false,
    etDateStr: et.dateStr,
  };
}

// ---------------------------------------------------------------------------
// Buff Tier, VIX Regime & Series Calculation Helpers
// ---------------------------------------------------------------------------

export function computeBuffTier(dailyChangePct) {
  if (dailyChangePct >= 3.0) return 'bull_surge';
  if (dailyChangePct >= 0.75) return 'green_day';
  if (dailyChangePct <= -3.0) return 'bear_crash';
  if (dailyChangePct <= -0.75) return 'red_day';
  return 'neutral_day';
}

export function computeVixRegime(vixClose) {
  if (vixClose < 15.0) return 'calm';
  if (vixClose <= 20.0) return 'normal';
  if (vixClose <= 30.0) return 'elevated';
  return 'panic';
}

export function pctChange(current, previous) {
  if (!Number.isFinite(previous) || previous === 0) return 0.0;
  const rounded = Math.round(((current - previous) / previous) * 10_000) / 100;
  return Object.is(rounded, -0) ? 0.0 : rounded;
}

function round2(value) {
  const rounded = Math.round(Number(value) * 100) / 100;
  return Object.is(rounded, -0) ? 0.0 : rounded;
}

function isFiniteNumber(val) {
  return typeof val === 'number' && Number.isFinite(val);
}

export function dedupeEtPairs(pairs) {
  const deduped = [];
  for (const [dateStr, closeVal] of pairs) {
    if (typeof dateStr !== 'string' || !isFiniteNumber(closeVal) || closeVal <= 0) {
      continue;
    }
    if (deduped.length > 0 && deduped[deduped.length - 1][0] === dateStr) {
      deduped[deduped.length - 1] = [dateStr, Number(closeVal)];
    } else {
      deduped.push([dateStr, Number(closeVal)]);
    }
  }
  if (deduped.length < 2) {
    throw new Error(`Insufficient valid daily closes (${deduped.length} rows).`);
  }
  return {
    closes: deduped.map(([, close]) => close),
    latestDate: deduped[deduped.length - 1][0],
  };
}

function computeStats(closes, symbol) {
  if (!Array.isArray(closes) || closes.length < 2) {
    throw new Error(`Need at least 2 closes for ${symbol}, got ${closes?.length ?? 0}`);
  }
  const latest = round2(closes[closes.length - 1]);
  const prev = round2(closes[closes.length - 2]);
  const dailyPct = pctChange(latest, prev);
  const base5d = closes.length >= 6 ? Number(closes[closes.length - 6]) : Number(closes[0]);
  const trend5d = pctChange(latest, base5d);
  return { latest, prev, dailyPct, trend5d };
}

function firstPositiveFinite(...values) {
  for (const val of values) {
    if (isFiniteNumber(val) && val > 0) {
      return Number(val);
    }
  }
  return null;
}

async function fetchYahooChartResult(host, symbol, range, fetchFn) {
  const encoded = encodeURIComponent(symbol);
  const url = `${host}/v8/finance/chart/${encoded}?range=${range}&interval=1d&includePrePost=false`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetchFn(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NasdaqiaTacticsBot/1.0)',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const payload = await resp.json();
    const result = payload?.chart?.result?.[0];
    if (!result) {
      throw new Error('Missing chart.result[0]');
    }
    return result;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOneDayPreviousClose(host, symbol, fetchFn) {
  try {
    const result = await fetchYahooChartResult(host, symbol, '1d', fetchFn);
    const meta = result.meta && typeof result.meta === 'object' ? result.meta : {};
    const directPrev = firstPositiveFinite(meta.regularMarketPreviousClose, meta.previousClose);
    if (directPrev !== null) return directPrev;
    // Only read chartPreviousClose when the response itself is a 1d query.
    if (!meta.range || meta.range === '1d') {
      return firstPositiveFinite(meta.chartPreviousClose);
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchSymbolChartSeries(symbol, fetchFn = globalThis.fetch) {
  const errors = [];

  for (const host of YAHOO_HOSTS) {
    try {
      const result = await fetchYahooChartResult(host, symbol, '15d', fetchFn);
      const meta = result.meta && typeof result.meta === 'object' ? result.meta : {};
      const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
      const rawCloses = Array.isArray(result.indicators?.quote?.[0]?.close)
        ? result.indicators.quote[0].close
        : [];

      // Preserve null daily bars per ET date so we can detect gaps like a missing yesterday bar.
      const dedupedBars = [];
      const len = Math.min(timestamps.length, rawCloses.length);
      for (let i = 0; i < len; i++) {
        const ts = timestamps[i];
        if (!isFiniteNumber(ts)) continue;
        const etDate = getEasternParts(new Date(ts * 1000)).dateStr;
        const rawVal = rawCloses[i];
        const validClose = isFiniteNumber(rawVal) && rawVal > 0 ? Number(rawVal) : null;

        if (dedupedBars.length > 0 && dedupedBars[dedupedBars.length - 1].etDate === etDate) {
          if (validClose !== null) {
            dedupedBars[dedupedBars.length - 1].close = validClose;
          }
        } else {
          dedupedBars.push({ etDate, close: validClose });
        }
      }

      // Reconcile latest regular-market quote when meta carries a newer/fresher price.
      const metaPrice = firstPositiveFinite(meta.regularMarketPrice);
      const metaMarketDate = isFiniteNumber(meta.regularMarketTime)
        ? getEasternParts(new Date(meta.regularMarketTime * 1000)).dateStr
        : null;
      if (metaPrice !== null && metaMarketDate !== null && dedupedBars.length > 0) {
        const lastBar = dedupedBars[dedupedBars.length - 1];
        if (metaMarketDate > lastBar.etDate) {
          dedupedBars.push({ etDate: metaMarketDate, close: metaPrice });
        } else if (metaMarketDate === lastBar.etDate) {
          lastBar.close = metaPrice;
        }
      }

      let lastValidIdx = -1;
      let prevValidIdx = -1;
      for (let i = dedupedBars.length - 1; i >= 0; i--) {
        if (dedupedBars[i].close !== null) {
          if (lastValidIdx === -1) {
            lastValidIdx = i;
          } else {
            prevValidIdx = i;
            break;
          }
        }
      }

      const validBars = dedupedBars.filter((b) => b.close !== null);
      const hasGapBeforeLatest =
        lastValidIdx >= 0 && prevValidIdx >= 0 && lastValidIdx - prevValidIdx > 1;

      // Resolve prev_close without ever using meta.chartPreviousClose from the 15d range.
      const directMetaPrev = firstPositiveFinite(
        meta.regularMarketPreviousClose,
        meta.previousClose
      );
      const impliedPrevFromMeta =
        metaPrice !== null &&
        isFiniteNumber(meta.regularMarketChangePercent) &&
        1 + meta.regularMarketChangePercent / 100 > 0
          ? round2(metaPrice / (1 + meta.regularMarketChangePercent / 100))
          : null;
      const barPrevClose = validBars.length >= 2 ? validBars[validBars.length - 2].close : null;
      const prevBarDisagrees =
        barPrevClose === null ||
        (impliedPrevFromMeta !== null &&
          impliedPrevFromMeta > 0 &&
          Math.abs(barPrevClose - impliedPrevFromMeta) / impliedPrevFromMeta > 0.002);
      const needsPrevRecovery = directMetaPrev === null && (hasGapBeforeLatest || prevBarDisagrees);

      let resolvedPrevClose;
      if (directMetaPrev !== null) {
        resolvedPrevClose = directMetaPrev;
      } else if (needsPrevRecovery) {
        const oneDayPrev = await fetchOneDayPreviousClose(host, symbol, fetchFn);
        resolvedPrevClose = oneDayPrev ?? impliedPrevFromMeta ?? barPrevClose;
      } else {
        resolvedPrevClose = barPrevClose;
      }

      const closes = validBars.map((b) => b.close);
      const latestDate = validBars.length > 0 ? validBars[validBars.length - 1].etDate : null;

      if (validBars.length === 1 && isFiniteNumber(resolvedPrevClose) && resolvedPrevClose > 0) {
        closes.unshift(Number(resolvedPrevClose));
      } else if (
        validBars.length >= 2 &&
        isFiniteNumber(resolvedPrevClose) &&
        resolvedPrevClose > 0
      ) {
        if (hasGapBeforeLatest) {
          closes.splice(closes.length - 1, 0, Number(resolvedPrevClose));
        } else if (Math.abs(closes[closes.length - 2] - resolvedPrevClose) > 0.005) {
          closes[closes.length - 2] = Number(resolvedPrevClose);
        }
      }

      if (closes.length < 2 || !latestDate) {
        throw new Error(`Insufficient valid daily closes (${closes.length} rows).`);
      }

      return { closes, latestDate };
    } catch (err) {
      errors.push(`${host}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  throw new Error(`Yahoo chart API failed for ${symbol} (${errors.join('; ')})`);
}

// ---------------------------------------------------------------------------
// Snapshot Builder & Strict Schema v1.1.0 Validator
// ---------------------------------------------------------------------------

function buildFallbackVix() {
  return {
    close: FALLBACK_DEFAULTS.vix_close,
    prev_close: FALLBACK_DEFAULTS.vix_close,
    change_pct: FALLBACK_DEFAULTS.daily_change_pct,
    regime: FALLBACK_DEFAULTS.vix_regime,
  };
}

function buildFallbackTicker(symbol) {
  const neutralPrice = NEUTRAL_FALLBACK_PRICE[symbol] ?? 100.0;
  return {
    symbol,
    close: neutralPrice,
    prev_close: neutralPrice,
    daily_change_pct: FALLBACK_DEFAULTS.daily_change_pct,
    trend_5d_pct: FALLBACK_DEFAULTS.trend_5d_pct,
    buff_tier: FALLBACK_DEFAULTS.buff_tier,
  };
}

export function buildMarketSnapshot({
  seriesBySymbol,
  marketDate,
  now = new Date(),
  mode = 'auto',
  source = 'firebase_scheduled_function',
  previousSnapshot = null,
}) {
  const et = getEasternParts(now);
  const { market_session, fog_of_war_active, is_market_holiday } = determineSession(now, mode);

  let vixObj;
  if (Array.isArray(seriesBySymbol?.[VIX_SYMBOL])) {
    const { latest, prev, dailyPct } = computeStats(seriesBySymbol[VIX_SYMBOL], VIX_SYMBOL);
    vixObj = {
      close: latest,
      prev_close: prev,
      change_pct: dailyPct,
      regime: computeVixRegime(latest),
    };
  } else if (
    previousSnapshot?.vix &&
    typeof previousSnapshot.vix === 'object' &&
    isFiniteNumber(previousSnapshot.vix.close) &&
    isFiniteNumber(previousSnapshot.vix.prev_close) &&
    isFiniteNumber(previousSnapshot.vix.change_pct) &&
    VALID_VIX_REGIMES.has(previousSnapshot.vix.regime)
  ) {
    vixObj = {
      close: previousSnapshot.vix.close,
      prev_close: previousSnapshot.vix.prev_close,
      change_pct: previousSnapshot.vix.change_pct,
      regime: previousSnapshot.vix.regime,
    };
  } else {
    vixObj = buildFallbackVix();
  }

  const tickers = {};
  const prevTickers =
    previousSnapshot?.tickers && typeof previousSnapshot.tickers === 'object'
      ? previousSnapshot.tickers
      : {};

  for (const [factionKey, symbol] of Object.entries(TICKER_MAP)) {
    if (Array.isArray(seriesBySymbol?.[symbol])) {
      const { latest, prev, dailyPct, trend5d } = computeStats(seriesBySymbol[symbol], symbol);
      tickers[factionKey] = {
        symbol,
        close: latest,
        prev_close: prev,
        daily_change_pct: dailyPct,
        trend_5d_pct: trend5d,
        buff_tier: computeBuffTier(dailyPct),
      };
    } else if (
      prevTickers[factionKey] &&
      typeof prevTickers[factionKey] === 'object' &&
      prevTickers[factionKey].symbol === symbol &&
      isFiniteNumber(prevTickers[factionKey].close) &&
      prevTickers[factionKey].close > 0 &&
      isFiniteNumber(prevTickers[factionKey].prev_close) &&
      prevTickers[factionKey].prev_close > 0 &&
      isFiniteNumber(prevTickers[factionKey].daily_change_pct) &&
      isFiniteNumber(prevTickers[factionKey].trend_5d_pct) &&
      VALID_BUFF_TIERS.has(prevTickers[factionKey].buff_tier)
    ) {
      tickers[factionKey] = { ...prevTickers[factionKey] };
    } else {
      tickers[factionKey] = buildFallbackTicker(symbol);
    }
  }

  return {
    schema_version: SCHEMA_VERSION,
    updated_at_iso: et.updatedAtIso,
    market_date: marketDate || et.dateStr,
    source,
    is_market_holiday,
    stale_after_hours: STALE_AFTER_HOURS,
    vix: vixObj,
    tickers,
    fallback_defaults: { ...FALLBACK_DEFAULTS },
    market_session,
    fog_of_war_active,
  };
}

export function validateMarketSnapshot(snapshot) {
  const errors = [];
  const expectedTop = [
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

  if (!snapshot || typeof snapshot !== 'object') {
    throw new Error('market_state root must be a plain object');
  }

  const keys = Object.keys(snapshot);
  for (const reqKey of expectedTop) {
    if (!keys.includes(reqKey)) errors.push(`Missing key: ${reqKey}`);
  }
  for (const k of keys) {
    if (!expectedTop.includes(k)) errors.push(`Unexpected key: ${k}`);
  }

  if (typeof snapshot.schema_version !== 'string' || !/^\d+\.\d+\.\d+$/.test(snapshot.schema_version)) {
    errors.push('Invalid schema_version');
  }
  if (typeof snapshot.updated_at_iso !== 'string' || Number.isNaN(Date.parse(snapshot.updated_at_iso))) {
    errors.push('Invalid updated_at_iso');
  }
  if (typeof snapshot.market_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(snapshot.market_date)) {
    errors.push('Invalid market_date');
  }
  if (typeof snapshot.source !== 'string' || snapshot.source.length === 0) {
    errors.push('Invalid source');
  }
  if (typeof snapshot.is_market_holiday !== 'boolean') {
    errors.push('Invalid is_market_holiday');
  }
  if (!isFiniteNumber(snapshot.stale_after_hours) || snapshot.stale_after_hours < 1) {
    errors.push('Invalid stale_after_hours');
  }
  if (!VALID_SESSIONS.has(snapshot.market_session)) {
    errors.push('Invalid market_session');
  }
  if (typeof snapshot.fog_of_war_active !== 'boolean') {
    errors.push('Invalid fog_of_war_active');
  }

  const vix = snapshot.vix;
  if (!vix || typeof vix !== 'object') {
    errors.push('Invalid vix object');
  } else {
    const vKeys = Object.keys(vix).sort().join(',');
    if (vKeys !== 'change_pct,close,prev_close,regime') {
      errors.push(`Invalid vix keys: ${vKeys}`);
    }
    if (
      !isFiniteNumber(vix.close) ||
      vix.close < 0 ||
      !isFiniteNumber(vix.prev_close) ||
      vix.prev_close < 0 ||
      !isFiniteNumber(vix.change_pct) ||
      !VALID_VIX_REGIMES.has(vix.regime)
    ) {
      errors.push('Invalid vix values');
    }
  }

  const tickers = snapshot.tickers;
  if (!tickers || typeof tickers !== 'object') {
    errors.push('Invalid tickers object');
  } else {
    const tKeys = Object.keys(tickers).sort().join(',');
    if (tKeys !== Object.keys(TICKER_MAP).sort().join(',')) {
      errors.push(`Invalid tickers keys: ${tKeys}`);
    }
    for (const [fk, sym] of Object.entries(TICKER_MAP)) {
      const t = tickers[fk];
      if (!t || typeof t !== 'object') {
        errors.push(`Missing ticker ${fk}`);
        continue;
      }
      const itemKeys = Object.keys(t).sort().join(',');
      if (itemKeys !== 'buff_tier,close,daily_change_pct,prev_close,symbol,trend_5d_pct') {
        errors.push(`Invalid ticker keys for ${fk}: ${itemKeys}`);
      }
      if (
        t.symbol !== sym ||
        !isFiniteNumber(t.close) ||
        t.close <= 0 ||
        !isFiniteNumber(t.prev_close) ||
        t.prev_close <= 0 ||
        !isFiniteNumber(t.daily_change_pct) ||
        !isFiniteNumber(t.trend_5d_pct) ||
        !VALID_BUFF_TIERS.has(t.buff_tier)
      ) {
        errors.push(`Invalid ticker values for ${fk}`);
      }
    }
  }

  const fb = snapshot.fallback_defaults;
  if (
    !fb ||
    typeof fb !== 'object' ||
    fb.vix_close !== FALLBACK_DEFAULTS.vix_close ||
    fb.vix_regime !== FALLBACK_DEFAULTS.vix_regime ||
    fb.daily_change_pct !== FALLBACK_DEFAULTS.daily_change_pct ||
    fb.trend_5d_pct !== FALLBACK_DEFAULTS.trend_5d_pct ||
    fb.buff_tier !== FALLBACK_DEFAULTS.buff_tier
  ) {
    errors.push('Invalid fallback_defaults');
  }

  if (errors.length > 0) {
    throw new Error(`market_state validation failed:\n - ${errors.join('\n - ')}`);
  }
}

// ---------------------------------------------------------------------------
// Core Sync Orchestrator (shared by all 3 schedules & manual trigger)
// ---------------------------------------------------------------------------

export async function runMarketSync({
  mode = 'auto',
  source = 'firebase_scheduled_function',
  now = new Date(),
  fetchFn = globalThis.fetch,
  firestoreDb = null,
} = {}) {
  const safeMode = VALID_SYNC_MODES.has(mode) ? mode : 'auto';
  const targetDb = firestoreDb ?? getDb();
  const docRef = targetDb.doc(MARKET_DOC_PATH);

  let previousSnapshot = null;
  try {
    const existingSnap = await docRef.get();
    if (existingSnap && existingSnap.exists) {
      previousSnapshot = existingSnap.data() || null;
    }
  } catch (err) {
    console.warn('[marketSync] Could not read existing config/market_state:', err);
  }

  const symbols = [...Object.values(TICKER_MAP), VIX_SYMBOL];
  const results = await Promise.allSettled(
    symbols.map((symbol) => fetchSymbolChartSeries(symbol, fetchFn))
  );

  const seriesBySymbol = {};
  const warnings = [];
  let latestMarketDate = null;
  let fetchedCount = 0;

  for (let i = 0; i < symbols.length; i++) {
    const symbol = symbols[i];
    const res = results[i];
    if (res.status === 'fulfilled') {
      seriesBySymbol[symbol] = res.value.closes;
      fetchedCount++;
      if (!latestMarketDate || res.value.latestDate > latestMarketDate) {
        latestMarketDate = res.value.latestDate;
      }
    } else {
      warnings.push(
        `${symbol}: ${res.reason instanceof Error ? res.reason.message : String(res.reason)}`
      );
    }
  }

  const marketDate =
    latestMarketDate ||
    (typeof previousSnapshot?.market_date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(previousSnapshot.market_date)
      ? previousSnapshot.market_date
      : getEasternParts(now).dateStr);

  const snapshot = buildMarketSnapshot({
    seriesBySymbol,
    marketDate,
    now,
    mode: safeMode,
    source,
    previousSnapshot,
  });

  validateMarketSnapshot(snapshot);
  await docRef.set(snapshot);

  return { snapshot, warnings, fetchedCount };
}

// ---------------------------------------------------------------------------
// Firebase Cloud Functions v2 Exports (3 free Cloud Scheduler jobs + 1 manual)
// ---------------------------------------------------------------------------

const SCHEDULE_OPTS = {
  timeZone: TIME_ZONE,
  region: REGION,
  memory: '256MiB',
  timeoutSeconds: 60,
  retryCount: 2,
};

export const syncMarketOpen = onSchedule(
  { ...SCHEDULE_OPTS, schedule: '55 6 * * 1-5' },
  async () => {
    const res = await runMarketSync({ mode: 'open', source: 'firebase_scheduled_open' });
    console.log(
      `[syncMarketOpen] updated config/market_state (${res.snapshot.market_date}, session=${res.snapshot.market_session}, fetched=${res.fetchedCount}/6, warnings=${res.warnings.length})`
    );
    if (res.warnings.length > 0) {
      console.warn('[syncMarketOpen] partial warnings:', res.warnings);
    }
  }
);

export const syncMarketMidday = onSchedule(
  { ...SCHEDULE_OPTS, schedule: '15 9,11 * * 1-5' },
  async () => {
    const res = await runMarketSync({ mode: 'midday', source: 'firebase_scheduled_midday' });
    console.log(
      `[syncMarketMidday] updated config/market_state (${res.snapshot.market_date}, session=${res.snapshot.market_session}, fetched=${res.fetchedCount}/6, warnings=${res.warnings.length})`
    );
    if (res.warnings.length > 0) {
      console.warn('[syncMarketMidday] partial warnings:', res.warnings);
    }
  }
);

export const syncMarketClose = onSchedule(
  { ...SCHEDULE_OPTS, schedule: '15 13 * * 1-5' },
  async () => {
    const res = await runMarketSync({ mode: 'close', source: 'firebase_scheduled_close' });
    console.log(
      `[syncMarketClose] updated config/market_state (${res.snapshot.market_date}, session=${res.snapshot.market_session}, fetched=${res.fetchedCount}/6, warnings=${res.warnings.length})`
    );
    if (res.warnings.length > 0) {
      console.warn('[syncMarketClose] partial warnings:', res.warnings);
    }
  }
);

export const syncMarketNow = onRequest(
  { region: REGION, memory: '256MiB', timeoutSeconds: 60 },
  async (req, res) => {
    const rawMode =
      (req?.body && typeof req.body === 'object' ? req.body.mode : undefined) ??
      (req?.query ? req.query.mode : undefined) ??
      'auto';
    const mode = String(rawMode || 'auto').trim().toLowerCase();
    if (!VALID_SYNC_MODES.has(mode)) {
      res.status(400).json({
        ok: false,
        error: `Invalid mode "${mode}". Expected one of: auto, open, midday, close.`,
      });
      return;
    }

    try {
      const result = await runMarketSync({ mode, source: 'firebase_manual_sync' });
      res.status(200).json({
        ok: true,
        mode,
        fetchedCount: result.fetchedCount,
        warnings: result.warnings,
        snapshot: result.snapshot,
      });
    } catch (err) {
      console.error('[syncMarketNow] failed:', err);
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
);
