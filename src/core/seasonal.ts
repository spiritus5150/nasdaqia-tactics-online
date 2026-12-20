/**
 * Nasdaqia Tactics Online — Shared Seasonal Availability Rules
 *
 * Keeps the December holiday snow menu and the limited-time Medium Christmas
 * board (`medium_holiday_exchange`) synchronized to the exact same calendar
 * window: December 1 – December 31 (local calendar month index 11).
 */

export type SeasonalWindow = 'december';

export const HOLIDAY_MAP_ID = 'medium_holiday_exchange';

/**
 * Returns true during December (month index 11), false starting January 1 (0) through November (10).
 * Uses the player's local calendar date by default.
 */
export function isSnowSeason(date: Date | string | number = new Date()): boolean {
  const d = date instanceof Date ? date : new Date(date);
  return !Number.isNaN(d.getTime()) && d.getMonth() === 11;
}

/**
 * Returns true if a map entry is currently available to play/select.
 * Non-seasonal maps are always available; `'december'` maps are active only during `isSnowSeason`.
 */
export function isMapAvailableNow(
  entry: { seasonal?: SeasonalWindow | string },
  date: Date | string | number = new Date()
): boolean {
  if (!entry.seasonal) return true;
  if (entry.seasonal === 'december') return isSnowSeason(date);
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
