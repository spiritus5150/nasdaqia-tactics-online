/**
 * Nasdaqia Tactics Online v1 — Canonical JSON & Map Loader
 *
 * Uses `import.meta.env.BASE_URL` via `assetUrl()` so every JSON, sprite, map,
 * and audio fetch resolves cleanly on both localhost (`/`) and GitHub Pages
 * subpath (`/nasdaqia-tactics-online/`).
 *
 * Includes a lazy Node filesystem fallback for Vitest / CLI tooling when
 * running outside a browser origin.
 */

import type {
  AsciiTileChar,
  AssetManifest,
  CanonicalGameData,
  CoreTileType,
  ExecutiveDef,
  ExecutivesFile,
  ExtensionTileType,
  Faction,
  FlankIndex,
  GameConfig,
  GoddessDef,
  GoddessesFile,
  MapDef,
  MapIndexFile,
  MarketState,
  ParsedMap,
  ParsedTile,
  SignatureDef,
  SignaturesFile,
  SpawnTokenDef,
  SpriteIndex,
  TileDef,
  TileType,
  TilesFile,
  UnitDef,
  UnitsFile,
  VixRegime,
} from './types';

// ---------------------------------------------------------------------------
// Base-URL Aware Asset Resolution
// ---------------------------------------------------------------------------

function readBaseUrl(): string {
  try {
    const env = import.meta.env as { BASE_URL?: string } | undefined;
    const raw = env?.BASE_URL;
    if (typeof raw === 'string' && raw.length > 0) {
      return raw.endsWith('/') ? raw : `${raw}/`;
    }
  } catch {
    // Non-Vite runtime (e.g. raw Node script)
  }
  return '/';
}

/**
 * Resolves a relative asset path (e.g. `data/units.json`, `/data/maps/index.json`,
 * `./sprites/foo.png`) against Vite's `import.meta.env.BASE_URL`.
 * Leaves absolute URLs (`http:`, `https:`, `data:`, `blob:`) untouched.
 */
export function assetUrl(relPath: string): string {
  if (/^(?:https?:|data:|blob:)/i.test(relPath)) {
    return relPath;
  }
  const base = readBaseUrl();
  const normalizedRel = relPath.replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
  return `${base}${normalizedRel}`;
}

// ---------------------------------------------------------------------------
// In-Memory Cache & Node Fallback Helper
// ---------------------------------------------------------------------------

const jsonCache = new Map<string, Promise<unknown>>();

export interface LoadOptions {
  /** Override base directory when loading from disk in Node/Vitest. */
  publicDir?: string;
  /** Optional custom fetch implementation (useful in tests). */
  fetchFn?: typeof fetch;
  /** Bypass in-memory cache and re-read from network/disk. */
  noCache?: boolean;
  /** Fetch cache directive (defaults to `'default'`, `'no-cache'` for live market feed). */
  cacheMode?: RequestCache;
}

interface NodeProcessLike {
  versions?: { node?: string };
  cwd: () => string;
}

function getNodeProcess(): NodeProcessLike | undefined {
  const g = globalThis as { process?: NodeProcessLike };
  return g.process && g.process.versions?.node ? g.process : undefined;
}

function isNodeRuntime(): boolean {
  return Boolean(getNodeProcess()) && typeof window === 'undefined';
}

async function readJsonFromNodeFs<T>(relPath: string, publicDir?: string): Promise<T> {
  const fsModName = 'node:fs/promises';
  const pathModName = 'node:path';
  const fs = (await import(/* @vite-ignore */ fsModName)) as {
    readFile: (path: string, encoding: 'utf8') => Promise<string>;
  };
  const pathMod = (await import(/* @vite-ignore */ pathModName)) as {
    resolve: (...segments: string[]) => string;
  };
  const normalizedRel = relPath.replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
  const proc = getNodeProcess();
  const rootPublic = publicDir ?? pathMod.resolve(proc ? proc.cwd() : '.', 'public');
  const filePath = pathMod.resolve(rootPublic, normalizedRel);
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw) as T;
}

async function fetchJson<T>(relPath: string, options?: LoadOptions): Promise<T> {
  const key = options?.publicDir ? `${options.publicDir}::${relPath}` : relPath;
  if (!options?.noCache && jsonCache.has(key)) {
    return jsonCache.get(key) as Promise<T>;
  }

  const promise = (async (): Promise<T> => {
    const useNodeFsFirst =
      Boolean(options?.publicDir) || (isNodeRuntime() && !options?.fetchFn);

    if (useNodeFsFirst) {
      return readJsonFromNodeFs<T>(relPath, options?.publicDir);
    }

    const fetcher = options?.fetchFn ?? globalThis.fetch;
    const url = assetUrl(relPath);
    try {
      const res = await fetcher(url, {
        cache: options?.cacheMode ?? 'default',
      });
      if (!res.ok) {
        throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      // Fallback to Node fs in test/SSR runtimes where relative fetch fails
      if (isNodeRuntime() && !options?.fetchFn) {
        return readJsonFromNodeFs<T>(relPath, options?.publicDir);
      }
      throw err;
    }
  })();

  if (!options?.noCache) {
    jsonCache.set(key, promise);
    promise.catch(() => {
      jsonCache.delete(key);
    });
  }
  return promise;
}

export function clearDataCache(): void {
  jsonCache.clear();
}

// ---------------------------------------------------------------------------
// Individual Typed JSON Loaders
// ---------------------------------------------------------------------------

export function loadGameConfig(options?: LoadOptions): Promise<GameConfig> {
  return fetchJson<GameConfig>('data/game_config.json', options);
}

export function loadUnits(options?: LoadOptions): Promise<UnitsFile> {
  return fetchJson<UnitsFile>('data/units.json', options);
}

export function loadSignatures(options?: LoadOptions): Promise<SignaturesFile> {
  return fetchJson<SignaturesFile>('data/signatures.json', options);
}

export function loadExecutives(options?: LoadOptions): Promise<ExecutivesFile> {
  return fetchJson<ExecutivesFile>('data/executives.json', options);
}

export function loadGoddesses(options?: LoadOptions): Promise<GoddessesFile> {
  return fetchJson<GoddessesFile>('data/goddesses.json', options);
}

export function loadTiles(options?: LoadOptions): Promise<TilesFile> {
  return fetchJson<TilesFile>('data/tiles.json', options);
}

export function loadMapIndex(options?: LoadOptions): Promise<MapIndexFile> {
  return fetchJson<MapIndexFile>('data/maps/index.json', {
    ...options,
    cacheMode: options?.cacheMode ?? 'no-cache',
  });
}

export function loadAssetManifest(options?: LoadOptions): Promise<AssetManifest> {
  return fetchJson<AssetManifest>('data/asset_manifest.json', options);
}

export function loadSpriteIndex(options?: LoadOptions): Promise<SpriteIndex> {
  return fetchJson<SpriteIndex>('data/sprite_index.json', options);
}

export function loadMapThemes<T = Record<string, unknown>>(options?: LoadOptions): Promise<T> {
  return fetchJson<T>('data/map_themes.json', options);
}

export function loadBoardThemes<T = Record<string, unknown>>(options?: LoadOptions): Promise<T> {
  return fetchJson<T>('data/board_themes.json', options);
}

export function loadRawMarketState(options?: LoadOptions): Promise<MarketState> {
  return fetchJson<MarketState>('data/market_state.json', {
    ...options,
    noCache: true,
    cacheMode: 'no-cache',
  });
}

export async function loadMap(mapIdOrFile: string, options?: LoadOptions): Promise<MapDef> {
  let relPath: string;
  if (mapIdOrFile.endsWith('.json')) {
    const trimmed = mapIdOrFile.trim().replace(/^\/+/, '');
    const cleaned = trimmed.startsWith('data/')
      ? trimmed
      : trimmed.startsWith('maps/')
        ? `data/${trimmed}`
        : `data/maps/${trimmed}`;
    relPath = cleaned.replace(
      /(^|\/)medium_holiday_exchange\.json$/,
      '$1medium_polar_express_depot.json'
    );
  } else {
    const normalized =
      mapIdOrFile.trim() === 'medium_holiday_exchange'
        ? 'medium_polar_express_depot'
        : mapIdOrFile.trim();
    relPath = `data/maps/${normalized}.json`;
  }
  return fetchJson<MapDef>(relPath, options);
}

export async function loadAllMaps(options?: LoadOptions): Promise<Record<string, MapDef>> {
  const index = await loadMapIndex(options);
  const entries = await Promise.all(
    index.maps.map(async (entry) => {
      const mapDef = await loadMap(entry.file, options);
      return [entry.map_id, mapDef] as const;
    })
  );
  return Object.fromEntries(entries);
}

// ---------------------------------------------------------------------------
// Aggregated Canonical Data Loader
// ---------------------------------------------------------------------------

export function buildTileDefLookup(tilesFile: TilesFile): Record<TileType, TileDef> {
  return {
    ...(tilesFile.core_tiles as Record<CoreTileType, TileDef>),
    ...(tilesFile.extension_tiles as Record<ExtensionTileType, TileDef>),
  };
}

export async function loadCanonicalData(options?: LoadOptions): Promise<CanonicalGameData> {
  const [config, units, signatures, executives, goddesses, tiles, mapIndex] =
    await Promise.all([
      loadGameConfig(options),
      loadUnits(options),
      loadSignatures(options),
      loadExecutives(options),
      loadGoddesses(options),
      loadTiles(options),
      loadMapIndex(options),
    ]);

  const unitsById: Record<string, UnitDef> = {};
  for (const u of units.units) unitsById[u.id] = u;

  const signaturesById: Record<string, SignatureDef> = {};
  for (const s of signatures.signatures) signaturesById[s.id] = s;

  const tokensById: Record<string, SpawnTokenDef> = {};
  for (const t of signatures.spawn_tokens) tokensById[t.id] = t;

  const executivesById: Record<string, ExecutiveDef> = {};
  for (const e of executives.executives) executivesById[e.id] = e;

  const goddessesById: Record<string, GoddessDef> = {};
  const goddessesByFaction = {} as Record<Faction, GoddessDef>;
  for (const g of goddesses.goddesses) {
    goddessesById[g.id] = g;
    goddessesByFaction[g.faction] = g;
  }

  const tileDefsByType = buildTileDefLookup(tiles);

  return {
    config,
    units,
    signatures,
    executives,
    goddesses,
    tiles,
    mapIndex,
    unitsById,
    signaturesById,
    tokensById,
    executivesById,
    goddessesById,
    goddessesByFaction,
    tileDefsByType,
  };
}

// ---------------------------------------------------------------------------
// ASCII Map Grid Parser & Flank Helpers
// ---------------------------------------------------------------------------

export interface ParseMapOptions {
  /** Default `true`. When `false`, `high_ground` and static `hazard_*` degrade to `plain`. */
  enableV11Terrain?: boolean;
  /** Default `false`. Ranked keeps `hazard_volatility_rift` dormant unless explicitly enabled. */
  enableVixHazards?: boolean;
  /** Current match VIX regime, used to activate Volatility Rift sockets when toggled on. */
  vixRegime?: VixRegime;
}

export function computeFlankColumns(
  flanks: [number, number, number]
): [[number, number], [number, number], [number, number]] {
  const [leftW, centerW, rightW] = flanks;
  const leftEnd = leftW - 1;
  const centerStart = leftW;
  const centerEnd = leftW + centerW - 1;
  const rightStart = leftW + centerW;
  const rightEnd = rightStart + rightW - 1;
  return [
    [0, leftEnd],
    [centerStart, centerEnd],
    [rightStart, rightEnd],
  ];
}

export function getFlankForCol(
  col: number,
  flankColumns: [[number, number], [number, number], [number, number]]
): FlankIndex {
  if (col <= flankColumns[0][1]) return 0;
  if (col <= flankColumns[1][1]) return 1;
  return 2;
}

export function parseAsciiTileChar(
  ch: string,
  mapDef: MapDef,
  options?: ParseMapOptions
): { ascii: AsciiTileChar; type: TileType; rawType: TileType } {
  const enableV11 = options?.enableV11Terrain ?? true;
  const enableVix = options?.enableVixHazards ?? false;
  const vixRegime = options?.vixRegime ?? 'normal';

  switch (ch) {
    case '.':
      return { ascii: '.', type: 'plain', rawType: 'plain' };
    case '=':
      return { ascii: '=', type: 'road', rawType: 'road' };
    case 'G':
      return { ascii: 'G', type: 'grove', rawType: 'grove' };
    case 'R':
      return { ascii: 'R', type: 'rubble', rawType: 'rubble' };
    case '~':
      return { ascii: '~', type: 'river', rawType: 'river' };
    case 'B':
      return { ascii: 'B', type: 'bridge', rawType: 'bridge' };
    case '$':
      return { ascii: '$', type: 'exchange_point', rawType: 'exchange_point' };
    case '#':
      return { ascii: '#', type: 'wall', rawType: 'wall' };
    case '^':
      return {
        ascii: '^',
        type: enableV11 ? 'high_ground' : 'plain',
        rawType: 'high_ground',
      };
    case '!': {
      const rawHazard = mapDef.hazard_type;
      if (!enableV11) {
        return { ascii: '!', type: 'plain', rawType: rawHazard };
      }
      if (rawHazard === 'hazard_volatility_rift') {
        const riftActive =
          enableVix && (vixRegime === 'elevated' || vixRegime === 'panic');
        return {
          ascii: '!',
          type: riftActive ? 'hazard_volatility_rift' : 'plain',
          rawType: rawHazard,
        };
      }
      return { ascii: '!', type: rawHazard, rawType: rawHazard };
    }
    default:
      throw new Error(
        `Unknown ASCII tile char "${ch}" in map "${mapDef.map_id}"`
      );
  }
}

export function parseMapGrid(mapDef: MapDef, options?: ParseMapOptions): ParsedMap {
  if (mapDef.ascii_grid.length !== mapDef.rows) {
    throw new Error(
      `Map "${mapDef.map_id}" row mismatch: expected ${mapDef.rows}, got ${mapDef.ascii_grid.length}`
    );
  }

  const flankColumns = computeFlankColumns(mapDef.flanks);

  // Build Exchange Point lookup keyed by `${x},${y}`
  const epLookup = new Map<string, string>();
  for (const ep of mapDef.exchange_points) {
    for (const [col, row] of ep.tiles) {
      epLookup.set(`${col},${row}`, ep.id);
    }
  }

  const tiles: ParsedTile[][] = [];
  for (let y = 0; y < mapDef.rows; y++) {
    const rowStr = mapDef.ascii_grid[y];
    if (rowStr.length !== mapDef.cols) {
      throw new Error(
        `Map "${mapDef.map_id}" col mismatch at row ${y}: expected ${mapDef.cols}, got ${rowStr.length}`
      );
    }
    const parsedRow: ParsedTile[] = [];
    for (let x = 0; x < mapDef.cols; x++) {
      const { ascii, type: parsedType, rawType: parsedRawType } = parseAsciiTileChar(rowStr[x], mapDef, options);
      let type = parsedType;
      let rawType = parsedRawType;
      if (ascii === '!' && mapDef.hazard_overrides) {
        const override = mapDef.hazard_overrides[`${x},${y}`];
        if (override) {
          rawType = override;
          if (options?.enableV11Terrain ?? true) {
            type = override;
          }
        }
      }
      const flank = getFlankForCol(x, flankColumns);
      const isFlankBorderWest = x === flankColumns[1][0] || x === flankColumns[2][0];
      const isFlankBorderEast = x === flankColumns[0][1] || x === flankColumns[1][1];
      parsedRow.push({
        x,
        y,
        ascii,
        type,
        rawType,
        flank,
        isFlankBorderWest,
        isFlankBorderEast,
        exchangePointId: epLookup.get(`${x},${y}`) ?? null,
      });
    }
    tiles.push(parsedRow);
  }

  return {
    def: mapDef,
    tiles,
    flankColumns,
  };
}

export async function loadParsedMap(
  mapIdOrFile: string,
  options?: LoadOptions & ParseMapOptions
): Promise<ParsedMap> {
  const mapDef = await loadMap(mapIdOrFile, options);
  return parseMapGrid(mapDef, options);
}
