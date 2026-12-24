import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyBoardAtmosphereToElement,
  classifyVixRegime,
  getTileAmbientFx,
  resolveBoardAtmosphere,
  type BoardThemesFile,
} from '../../src/render';

const rootDir = process.cwd();
const tilesDir = path.resolve(rootDir, 'public/assets/tiles/production');
const mapsDir = path.resolve(rootDir, 'public/data/maps');
const themesPath = path.resolve(rootDir, 'public/data/board_themes.json');

const POLISHED_TILES = [
  'river',
  'bridge',
  'exchange_point',
  'hazard_cable_pit',
  'hazard_server_vent',
] as const;

const WATER_UPGRADED_MAPS = [
  'small_silicon_strip',
  'small_data_center_bridges',
  'medium_ipo_trading_floor',
  'medium_antitrust_canyon',
  'medium_cloud_campus',
  'large_fab_foundry',
  'large_wall_street_corridor',
  'large_metaverse_plaza',
] as const;

function hasValidWebpHeader(filePath: string): boolean {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 16) return false;
  return (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  );
}

describe('Board Polish v1.1 — Clear Water Tiles, Atmosphere Helper, and Upgraded River Maps', () => {
  it('installs all 10 refreshed Blender tile WebPs and polish_manifest.json with valid RIFF/WEBP headers', () => {
    const manifestPath = path.resolve(tilesDir, 'polish_manifest.json');
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      pack_id?: string;
    };
    expect(manifest.pack_id).toBe('nasdaqia-board-polish-v1.1');

    for (const tile of POLISHED_TILES) {
      for (const view of ['iso_25d', 'topdown'] as const) {
        const filePath = path.resolve(tilesDir, view, `${tile}.webp`);
        expect(fs.existsSync(filePath), `Missing ${view}/${tile}.webp`).toBe(true);
        expect(hasValidWebpHeader(filePath), `Invalid WebP header for ${view}/${tile}.webp`).toBe(true);
      }
    }
  });

  it('defines all 12 maps (9 canonical + 3 seasonal) and all 4 VIX modifiers matching actual ascii_grid counts', () => {
    const themes = JSON.parse(fs.readFileSync(themesPath, 'utf8')) as BoardThemesFile;
    const mapIndex = JSON.parse(fs.readFileSync(path.resolve(mapsDir, 'index.json'), 'utf8')) as {
      maps: Array<{ map_id: string; file: string }>;
    };

    for (const regime of ['calm', 'normal', 'elevated', 'panic'] as const) {
      expect(themes.vix_modifiers[regime]).toBeDefined();
    }

    expect(Object.keys(themes.boards)).toHaveLength(12);
    for (const entry of mapIndex.maps) {
      const preset = themes.boards[entry.map_id];
      expect(preset, `Missing board_themes entry for ${entry.map_id}`).toBeDefined();

      const mapJson = JSON.parse(
        fs.readFileSync(path.resolve(mapsDir, entry.file.replace(/^maps\//, '')), 'utf8')
      ) as { ascii_grid: string[] };

      let riverCount = 0;
      let bridgeCount = 0;
      let wallCount = 0;
      for (const row of mapJson.ascii_grid) {
        for (const ch of row) {
          if (ch === '~') riverCount += 1;
          else if (ch === 'B') bridgeCount += 1;
          else if (ch === '#') wallCount += 1;
        }
      }

      expect(preset.river_tiles, `${entry.map_id} river_tiles mismatch`).toBe(riverCount);
      expect(preset.bridge_tiles, `${entry.map_id} bridge_tiles mismatch`).toBe(bridgeCount);
      expect(preset.has_water, `${entry.map_id} has_water mismatch`).toBe(riverCount > 0);
      expect(preset.particles.river_shimmer, `${entry.map_id} river_shimmer mismatch`).toBe(
        riverCount > 0
      );

      if ((WATER_UPGRADED_MAPS as readonly string[]).includes(entry.map_id)) {
        expect(riverCount, `${entry.map_id} should have rich clear water`).toBeGreaterThanOrEqual(12);
        expect(bridgeCount, `${entry.map_id} should have wide bridges`).toBeGreaterThanOrEqual(8);
        expect(wallCount, `${entry.map_id} should replace dark wall spaces`).toBe(0);
      }
      if (entry.map_id === 'small_garage_startup') {
        expect(riverCount).toBe(0);
        expect(preset.particles.river_shimmer).toBe(false);
      }
    }
  });

  it('resolves atmosphere tokens across VIX regimes, fxEnabled=false, fallback, and DOM application', () => {
    const themes = JSON.parse(fs.readFileSync(themesPath, 'utf8')) as BoardThemesFile;

    expect(classifyVixRegime(12)).toBe('calm');
    expect(classifyVixRegime(18)).toBe('normal');
    expect(classifyVixRegime(26)).toBe('elevated');
    expect(classifyVixRegime(39)).toBe('panic');

    const calm = resolveBoardAtmosphere({ mapId: 'medium_ipo_trading_floor', vix: 'calm', themes });
    const elevated = resolveBoardAtmosphere({ mapId: 'medium_ipo_trading_floor', vix: 'elevated', themes });
    const panic = resolveBoardAtmosphere({ mapId: 'medium_ipo_trading_floor', vix: 'panic', themes });
    expect(calm.particles.weatherFx).toBe('none');
    expect(elevated.particles.weatherFx).toBe('light_rain_haze');
    expect(panic.particles.weatherFx).toBe('storm_rain_streaks');
    expect(panic.particles.shimmerSpeedMult).toBeGreaterThan(calm.particles.shimmerSpeedMult);
    expect(getTileAmbientFx('river', panic)?.fx).toBe('river_shimmer_ripple');
    expect(getTileAmbientFx('exchange_point', calm)?.fx).toBe('gold_glint_pulse');

    const disabled = resolveBoardAtmosphere({
      mapId: 'large_fab_foundry',
      vix: 'panic',
      themes,
      fxEnabled: false,
    });
    expect(disabled.particles.riverShimmer).toBe(false);
    expect(disabled.particles.ventSteam).toBe(false);
    expect(disabled.particles.objectiveGlint).toBe(false);
    expect(getTileAmbientFx('river', disabled)).toBeNull();
    expect(getTileAmbientFx('hazard_server_vent', disabled)).toBeNull();
    expect(getTileAmbientFx('exchange_point', disabled)).toBeNull();

    const fallback = resolveBoardAtmosphere({ mapId: 'nonexistent_map_id', vix: 18, themes });
    expect(fallback.mapId).toBe('small_garage_startup');
    expect(fallback.particles.riverShimmer).toBe(false);

    // Mock DOM element style + dataset
    const props = new Map<string, string>();
    const fakeEl = {
      style: { setProperty: (k: string, v: string) => props.set(k, v) },
      dataset: {} as Record<string, string>,
    } as unknown as HTMLElement;
    expect(applyBoardAtmosphereToElement(fakeEl, panic)).toBe(true);
    expect(fakeEl.dataset.boardTheme).toBe('medium_ipo_trading_floor');
    expect(fakeEl.dataset.vixRegime).toBe('panic');
    expect(fakeEl.dataset.weatherFx).toBe('storm_rain_streaks');
    expect(props.get('--nq-board-filter')).toContain('brightness(');
  });
});
