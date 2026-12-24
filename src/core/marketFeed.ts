/**
 * Nasdaqia Tactics Online v1.1 — Daily Stock Market & VIX Feed Loader
 *
 * Strictly implements `specs/daily_market_feed_integration.md`:
 * - Single client-side fetch to `data/market_state.json` (`cache: 'no-store'`)
 * - `localStorage` persistence under key `nasdaqia_market_state_v1`
 * - `stale_after_hours: 78` freshness check (cleanly spans Fri close -> Mon close)
 * - Holiday carryover (`is_market_holiday: true`) keeps prior session active
 * - Exact canonical 5 buff tiers and 4 VIX regimes
 * - `isMarketOpenNow(date)` for Mon-Fri 09:30-16:00 America/New_York (DST-safe)
 * - `lockMarketState()` deep-clone + deep-freeze snapshot for PvP determinism
 */

import { assetUrl } from './dataLoader';
import type {
  Faction,
  FactionKey,
  MarketBuffTier,
  MarketFallbackDefaults,
  MarketSession,
  MarketState,
  MarketTickerSnapshot,
  TickerSymbol,
  VixRegime,
} from './types';
import { FACTION_TO_KEY, FACTION_TO_TICKER } from './types';

export const MARKET_STORAGE_KEY = 'nasdaqia_market_state_v1';
export const DEFAULT_STALE_AFTER_HOURS = 78;
export const NEUTRAL_FEED_BADGE = 'MARKET NEUTRAL (OFFLINE / STALE FEED)';

export const CANONICAL_FALLBACK_DEFAULTS: Readonly<MarketFallbackDefaults> = Object.freeze({
  vix_close: 18.0,
  vix_regime: 'normal',
  daily_change_pct: 0.0,
  trend_5d_pct: 0.0,
  buff_tier: 'neutral_day',
});

const FACTION_KEYS_AND_SYMBOLS: ReadonlyArray<{ key: FactionKey; symbol: TickerSymbol }> = [
  { key: 'appla', symbol: 'AAPL' },
  { key: 'micro', symbol: 'MSFT' },
  { key: 'alpha', symbol: 'GOOGL' },
  { key: 'metty', symbol: 'META' },
  { key: 'nivi', symbol: 'NVDA' },
];

const VALID_BUFF_TIERS: ReadonlySet<string> = new Set([
  'bull_surge',
  'green_day',
  'neutral_day',
  'red_day',
  'bear_crash',
]);

const VALID_VIX_REGIMES: ReadonlySet<string> = new Set([
  'calm',
  'normal',
  'elevated',
  'panic',
]);

const VALID_SESSIONS: ReadonlySet<string> = new Set([
  'open',
  'closed',
  'weekend_closed',
  'holiday_closed',
]);

// ---------------------------------------------------------------------------
// Canonical Buff-Tier & VIX Regime Classifiers
// ---------------------------------------------------------------------------

export function classifyBuffTier(dailyChangePct: number): MarketBuffTier {
  if (dailyChangePct >= 3.0) return 'bull_surge';
  if (dailyChangePct >= 0.75) return 'green_day';
  if (dailyChangePct <= -3.0) return 'bear_crash';
  if (dailyChangePct <= -0.75) return 'red_day';
  return 'neutral_day';
}

/**
 * Canonical 4 VIX regimes:
 * - `calm`: `< 15.0`
 * - `normal`: `15.0 – 20.0` (inclusive)
 * - `elevated`: `20.01 – 30.0` (`> 20.0 && <= 30.0`)
 * - `panic`: `> 30.0` (`>= 30.01`)
 */
export function classifyVixRegime(vixClose: number): VixRegime {
  if (vixClose < 15.0) return 'calm';
  if (vixClose <= 20.0) return 'normal';
  if (vixClose <= 30.0) return 'elevated';
  return 'panic';
}

export interface GoddessMarketModifier {
  faction: Faction;
  symbol: TickerSymbol;
  dailyChangePct: number;
  buffTier: MarketBuffTier;
  atk: number;
  def: number;
  startingHype: number;
}

export function getBuffTierModifier(
  tier: MarketBuffTier
): { atk: number; def: number; startingHype: number } {
  switch (tier) {
    case 'bull_surge':
      return { atk: 2, def: 2, startingHype: 1 };
    case 'green_day':
      return { atk: 1, def: 1, startingHype: 0 };
    case 'neutral_day':
      return { atk: 0, def: 0, startingHype: 0 };
    case 'red_day':
      return { atk: -1, def: -1, startingHype: 0 };
    case 'bear_crash':
      return { atk: -2, def: -2, startingHype: 0 };
  }
}

export function getGoddessMarketModifier(
  snapshot: MarketState,
  faction: Faction
): GoddessMarketModifier {
  const key = FACTION_TO_KEY[faction];
  const ticker = snapshot.tickers[key];
  const mod = getBuffTierModifier(ticker.buff_tier);
  return {
    faction,
    symbol: ticker.symbol ?? FACTION_TO_TICKER[faction],
    dailyChangePct: ticker.daily_change_pct,
    buffTier: ticker.buff_tier,
    atk: mod.atk,
    def: mod.def,
    startingHype: mod.startingHype,
  };
}

// ---------------------------------------------------------------------------
// US Eastern Market Calendar / Session Helper (Mon-Fri 09:30-16:00 ET)
// ---------------------------------------------------------------------------

interface EasternTimeParts {
  dateStr: string;
  weekday: string;
  minutesOfDay: number;
}

function getEasternTimeParts(date: Date): EasternTimeParts {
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
  const parts = fmt.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? 0 : Number(map.hour);
  const minute = Number(map.minute);
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    weekday: map.weekday,
    minutesOfDay: hour * 60 + minute,
  };
}

/**
 * Returns `true` iff `date` falls inside regular NYSE/NASDAQ trading hours:
 * Monday–Friday, 09:30 inclusive to 16:00 exclusive America/New_York (DST-aware).
 */
export function isMarketOpenNow(date: Date = new Date()): boolean {
  const et = getEasternTimeParts(date);
  if (et.weekday === 'Sat' || et.weekday === 'Sun') return false;
  return et.minutesOfDay >= 9 * 60 + 30 && et.minutesOfDay < 16 * 60;
}

export function getMarketSession(
  date: Date = new Date(),
  isMarketHoliday: boolean = false
): MarketSession {
  const et = getEasternTimeParts(date);
  if (et.weekday === 'Sat' || et.weekday === 'Sun') return 'weekend_closed';
  if (isMarketHoliday) return 'holiday_closed';
  if (et.minutesOfDay >= 9 * 60 + 30 && et.minutesOfDay < 16 * 60) return 'open';
  if (et.weekday === 'Fri' && et.minutesOfDay >= 16 * 60) return 'weekend_closed';
  return 'closed';
}

// ---------------------------------------------------------------------------
// Validation, Staleness & Neutral Defaults
// ---------------------------------------------------------------------------

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function validateMarketState(value: unknown): value is MarketState {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;

  if (typeof obj.schema_version !== 'string' || !/^\d+\.\d+\.\d+$/.test(obj.schema_version)) {
    return false;
  }
  if (typeof obj.updated_at_iso !== 'string' || Number.isNaN(Date.parse(obj.updated_at_iso))) {
    return false;
  }
  if (typeof obj.market_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(obj.market_date)) {
    return false;
  }
  if (typeof obj.source !== 'string' || obj.source.length === 0) return false;
  if (typeof obj.is_market_holiday !== 'boolean') return false;
  if (!isFiniteNumber(obj.stale_after_hours) || obj.stale_after_hours < 1) return false;

  // VIX check
  if (!obj.vix || typeof obj.vix !== 'object') return false;
  const vix = obj.vix as Record<string, unknown>;
  if (
    !isFiniteNumber(vix.close) ||
    vix.close < 0 ||
    !isFiniteNumber(vix.prev_close) ||
    vix.prev_close < 0 ||
    !isFiniteNumber(vix.change_pct) ||
    typeof vix.regime !== 'string' ||
    !VALID_VIX_REGIMES.has(vix.regime)
  ) {
    return false;
  }

  // Tickers check (all 5 required factions)
  if (!obj.tickers || typeof obj.tickers !== 'object') return false;
  const tickers = obj.tickers as Record<string, unknown>;
  for (const { key, symbol } of FACTION_KEYS_AND_SYMBOLS) {
    const t = tickers[key];
    if (!t || typeof t !== 'object') return false;
    const tr = t as Record<string, unknown>;
    if (
      tr.symbol !== symbol ||
      !isFiniteNumber(tr.close) ||
      tr.close <= 0 ||
      !isFiniteNumber(tr.prev_close) ||
      tr.prev_close <= 0 ||
      !isFiniteNumber(tr.daily_change_pct) ||
      !isFiniteNumber(tr.trend_5d_pct) ||
      typeof tr.buff_tier !== 'string' ||
      !VALID_BUFF_TIERS.has(tr.buff_tier)
    ) {
      return false;
    }
  }

  // Fallback defaults check
  if (!obj.fallback_defaults || typeof obj.fallback_defaults !== 'object') return false;
  const fb = obj.fallback_defaults as Record<string, unknown>;
  if (
    fb.vix_close !== 18.0 ||
    fb.vix_regime !== 'normal' ||
    fb.daily_change_pct !== 0.0 ||
    fb.trend_5d_pct !== 0.0 ||
    fb.buff_tier !== 'neutral_day'
  ) {
    return false;
  }

  // Optional in very old snapshots? No, schema v1.1 requires both, validate strictly.
  if (typeof obj.market_session !== 'string' || !VALID_SESSIONS.has(obj.market_session)) {
    return false;
  }
  if (typeof obj.fog_of_war_active !== 'boolean') return false;

  return true;
}

export function isMarketStateStale(
  snapshot: MarketState,
  now: Date = new Date()
): { stale: boolean; ageHours: number } {
  const updatedMs = Date.parse(snapshot.updated_at_iso);
  if (Number.isNaN(updatedMs)) {
    return { stale: true, ageHours: Number.POSITIVE_INFINITY };
  }
  const ageHours = (now.getTime() - updatedMs) / 3_600_000;
  const windowHours =
    isFiniteNumber(snapshot.stale_after_hours) && snapshot.stale_after_hours >= 1
      ? snapshot.stale_after_hours
      : DEFAULT_STALE_AFTER_HOURS;
  return { stale: ageHours > windowHours, ageHours };
}

export function buildNeutralMarketState(
  now: Date = new Date(),
  overrides?: {
    source?: string;
    fogOfWarActive?: boolean;
    marketSession?: MarketSession;
    isMarketHoliday?: boolean;
  }
): MarketState {
  const et = getEasternTimeParts(now);
  const marketSession =
    overrides?.marketSession ??
    getMarketSession(now, overrides?.isMarketHoliday ?? false);
  const fogOfWarActive = overrides?.fogOfWarActive ?? marketSession !== 'open';

  const makeNeutralTicker = (symbol: TickerSymbol): MarketTickerSnapshot => ({
    symbol,
    close: 100.0,
    prev_close: 100.0,
    daily_change_pct: CANONICAL_FALLBACK_DEFAULTS.daily_change_pct,
    trend_5d_pct: CANONICAL_FALLBACK_DEFAULTS.trend_5d_pct,
    buff_tier: CANONICAL_FALLBACK_DEFAULTS.buff_tier,
  });

  return {
    schema_version: '1.1.0',
    updated_at_iso: now.toISOString(),
    market_date: et.dateStr,
    source: overrides?.source ?? 'fallback_defaults',
    is_market_holiday: overrides?.isMarketHoliday ?? false,
    stale_after_hours: DEFAULT_STALE_AFTER_HOURS,
    vix: {
      close: CANONICAL_FALLBACK_DEFAULTS.vix_close,
      prev_close: CANONICAL_FALLBACK_DEFAULTS.vix_close,
      change_pct: 0.0,
      regime: CANONICAL_FALLBACK_DEFAULTS.vix_regime,
    },
    tickers: {
      appla: makeNeutralTicker('AAPL'),
      micro: makeNeutralTicker('MSFT'),
      alpha: makeNeutralTicker('GOOGL'),
      metty: makeNeutralTicker('META'),
      nivi: makeNeutralTicker('NVDA'),
    },
    fallback_defaults: { ...CANONICAL_FALLBACK_DEFAULTS },
    market_session: marketSession,
    fog_of_war_active: fogOfWarActive,
  };
}

/**
 * Returns a neutral snapshot preserving the ticker prices of `original`
 * while zeroing out daily change/trend to `fallback_defaults` (used on stale feeds).
 */
function applyFallbackDefaultsToSnapshot(
  original: MarketState | null,
  now: Date
): MarketState {
  if (!original) {
    return buildNeutralMarketState(now, { source: 'fallback_defaults' });
  }
  const neutralTicker = (t: MarketTickerSnapshot): MarketTickerSnapshot => ({
    symbol: t.symbol,
    close: t.close,
    prev_close: t.close,
    daily_change_pct: CANONICAL_FALLBACK_DEFAULTS.daily_change_pct,
    trend_5d_pct: CANONICAL_FALLBACK_DEFAULTS.trend_5d_pct,
    buff_tier: CANONICAL_FALLBACK_DEFAULTS.buff_tier,
  });
  const session = getMarketSession(now, original.is_market_holiday);
  return {
    schema_version: original.schema_version,
    updated_at_iso: original.updated_at_iso,
    market_date: original.market_date,
    source: `${original.source}:stale_fallback`,
    is_market_holiday: original.is_market_holiday,
    stale_after_hours: original.stale_after_hours,
    vix: {
      close: CANONICAL_FALLBACK_DEFAULTS.vix_close,
      prev_close: CANONICAL_FALLBACK_DEFAULTS.vix_close,
      change_pct: 0.0,
      regime: CANONICAL_FALLBACK_DEFAULTS.vix_regime,
    },
    tickers: {
      appla: neutralTicker(original.tickers.appla),
      micro: neutralTicker(original.tickers.micro),
      alpha: neutralTicker(original.tickers.alpha),
      metty: neutralTicker(original.tickers.metty),
      nivi: neutralTicker(original.tickers.nivi),
    },
    fallback_defaults: { ...CANONICAL_FALLBACK_DEFAULTS },
    market_session: session,
    fog_of_war_active: session !== 'open',
  };
}

// ---------------------------------------------------------------------------
// Match-Start Snapshot Freezer (PvP Determinism Guarantee)
// ---------------------------------------------------------------------------

function deepFreeze<T>(obj: T): Readonly<T> {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const value of Object.values(obj as Record<string, unknown>)) {
      deepFreeze(value);
    }
  }
  return obj;
}

export interface LockMarketStateOptions {
  /** Custom / Tournament Neutral Mode bypasses live ticker modifiers entirely. */
  neutralMode?: boolean;
  /** Optional explicit override for Forecast of War visibility lock. */
  fogOfWarOverride?: boolean;
  now?: Date;
}

/**
 * Produces an immutable, deeply frozen `MarketState` snapshot suitable for
 * embedding in `GameState.lockedMarketState` before `GODDESS_PICK`.
 * Guarantees zero mid-match drift even if daily `market_state.json` updates.
 */
export function lockMarketState(
  snapshot: MarketState,
  options?: LockMarketStateOptions
): MarketState {
  const now = options?.now ?? new Date();
  let cloned: MarketState;

  if (options?.neutralMode) {
    cloned = buildNeutralMarketState(now, {
      source: 'neutral_mode',
      fogOfWarActive: options.fogOfWarOverride ?? snapshot.fog_of_war_active,
      marketSession: snapshot.market_session,
      isMarketHoliday: snapshot.is_market_holiday,
    });
  } else {
    cloned = {
      schema_version: snapshot.schema_version,
      updated_at_iso: snapshot.updated_at_iso,
      market_date: snapshot.market_date,
      source: snapshot.source,
      is_market_holiday: snapshot.is_market_holiday,
      stale_after_hours: snapshot.stale_after_hours,
      vix: { ...snapshot.vix },
      tickers: {
        appla: { ...snapshot.tickers.appla },
        micro: { ...snapshot.tickers.micro },
        alpha: { ...snapshot.tickers.alpha },
        metty: { ...snapshot.tickers.metty },
        nivi: { ...snapshot.tickers.nivi },
      },
      fallback_defaults: { ...snapshot.fallback_defaults },
      market_session: snapshot.market_session,
      fog_of_war_active: options?.fogOfWarOverride ?? snapshot.fog_of_war_active,
    };
  }

  return deepFreeze(cloned) as MarketState;
}

/** Alias matching the Market Bridge kit's `lockMatchMarketSnapshot` helper name. */
export const lockMatchMarketSnapshot = lockMarketState;

// ---------------------------------------------------------------------------
// Single-Fetch Loader + `localStorage` Cache
// ---------------------------------------------------------------------------

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface MarketFeedOptions {
  /** Override feed URL (defaults to `assetUrl('data/market_state.json')`). */
  url?: string;
  /** Reference clock for staleness check (defaults to `new Date()`). */
  now?: Date;
  /** Custom fetch function (useful for unit tests). */
  fetchFn?: typeof fetch;
  /** Custom storage backend (pass `null` to disable localStorage). */
  storage?: StorageLike | null;
  /** Optional primary remote reader (e.g. Firestore `config/market_state`). */
  readPrimary?: () => Promise<MarketState | null>;
}

export type MarketFeedStatus = 'live' | 'cached' | 'stale_fallback' | 'offline_fallback';

export interface MarketFeedResult {
  state: MarketState;
  status: MarketFeedStatus;
  isStale: boolean;
  isFallback: boolean;
  usedCache: boolean;
  ageHours: number | null;
  statusLabel: string;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Blocked storage (private browsing / sandboxed iframe)
  }
  return null;
}

function readCachedMarketState(storage: StorageLike | null): MarketState | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(MARKET_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return validateMarketState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedMarketState(storage: StorageLike | null, state: MarketState): void {
  if (!storage) return;
  try {
    storage.setItem(MARKET_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors or read-only storage
  }
}

export function formatMarketUpdateTime(
  updatedAtIso: string | null | undefined,
  timeZone?: string
): string | null {
  if (!updatedAtIso) return null;
  const date = new Date(updatedAtIso);
  if (Number.isNaN(date.getTime())) return null;

  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      ...(timeZone ? { timeZone } : {}),
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZoneName: 'short',
    });
    const parts = fmt.formatToParts(date);
    const map: Record<string, string> = {};
    for (const p of parts) {
      map[p.type] = p.value;
    }
    const rawHour = map.hour === '24' ? '00' : (map.hour ?? '00');
    const hh = rawHour.padStart(2, '0');
    const mm = (map.minute ?? '00').padStart(2, '0');
    const ss = (map.second ?? '00').padStart(2, '0');
    const tz = map.timeZoneName?.trim() ?? '';
    return tz ? `${hh}:${mm}:${ss} ${tz}` : `${hh}:${mm}:${ss}`;
  } catch {
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    const ss = String(date.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }
}

export function formatMarketDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return isoDate;
  return `${m[2]}/${m[3]}/${m[1]}`;
}

function formatStatusLabel(state: MarketState, isStale: boolean, isFallback: boolean): string {
  if (isFallback || isStale) {
    return NEUTRAL_FEED_BADGE;
  }
  const updateTime = formatMarketUpdateTime(state.updated_at_iso);
  const displayDate = formatMarketDate(state.market_date);
  const stamp = updateTime ? `${displayDate} · ${updateTime}` : displayDate;
  if (state.is_market_holiday) {
    return `HOLIDAY CARRYOVER (${stamp})`;
  }
  if (state.market_session === 'open') {
    return `OPEN MARKET LIVE (${stamp})`;
  }
  if (state.market_session === 'weekend_closed') {
    return `WEEKEND META — FORECAST OF WAR (${stamp})`;
  }
  return `AFTER-HOURS — FORECAST OF WAR (${stamp})`;
}

/**
 * Fetches `config/market_state` (when `readPrimary` is provided) and
 * `data/market_state.json` (`{ cache: 'no-store' }`) concurrently, selects the
 * freshest valid snapshot, caches it in `localStorage` (`nasdaqia_market_state_v1`),
 * gracefully falls back to cached data on network errors, and enforces `stale_after_hours`.
 */
export async function loadMarketState(
  options?: MarketFeedOptions
): Promise<MarketFeedResult> {
  const now = options?.now ?? new Date();
  const storage = options?.storage === undefined ? getDefaultStorage() : options.storage;
  const fetcher = options?.fetchFn ?? globalThis.fetch;
  const url = options?.url ?? assetUrl('data/market_state.json');

  const fetchStaticSnapshot = async (): Promise<MarketState | null> => {
    const res = await fetcher(url, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json: unknown = await res.json();
    if (!validateMarketState(json)) {
      throw new Error('Invalid market_state.json schema');
    }
    return json;
  };

  const fetchPrimarySnapshot = async (): Promise<MarketState | null> => {
    if (!options?.readPrimary) return null;
    const snap = await options.readPrimary();
    return snap && validateMarketState(snap) ? snap : null;
  };

  const [primaryRes, staticRes] = await Promise.allSettled([
    fetchPrimarySnapshot(),
    fetchStaticSnapshot(),
  ]);

  const primarySnap = primaryRes.status === 'fulfilled' ? primaryRes.value : null;
  const staticSnap = staticRes.status === 'fulfilled' ? staticRes.value : null;

  let candidate: MarketState | null = null;
  let usedCache = false;

  if (primarySnap && staticSnap) {
    const primaryMs = Date.parse(primarySnap.updated_at_iso);
    const staticMs = Date.parse(staticSnap.updated_at_iso);
    candidate =
      Number.isFinite(staticMs) && Number.isFinite(primaryMs) && staticMs > primaryMs
        ? staticSnap
        : primarySnap;
  } else if (primarySnap) {
    candidate = primarySnap;
  } else if (staticSnap) {
    candidate = staticSnap;
  }

  if (candidate) {
    writeCachedMarketState(storage, candidate);
  } else {
    const cached = readCachedMarketState(storage);
    if (cached) {
      candidate = cached;
      usedCache = true;
    }
  }

  if (!candidate) {
    const fallback = buildNeutralMarketState(now, { source: 'fallback_defaults' });
    return {
      state: fallback,
      status: 'offline_fallback',
      isStale: false,
      isFallback: true,
      usedCache: false,
      ageHours: null,
      statusLabel: NEUTRAL_FEED_BADGE,
    };
  }

  const { stale, ageHours } = isMarketStateStale(candidate, now);
  if (stale) {
    const fallback = applyFallbackDefaultsToSnapshot(candidate, now);
    return {
      state: fallback,
      status: 'stale_fallback',
      isStale: true,
      isFallback: true,
      usedCache,
      ageHours,
      statusLabel: NEUTRAL_FEED_BADGE,
    };
  }

  return {
    state: candidate,
    status: usedCache ? 'cached' : 'live',
    isStale: false,
    isFallback: false,
    usedCache,
    ageHours,
    statusLabel: formatStatusLabel(candidate, false, false),
  };
}
