/**
 * Nasdaqia Tactics Online v1 — Board Renderer Public Contracts & Visual Tokens
 *
 * Defines the exported React prop contract for `<BoardCanvas />`, imperative
 * `BoardCanvasHandle` ref API, `MapThemeEntry` schema matching
 * `public/data/map_themes.json`, and the 11 locked rimless standee base colors
 * mirrored verbatim from `game_config.json` & `docs/AAA_UI_DESIGN_SYSTEM.md`.
 */

import type {
  FactionKey,
  Footprint,
  GameState,
  GridPos,
  MatchTierId,
  ParsedMap,
  PlayerId,
  SpriteIndex,
  UnitClass,
  VisibilityView,
  VixRegime,
} from '../core/types';
import type { ResolvedBoardAtmosphere } from './boardAtmosphere.js';

export type CameraPreset = 'top_down' | 'orbit_2_5d' | 'eye_level';

export type DayNightMode = 'auto' | 'day' | 'night';

export type BoardViewer = PlayerId | 'spectator';

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface CameraPresetConfig {
  id: CameraPreset;
  label: string;
  hotkey: string;
  yaw: number;
  pitch: number;
  zoom: number;
  paddingFactor: number;
}

/** Exact camera presets locked in `maps_terrain_spec.md` §6.2 (default 0° North-up in v1.20.0) */
export const CAMERA_PRESETS: Readonly<Record<CameraPreset, CameraPresetConfig>> = {
  top_down: {
    id: 'top_down',
    label: 'Top-Down',
    hotkey: '1',
    yaw: 0,
    pitch: 0.06,
    zoom: 1.0,
    paddingFactor: 0.92,
  },
  orbit_2_5d: {
    id: 'orbit_2_5d',
    label: '2.5D Orbit',
    hotkey: '2',
    yaw: 0.0,
    pitch: 0.56,
    zoom: 1.0,
    paddingFactor: 0.9,
  },
  eye_level: {
    id: 'eye_level',
    label: 'Eye-Level',
    hotkey: '3',
    yaw: 0.0,
    pitch: 1.02,
    zoom: 1.04,
    paddingFactor: 0.96,
  },
};

/** Matches entries in `public/data/map_themes.json` -> `maps[mapId]` */
export interface MapThemeEntry {
  mapId: string;
  name: string;
  tier: MatchTierId;
  backdropId: string;
  dayBackdrop: string;
  nightBackdrop: string;
  horizonColor: string;
  horizonColorDay?: string;
  horizonColorNight?: string;
  fogColor: string;
  fogColorDay?: string;
  fogColorNight?: string;
  ambientDay: string;
  ambientNight: string;
  musicKey: string;
  dayPlainA: string;
  dayPlainB: string;
  nightPlainA: string;
  nightPlainB: string;
  surfaceTexture: string;
  perimeterProps: string[];
  blenderPerimeterAssets?: string[];
  weatherAccent: string;
  accentColor?: string;
  tileSet?: 'production' | 'christmas' | 'newyears' | 'north_pole';
  highGroundTheme?:
    | 'hg_office'
    | 'hg_datacenter'
    | 'hg_retail'
    | 'cc_hg_brick_hall'
    | 'hg_np_workshop'
    | 'hg_np_ice_tower';
  seasonal?: string;
}

/** Matches `public/data/map_themes.json` root structure */
export interface MapThemesFile {
  schema_version: string;
  titleBackdrop: string;
  textures: {
    plainDark: string;
    plainLight: string;
    road: string;
    marble: string;
    foundry: string;
  };
  maps: Record<string, MapThemeEntry>;
}

/** Ghost unit preview metadata during DEPLOY phase */
export interface PendingDeployUnit {
  unitId?: string;
  defId: string;
  unitClass: UnitClass;
  footprint: Footprint;
  owner: PlayerId;
  name?: string;
  faction?: string;
}

/** Optional tile coordinate + highlight metadata */
export interface ReachableTileRef extends GridPos {
  crossesFlank?: boolean;
  cost?: number;
}

/** Locked 11 solid-fill rimless standee base colors (`game_config.json` / §1.1) */
export const STANDEE_BASE_COLORS: Readonly<Record<UnitClass, string>> = {
  Soldier: '#22c55e',
  'Long Distance': '#facc15',
  Tank: '#3b82f6',
  'Fast Mover': '#14b8a6',
  'Damage Dealer': '#ef4444',
  'Death Fodder': '#94a3b8',
  'Death Fodder Token': '#94a3b8',
  'Special Forces': '#a855f7',
  Siege: '#f97316',
  Goddess: '#f59e0b',
  Executive: '#cbd5e1',
  Signature: '#1e293b',
};

/** Beveled side-skirt tones for flat rimless tabletop discs (zero outline strokes) */
export const STANDEE_BEVEL_COLORS: Readonly<Record<UnitClass, string>> = {
  Soldier: '#15803d',
  'Long Distance': '#a16207',
  Tank: '#1d4ed8',
  'Fast Mover': '#0f766e',
  'Damage Dealer': '#b91c1c',
  'Death Fodder': '#475569',
  'Death Fodder Token': '#475569',
  'Special Forces': '#7e22ce',
  Siege: '#c2410c',
  Goddess: '#92400e',
  Executive: '#475569',
  Signature: '#090d16',
};

/** Locked team & selection cues (strictly non-outline) */
export const RENDER_TEAM_COLORS = {
  p1: '#38bdf8',
  p1Deep: '#0369a1',
  p2: '#fb7185',
  p2Deep: '#be123c',
  selectionBloom: '#fde047',
  hypeGold: '#f59e0b',
  slabDark: '#0f172a',
  slabEdge: '#334155',
} as const;

export interface BoardCanvasProps {
  map: ParsedMap | null;
  mapTheme: MapThemeEntry | null;
  gameState: GameState | null;
  viewerPlayer: BoardViewer;
  cameraPreset: CameraPreset;
  dayNightMode?: DayNightMode;
  vixRegimeOverride?: VixRegime | null;
  enableV11Terrain?: boolean;
  selectedUnitId?: string | null;
  hoveredTile?: GridPos | null;
  reachableTiles?: readonly (GridPos | ReachableTileRef)[];
  attackableTiles?: readonly GridPos[];
  demolishableTiles?: readonly GridPos[];
  deployZones?: readonly GridPos[];
  pendingDeployUnit?: PendingDeployUnit | null;
  previewPath?: readonly GridPos[];
  visibilityView?: VisibilityView | null;
  /** Optional pre-loaded sprite manifest. Auto-fetched via `assetUrl('data/sprite_index.json')` if omitted. */
  spriteIndex?: SpriteIndex | null;
  /** Toggle subtle coordinate badges on board rim/tiles. */
  showCoords?: boolean;
  /** Toggle diegetic West/Center/East flank divider strips (default `true`). */
  showFlankDividers?: boolean;
  /** Disable camera shake / weather drift / looping animations. */
  reducedMotion?: boolean;
  /** Optional low-FX performance detail tier (auto-reads `html.low-fx` if omitted). */
  lowFx?: boolean;
  className?: string;
  onTileClick?: (pos: GridPos) => void;
  onTileHover?: (pos: GridPos | null, screenPos?: ScreenPoint | null) => void;
  onUnitClick?: (unitId: string, pos: GridPos) => void;
  onCameraPresetChange?: (preset: CameraPreset) => void;
  onReady?: () => void;
  onWebGLError?: (error: Error | string) => void;
}

export interface PrewarmStats {
  trackedKeys: number;
  loadedKeys: number;
  pendingKeys: number;
  fallbackRenders: number;
}

export interface BoardCanvasHandle {
  resetCamera(): void;
  focusTile(x: number, y: number): void;
  triggerAttackAnim(from: GridPos, to: GridPos, isCrit?: boolean, isMissile?: boolean): void;
  triggerHitPopup(x: number, y: number, text: string, color?: string): void;
  triggerMoveAnim(unitId: string, path: readonly GridPos[]): void;
  /** Projects a grid tile top-center into container-local CSS px (for Forecast / tutorial coach anchoring). */
  projectTileToScreen(x: number, y: number): ScreenPoint | null;
  /** Returns live GPU standee texture prewarm counters for QA / diagnostics. */
  getPrewarmStats(): PrewarmStats;
}

export interface BoardSceneCallbacks {
  onTileClick?: (pos: GridPos) => void;
  onTileHover?: (pos: GridPos | null, screenPos?: ScreenPoint | null) => void;
  onUnitClick?: (unitId: string, pos: GridPos) => void;
  onCameraPresetChange?: (preset: CameraPreset) => void;
  onReady?: () => void;
  onWebGLError?: (error: Error | string) => void;
}

export interface BoardSceneState {
  map: ParsedMap | null;
  mapTheme: MapThemeEntry | null;
  gameState: GameState | null;
  viewerPlayer: BoardViewer;
  cameraPreset: CameraPreset;
  dayNightMode: DayNightMode;
  vixRegimeOverride: VixRegime | null;
  enableV11Terrain: boolean;
  selectedUnitId: string | null;
  hoveredTile: GridPos | null;
  reachableTiles: readonly (GridPos | ReachableTileRef)[];
  attackableTiles: readonly GridPos[];
  demolishableTiles?: readonly GridPos[];
  deployZones: readonly GridPos[];
  pendingDeployUnit: PendingDeployUnit | null;
  previewPath: readonly GridPos[];
  visibilityView: VisibilityView | null;
  spriteIndex: SpriteIndex | null;
  showCoords: boolean;
  showFlankDividers: boolean;
  reducedMotion: boolean;
  lowFx: boolean;
  boardAtmosphere?: ResolvedBoardAtmosphere | null;
  activeFaction?: FactionKey | null;
  activeOwner?: PlayerId | null;
}
