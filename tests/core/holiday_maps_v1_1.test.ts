import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  CHRISTMAS_VILLAGE_MAP_ID,
  HOLIDAY_MAP_ID,
  LEGACY_HOLIDAY_MAP_ID,
  LIMITED_TIME_BOARDS,
  NORTH_POLE_MAP_ID,
  POLAR_EXPRESS_MAP_ID,
  buildNeutralMarketState,
  createInitialState,
  getActiveLimitedTimeBoardGroups,
  getActiveLimitedTimeBoards,
  getHighGroundThemeForMap,
  getLimitedTimeBoardByMapId,
  loadCanonicalData,
  loadMap,
  normalizeMapId,
  parseMapGrid,
  pickRandomLimitedTimeBoard,
} from '../../src/core';
import { HIGH_GROUND_RULES, applyStructureHit } from '../../src/core/highGround';
import { resolveMapMusicTrackId } from '../../src/audio/AudioEngine';
import type { MapDef } from '../../src/core/types';
import { HOLIDAY_V11_ASSETS, HOLIDAY_V11_HERO_IDS } from '../../src/render/holidayV11Assets';
import { TerrainBuilder } from '../../src/render/TerrainBuilder';

const publicDir = path.resolve(process.cwd(), 'public');
const holidayDir = path.join(publicDir, 'assets', 'tiles', 'holiday_v1_1');
const mapsDir = path.join(publicDir, 'data', 'maps');

function hasValidWebpHeader(filePath: string): boolean {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 16) return false;
  return buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
}

describe('Nasdaqia Holiday Maps Master v1.1 (v1.19.0)', () => {
  it('installs manifest and all 26 new bespoke assets (52 valid WebPs), 4 backdrops, and 2 music tracks', () => {
    const manifestPath = path.join(holidayDir, 'holiday_maps_manifest.json');
    expect(fs.existsSync(manifestPath)).toBe(true);

    const ids = Object.keys(HOLIDAY_V11_ASSETS);
    expect(ids).toHaveLength(26);
    expect(HOLIDAY_V11_HERO_IDS.size).toBe(2);

    for (const id of ids) {
      for (const view of ['topdown', 'iso_25d'] as const) {
        const fp = path.join(holidayDir, view, `${id}.webp`);
        expect(fs.existsSync(fp), `Missing ${view}/${id}.webp`).toBe(true);
        expect(fs.statSync(fp).size, `Too small ${view}/${id}.webp`).toBeGreaterThan(500);
        expect(hasValidWebpHeader(fp), `Invalid WebP header ${view}/${id}.webp`).toBe(true);
      }
    }

    for (const bd of [
      'small_christmas_village_day.webp',
      'small_christmas_village_night.webp',
      'medium_polar_express_depot_day.webp',
      'medium_polar_express_depot_night.webp',
    ]) {
      const fp = path.join(publicDir, 'assets', 'maps', bd);
      expect(fs.existsSync(fp), `Missing backdrop ${bd}`).toBe(true);
      expect(hasValidWebpHeader(fp), `Invalid backdrop WebP ${bd}`).toBe(true);
      expect(fs.statSync(fp).size).toBeGreaterThan(20_000);
    }

    for (const base of ['mus_map_christmas_village', 'mus_map_polar_express_depot']) {
      for (const ext of ['ogg', 'mp3'] as const) {
        const fp = path.join(publicDir, 'assets', 'audio', 'music', `${base}.${ext}`);
        expect(fs.existsSync(fp), `Missing music ${base}.${ext}`).toBe(true);
        expect(fs.statSync(fp).size).toBeGreaterThan(100_000);
      }
    }

    // Legacy Winter Bell map file and audio tracks must be removed
    expect(fs.existsSync(path.join(mapsDir, 'medium_holiday_exchange.json'))).toBe(false);
    expect(
      fs.existsSync(path.join(publicDir, 'assets', 'audio', 'music', 'mus_map_holiday_exchange.mp3'))
    ).toBe(false);
    expect(
      fs.existsSync(path.join(publicDir, 'assets', 'audio', 'music', 'mus_map_holiday_exchange.ogg'))
    ).toBe(false);
  });

  it('has zero Winter Bell or medium_holiday_exchange remnants across live manifests and configs', () => {
    const jsonFiles = [
      'data/maps/index.json',
      'data/game_config.json',
      'data/map_themes.json',
      'data/board_themes.json',
      'data/music_manifest.json',
    ];
    for (const rel of jsonFiles) {
      const text = fs.readFileSync(path.join(publicDir, rel), 'utf-8');
      expect(text, `${rel} must not contain Winter Bell`).not.toMatch(/winter\s*bell/i);
      expect(text, `${rel} must not contain medium_holiday_exchange`).not.toContain(
        'medium_holiday_exchange'
      );
      expect(text, `${rel} must not contain mus_map_holiday_exchange`).not.toContain(
        'mus_map_holiday_exchange'
      );
    }
    for (const b of LIMITED_TIME_BOARDS) {
      expect(b.title).not.toMatch(/winter\s*bell/i);
      expect(b.description).not.toMatch(/winter\s*bell/i);
      expect(b.mapId).not.toBe(LEGACY_HOLIDAY_MAP_ID);
    }
  });

  it('redirects legacy Winter Bell references cleanly to Polar Express Depot', async () => {
    expect(HOLIDAY_MAP_ID).toBe(POLAR_EXPRESS_MAP_ID);
    expect(normalizeMapId(LEGACY_HOLIDAY_MAP_ID)).toBe(POLAR_EXPRESS_MAP_ID);
    expect(getLimitedTimeBoardByMapId(LEGACY_HOLIDAY_MAP_ID)?.mapId).toBe(POLAR_EXPRESS_MAP_ID);
    expect(getLimitedTimeBoardByMapId(LEGACY_HOLIDAY_MAP_ID)?.title).toBe('Polar Express Depot');
    expect(getHighGroundThemeForMap(LEGACY_HOLIDAY_MAP_ID)).toBe('hg_pe_station');
    expect(getHighGroundThemeForMap(CHRISTMAS_VILLAGE_MAP_ID)).toBe('hg_cv_chalet');
    expect(getHighGroundThemeForMap(POLAR_EXPRESS_MAP_ID)).toBe('hg_pe_station');
    expect(resolveMapMusicTrackId(LEGACY_HOLIDAY_MAP_ID)).toBe('mus_map_polar_express_depot');

    const loaded = await loadMap(LEGACY_HOLIDAY_MAP_ID);
    expect(loaded.map_id).toBe(POLAR_EXPRESS_MAP_ID);
    expect(loaded.name).toBe('Polar Express Depot');

    const loadedJson = await loadMap('medium_holiday_exchange.json');
    expect(loadedJson.map_id).toBe(POLAR_EXPRESS_MAP_ID);

    // December trio active Dec 1–31 with strictly 1 Small, 1 Medium, 1 Large
    const dec = getActiveLimitedTimeBoards(new Date(2026, 11, 15, 12, 0));
    expect(dec.map((b) => b.mapId)).toEqual([
      CHRISTMAS_VILLAGE_MAP_ID,
      POLAR_EXPRESS_MAP_ID,
      NORTH_POLE_MAP_ID,
    ]);
    const groups = getActiveLimitedTimeBoardGroups(new Date(2026, 11, 15, 12, 0));
    expect(groups).toHaveLength(1);
    expect(pickRandomLimitedTimeBoard(groups[0].boards, () => 0.1)?.mapId).toBe(
      CHRISTMAS_VILLAGE_MAP_ID
    );
    expect(pickRandomLimitedTimeBoard(groups[0].boards, () => 0.5)?.mapId).toBe(
      POLAR_EXPRESS_MAP_ID
    );
    expect(pickRandomLimitedTimeBoard(groups[0].boards, () => 0.9)?.mapId).toBe(NORTH_POLE_MAP_ID);
  });

  it('validates symmetry, deploy-safety, 5 EPs, and HG v2.1 3-state transitions for both new holiday maps', async () => {
    const data = await loadCanonicalData();
    const specs = [
      {
        mapId: CHRISTMAS_VILLAGE_MAP_ID,
        cols: 16,
        rows: 16,
        hgTheme: 'hg_cv_chalet',
        hgCoords: ['10,10', '5,5'],
        waterExpected: 0,
      },
      {
        mapId: POLAR_EXPRESS_MAP_ID,
        cols: 18,
        rows: 20,
        hgTheme: 'hg_pe_station',
        hgCoords: ['11,13', '6,6'],
        waterExpected: 16,
      },
    ] as const;

    for (const s of specs) {
      const mapDef = JSON.parse(
        fs.readFileSync(path.join(mapsDir, `${s.mapId}.json`), 'utf-8')
      ) as MapDef;
      expect(mapDef.map_id).toBe(s.mapId);
      expect(mapDef.cols).toBe(s.cols);
      expect(mapDef.rows).toBe(s.rows);
      expect(mapDef.seasonal).toBe('december');
      expect(mapDef.exchange_points).toHaveLength(5);

      const grid = mapDef.ascii_grid;
      expect(grid).toHaveLength(s.rows);
      let epTiles = 0;
      let waterTiles = 0;
      const blockers = new Set(['#', '~', '^']);
      const deployRows = new Set([...mapDef.deploy_rows.p2_north, ...mapDef.deploy_rows.p1_south]);

      for (let r = 0; r < s.rows; r++) {
        expect(grid[r]).toHaveLength(s.cols);
        for (let c = 0; c < s.cols; c++) {
          const ch = grid[r][c];
          expect(ch, `${s.mapId} asymmetry at (${c},${r})`).toBe(grid[s.rows - 1 - r][s.cols - 1 - c]);
          if (ch === '$') epTiles += 1;
          if (ch === '~') waterTiles += 1;
          if (deployRows.has(r)) {
            expect(blockers.has(ch), `${s.mapId} blocker '${ch}' in deploy row ${r} col ${c}`).toBe(
              false
            );
          }
        }
      }
      expect(epTiles).toBe(8);
      expect(waterTiles).toBe(s.waterExpected);

      const state = createInitialState({
        data,
        mapDef,
        matchSeed: 1224,
        marketState: buildNeutralMarketState(),
        rules: { tier: mapDef.tier, mapId: s.mapId, enableV11Terrain: true },
      });
      const hgs = Object.values(state.highGroundStructures ?? {});
      expect(hgs).toHaveLength(2);
      expect(hgs.map((h) => `${h.x},${h.y}`).sort()).toEqual([...s.hgCoords]);
      expect(hgs.every((h) => h.theme === s.hgTheme && h.damageState === 'intact')).toBe(true);

      const cracked = applyStructureHit({ tile: hgs[0], hits: 1, rules: HIGH_GROUND_RULES });
      expect(cracked.nextState).toBe('cracked');
      expect(cracked.tile?.spriteKey).toBe(`${s.hgTheme}_cracked`);
      const collapsed = applyStructureHit({ tile: cracked.tile, hits: 1, rules: HIGH_GROUND_RULES });
      expect(collapsed.nextState).toBe('collapsed');
      expect(collapsed.collapsed).toBe(true);
      expect(collapsed.tile?.type).toBe('rubble');
      expect(collapsed.tile?.spriteKey).toBe(`${s.hgTheme}_collapsed`);
    }
  });

  it('switches holiday_v1_1 upright billboards vs flat topdown tiles and keeps collapsed HG rubble flat', async () => {
    const data = await loadCanonicalData();
    const mapThemes = JSON.parse(
      fs.readFileSync(path.join(publicDir, 'data', 'map_themes.json'), 'utf-8')
    ) as { maps: Record<string, import('../../src/render/types').MapThemeEntry> };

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
      createElement: () => ({ width: 256, height: 256, getContext: () => fakeCtx }),
    };

    try {
      for (const mapId of [CHRISTMAS_VILLAGE_MAP_ID, POLAR_EXPRESS_MAP_ID] as const) {
        const mapDef = JSON.parse(
          fs.readFileSync(path.join(mapsDir, `${mapId}.json`), 'utf-8')
        ) as MapDef;
        const parsed = parseMapGrid(mapDef);
        const state = createInitialState({
          data,
          mapDef,
          matchSeed: 1225,
          marketState: buildNeutralMarketState(),
          rules: { tier: mapDef.tier, mapId, enableV11Terrain: true },
        });
        const firstHgKey = Object.keys(state.highGroundStructures!)[0];
        state.highGroundStructures![firstHgKey] = {
          ...state.highGroundStructures![firstHgKey],
          structureHp: 0,
          damageState: 'collapsed',
        };

        const builder = new TerrainBuilder(4);
        builder.rebuildIfNeeded({
          map: parsed,
          mapTheme: mapThemes.maps[mapId],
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
            isoPivot: THREE.Group;
            topMesh: THREE.Mesh;
            topTexPath: string;
          }>;
          highGroundVisuals: Array<{
            damageState: string;
            buildingGroup?: THREE.Group;
            rubbleMesh?: THREE.Mesh;
          }>;
        };
        expect(priv.uprightTileVisuals.length).toBeGreaterThan(20);
        expect(priv.uprightTileVisuals.every((u) => u.topTexPath.includes('holiday_v1_1'))).toBe(true);
        expect(priv.highGroundVisuals).toHaveLength(2);

        // 2.5D mode (rotated 135° — HG stays board-locked, upright props stay camera-facing)
        builder.update(0, (135 * Math.PI) / 180, 0.56);
        expect(priv.uprightTileVisuals.every((u) => u.isoPivot.visible && !u.topMesh.visible)).toBe(
          true
        );
        for (const hg of priv.highGroundVisuals) {
          if (hg.damageState === 'collapsed') {
            expect(hg.buildingGroup).toBeUndefined();
            expect(hg.rubbleMesh?.visible).toBe(true);
          } else {
            expect(hg.buildingGroup?.visible).toBe(true);
            expect(hg.buildingGroup?.rotation.y).toBe(0);
          }
        }

        // Top-Down mode
        builder.update(0, 0, 0.06);
        expect(priv.uprightTileVisuals.every((u) => !u.isoPivot.visible && u.topMesh.visible)).toBe(
          true
        );
        for (const hg of priv.highGroundVisuals) {
          if (hg.damageState === 'collapsed') {
            expect(hg.rubbleMesh?.visible).toBe(true);
          } else {
            expect(hg.buildingGroup?.visible).toBe(true);
            expect(hg.buildingGroup?.rotation.y).toBe(0);
          }
        }

        builder.dispose();
      }
    } finally {
      loadSpy.mockRestore();
      THREE.TextureLoader.prototype.load = origLoad;
      (globalThis as { document?: unknown }).document = origDocument;
    }
  });
});
