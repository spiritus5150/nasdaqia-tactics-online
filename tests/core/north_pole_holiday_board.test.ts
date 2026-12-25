import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildNeutralMarketState, loadCanonicalData } from '../../src/core';
import { parseMapGrid } from '../../src/core/dataLoader';
import { createInitialState } from '../../src/core/engine';
import { HIGH_GROUND_RULES, applyStructureHit } from '../../src/core/highGround';
import {
  CHRISTMAS_VILLAGE_MAP_ID,
  HOLIDAY_MAP_ID,
  NORTH_POLE_MAP_ID,
  POLAR_EXPRESS_MAP_ID,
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

  it('registers North Pole alongside Christmas Village and Polar Express Depot in December rotation with 3-tier matchmaking', () => {
    const decDate = new Date(2026, 11, 24, 12, 0);
    const active = getActiveLimitedTimeBoards(decDate);
    expect(active.map((b) => b.mapId)).toEqual([
      CHRISTMAS_VILLAGE_MAP_ID,
      POLAR_EXPRESS_MAP_ID,
      NORTH_POLE_MAP_ID,
    ]);

    const groups = getActiveLimitedTimeBoardGroups(decDate);
    expect(groups).toHaveLength(1);
    expect(groups[0].id).toBe('holiday_december');
    expect(groups[0].boards).toHaveLength(3);

    expect(pickRandomLimitedTimeBoard(groups[0].boards, () => 0.1)?.mapId).toBe(
      CHRISTMAS_VILLAGE_MAP_ID
    );
    expect(pickRandomLimitedTimeBoard(groups[0].boards, () => 0.5)?.mapId).toBe(
      POLAR_EXPRESS_MAP_ID
    );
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

    // Cross-tier holiday rotation matchmaking matches Small, Medium & Large waiting tickets and ignores others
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
      mkTicket('unrelated_small', 'small', 'small_silicon_strip', 1000),
      mkTicket('unrelated_med', 'medium_ranked', 'medium_cloud_campus', 1000),
      mkTicket('unrelated_large', 'large', 'large_fab_foundry', 1000),
      mkTicket('north_pole', 'large', NORTH_POLE_MAP_ID, 1080),
      mkTicket('polar_express', 'medium_ranked', HOLIDAY_MAP_ID, 1020),
      mkTicket('christmas_village', 'small', CHRISTMAS_VILLAGE_MAP_ID, 1010),
    ];
    const matches = findMatchingRotationTickets(tickets, 'me', 1000, 400, [
      { playlistId: 'small', mapId: CHRISTMAS_VILLAGE_MAP_ID },
      { playlistId: 'medium_ranked', mapId: HOLIDAY_MAP_ID },
      { playlistId: 'large', mapId: NORTH_POLE_MAP_ID },
    ]);
    expect(matches.map((t) => t.ticketId)).toEqual([
      'christmas_village',
      'polar_express',
      'north_pole',
    ]);
  });

  it('verifies clean transparent iso_25d cutouts and TerrainBuilder upright/top-down switching with row depth sorting', async () => {
    const { vi } = await import('vitest');
    const THREE = await import('three');
    const { TerrainBuilder } = await import('../../src/render/TerrainBuilder');

    const uprightIds = [
      'np_grove_pines',
      'np_cover_gifts',
      'hg_np_workshop_intact',
      'hg_np_workshop_cracked',
      'hg_np_ice_tower_intact',
      'hg_np_ice_tower_cracked',
    ];
    for (const id of uprightIds) {
      const isoFile = path.join(northPoleDir, 'iso_25d', `${id}.webp`);
      const topFile = path.join(northPoleDir, 'topdown', `${id}.webp`);
      expect(fs.existsSync(isoFile), `Missing iso cutout ${isoFile}`).toBe(true);
      expect(fs.existsSync(topFile), `Missing topdown tile ${topFile}`).toBe(true);
      expect(fs.statSync(isoFile).size).toBeGreaterThan(2_000);
    }

    const origDocument = (globalThis as { document?: unknown }).document;
    const origLoad = THREE.TextureLoader.prototype.load;
    const loadSpy = vi
      .spyOn(THREE.TextureLoader.prototype, 'load')
      .mockImplementation((url: string) => {
        const tex = new THREE.Texture();
        tex.name = url;
        return tex;
      });
    const fakeGrad = { addColorStop: vi.fn() };
    const fakeCtx = {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn(),
      createRadialGradient: vi.fn(() => fakeGrad),
      createLinearGradient: vi.fn(() => fakeGrad),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineJoin: 'miter',
      globalAlpha: 1,
      font: '',
      textAlign: '',
      textBaseline: '',
    };
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({
        width: 256,
        height: 256,
        getContext: () => fakeCtx,
      }),
    };

    try {
      const data = await loadCanonicalData();
      const mapDef = JSON.parse(
        fs.readFileSync(path.join(publicDir, 'data', 'maps', 'large_north_pole.json'), 'utf-8')
      ) as MapDef;
      const parsed = parseMapGrid(mapDef);
      const mapThemes = JSON.parse(
        fs.readFileSync(path.join(publicDir, 'data', 'map_themes.json'), 'utf-8')
      ) as { maps: Record<string, import('../../src/render/types').MapThemeEntry> };
      const state = createInitialState({
        data,
        mapDef,
        matchSeed: 1225,
        marketState: buildNeutralMarketState(),
        rules: { tier: 'large', mapId: NORTH_POLE_MAP_ID, enableV11Terrain: true },
      });
      // Collapse one Workshop to verify collapsed HG always stays flat even in 2.5D
      const firstWorkshopKey = Object.keys(state.highGroundStructures!).find(
        (k) => state.highGroundStructures![k].theme === 'hg_np_workshop'
      )!;
      state.highGroundStructures![firstWorkshopKey] = {
        ...state.highGroundStructures![firstWorkshopKey],
        structureHp: 0,
        damageState: 'collapsed',
      };

      const builder = new TerrainBuilder(4);
      builder.rebuildIfNeeded({
        map: parsed,
        mapTheme: mapThemes.maps[NORTH_POLE_MAP_ID],
        gameState: state,
        isNight: false,
        enableV11Terrain: true,
        vixRegime: 'normal',
        showCoords: false,
        showFlankDividers: true,
      });

      const priv = builder as unknown as {
        uprightTileVisuals: Array<{
          gridY: number;
          worldX: number;
          worldZ: number;
          isoPivot: import('three').Group;
          isoMesh: import('three').Mesh;
          topMesh: import('three').Mesh;
          shadowMesh?: import('three').Mesh;
        }>;
        highGroundVisuals: Array<{
          key: string;
          gridY: number;
          worldX: number;
          worldZ: number;
          damageState: string;
          buildingGroup?: import('three').Group;
          rubbleMesh?: import('three').Mesh;
          roofMesh?: import('three').Mesh;
        }>;
        northPoleBridge3dMeshes: Array<import('three').Object3D>;
      };
      const { computeEntityRenderOrder } = await import('../../src/render/depthSort');

      expect(priv.uprightTileVisuals).toHaveLength(86); // 62 groves + 24 gifts
      expect(priv.highGroundVisuals).toHaveLength(4);
      expect(priv.northPoleBridge3dMeshes.length).toBeGreaterThan(0);

      // 2.5D Orbit (pitch 0.56, yaw -0.22)
      builder.update(0, -0.22, 0.56);
      const expectedTilt25d = -(Math.PI / 2 - 0.56);
      for (const u of priv.uprightTileVisuals) {
        expect(u.isoPivot.visible).toBe(true);
        expect(u.topMesh.visible).toBe(false);
        expect(u.shadowMesh?.visible).toBe(true);
        expect(u.isoPivot.rotation.x).toBeCloseTo(expectedTilt25d, 5);
        expect(u.isoMesh.renderOrder).toBe(computeEntityRenderOrder(u.worldX, u.worldZ, -0.22, 0));
      }
      for (const hg of priv.highGroundVisuals) {
        if (hg.damageState === 'collapsed') {
          expect(hg.buildingGroup).toBeUndefined();
          expect(hg.rubbleMesh?.visible).toBe(true);
          expect(hg.rubbleMesh?.position.y).toBeCloseTo(0.012, 4);
        } else {
          expect(hg.buildingGroup?.visible).toBe(true);
          expect(hg.buildingGroup?.rotation.x).toBe(0);
          expect(hg.buildingGroup?.rotation.y).toBe(0);
          expect(hg.buildingGroup?.rotation.z).toBe(0);
          expect(hg.roofMesh?.renderOrder).toBe(
            computeEntityRenderOrder(hg.worldX, hg.worldZ, -0.22, 0)
          );
        }
      }
      expect(priv.northPoleBridge3dMeshes.every((o) => o.visible)).toBe(true);

      // Eye-Level (pitch 1.02, yaw PI/2) — HG stays strictly board-locked while billboards rotate
      builder.update(0, Math.PI / 2, 1.02);
      const expectedTiltEye = -(Math.PI / 2 - 1.02);
      expect(priv.uprightTileVisuals[0].isoPivot.rotation.x).toBeCloseTo(expectedTiltEye, 5);
      expect(priv.uprightTileVisuals[0].isoPivot.rotation.y).toBeCloseTo(Math.PI / 2, 5);
      for (const hg of priv.highGroundVisuals) {
        if (hg.damageState !== 'collapsed') {
          expect(hg.buildingGroup?.rotation.y).toBe(0);
          expect(hg.roofMesh?.renderOrder).toBe(
            computeEntityRenderOrder(hg.worldX, hg.worldZ, Math.PI / 2, 0)
          );
        }
      }
      expect(priv.northPoleBridge3dMeshes.every((o) => o.visible)).toBe(true);

      // Straight Top-Down (pitch 0.06)
      builder.update(0, 0, 0.06);
      for (const u of priv.uprightTileVisuals) {
        expect(u.isoPivot.visible).toBe(false);
        expect(u.topMesh.visible).toBe(true);
        expect(u.shadowMesh?.visible).toBe(false);
      }
      for (const hg of priv.highGroundVisuals) {
        if (hg.damageState === 'collapsed') {
          expect(hg.rubbleMesh?.visible).toBe(true);
        } else {
          expect(hg.buildingGroup?.visible).toBe(true);
          expect(hg.buildingGroup?.rotation.y).toBe(0);
        }
      }
      expect(priv.northPoleBridge3dMeshes.every((o) => !o.visible)).toBe(true);

      builder.dispose();
    } finally {
      loadSpy.mockRestore();
      THREE.TextureLoader.prototype.load = origLoad;
      (globalThis as { document?: unknown }).document = origDocument;
    }
  });
});
