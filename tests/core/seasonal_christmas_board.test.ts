import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HOLIDAY_MAP_ID,
  getAvailableMaps,
  isMapAvailableNow,
  isSnowSeason,
} from '../../src/core/seasonal';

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
  it('enables Winter Bell Plaza during December (Dec 1, Dec 20, Dec 31) and hides it outside December', () => {
    const decDates = [
      { date: new Date(2026, 11, 1, 12, 0, 0), expectedCount: 10 },
      { date: new Date(2026, 11, 20, 12, 0, 0), expectedCount: 10 },
      { date: new Date(2026, 11, 31, 23, 59, 0), expectedCount: 11 },
    ];
    for (const { date: d, expectedCount } of decDates) {
      expect(isSnowSeason(d)).toBe(true);
      const avail = getAvailableMaps(mapIndex.maps, d);
      expect(avail).toHaveLength(expectedCount);
      expect(avail.some((m) => m.map_id === HOLIDAY_MAP_ID)).toBe(true);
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
      expect(avail.some((m) => m.map_id === HOLIDAY_MAP_ID)).toBe(false);
    }

    expect(isMapAvailableNow({ seasonal: 'december' }, new Date(2026, 11, 25))).toBe(true);
    expect(isMapAvailableNow({ seasonal: 'december' }, new Date(2027, 0, 1))).toBe(false);
    expect(isMapAvailableNow({}, new Date(2027, 0, 1))).toBe(true);
  });

  it('ships all 15 production Blender topdown tiles, all 8 Christmas topdown tiles, and both holiday backdrops on disk', () => {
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
    for (const bd of ['medium_holiday_exchange_day.webp', 'medium_holiday_exchange_night.webp']) {
      const p = path.join(publicDir, 'assets', 'maps', bd);
      expect(fs.existsSync(p), `Missing holiday backdrop: ${p}`).toBe(true);
      expect(fs.statSync(p).size).toBeGreaterThan(20_000);
    }
  });
});
