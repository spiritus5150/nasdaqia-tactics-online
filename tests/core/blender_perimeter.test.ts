import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const publicDir = path.resolve(process.cwd(), 'public');
const perimeterDir = path.join(publicDir, 'assets', 'perimeter');

const EXPECTED_STANDARD_ASSETS = [
  'prop_hq_tower_a',
  'prop_hq_tower_b',
  'prop_ticker_pylon',
  'prop_streetlight',
  'prop_retaining_wall',
  'prop_hedge_bench',
  'prop_ev_shuttle',
  'prop_ev_charger',
  'frame_corner',
  'frame_edge_flank',
] as const;

const EXPECTED_CHRISTMAS_ASSETS = [
  'xmas_prop_plaza_tree',
  'xmas_prop_hq_tower',
  'xmas_prop_streetlight',
  'xmas_prop_snowbank',
  'xmas_prop_arch_gate',
] as const;

const ALL_EXPECTED_ASSETS = [
  ...EXPECTED_STANDARD_ASSETS,
  ...EXPECTED_CHRISTMAS_ASSETS,
] as const;

const ALL_TWELVE_MAP_IDS = [
  'small_silicon_strip',
  'small_data_center_bridges',
  'small_garage_startup',
  'medium_ipo_trading_floor',
  'medium_antitrust_canyon',
  'medium_cloud_campus',
  'medium_holiday_exchange',
  'medium_new_years_2027',
  'large_wall_street_corridor',
  'large_fab_foundry',
  'large_metaverse_plaza',
  'large_north_pole',
] as const;

interface PerimeterManifest {
  pack_name: string;
  asset_count: number;
  standard_count: number;
  christmas_count: number;
  assets: Record<
    string,
    {
      asset_id: string;
      iso_25d: string;
      topdown: string;
      dimensions_px: [number, number];
      anchor_point_iso_25d: [number, number];
      anchor_point_topdown: [number, number];
    }
  >;
}

interface MapThemesJson {
  maps: Record<
    string,
    {
      mapId: string;
      blenderPerimeterAssets?: string[];
    }
  >;
}

describe('Blender Perimeter Pack (nasdaqia-blender-perimeter-v1.0) & 12-board wiring', () => {
  it('installs perimeter_manifest.json and all 30 non-empty WebP assets (15 iso_25d + 15 topdown)', () => {
    const manifestPath = path.join(perimeterDir, 'perimeter_manifest.json');
    expect(fs.existsSync(manifestPath), `Missing manifest: ${manifestPath}`).toBe(true);
    expect(fs.statSync(manifestPath).size).toBeGreaterThan(1_000);

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as PerimeterManifest;
    expect(manifest.asset_count).toBe(21);
    expect(manifest.standard_count).toBe(10);
    expect(manifest.christmas_count).toBe(5);

    for (const assetId of ALL_EXPECTED_ASSETS) {
      const entry = manifest.assets[assetId];
      expect(entry, `Manifest missing asset_id: ${assetId}`).toBeDefined();
      expect(entry.dimensions_px).toEqual([512, 512]);

      const isoPath = path.join(perimeterDir, entry.iso_25d);
      const topPath = path.join(perimeterDir, entry.topdown);

      expect(fs.existsSync(isoPath), `Missing iso_25d asset: ${isoPath}`).toBe(true);
      expect(fs.statSync(isoPath).size).toBeGreaterThan(2_000);

      expect(fs.existsSync(topPath), `Missing topdown asset: ${topPath}`).toBe(true);
      expect(fs.statSync(topPath).size).toBeGreaterThan(2_000);
    }
  });

  it('maps valid Blender perimeter assets across all 12 boards in map_themes.json with 100% pack coverage', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(perimeterDir, 'perimeter_manifest.json'), 'utf-8')
    ) as PerimeterManifest;
    const themes = JSON.parse(
      fs.readFileSync(path.join(publicDir, 'data', 'map_themes.json'), 'utf-8')
    ) as MapThemesJson;

    const usedAssets = new Set<string>();

    const newYearsManifestPath = path.join(
      publicDir,
      'assets/tiles/newyears/newyears_manifest.json'
    );
    const newYearsManifest = JSON.parse(fs.readFileSync(newYearsManifestPath, 'utf-8')) as {
      assets: Record<string, unknown>;
    };

    const northPoleManifestPath = path.join(
      publicDir,
      'assets/tiles/north_pole/north_pole_manifest.json'
    );
    const northPoleManifest = JSON.parse(fs.readFileSync(northPoleManifestPath, 'utf-8')) as {
      assets: Array<{ id: string }>;
    };
    const northPoleIds = new Set(northPoleManifest.assets.map((a) => a.id));

    for (const mapId of ALL_TWELVE_MAP_IDS) {
      const entry = themes.maps[mapId];
      expect(entry, `Missing map theme: ${mapId}`).toBeDefined();
      expect(Array.isArray(entry.blenderPerimeterAssets)).toBe(true);
      const assets = entry.blenderPerimeterAssets ?? [];
      expect(assets.length, `Expected >= 5 Blender perimeter assets on ${mapId}`).toBeGreaterThanOrEqual(5);
      expect(assets).toContain('frame_corner');
      if (mapId === 'medium_new_years_2027') {
        expect(assets).toContain('nye_prop_confetti_trim');
      } else if (mapId === 'large_north_pole') {
        expect(assets).toContain('np_frame_candy_trim');
      } else {
        expect(assets).toContain('frame_edge_flank');
      }

      for (const assetId of assets) {
        const known =
          Boolean(manifest.assets[assetId]) ||
          Boolean(newYearsManifest.assets[assetId]) ||
          northPoleIds.has(assetId);
        expect(known, `Unknown asset "${assetId}" on ${mapId}`).toBe(true);
        usedAssets.add(assetId);
      }
    }

    // Winter Bell Plaza must include all 5 Christmas perimeter assets
    const holidayAssets = themes.maps.medium_holiday_exchange.blenderPerimeterAssets ?? [];
    for (const xmasId of EXPECTED_CHRISTMAS_ASSETS) {
      expect(holidayAssets).toContain(xmasId);
    }

    // Every installed Blender perimeter asset must be used by at least one board
    for (const assetId of ALL_EXPECTED_ASSETS) {
      expect(usedAssets.has(assetId), `Unused perimeter asset: ${assetId}`).toBe(true);
    }
  });
});
