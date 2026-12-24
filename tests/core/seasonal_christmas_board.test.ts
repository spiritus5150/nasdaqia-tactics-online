import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CHRISTMAS_VILLAGE_MAP_ID,
  HOLIDAY_MAP_ID,
  LEGACY_HOLIDAY_MAP_ID,
  LIMITED_TIME_BOARDS,
  NEW_YEARS_MAP_ID,
  NORTH_POLE_MAP_ID,
  POLAR_EXPRESS_MAP_ID,
  getActiveLimitedTimeBoardGroups,
  getActiveLimitedTimeBoards,
  getAvailableMaps,
  getFeaturedLimitedTimeBoard,
  getLimitedTimeBoardByMapId,
  getLimitedTimeBoardBySeasonalKey,
  isLimitedTimeBoardActive,
  isMapAvailableNow,
  isSnowSeason,
  normalizeMapId,
  type LimitedTimeBoardDef,
} from '../../src/core/seasonal';
import { loadMap } from '../../src/core/dataLoader';

const publicDir = path.resolve(process.cwd(), 'public');
const mapIndex = JSON.parse(
  fs.readFileSync(path.join(publicDir, 'data', 'maps', 'index.json'), 'utf-8')
) as {
  count: number;
  maps: Array<{ map_id: string; tier: string; seasonal?: string }>;
};

const PROD_TILES = [
  'plain',
  'road',
  'grove',
  'rubble',
  'river',
  'bridge',
  'exchange_point',
  'wall',
  'high_ground',
  'flank_border',
  'hazard_cable_pit',
  'hazard_server_vent',
  'hazard_litigation',
  'hazard_construction',
  'hazard_volatility_rift',
];

const XMAS_TILES = [
  'xmas_plain',
  'xmas_road',
  'xmas_grove',
  'xmas_rubble',
  'xmas_river',
  'xmas_bridge',
  'xmas_exchange_point',
  'xmas_wall',
];

describe('Seasonal December Christmas board & Blender tile assets', () => {
  it('enables the 3-map Holiday Trio during December and hides them outside December', () => {
    const decDates = [
      { date: new Date(2026, 11, 1, 12, 0, 0), expectedCount: 12 },
      { date: new Date(2026, 11, 20, 12, 0, 0), expectedCount: 12 },
      { date: new Date(2026, 11, 31, 23, 59, 0), expectedCount: 13 },
    ];
    for (const { date: d, expectedCount } of decDates) {
      expect(isSnowSeason(d)).toBe(true);
      const avail = getAvailableMaps(mapIndex.maps, d);
      expect(avail).toHaveLength(expectedCount);
      expect(avail.some((m) => m.map_id === CHRISTMAS_VILLAGE_MAP_ID)).toBe(true);
      expect(avail.some((m) => m.map_id === POLAR_EXPRESS_MAP_ID)).toBe(true);
      expect(avail.some((m) => m.map_id === NORTH_POLE_MAP_ID)).toBe(true);
      expect(avail.some((m) => m.map_id === LEGACY_HOLIDAY_MAP_ID)).toBe(false);
    }

    const offSeasonDates = [
      { date: new Date(2027, 0, 1, 0, 1, 0), expectedCount: 10 },
      { date: new Date(2026, 5, 15, 12, 0, 0), expectedCount: 9 },
      { date: new Date(2026, 10, 30, 23, 59, 0), expectedCount: 9 },
    ];
    for (const { date: d, expectedCount } of offSeasonDates) {
      expect(isSnowSeason(d)).toBe(false);
      const avail = getAvailableMaps(mapIndex.maps, d);
      expect(avail).toHaveLength(expectedCount);
      expect(avail.some((m) => m.map_id === CHRISTMAS_VILLAGE_MAP_ID)).toBe(false);
      expect(avail.some((m) => m.map_id === POLAR_EXPRESS_MAP_ID)).toBe(false);
      expect(avail.some((m) => m.map_id === NORTH_POLE_MAP_ID)).toBe(false);
    }

    expect(isMapAvailableNow({ seasonal: 'december' }, new Date(2026, 11, 25))).toBe(true);
    expect(isMapAvailableNow({ seasonal: 'december' }, new Date(2027, 0, 1))).toBe(false);
    expect(isMapAvailableNow({}, new Date(2027, 0, 1))).toBe(true);
  });

  it('ships all 15 production Blender topdown tiles, all 8 Christmas topdown tiles, and holiday v1.1 backdrops on disk', () => {
    for (const tile of PROD_TILES) {
      const p = path.join(publicDir, 'assets', 'tiles', 'production', 'topdown', `${tile}.webp`);
      expect(fs.existsSync(p), `Missing production tile: ${p}`).toBe(true);
      expect(fs.statSync(p).size).toBeGreaterThan(2_000);
    }
    for (const tile of XMAS_TILES) {
      const p = path.join(publicDir, 'assets', 'tiles', 'christmas', 'topdown', `${tile}.webp`);
      expect(fs.existsSync(p), `Missing Christmas tile: ${p}`).toBe(true);
      expect(fs.statSync(p).size).toBeGreaterThan(2_000);
    }
    for (const bd of [
      'small_christmas_village_day.webp',
      'small_christmas_village_night.webp',
      'medium_polar_express_depot_day.webp',
      'medium_polar_express_depot_night.webp',
    ]) {
      const p = path.join(publicDir, 'assets', 'maps', bd);
      expect(fs.existsSync(p), `Missing holiday backdrop: ${p}`).toBe(true);
      expect(fs.statSync(p).size).toBeGreaterThan(20_000);
    }
  });

  it('supports plug-and-play LIMITED_TIME_BOARDS ordering, legacy redirects, and custom recurring date ranges', async () => {
    expect(LIMITED_TIME_BOARDS).toHaveLength(4);
    expect(HOLIDAY_MAP_ID).toBe(POLAR_EXPRESS_MAP_ID);
    expect(normalizeMapId(LEGACY_HOLIDAY_MAP_ID)).toBe(POLAR_EXPRESS_MAP_ID);
    expect(getLimitedTimeBoardByMapId(CHRISTMAS_VILLAGE_MAP_ID)?.title).toBe('Christmas Village Square');
    expect(getLimitedTimeBoardByMapId(POLAR_EXPRESS_MAP_ID)?.title).toBe('Polar Express Depot');
    expect(getLimitedTimeBoardByMapId(LEGACY_HOLIDAY_MAP_ID)?.title).toBe('Polar Express Depot');
    expect(getLimitedTimeBoardByMapId(NORTH_POLE_MAP_ID)?.title).toBe('North Pole Holiday Arena');
    expect(getLimitedTimeBoardBySeasonalKey('new_years')?.mapId).toBe(NEW_YEARS_MAP_ID);

    const redirected = await loadMap(LEGACY_HOLIDAY_MAP_ID);
    expect(redirected.map_id).toBe(POLAR_EXPRESS_MAP_ID);
    expect(redirected.name).toBe('Polar Express Depot');

    // Dec 21: Christmas Village Square + Polar Express Depot + North Pole grouped into 1 December holiday banner
    const dec21 = getActiveLimitedTimeBoards(new Date(2026, 11, 21, 12, 0));
    expect(dec21.map((b) => b.mapId)).toEqual([
      CHRISTMAS_VILLAGE_MAP_ID,
      POLAR_EXPRESS_MAP_ID,
      NORTH_POLE_MAP_ID,
    ]);
    expect(getFeaturedLimitedTimeBoard(new Date(2026, 11, 21, 12, 0))?.mapId).toBe(
      CHRISTMAS_VILLAGE_MAP_ID
    );
    const dec21Groups = getActiveLimitedTimeBoardGroups(new Date(2026, 11, 21, 12, 0));
    expect(dec21Groups).toHaveLength(1);
    expect(dec21Groups[0].boards.map((b) => b.mapId)).toEqual([
      CHRISTMAS_VILLAGE_MAP_ID,
      POLAR_EXPRESS_MAP_ID,
      NORTH_POLE_MAP_ID,
    ]);

    // Dec 31: overlap — Midnight Countdown Plaza (priority 20) precedes December holiday rotation (priority 11, 10, 9)
    const dec31 = getActiveLimitedTimeBoards(new Date(2026, 11, 31, 18, 0));
    expect(dec31.map((b) => b.mapId)).toEqual([
      NEW_YEARS_MAP_ID,
      CHRISTMAS_VILLAGE_MAP_ID,
      POLAR_EXPRESS_MAP_ID,
      NORTH_POLE_MAP_ID,
    ]);
    expect(getFeaturedLimitedTimeBoard(new Date(2026, 11, 31, 18, 0))?.mapId).toBe(NEW_YEARS_MAP_ID);
    const dec31Groups = getActiveLimitedTimeBoardGroups(new Date(2026, 11, 31, 18, 0));
    expect(dec31Groups.map((g) => g.id)).toEqual(['new_years_2027', 'holiday_december']);

    // Jan 1: New Year's board only
    const jan1 = getActiveLimitedTimeBoards(new Date(2027, 0, 1, 12, 0));
    expect(jan1.map((b) => b.mapId)).toEqual([NEW_YEARS_MAP_ID]);

    // Mid-year: no active limited-time boards
    expect(getActiveLimitedTimeBoards(new Date(2027, 6, 15, 12, 0))).toEqual([]);
    expect(getFeaturedLimitedTimeBoard(new Date(2027, 6, 15, 12, 0))).toBeNull();

    // Plug-and-play custom future board (normal range + year-wrap range)
    const customRegistry: LimitedTimeBoardDef[] = [
      {
        id: 'summer_bell_2027',
        seasonalKey: 'summer_bell',
        mapId: 'medium_summer_bell',
        tier: 'medium_ranked',
        title: 'Summer Bell Board',
        description: 'Custom summer test board.',
        eyebrowBadge: 'LIMITED-TIME · JUL 1–7',
        sizeBadge: 'MEDIUM 18×20',
        shortBadge: 'SUMMER BELL',
        playlistEventLabel: 'SUMMER EVENT',
        bannerTheme: 'event',
        priority: 15,
        schedule: { startMonth: 7, startDay: 1, endMonth: 7, endDay: 7 },
      },
      {
        id: 'winter_wrap_test',
        seasonalKey: 'winter_wrap',
        mapId: 'large_winter_wrap',
        tier: 'large',
        title: 'Winter Wrap Board',
        description: 'Custom year-wrap test board.',
        eyebrowBadge: 'LIMITED-TIME · NOV 25 – JAN 5',
        sizeBadge: 'LARGE 24×24',
        shortBadge: 'WINTER WRAP',
        playlistEventLabel: 'WINTER EVENT',
        bannerTheme: 'event',
        priority: 30,
        schedule: { startMonth: 11, startDay: 25, endMonth: 1, endDay: 5 },
      },
    ];
    expect(isLimitedTimeBoardActive(customRegistry[0], new Date(2027, 6, 4))).toBe(true);
    expect(isLimitedTimeBoardActive(customRegistry[0], new Date(2027, 6, 8))).toBe(false);
    expect(isLimitedTimeBoardActive(customRegistry[1], new Date(2027, 11, 1))).toBe(true);
    expect(isLimitedTimeBoardActive(customRegistry[1], new Date(2028, 0, 3))).toBe(true);
    expect(isLimitedTimeBoardActive(customRegistry[1], new Date(2027, 5, 1))).toBe(false);
    expect(getFeaturedLimitedTimeBoard(new Date(2027, 11, 28), customRegistry)?.id).toBe(
      'winter_wrap_test'
    );
  });
});
