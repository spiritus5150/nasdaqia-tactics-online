import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

interface ExchangePointDef {
  id: string;
  name: string;
  flank: number;
  tiles: [number, number][];
}

interface MapIndexEntry {
  map_id: string;
  name: string;
  tier: 'small' | 'medium_ranked' | 'large';
  cols: number;
  rows: number;
  total_tiles: number;
  flanks: [number, number, number];
  hazard_type: string;
  exchange_point_count: number;
  symmetry: string;
  sig_2x2_verified: boolean;
  file: string;
}

interface MapIndexJson {
  schema_version: string;
  count: number;
  tiers: Record<'small' | 'medium_ranked' | 'large', string[]>;
  maps: MapIndexEntry[];
}

interface MapJson {
  schema_version: string;
  map_id: string;
  name: string;
  tier: 'small' | 'medium_ranked' | 'large';
  cols: number;
  rows: number;
  total_tiles?: number;
  flanks: [number, number, number];
  deploy_rows: {
    p2_north: number[];
    p1_south: number[];
  };
  hazard_type: string;
  v11_extensions_enabled_default: boolean;
  symmetry: string;
  sig_2x2_verified: boolean;
  exchange_points: ExchangePointDef[];
  art_theme: {
    backdrop_id: string;
    day_palette: Record<string, string>;
    night_palette: Record<string, string>;
    perimeter_props: string[];
  };
  ascii_grid: string[];
}

interface TilesJson {
  core_tile_count: number;
  extension_tile_count: number;
  core_tiles: Record<string, {
    ascii: string;
    mov_cost_1x1: number | null;
    start_on_road_bonus_mov?: number;
    min_width_tiles?: number;
    passable_2x2: boolean;
    cover_def_bonus: number;
    ranged_hit_mod_pct: number;
    melee_hit_mod_pct: number;
  }>;
  extension_tiles: Record<string, unknown>;
}

interface GameConfigJson {
  match_tiers: Record<'small' | 'medium_ranked' | 'large', {
    board_cols: number;
    board_rows: number;
    total_tiles: number;
    flank_columns: {
      left: [number, number];
      center: [number, number];
      right: [number, number];
      widths: [number, number, number];
    };
    deployment_rows_per_side: number;
    max_executives: number;
    max_signatures: number;
  }>;
  terrain: Record<string, {
    mov_cost: number | null;
    start_on_road_bonus_mov?: number;
    def_bonus: number;
    ranged_hit_penalty_pct: number;
    passable: boolean;
  }>;
}

const DATA_DIR = resolve(process.cwd(), 'public/data');
const MAPS_DIR = resolve(DATA_DIR, 'maps');
const VALID_ASCII = new Set(['.', '=', 'G', 'R', '~', 'B', '$', '#', '^', '!']);
const IMPASSABLE = new Set(['~', '#']);

const mapIndex = JSON.parse(readFileSync(resolve(MAPS_DIR, 'index.json'), 'utf8')) as MapIndexJson;
const tilesDef = JSON.parse(readFileSync(resolve(DATA_DIR, 'tiles.json'), 'utf8')) as TilesJson;
const gameConfig = JSON.parse(readFileSync(resolve(DATA_DIR, 'game_config.json'), 'utf8')) as GameConfigJson;

const allMaps: { entry: MapIndexEntry; map: MapJson }[] = mapIndex.maps.map((entry) => {
  const filename = entry.file.replace(/^maps\//, '');
  const map = JSON.parse(readFileSync(resolve(MAPS_DIR, filename), 'utf8')) as MapJson;
  return { entry, map };
});

function isPassable2x2(
  grid: string[],
  col: number,
  row: number,
  minCol: number,
  maxColInclusive: number,
  rows: number,
): boolean {
  if (col < minCol || col + 1 > maxColInclusive || row < 0 || row + 1 >= rows) {
    return false;
  }
  return (
    !IMPASSABLE.has(grid[row][col]) &&
    !IMPASSABLE.has(grid[row][col + 1]) &&
    !IMPASSABLE.has(grid[row + 1][col]) &&
    !IMPASSABLE.has(grid[row + 1][col + 1])
  );
}

function can2x2ReachSouthFromNorth(
  grid: string[],
  minCol: number,
  maxColInclusive: number,
  rows: number,
): boolean {
  const queue: [number, number][] = [];
  const visited = new Set<string>();

  for (let c = minCol; c <= maxColInclusive - 1; c++) {
    if (isPassable2x2(grid, c, 0, minCol, maxColInclusive, rows)) {
      queue.push([c, 0]);
      visited.add(`${c},0`);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const [c, r] = queue[head++];
    if (r === rows - 2) {
      return true;
    }
    const dirs: [number, number][] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const [dc, dr] of dirs) {
      const nc = c + dc;
      const nr = r + dr;
      const key = `${nc},${nr}`;
      if (!visited.has(key) && isPassable2x2(grid, nc, nr, minCol, maxColInclusive, rows)) {
        visited.add(key);
        queue.push([nc, nr]);
      }
    }
  }

  return false;
}

describe('Canonical maps & terrain metadata validation', () => {
  it('indexes 13 maps (9 permanent — 3 per tier — plus 3 December holiday maps and 1 New Years medium map)', () => {
    expect(mapIndex.count).toBe(13);
    expect(mapIndex.maps).toHaveLength(13);
    expect(mapIndex.tiers.small).toHaveLength(4);
    expect(mapIndex.tiers.medium_ranked).toHaveLength(5);
    expect(mapIndex.tiers.large).toHaveLength(4);

    const uniqueIds = new Set(mapIndex.maps.map((m) => m.map_id));
    expect(uniqueIds.size).toBe(13);
  });

  it('locks canonical terrain and tier cap metadata in tiles.json and game_config.json', () => {
    expect(tilesDef.core_tile_count).toBe(7);
    expect(tilesDef.extension_tile_count).toBe(8);

    expect(tilesDef.core_tiles.grove.cover_def_bonus).toBe(1);
    expect(tilesDef.core_tiles.grove.ranged_hit_mod_pct).toBe(-10);
    expect(tilesDef.core_tiles.rubble.cover_def_bonus).toBe(2);
    expect(tilesDef.core_tiles.rubble.ranged_hit_mod_pct).toBe(-15);
    expect(tilesDef.core_tiles.road.mov_cost_1x1).toBe(1);
    expect(tilesDef.core_tiles.road.start_on_road_bonus_mov).toBe(1);
    expect(tilesDef.core_tiles.exchange_point.cover_def_bonus).toBe(0);
    expect(tilesDef.core_tiles.bridge.min_width_tiles).toBeGreaterThanOrEqual(2);

    expect(gameConfig.terrain.grove.def_bonus).toBe(1);
    expect(gameConfig.terrain.grove.ranged_hit_penalty_pct).toBe(-10);
    expect(gameConfig.terrain.rubble.def_bonus).toBe(2);
    expect(gameConfig.terrain.rubble.ranged_hit_penalty_pct).toBe(-15);
    expect(gameConfig.terrain.road.mov_cost).toBe(1);
    expect(gameConfig.terrain.road.start_on_road_bonus_mov).toBe(1);
    expect(gameConfig.terrain.exchange_point.def_bonus).toBe(0);
    expect(gameConfig.match_tiers.small.max_signatures).toBe(0);
    expect(gameConfig.match_tiers.small.max_executives).toBe(0);
  });

  describe.each(allMaps)('Map: $entry.map_id', ({ entry, map }) => {
    const tierCfg = gameConfig.match_tiers[map.tier];

    it('matches exact tier dimensions, flanks, hazard type, and ASCII legend', () => {
      expect(map.map_id).toBe(entry.map_id);
      expect(map.tier).toBe(entry.tier);
      expect(map.cols).toBe(tierCfg.board_cols);
      expect(map.rows).toBe(tierCfg.board_rows);
      expect(map.cols * map.rows).toBe(tierCfg.total_tiles);
      expect(entry.total_tiles).toBe(tierCfg.total_tiles);
      expect(map.flanks).toEqual(tierCfg.flank_columns.widths);
      expect(entry.flanks).toEqual(tierCfg.flank_columns.widths);
      expect(map.flanks[0] + map.flanks[1] + map.flanks[2]).toBe(map.cols);
      expect(map.hazard_type in tilesDef.extension_tiles).toBe(true);
      expect(map.sig_2x2_verified).toBe(true);

      expect(map.ascii_grid).toHaveLength(map.rows);
      for (let r = 0; r < map.rows; r++) {
        expect(map.ascii_grid[r]).toHaveLength(map.cols);
        for (let c = 0; c < map.cols; c++) {
          expect(VALID_ASCII.has(map.ascii_grid[r][c])).toBe(true);
        }
      }
    });

    it('is strictly 180-degree rotationally symmetrical', () => {
      expect(map.symmetry).toBe('180_rotational');
      for (let r = 0; r < map.rows; r++) {
        for (let c = 0; c < map.cols; c++) {
          const mirrorR = map.rows - 1 - r;
          const mirrorC = map.cols - 1 - c;
          expect(map.ascii_grid[r][c]).toBe(map.ascii_grid[mirrorR][mirrorC]);
        }
      }
    });

    it('has exactly 5 Exchange Points including the centered 2x2 Exchange Point matching all $ tiles', () => {
      expect(entry.exchange_point_count).toBe(5);
      expect(map.exchange_points).toHaveLength(5);

      const centerXp = map.exchange_points.find((xp) => xp.id === 'XP_CENTER');
      expect(centerXp).toBeDefined();
      expect(centerXp!.flank).toBe(1);
      expect(centerXp!.tiles).toHaveLength(4);

      const cx = map.cols / 2 - 1;
      const cy = map.rows / 2 - 1;
      const expectedCenterCoords = [
        `${cx},${cy}`,
        `${cx + 1},${cy}`,
        `${cx},${cy + 1}`,
        `${cx + 1},${cy + 1}`,
      ].sort();
      const actualCenterCoords = centerXp!.tiles.map(([c, r]) => `${c},${r}`).sort();
      expect(actualCenterCoords).toEqual(expectedCenterCoords);

      const westEnd = map.flanks[0] - 1;
      const eastStart = map.flanks[0] + map.flanks[1];
      const outerXps = map.exchange_points.filter((xp) => xp.id !== 'XP_CENTER');
      expect(outerXps).toHaveLength(4);
      const getFlankIdx = (col: number): number => (col <= westEnd ? 0 : col < eastStart ? 1 : 2);
      const f0Count = outerXps.filter((xp) => xp.flank === 0).length;
      const f2Count = outerXps.filter((xp) => xp.flank === 2).length;
      expect(f0Count).toBe(f2Count);

      const xpTileSet = new Set<string>();
      for (const xp of map.exchange_points) {
        if (xp.id !== 'XP_CENTER') {
          expect(xp.tiles).toHaveLength(1);
          const [c] = xp.tiles[0];
          expect(getFlankIdx(c)).toBe(xp.flank);
        }
        for (const [c, r] of xp.tiles) {
          const key = `${c},${r}`;
          expect(xpTileSet.has(key)).toBe(false);
          xpTileSet.add(key);
          expect(map.ascii_grid[r][c]).toBe('$');
        }
      }

      const gridDollarSet = new Set<string>();
      for (let r = 0; r < map.rows; r++) {
        for (let c = 0; c < map.cols; c++) {
          if (map.ascii_grid[r][c] === '$') {
            gridDollarSet.add(`${c},${r}`);
          }
        }
      }
      expect(gridDollarSet).toEqual(xpTileSet);
    });

    it('has zero impassable tiles in P1 and P2 deployment zones', () => {
      expect(map.deploy_rows.p2_north).toEqual([0, 1, 2]);
      expect(map.deploy_rows.p1_south).toEqual([map.rows - 3, map.rows - 2, map.rows - 1]);

      for (const r of [...map.deploy_rows.p2_north, ...map.deploy_rows.p1_south]) {
        for (let c = 0; c < map.cols; c++) {
          expect(IMPASSABLE.has(map.ascii_grid[r][c])).toBe(false);
        }
      }
    });

    it('passes BFS 2x2 Signature north-south clearance inside every single flank and lateral flank crossing', () => {
      const f0End = map.flanks[0] - 1;
      const f1Start = map.flanks[0];
      const f1End = map.flanks[0] + map.flanks[1] - 1;
      const f2Start = map.flanks[0] + map.flanks[1];
      const f2End = map.cols - 1;

      expect(can2x2ReachSouthFromNorth(map.ascii_grid, 0, f0End, map.rows)).toBe(true);
      expect(can2x2ReachSouthFromNorth(map.ascii_grid, f1Start, f1End, map.rows)).toBe(true);
      expect(can2x2ReachSouthFromNorth(map.ascii_grid, f2Start, f2End, map.rows)).toBe(true);

      // Verify at least 2 distinct 2x2-passable row bands crossing W<->C and C<->E borders
      let wcCrossings = 0;
      let ceCrossings = 0;
      for (let r = 0; r <= map.rows - 2; r++) {
        if (isPassable2x2(map.ascii_grid, f0End, r, 0, map.cols - 1, map.rows)) {
          wcCrossings++;
        }
        if (isPassable2x2(map.ascii_grid, f1End, r, 0, map.cols - 1, map.rows)) {
          ceCrossings++;
        }
      }
      expect(wcCrossings).toBeGreaterThanOrEqual(2);
      expect(ceCrossings).toBeGreaterThanOrEqual(2);
    });

    it('guarantees every bridge span is at least 2 tiles wide (supporting 2x2 Signatures)', () => {
      for (let r = 0; r < map.rows; r++) {
        let c = 0;
        while (c < map.cols) {
          if (map.ascii_grid[r][c] === 'B') {
            let end = c;
            // Contiguous bridge deck may include Center $ Exchange Point island tiles
            while (
              end + 1 < map.cols &&
              (map.ascii_grid[r][end + 1] === 'B' || map.ascii_grid[r][end + 1] === '$')
            ) {
              end++;
            }
            const width = end - c + 1;
            expect(width).toBeGreaterThanOrEqual(2);
            c = end + 1;
          } else {
            c++;
          }
        }
      }
    });
  });
});
