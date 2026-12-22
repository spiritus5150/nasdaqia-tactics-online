/**
 * Nasdaqia Tactics Online — Shared Seasonal Availability, Plug-and-Play Limited-Time Boards & Event Rules
 *
 * To plug in a new future limited-time board:
 * 1. Add its map JSON (`public/data/maps/<map_id>.json`) and entry in `public/data/maps/index.json`
 *    with matching `"seasonal": "<seasonalKey>"`.
 * 2. Append one `LimitedTimeBoardDef` entry to `LIMITED_TIME_BOARDS` below.
 *
 * Main menu announcements (Ranked Skirmish + Ranked Online buttons, zero Customize button),
 * overlap switcher, DraftScreen/MatchSetupModal badges, RankedPlaylistModal rotation labels
 * & chips, background preloading, and Ranked matchmaking queues all read from this registry.
 */

import type { MatchTierId } from './types';

export type SeasonalWindow = 'december' | 'new_years' | (string & {});
export type LimitedTimeBoardTheme = 'holiday' | 'new_years' | 'event';

export interface LimitedTimeBoardDateRange {
  /** Local calendar month 1–12 (inclusive). */
  startMonth: number;
  /** Local calendar day 1–31 (inclusive). */
  startDay: number;
  /** Local calendar month 1–12 (inclusive); supports year wrap-around (e.g. 12/31–1/1). */
  endMonth: number;
  /** Local calendar day 1–31 (inclusive). */
  endDay: number;
}

export interface LimitedTimeBoardDef {
  id: string;
  seasonalKey: SeasonalWindow;
  mapId: string;
  tier: MatchTierId;
  title: string;
  description: string;
  eyebrowBadge: string;
  bonusBadge?: string;
  sizeBadge: string;
  shortBadge: string;
  playlistEventLabel: string;
  bannerTheme: LimitedTimeBoardTheme;
  icon?: 'snowflake' | 'none';
  /** Higher priority wins the default featured slot when two limited-time boards overlap (e.g. Dec 31). */
  priority: number;
  schedule: LimitedTimeBoardDateRange;
  bannerTestId?: string;
  draftBadgeTestId?: string;
  playlistChipTestId?: string;
}

export const HOLIDAY_MAP_ID = 'medium_holiday_exchange';
export const NEW_YEARS_MAP_ID = 'medium_new_years_2027';

export const LIMITED_TIME_BOARDS: readonly LimitedTimeBoardDef[] = [
  {
    id: 'winter_bell_2026',
    seasonalKey: 'december',
    mapId: HOLIDAY_MAP_ID,
    tier: 'medium_ranked',
    title: 'Winter Bell Plaza',
    description:
      'Festive Blender snow arena available through December alongside the holiday snow menu.',
    eyebrowBadge: 'LIMITED-TIME HOLIDAY BOARD · DEC 1–31',
    sizeBadge: 'MEDIUM 18×20',
    shortBadge: 'HOLIDAY BOARD',
    playlistEventLabel: 'HOLIDAY EVENT',
    bannerTheme: 'holiday',
    icon: 'snowflake',
    priority: 10,
    schedule: { startMonth: 12, startDay: 1, endMonth: 12, endDay: 31 },
    bannerTestId: 'holiday-board-announcement',
    draftBadgeTestId: 'draft-holiday-badge',
    playlistChipTestId: 'ranked-holiday-map-chip',
  },
  {
    id: 'new_years_2027',
    seasonalKey: 'new_years',
    mapId: NEW_YEARS_MAP_ID,
    tier: 'medium_ranked',
    title: 'Midnight Countdown Plaza',
    description:
      "Limited-time obsidian-and-gold New Year's arena. Win Ranked matches on this board for 2× Shares.",
    eyebrowBadge: "NEW YEAR'S 2027 · DEC 31 – JAN 1",
    bonusBadge: '2× SHARES ON WINS',
    sizeBadge: 'MEDIUM 18×20',
    shortBadge: "NEW YEAR'S · 2× SHARES",
    playlistEventLabel: "NEW YEAR'S EVENT",
    bannerTheme: 'new_years',
    icon: 'none',
    priority: 20,
    schedule: { startMonth: 12, startDay: 31, endMonth: 1, endDay: 1 },
    bannerTestId: 'new-years-board-announcement',
    draftBadgeTestId: 'draft-new-years-badge',
    playlistChipTestId: 'ranked-new-years-map-chip',
  },
];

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
 * Checks whether a local calendar date falls within a recurring month/day range.
 * Supports year wrap-around ranges (e.g. Dec 31 -> Jan 1).
 */
export function isDateInRecurringRange(
  schedule: LimitedTimeBoardDateRange,
  date: Date | string | number = new Date()
): boolean {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return false;
  const mmdd = (d.getMonth() + 1) * 100 + d.getDate();
  const start = schedule.startMonth * 100 + schedule.startDay;
  const end = schedule.endMonth * 100 + schedule.endDay;
  if (start <= end) {
    return mmdd >= start && mmdd <= end;
  }
  return mmdd >= start || mmdd <= end;
}

export function isLimitedTimeBoardActive(
  board: LimitedTimeBoardDef,
  date: Date | string | number = new Date()
): boolean {
  return isDateInRecurringRange(board.schedule, date);
}

export function getActiveLimitedTimeBoards(
  date: Date | string | number = new Date(),
  registry: readonly LimitedTimeBoardDef[] = LIMITED_TIME_BOARDS
): LimitedTimeBoardDef[] {
  return registry
    .filter((b) => isLimitedTimeBoardActive(b, date))
    .sort((a, b) => b.priority - a.priority);
}

export function getFeaturedLimitedTimeBoard(
  date: Date | string | number = new Date(),
  registry: readonly LimitedTimeBoardDef[] = LIMITED_TIME_BOARDS
): LimitedTimeBoardDef | null {
  return getActiveLimitedTimeBoards(date, registry)[0] ?? null;
}

export function getLimitedTimeBoardByMapId(
  mapId: string,
  registry: readonly LimitedTimeBoardDef[] = LIMITED_TIME_BOARDS
): LimitedTimeBoardDef | undefined {
  return registry.find((b) => b.mapId === mapId);
}

export function getLimitedTimeBoardBySeasonalKey(
  seasonalKey: string,
  registry: readonly LimitedTimeBoardDef[] = LIMITED_TIME_BOARDS
): LimitedTimeBoardDef | undefined {
  return registry.find((b) => b.seasonalKey === seasonalKey);
}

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
 * Non-seasonal maps are always available; seasonal maps resolve via `LIMITED_TIME_BOARDS`
 * (falling back to `isSnowSeason` / `isNewYearsSeason`).
 */
export function isMapAvailableNow(
  entry: { map_id?: string; seasonal?: SeasonalWindow | string },
  date: Date | string | number = new Date()
): boolean {
  if (!entry.seasonal) return true;
  const matched =
    getLimitedTimeBoardBySeasonalKey(entry.seasonal) ??
    (entry.map_id ? getLimitedTimeBoardByMapId(entry.map_id) : undefined);
  if (matched) return isLimitedTimeBoardActive(matched, date);
  if (entry.seasonal === 'december') return isSnowSeason(date);
  if (entry.seasonal === 'new_years') return isNewYearsSeason(date);
  return true;
}

/**
 * Filters a map list down to maps available on `date` (defaults to now).
 */
export function getAvailableMaps<T extends { map_id?: string; seasonal?: SeasonalWindow | string }>(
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
