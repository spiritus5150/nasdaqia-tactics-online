import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildNeutralMarketState, loadCanonicalData } from '../../src/core';
import { parseMapGrid } from '../../src/core/dataLoader';
import { createInitialState } from '../../src/core/engine';
import { HIGH_GROUND_RULES, applyStructureHit } from '../../src/core/highGround';
import {
  HOLIDAY_MAP_ID,
  NORTH_POLE_MAP_ID,
  getActiveLimitedTimeBoardGroups,
  getActiveLimitedTimeBoards,
  pickRandomLimitedTimeBoard,
} from '../../src/core/seasonal';
import type { MapDef } from '../../src/core/types';
import { findMatchingRotationTickets, type RankedQueueTicket } from '../../src/firebase/matchmaking';

const publicDir = path.resolve(process.cwd(), 'public');
const northPoleDir = path.join(publicDir, 'assets', 'tiles', 'north_pole');
const perimeterDir = path.join(publicDir, 'assets', 'perimeter');

const EXPECTED_PERIMETER_SLOTS = [
  'np_prop_north_pole_sign',
  'np_prop_sleigh_dock',
  'np_prop_snowman_trader',
  'np_prop_aurora_tree',
  'np_prop_igloo_vault',
  'np_frame_candy_trim',
] as const;

describe('North Pole Holiday Large Board (v1.17.1 / pack v1.3)', () => {
  it('installs all 46 WebP sprites, manifests, perimeter copies, Day/Night backdrops, and audio track', () => {
    const manifestPath = path.join(northPoleDir, 'north_pole_manifest.json');
    const atmoPath = path.join(northPoleDir, 'north_pole_atmosphere.json');
    expect(fs.existsSync(manifestPath)).toBe(true);
    expect(fs.existsSync(atmoPath)).toBe(true);

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as {
      version?: string;
      assets: Array<{ id: string; iso_25d: string; topdown: string }>;
    };
    expect(manifest.version).toBe('1.3');
    expect(manifest.assets).toHaveLength(23);

    for (const asset of manifest.assets) {
      const isoPath = path.join(northPoleDir, asset.iso_25d);
      const topPath = path.join(northPoleDir, asset.topdown);
      expect(fs.existsSync(isoPath), `Missing ${isoPath}`).toBe(true);
      expect(fs.existsSync(topPath), `Missing ${topPath}`).toBe(true);
      expect(fs.statSync(isoPath).size).toBeGreaterThan(1_000);
      expect(fs.statSync(topPath).size).toBeGreaterThan(1_000);
    }

    for (const slot of EXPECTED_PERIMETER_SLOTS) {
      for (const view of ['iso_25d', 'topdown'] as const) {
        const p = path.join(perimeterDir, view, `${slot}.webp`);
        expect(fs.existsSync(p), `Missing perimeter copy: ${p}`).toBe(true);
        expect(fs.statSync(p).size).toBeGreaterThan(1_000);
      }
    }

    for (const bd of ['large_north_pole_day.webp', 'large_north_pole_night.webp']) {
      const p = path.join(publicDir, 'assets', 'maps', bd);
      expect(fs.existsSync(p), `Missing backdrop: ${p}`).toBe(true);
      expect(fs.statSync(p).size).toBeGreaterThan(20_000);
    }

    const musicManifest = JSON.parse(
      fs.readFileSync(path.join(publicDir, 'data', 'music_manifest.json'), 'utf-8')
    ) as { tracks: Array<{ id: string; mapId?: string; durationSec: number; ogg: string; mp3: string }> };
    const track = musicManifest.tracks.find((t) => t.mapId === NORTH_POLE_MAP_ID);
    expect(track).toBeDefined();
    expect(track?.id).toBe('mus_map_north_pole');
    expect(track!.durationSec).toBeGreaterThanOrEqual(120);
    expect(track!.durationSec).toBeLessThanOrEqual(180);
    expect(fs.existsSync(path.join(publicDir, track!.ogg))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, track!.mp3))).toBe(true);
  });

  it('parses v1.3 snow_variant_grid, hazard overrides, and 2 Toy Workshops + 2 Glacial Ice Towers with demolish progression', async () => {
    const data = await loadCanonicalData();
    const mapDef = JSON.parse(
      fs.readFileSync(path.join(publicDir, 'data', 'maps', 'large_north_pole.json'), 'utf-8')
    ) as MapDef;

    expect(mapDef.schema_version).toBe('1.3.0');
    expect(mapDef.map_id).toBe(NORTH_POLE_MAP_ID);
    expect(mapDef.tier).toBe('large');
    expect(mapDef.cols).toBe(24);
    expect(mapDef.rows).toBe(24);
    expect(mapDef.seasonal).toBe('december');

    expect(mapDef.snow_variant_grid).toHaveLength(24);
    for (const row of mapDef.snow_variant_grid ?? []) {
      expect(row).toHaveLength(24);
      expect(row).toMatch(/^[abc]{24}$/);
    }

    const parsed = parseMapGrid(mapDef);
    let rivers = 0;
    let bridges = 0;
    let thinIce = 0;
    let cocoaVents = 0;
    let epTiles = 0;
    let highGround = 0;

    for (let y = 0; y < parsed.def.rows; y++) {
      for (let x = 0; x < parsed.def.cols; x++) {
        const t = parsed.tiles[y][x].type;
        if (t === 'river') rivers += 1;
        else if (t === 'bridge') bridges += 1;
        else if (t === 'hazard_cable_pit') thinIce += 1;
        else if (t === 'hazard_server_vent') cocoaVents += 1;
        else if (t === 'exchange_point') epTiles += 1;
        else if (t === 'high_ground') highGround += 1;
      }
    }

    expect(rivers).toBe(40);
    expect(bridges).toBe(12);
    expect(thinIce).toBe(12);
    expect(cocoaVents).toBe(8);
    expect(epTiles).toBe(8);
    expect(parsed.def.exchange_points).toHaveLength(5);
    expect(highGround).toBe(4);

    // Strictly 180-degree rotationally symmetric
    for (let y = 0; y < mapDef.rows; y++) {
      for (let x = 0; x < mapDef.cols; x++) {
        const ch = mapDef.ascii_grid[y][x];
        const opp = mapDef.ascii_grid[mapDef.rows - 1 - y][mapDef.cols - 1 - x];
        expect(opp, `Asymmetry at (${x},${y}): ${ch} vs ${opp}`).toBe(ch);
      }
    }

    // High-Ground v2.1 per-tile theme overrides + demolish intact -> cracked -> collapsed
    const state = createInitialState({
      data,
      mapDef,
      matchSeed: 1225,
      marketState: buildNeutralMarketState(),
      rules: { tier: 'large', mapId: NORTH_POLE_MAP_ID, enableV11Terrain: true },
    });
    const hgs = Object.values(state.highGroundStructures ?? {});
    expect(hgs).toHaveLength(4);
    const workshops = hgs.filter((h) => h.theme === 'hg_np_workshop');
    const iceTowers = hgs.filter((h) => h.theme === 'hg_np_ice_tower');
    expect(workshops.map((h) => `${h.x},${h.y}`).sort()).toEqual(['15,15', '8,8']);
    expect(iceTowers.map((h) => `${h.x},${h.y}`).sort()).toEqual(['15,8', '8,15']);
    expect(hgs.every((h) => h.damageState === 'intact')).toBe(true);

    const workshop = workshops[0];
    const crackedRes = applyStructureHit({
      tile: workshop,
      hits: 1,
      rules: HIGH_GROUND_RULES,
    });
    expect(crackedRes.nextState).toBe('cracked');
    expect(crackedRes.collapsed).toBe(false);
    expect(crackedRes.tile?.spriteKey).toBe('hg_np_workshop_cracked');

    const collapsedRes = applyStructureHit({
      tile: crackedRes.tile,
      hits: 1,
      rules: HIGH_GROUND_RULES,
    });
    expect(collapsedRes.nextState).toBe('collapsed');
    expect(collapsedRes.collapsed).toBe(true);
    expect(collapsedRes.tile?.type).toBe('rubble');
    expect(collapsedRes.tile?.spriteKey).toBe('hg_np_workshop_collapsed');
  });

  it('registers North Pole alongside Winter Bell in December rotation and supports random pick + cross-tier matchmaking', () => {
    const decDate = new Date(2026, 11, 24, 12, 0);
    const active = getActiveLimitedTimeBoards(decDate);
    expect(active.map((b) => b.mapId)).toEqual([HOLIDAY_MAP_ID, NORTH_POLE_MAP_ID]);

    const groups = getActiveLimitedTimeBoardGroups(decDate);
    expect(groups).toHaveLength(1);
    expect(groups[0].id).toBe('holiday_december');
    expect(groups[0].boards).toHaveLength(2);

    expect(pickRandomLimitedTimeBoard(groups[0].boards, () => 0.1)?.mapId).toBe(HOLIDAY_MAP_ID);
    expect(pickRandomLimitedTimeBoard(groups[0].boards, () => 0.9)?.mapId).toBe(NORTH_POLE_MAP_ID);

    const gameConfig = JSON.parse(
      fs.readFileSync(path.join(publicDir, 'data', 'game_config.json'), 'utf-8')
    ) as { match_tiers: { large: { seasonal_maps?: string[] } } };
    expect(gameConfig.match_tiers.large.seasonal_maps).toContain('North Pole Holiday Arena');

    const mapThemes = JSON.parse(
      fs.readFileSync(path.join(publicDir, 'data', 'map_themes.json'), 'utf-8')
    ) as { maps: Record<string, { tileSet?: string; musicKey?: string; highGroundTheme?: string }> };
    expect(mapThemes.maps[NORTH_POLE_MAP_ID]?.tileSet).toBe('north_pole');
    expect(mapThemes.maps[NORTH_POLE_MAP_ID]?.musicKey).toBe('mus_map_north_pole');
    expect(mapThemes.maps[NORTH_POLE_MAP_ID]?.highGroundTheme).toBe('hg_np_workshop');

    // Cross-tier holiday rotation matchmaking matches both Medium & Large waiting tickets and ignores others
    const mkTicket = (
      id: string,
      playlistId: RankedQueueTicket['playlistId'],
      mapId: string,
      hostShares: number
    ): RankedQueueTicket => ({
      ticketId: id,
      playlistId,
      status: 'waiting',
      hostUid: `host_${id}`,
      hostHandle: `Trader_${id}`,
      hostShares,
      guestUid: '',
      guestHandle: '',
      guestShares: 0,
      roomCode: 'TEST',
      mapId,
      matchSeed: 1,
      pendingClaimBy: '',
      pendingWinnerUid: '',
      winnerUid: '',
      endReason: '',
      hostTradingClaimed: false,
      guestTradingClaimed: false,
      createdAtMs: 1000,
    });

    const tickets = [
      mkTicket('unrelated_med', 'medium_ranked', 'medium_cloud_campus', 1000),
      mkTicket('unrelated_large', 'large', 'large_fab_foundry', 1000),
      mkTicket('north_pole', 'large', NORTH_POLE_MAP_ID, 1080),
      mkTicket('winter_bell', 'medium_ranked', HOLIDAY_MAP_ID, 1020),
    ];
    const matches = findMatchingRotationTickets(tickets, 'me', 1000, 400, [
      { playlistId: 'medium_ranked', mapId: HOLIDAY_MAP_ID },
      { playlistId: 'large', mapId: NORTH_POLE_MAP_ID },
    ]);
    expect(matches.map((t) => t.ticketId)).toEqual(['winter_bell', 'north_pole']);
  });
});
