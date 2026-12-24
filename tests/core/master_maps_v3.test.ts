import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  applyStructureHit,
  buildInitialHighGroundStructures,
  buildNeutralMarketState,
  createInitialState,
  loadCanonicalData,
  loadMap,
  parseMapGrid,
} from '../../src/core';
import type { CanonicalGameData, MapDef } from '../../src/core';
import { MASTER_V3_ASSETS } from '../../src/render/masterV3Assets';

const rootDir = process.cwd();
const masterDir = path.resolve(rootDir, 'public/assets/tiles/master_v3');
const mapsDir = path.resolve(rootDir, 'public/data/maps');

const NINE_CORE_MAP_IDS = [
  'small_garage_startup',
  'small_data_center_bridges',
  'small_silicon_strip',
  'medium_antitrust_canyon',
  'medium_cloud_campus',
  'medium_ipo_trading_floor',
  'large_fab_foundry',
  'large_metaverse_plaza',
  'large_wall_street_corridor',
] as const;

const SEASONAL_MAP_IDS = [
  'small_christmas_village',
  'medium_polar_express_depot',
  'medium_new_years_2027',
  'large_north_pole',
] as const;

function hasValidWebpHeader(filePath: string): boolean {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 16) return false;
  return (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  );
}

describe('Nasdaqia All 9 Maps Master v3.0 (v1.18.0 / v1.19.0)', () => {
  let data: CanonicalGameData;

  beforeAll(async () => {
    data = await loadCanonicalData();
  });

  it('installs manifest and all 76 bespoke assets (152 valid WebPs) matching MASTER_V3_ASSETS', () => {
    const manifestPath = path.resolve(masterDir, 'master_maps_manifest.json');
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      pack_id: string;
      total_maps: number;
      total_custom_assets: number;
      total_webp_sprites: number;
      assets: Array<{ id: string; render_layer: 'ground_flat' | 'upright_billboard' }>;
    };

    expect(manifest.total_maps).toBe(9);
    expect(manifest.total_custom_assets).toBe(76);
    expect(manifest.total_webp_sprites).toBe(152);
    expect(manifest.assets).toHaveLength(76);
    expect(Object.keys(MASTER_V3_ASSETS)).toHaveLength(76);

    for (const asset of manifest.assets) {
      const spec = MASTER_V3_ASSETS[asset.id];
      expect(spec, `Missing MASTER_V3_ASSETS entry for ${asset.id}`).toBeDefined();
      expect(spec.renderLayer).toBe(asset.render_layer);

      for (const view of ['topdown', 'iso_25d'] as const) {
        const fp = path.resolve(masterDir, view, `${asset.id}.webp`);
        expect(fs.existsSync(fp), `Missing ${view}/${asset.id}.webp`).toBe(true);
        expect(hasValidWebpHeader(fp), `Invalid WebP header ${view}/${asset.id}.webp`).toBe(true);
      }
    }
  });

  it('wires valid 180-degree symmetric custom_assets and overrides on all 9 core maps', () => {
    for (const mapId of NINE_CORE_MAP_IDS) {
      const mapJson = JSON.parse(
        fs.readFileSync(path.resolve(mapsDir, `${mapId}.json`), 'utf8')
      ) as MapDef;

      expect(mapJson.custom_assets, `Missing custom_assets on ${mapId}`).toBeDefined();
      for (const [k, rawVal] of Object.entries(mapJson.custom_assets ?? {})) {
        const assetIds = Array.isArray(rawVal) ? rawVal : rawVal ? [rawVal] : [];
        for (const assetId of assetIds) {
          expect(MASTER_V3_ASSETS[assetId], `${mapId} custom_assets[${k}] unknown: ${assetId}`).toBeDefined();
        }
      }

      const checkSymRecord = (label: string, rec?: Record<string, string>) => {
        if (!rec) return;
        for (const [coord, val] of Object.entries(rec)) {
          const [xStr, yStr] = coord.split(',');
          const x = Number(xStr);
          const y = Number(yStr);
          const mirrorKey = `${mapJson.cols - 1 - x},${mapJson.rows - 1 - y}`;
          expect(rec[mirrorKey], `${mapId} ${label} asymmetry at ${coord}`).toBe(val);
        }
      };

      checkSymRecord('tile_asset_overrides', mapJson.tile_asset_overrides);
      checkSymRecord('high_ground_overrides', mapJson.high_ground_overrides);
      checkSymRecord('hazard_overrides', mapJson.hazard_overrides);

      for (const [coord, assetId] of Object.entries(mapJson.tile_asset_overrides ?? {})) {
        expect(MASTER_V3_ASSETS[assetId], `${mapId} tile_asset_overrides[${coord}] unknown: ${assetId}`).toBeDefined();
      }
    }
  });

  it('preserves medium_cloud_campus cc_hg_brick_hall demolition flow (intact -> cracked -> collapsed)', async () => {
    const cloudMap = await loadMap('medium_cloud_campus');
    const state = createInitialState({
      data,
      mapDef: cloudMap,
      matchSeed: 707,
      marketState: buildNeutralMarketState(),
      rules: { tier: cloudMap.tier, enableV11Terrain: true, neutralMarketMode: true },
    });

    const structures = Object.values(state.highGroundStructures ?? {});
    expect(structures).toHaveLength(2);
    for (const s of structures) {
      expect(s.theme).toBe('cc_hg_brick_hall');
      expect(s.damageState).toBe('intact');
      expect(s.spriteKey).toBe('cc_hg_brick_hall_intact');
    }

    const hit1 = applyStructureHit({ tile: structures[0] });
    expect(hit1.tile?.damageState).toBe('cracked');
    expect(hit1.tile?.spriteKey).toBe('cc_hg_brick_hall_cracked');
    const hit2 = applyStructureHit({ tile: hit1.tile! });
    expect(hit2.tile?.damageState).toBe('collapsed');
    expect(hit2.tile?.spriteKey).toBe('cc_hg_brick_hall_collapsed');
    expect(hit2.collapsed).toBe(true);

    // Ensure direct buildInitialHighGroundStructures uses cc_hg_brick_hall by default
    const built = buildInitialHighGroundStructures('medium_cloud_campus', state.tiles, true);
    expect(Object.values(built).every((h) => h.theme === 'cc_hg_brick_hall')).toBe(true);
  });

  it('preserves large_metaverse_plaza Volatility Rift activation under VIX panic', async () => {
    const mp = await loadMap('large_metaverse_plaza');
    expect(mp.hazard_type).toBe('hazard_volatility_rift');
    expect(mp.hazard_overrides).toBeUndefined();

    const off = parseMapGrid(mp, { enableV11Terrain: true, enableVixHazards: false, vixRegime: 'panic' });
    expect(off.tiles.flat().some((t) => t.type === 'hazard_volatility_rift')).toBe(false);

    const onPanic = parseMapGrid(mp, { enableV11Terrain: true, enableVixHazards: true, vixRegime: 'panic' });
    expect(onPanic.tiles.flat().some((t) => t.type === 'hazard_volatility_rift')).toBe(true);
  });

  it('keeps the 4 seasonal holiday maps free of master_v3 overrides', () => {
    for (const id of SEASONAL_MAP_IDS) {
      const m = JSON.parse(fs.readFileSync(path.resolve(mapsDir, `${id}.json`), 'utf8')) as MapDef;
      if (m.custom_assets) {
        for (const v of Object.values(m.custom_assets)) {
          const ids = Array.isArray(v) ? v : [v];
          for (const assetId of ids) {
            expect(
              MASTER_V3_ASSETS[assetId],
              `${id} should not reference master_v3 asset ${assetId}`
            ).toBeUndefined();
          }
        }
      }
      expect(m.tile_asset_overrides, `${id} should not use master_v3 tile_asset_overrides`).toBeUndefined();
      expect(m.seasonal).toBeDefined();
    }
  });
});
