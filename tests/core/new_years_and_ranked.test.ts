import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NEW_YEARS_2027_EVENT,
  DEFAULT_RANKING_CONFIG,
  HOLIDAY_MAP_ID,
  NEW_YEARS_MAP_ID,
  createPlayerRankState,
  doesSeasonalEventApply,
  isMapAvailableNow,
  isNewYearsSeason,
  parseMapGrid,
  recordPaperMatch,
  recordTradingMatch,
} from '../../src/core';

const REPO_ROOT = path.resolve(__dirname, '../..');

describe('New Year\'s Eve & Day 2027 Seasonal Map & 2x Shares Event (v1.14.0)', () => {
  it('activates strictly on Dec 31 and Jan 1 and hides on Dec 30 and Jan 2', () => {
    expect(isNewYearsSeason(new Date(2026, 11, 30, 23, 59))).toBe(false);
    expect(isNewYearsSeason(new Date(2026, 11, 31, 0, 0))).toBe(true);
    expect(isNewYearsSeason(new Date(2026, 11, 31, 23, 59))).toBe(true);
    expect(isNewYearsSeason(new Date(2027, 0, 1, 0, 0))).toBe(true);
    expect(isNewYearsSeason(new Date(2027, 0, 1, 23, 59))).toBe(true);
    expect(isNewYearsSeason(new Date(2027, 0, 2, 0, 0))).toBe(false);

    expect(isMapAvailableNow({ seasonal: 'new_years' }, new Date(2026, 11, 30, 12, 0))).toBe(false);
    expect(isMapAvailableNow({ seasonal: 'new_years' }, new Date(2026, 11, 31, 12, 0))).toBe(true);
    expect(isMapAvailableNow({ seasonal: 'new_years' }, new Date(2027, 0, 1, 12, 0))).toBe(true);
    expect(isMapAvailableNow({ seasonal: 'new_years' }, new Date(2027, 0, 2, 12, 0))).toBe(false);

    // On Jan 1, Christmas board is off-season while New Year's board is active
    expect(isMapAvailableNow({ seasonal: 'december' }, new Date(2027, 0, 1, 12, 0))).toBe(false);
    expect(HOLIDAY_MAP_ID).toBe('medium_polar_express_depot');
    expect(NEW_YEARS_MAP_ID).toBe('medium_new_years_2027');
  });

  it('ships valid 18x20 180-degree symmetric medium_new_years_2027.json with 5 Exchange Points', () => {
    const raw = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'public/data/maps/medium_new_years_2027.json'), 'utf8')
    );
    expect(raw.map_id).toBe('medium_new_years_2027');
    expect(raw.tier).toBe('medium_ranked');
    expect(raw.seasonal).toBe('new_years');
    expect(raw.cols).toBe(18);
    expect(raw.rows).toBe(20);
    expect(raw.exchange_points).toHaveLength(5);

    const parsed = parseMapGrid(raw);
    expect(parsed.tiles).toHaveLength(20);
    expect(parsed.tiles[0]).toHaveLength(18);

    for (let y = 0; y < 20; y++) {
      for (let x = 0; x < 18; x++) {
        expect(parsed.tiles[y][x].type).toBe(parsed.tiles[19 - y][17 - x].type);
      }
    }
  });

  it('installs all 10 New Year\'s Blender WebP assets, Day/Night backdrops, and soundtrack files', () => {
    const boardTiles = ['nye_plain', 'nye_road', 'nye_exchange_point', 'nye_bollard_cover'];
    for (const id of boardTiles) {
      expect(
        fs.existsSync(path.join(REPO_ROOT, `public/assets/tiles/newyears/topdown/${id}.webp`))
      ).toBe(true);
      expect(
        fs.existsSync(path.join(REPO_ROOT, `public/assets/tiles/newyears/iso_25d/${id}.webp`))
      ).toBe(true);
    }

    const perimProps = [
      'nye_prop_confetti_trim',
      'nye_prop_countdown_tower',
      'nye_prop_light_arch',
      'nye_prop_champagne_table',
      'nye_prop_firework_burst',
      'nye_prop_marquee_2027',
    ];
    for (const id of perimProps) {
      expect(
        fs.existsSync(path.join(REPO_ROOT, `public/assets/perimeter/topdown/${id}.webp`))
      ).toBe(true);
      expect(
        fs.existsSync(path.join(REPO_ROOT, `public/assets/perimeter/iso_25d/${id}.webp`))
      ).toBe(true);
    }

    expect(fs.existsSync(path.join(REPO_ROOT, 'public/assets/maps/medium_new_years_2027_day.webp'))).toBe(true);
    expect(fs.existsSync(path.join(REPO_ROOT, 'public/assets/maps/medium_new_years_2027_night.webp'))).toBe(true);
    expect(fs.existsSync(path.join(REPO_ROOT, 'public/assets/audio/music/mus_map_new_years_2027.ogg'))).toBe(true);
    expect(fs.existsSync(path.join(REPO_ROOT, 'public/assets/audio/music/mus_map_new_years_2027.mp3'))).toBe(true);
  });

  it('applies 2x Shares strictly on wins on medium_new_years_2027 during the event window', () => {
    const insideMs = Date.parse('2026-12-31T20:00:00Z');
    const outsideMs = Date.parse('2027-01-03T12:00:00Z');

    expect(
      doesSeasonalEventApply(DEFAULT_NEW_YEARS_2027_EVENT, {
        mapId: NEW_YEARS_MAP_ID,
        isWin: true,
        track: 'paper_trading',
        nowMs: insideMs,
      })
    ).toBe(true);

    const baseState = createPlayerRankState('2026-Q4', DEFAULT_RANKING_CONFIG);

    // Paper win on New Year's board inside window -> 2x Shares
    const paperBase = recordPaperMatch(baseState, {
      aiDifficulty: 'analyst',
      result: 'win',
      mapId: 'medium_ipo_trading_floor',
      activeEvent: DEFAULT_NEW_YEARS_2027_EVENT,
      now: insideMs,
    });
    const paperBoosted = recordPaperMatch(baseState, {
      aiDifficulty: 'analyst',
      result: 'win',
      mapId: NEW_YEARS_MAP_ID,
      activeEvent: DEFAULT_NEW_YEARS_2027_EVENT,
      now: insideMs,
    });
    expect(paperBase.summary.eventBonusApplied).toBe(false);
    expect(paperBoosted.summary.eventBonusApplied).toBe(true);
    expect(paperBoosted.summary.eventMultiplier).toBe(2);
    expect(paperBoosted.summary.sharesDelta).toBe(paperBase.summary.sharesDelta * 2);

    // Paper loss on New Year's board inside window -> NOT doubled (winsOnly: true)
    const paperLoss = recordPaperMatch(baseState, {
      aiDifficulty: 'analyst',
      result: 'loss',
      mapId: NEW_YEARS_MAP_ID,
      activeEvent: DEFAULT_NEW_YEARS_2027_EVENT,
      now: insideMs,
    });
    expect(paperLoss.summary.eventBonusApplied).toBe(false);
    expect(paperLoss.summary.sharesDelta).toBe(paperLoss.summary.baseSharesDelta);

    // Trading win on New Year's board inside window -> 2x Shares, outside window -> 1x
    const tradingInside = recordTradingMatch(baseState, {
      opponentId: 'opp-1',
      opponentShares: 1000,
      result: 'win',
      turnCount: 6,
      mapTier: 'medium_ranked',
      mapId: NEW_YEARS_MAP_ID,
      activeEvent: DEFAULT_NEW_YEARS_2027_EVENT,
      now: insideMs,
    });
    const tradingOutside = recordTradingMatch(baseState, {
      opponentId: 'opp-1',
      opponentShares: 1000,
      result: 'win',
      turnCount: 6,
      mapTier: 'medium_ranked',
      mapId: NEW_YEARS_MAP_ID,
      activeEvent: DEFAULT_NEW_YEARS_2027_EVENT,
      now: outsideMs,
    });
    expect(tradingInside.summary.eventBonusApplied).toBe(true);
    expect(tradingOutside.summary.eventBonusApplied).toBe(false);
    expect(tradingInside.summary.sharesDelta).toBe(tradingOutside.summary.sharesDelta * 2);
  });
});
