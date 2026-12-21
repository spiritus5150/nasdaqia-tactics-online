/**
 * Nasdaqia Tactics Online — Shared Seasonal Availability & Event Rules
 *
 * - December Holiday Snow Menu & `medium_holiday_exchange`:
 *     December 1 – December 31 (local calendar month index 11).
 * - New Year's Eve & Day (`medium_new_years_2027` — Midnight Countdown Plaza)
 *   + New Year's 2× Shares on Wins Event:
 *     December 31 – January 1 (Dec 31 00:00 through Jan 1 23:59).
 */

export type SeasonalWindow = 'december' | 'new_years';

export const HOLIDAY_MAP_ID = 'medium_holiday_exchange';
export const NEW_YEARS_MAP_ID = 'medium_new_years_2027';

export interface SeasonalEventConfig {
  id: string;
  name: string;
  active?: boolean;
  startsAtIso: string;
  endsAtIso: string;
  mapIds: string[];
  sharesMultiplier: number;
  winsOnly: boolean;
  appliesTo: Array<'paper_trading' | 'trading_rank'>;
}

export const DEFAULT_NEW_YEARS_2027_EVENT: SeasonalEventConfig = {
  id: 'new_years_2027',
  name: "New Year's 2027 — 2× Shares",
  active: true,
  startsAtIso: '2026-12-31T00:00:00-08:00',
  endsAtIso: '2027-01-01T23:59:59-08:00',
  mapIds: [
    'medium_new_years_2027',
    'new_years_2027',
    'ny_times_square_2027',
    'new_years_eve_plaza',
  ],
  sharesMultiplier: 2.0,
  winsOnly: true,
  appliesTo: ['paper_trading', 'trading_rank'],
};

/**
 * Returns true during December (month index 11), false starting January 1 (0) through November (10).
 * Uses the player's local calendar date by default.
 */
export function isSnowSeason(date: Date | string | number = new Date()): boolean {
  const d = date instanceof Date ? date : new Date(date);
  return !Number.isNaN(d.getTime()) && d.getMonth() === 11;
}

/**
 * Returns true on New Year's Eve (Dec 31) and New Year's Day (Jan 1) in any year.
 * Uses the player's local calendar date by default. Every timezone on Earth
 * (UTC-12 through UTC+14) falls strictly within the annual UTC-offset-safe
 * window in `firestore.rules` (UTC Dec 30 - Jan 2).
 */
export function isNewYearsSeason(date: Date | string | number = new Date()): boolean {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return false;
  const month = d.getMonth();
  const day = d.getDate();
  return (month === 11 && day === 31) || (month === 0 && day === 1);
}

/**
 * Matches the annual UTC-offset-safe window enforced in `firestore.rules`:
 * UTC Dec 30 through Jan 2 (inclusive) in any year.
 */
export function isNewYearsUtcSafeWindow(date: Date | string | number = new Date()): boolean {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return false;
  const utcMonth = d.getUTCMonth();
  const utcDay = d.getUTCDate();
  return (utcMonth === 11 && utcDay >= 30) || (utcMonth === 0 && utcDay <= 2);
}

/**
 * Returns true if a map entry is currently available to play/select.
 * Non-seasonal maps are always available; `'december'` maps are active during `isSnowSeason`;
 * `'new_years'` maps are active during `isNewYearsSeason` (Dec 31 – Jan 1).
 */
export function isMapAvailableNow(
  entry: { seasonal?: SeasonalWindow | string },
  date: Date | string | number = new Date()
): boolean {
  if (!entry.seasonal) return true;
  if (entry.seasonal === 'december') return isSnowSeason(date);
  if (entry.seasonal === 'new_years') return isNewYearsSeason(date);
  return true;
}

/**
 * Filters a map list down to maps available on `date` (defaults to now).
 */
export function getAvailableMaps<T extends { seasonal?: SeasonalWindow | string }>(
  maps: readonly T[],
  date: Date | string | number = new Date()
): T[] {
  return maps.filter((m) => isMapAvailableNow(m, date));
}

/**
 * Evaluates whether a seasonal Shares bonus event applies to a completed ranked match.
 */
export function doesSeasonalEventApply(
  event: SeasonalEventConfig | null | undefined,
  params: {
    mapId?: string;
    isWin: boolean;
    track: 'paper_trading' | 'trading_rank';
    nowMs?: number;
  }
): boolean {
  if (!event || event.active === false) return false;
  if (!Number.isFinite(event.sharesMultiplier) || event.sharesMultiplier <= 1.0) return false;

  const nowMs = typeof params.nowMs === 'number' && Number.isFinite(params.nowMs) ? params.nowMs : Date.now();
  const startMs = Date.parse(event.startsAtIso);
  const endMs = Date.parse(event.endsAtIso);
  const inExplicitWindow =
    !Number.isNaN(startMs) && !Number.isNaN(endMs) && nowMs >= startMs && nowMs <= endMs;
  const inRecurringNewYears = event.id === 'new_years_2027' && isNewYearsSeason(nowMs);
  if (!inExplicitWindow && !inRecurringNewYears) return false;

  if (Array.isArray(event.appliesTo) && event.appliesTo.length > 0 && !event.appliesTo.includes(params.track)) {
    return false;
  }

  if (Array.isArray(event.mapIds) && event.mapIds.length > 0) {
    const normalizedMap = typeof params.mapId === 'string' ? params.mapId.trim().toLowerCase() : '';
    const allowed = event.mapIds.map((m) => m.trim().toLowerCase());
    if (!allowed.includes(normalizedMap)) return false;
  }

  const winsOnly = event.winsOnly !== false;
  if (winsOnly && !params.isWin) return false;

  return true;
}
