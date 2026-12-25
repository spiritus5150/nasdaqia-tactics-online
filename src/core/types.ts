/**
 * Nasdaqia Tactics Online v1 — Canonical Data, State, Action & Asset Type Definitions
 *
 * Every data interface matches the exact JSON schemas staged under `public/data/`
 * and `public/data/maps/`. Do not drift from JSON field names.
 */

// ---------------------------------------------------------------------------
// Core Primitives & Literal Unions
// ---------------------------------------------------------------------------

export type Faction = 'Appla' | 'Micro' | 'Alpha' | 'Metty' | 'Nivi';
export type FactionKey = 'appla' | 'micro' | 'alpha' | 'metty' | 'nivi';
export type TickerSymbol = 'AAPL' | 'MSFT' | 'GOOGL' | 'META' | 'NVDA';

export const FACTION_LIST: readonly Faction[] = [
  'Appla',
  'Micro',
  'Alpha',
  'Metty',
  'Nivi',
] as const;

export const FACTION_TO_KEY: Readonly<Record<Faction, FactionKey>> = {
  Appla: 'appla',
  Micro: 'micro',
  Alpha: 'alpha',
  Metty: 'metty',
  Nivi: 'nivi',
};

export const KEY_TO_FACTION: Readonly<Record<FactionKey, Faction>> = {
  appla: 'Appla',
  micro: 'Micro',
  alpha: 'Alpha',
  metty: 'Metty',
  nivi: 'Nivi',
};

export const FACTION_TO_TICKER: Readonly<Record<Faction, TickerSymbol>> = {
  Appla: 'AAPL',
  Micro: 'MSFT',
  Alpha: 'GOOGL',
  Metty: 'META',
  Nivi: 'NVDA',
};

export type BaseUnitClass =
  | 'Soldier'
  | 'Tank'
  | 'Long Distance'
  | 'Fast Mover'
  | 'Damage Dealer'
  | 'Death Fodder'
  | 'Special Forces'
  | 'Siege';

export type UnitClass =
  | BaseUnitClass
  | 'Executive'
  | 'Signature'
  | 'Goddess'
  | 'Death Fodder Token';

export type UnitTier = 'Basic' | 'Advanced' | 'Elite';
export type UnitRoleCategory = 'base' | 'executive' | 'signature' | 'goddess' | 'token';
export type Footprint = '1x1' | '2x2';

export type PlayerId = 'p1' | 'p2';
export type FlankIndex = 0 | 1 | 2;
export type FlankName = 'left' | 'center' | 'right';
export type MatchTierId = 'small' | 'medium_ranked' | 'large';

export type CoreTileType =
  | 'plain'
  | 'road'
  | 'grove'
  | 'rubble'
  | 'river'
  | 'bridge'
  | 'exchange_point';

export type HazardTileType =
  | 'hazard_cable_pit'
  | 'hazard_server_vent'
  | 'hazard_litigation'
  | 'hazard_construction'
  | 'hazard_volatility_rift';

export type ExtensionTileType = 'wall' | 'high_ground' | 'flank_border' | HazardTileType;

export type TileType = CoreTileType | ExtensionTileType;

export type AsciiTileChar = '.' | '=' | 'G' | 'R' | '~' | 'B' | '$' | '#' | '^' | '|' | '!';

export type MapSymmetry = '180_rotational';

export type MarketBuffTier =
  | 'bull_surge'
  | 'green_day'
  | 'neutral_day'
  | 'red_day'
  | 'bear_crash';

export type VixRegime = 'calm' | 'normal' | 'elevated' | 'panic';

export type MarketSession = 'open' | 'closed' | 'weekend_closed' | 'holiday_closed';

export type MatchPhase =
  | 'LOBBY'
  | 'GODDESS_PICK'
  | 'ARMY_DRAFT'
  | 'DEPLOY'
  | 'PLAYING'
  | 'FINISHED';

export type WinReason =
  | 'HOSTILE_TAKEOVER_GODDESS'
  | 'HOSTILE_TAKEOVER_WIPE'
  | 'MARKET_MONOPOLY'
  | 'CLOSING_BELL_FUNDING'
  | 'CLOSING_BELL_GODDESS_HP_PCT'
  | 'CLOSING_BELL_DAMAGE'
  | 'CLOSING_BELL_P2_DEFAULT'
  | 'FORFEIT';

export interface GridPos {
  x: number;
  y: number;
}

// ---------------------------------------------------------------------------
// Canonical JSON Schema Types (`public/data/*.json`)
// ---------------------------------------------------------------------------

export interface UnitPassiveText {
  name: string | null;
  description: string;
}

export interface NamedPassiveText {
  name: string;
  description: string;
}

export interface UnitActiveSkillDef {
  name: string;
  description: string;
  hype_cost: number;
  timing: string;
  disabled_during_closing_bell?: boolean;
}

/** Matches entries in `public/data/units.json` */
export interface UnitDef {
  id: string;
  name: string;
  faction: Faction;
  class: BaseUnitClass;
  tier: UnitTier;
  footprint: '1x1';
  models: number;
  cost: number;
  hp: number;
  atk: number;
  def: number;
  mov: number;
  range: string;
  range_min: number;
  range_max: number;
  /** Stored as a decimal fraction in units.json (e.g. `0.1` = +10% Hit). */
  hit_bonus_pct: number;
  traits: string[];
  passive: UnitPassiveText | null;
  active: UnitActiveSkillDef | null;
  keywords: string[];
  art_folder: string;
}

export interface UnitsFile {
  schema_version: string;
  game_version: string;
  source_sheet_id: string;
  source_tab: string;
  count: number;
  units: UnitDef[];
}

/** Matches entries in `public/data/signatures.json` -> `signatures[]` */
export interface SignatureDef {
  id: string;
  name: string;
  faction: Faction;
  class: 'Signature';
  role_type: string;
  footprint: '2x2';
  footprint_tiles: 4;
  models: 1;
  cost: number;
  hp: number;
  atk: number;
  def: number;
  mov: number;
  range: string;
  range_min: number;
  range_max: number;
  traits: string[];
  passive: NamedPassiveText;
  active: UnitActiveSkillDef;
  keywords: string[];
  mechanics: Record<string, number | string | boolean | null>;
}

/** Matches entries in `public/data/signatures.json` -> `spawn_tokens[]` */
export interface SpawnTokenDef {
  id: string;
  name: string;
  faction: Faction;
  class: 'Death Fodder Token';
  role_type: string;
  footprint: '1x1';
  footprint_tiles: 1;
  models: 1;
  cost: number;
  hp: number;
  atk: number;
  def: number;
  mov: number;
  range: string;
  range_min: number;
  range_max: number;
  traits: string[];
  passive: NamedPassiveText;
  active: UnitActiveSkillDef | null;
  keywords: string[];
  mechanics: Record<string, number | string | boolean | null>;
}

export interface MassiveUnitEngineRules {
  draft_and_cap: string;
  occupancy_and_movement: string;
  targeting_and_control: string;
}

export interface SignaturesFile {
  schema_version: string;
  game_version: string;
  source_sheet_id: string;
  source_tab: string;
  count: number;
  token_count: number;
  massive_unit_engine_rules: MassiveUnitEngineRules;
  signatures: SignatureDef[];
  spawn_tokens: SpawnTokenDef[];
}

export type MechanicsValue =
  | number
  | string
  | boolean
  | null
  | number[]
  | Record<string, number | string | boolean | null>;

/** Matches entries in `public/data/executives.json` -> `executives[]` */
export interface ExecutiveDef {
  id: string;
  name: string;
  faction: Faction;
  class: 'Executive';
  parody_role: string;
  footprint: '1x1';
  models: 1;
  cost: number;
  hp: number;
  atk: number;
  def: number;
  mov: number;
  range: string;
  range_min: number;
  range_max: number;
  traits: string[];
  passive: NamedPassiveText;
  active_hype_cost: number;
  active: UnitActiveSkillDef;
  keywords: string[];
  mechanics?: Record<string, MechanicsValue>;
}

export interface ExecutiveDraftRules {
  small_tier_max: number;
  medium_tier_max: number;
  large_tier_max: number;
  unstealable: boolean;
}

export interface ExecutivesFile {
  schema_version: string;
  game_version: string;
  source_sheet_id: string;
  source_tab: string;
  count: number;
  draft_rules: ExecutiveDraftRules;
  executives: ExecutiveDef[];
}

export interface GoddessStats {
  hp: number;
  atk: number;
  def: number;
  mov: number;
  leadership: number;
  bravery: number;
}

export interface GoddessSkillDef {
  id: string;
  name: string;
  tier: 'basic' | 'mid' | 'ultimate';
  hype_cost: number;
  hyperscale_hype_cost: number;
  cooldown_turns?: number;
  disabled_during_closing_bell: boolean;
  description: string;
}

export interface GoddessPassiveDef {
  name: string;
  type: string;
  description: string;
  [key: string]: string | number | boolean | null | undefined;
}

/** Matches entries in `public/data/goddesses.json` -> `goddesses[]` */
export interface GoddessDef {
  id: string;
  name: string;
  faction: Faction;
  ticker: TickerSymbol;
  archetype: string;
  footprint: '1x1';
  models: 1;
  cost: 0;
  human_stats: GoddessStats;
  point_allocation_100: GoddessStats;
  hyperscale_stats: GoddessStats;
  bravery_flank_atk_bonus_pct: number;
  range: string;
  range_min: number;
  range_max: number;
  passive: GoddessPassiveDef;
  active_skills: GoddessSkillDef[];
}

export interface HyperscaleFormRules {
  activation_hype_cost: number;
  action_cp_cost: number;
  max_hype_cap: number;
  stat_boosts: {
    atk: number;
    def: number;
    mov: number;
  };
  goddess_skill_hype_discount: number;
  goddess_skill_min_hype_cost: number;
  upkeep_hype_per_turn: number;
  duration: string;
  activation_turn_grace: boolean;
  can_retransform: boolean;
}

export interface StatFormulaRate {
  base: number;
  rate: number;
}

export interface GoddessesFile {
  schema_version: string;
  game_version: string;
  source_docs: string[];
  count: number;
  stat_formula_100_points: {
    total_points_per_goddess: number;
    rounding: string;
    hp: StatFormulaRate;
    atk: StatFormulaRate;
    def: StatFormulaRate;
    mov: StatFormulaRate;
    leadership: StatFormulaRate;
    bravery: StatFormulaRate;
  };
  hyperscale_form_rules: HyperscaleFormRules;
  goddesses: GoddessDef[];
}

/** Matches `public/data/game_config.json` */
export interface MatchTierConfig {
  funding_cap_usd: number;
  scale_multiplier: number;
  is_ranked_standard?: boolean;
  max_squads: number;
  max_total_units_incl_goddess: number;
  max_executives: number;
  max_signatures: number;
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
  neutral_midfield_rows: number;
  round_cap: number;
  closing_bell_start_round: number;
  maps: string[];
}

export interface GameConfigTerrainEntry {
  mov_cost: number | null;
  start_on_road_bonus_mov?: number;
  def_bonus: number;
  ranged_hit_penalty_pct: number;
  conceals_in_fow?: boolean;
  passable: boolean;
  clear_sightline?: boolean;
  sticky_capture?: boolean;
  capture_hype_bonus?: number;
  capture_hype_once_per_player_per_round?: boolean;
  respects_hype_cap?: boolean;
  respects_hype_freeze?: boolean;
}

export interface SquadModelThreshold {
  min_hp_pct: number;
  models: number;
  atk_mult: number;
}

export interface MarketShiftRule {
  condition: string;
  min_pct?: number;
  max_pct?: number;
  atk: number;
  def: number;
  starting_hype: number;
}

export interface GameConfig {
  schema_version: string;
  game_version: string;
  match_tiers: Record<MatchTierId, MatchTierConfig>;
  army_draft_limits: {
    max_copies_per_unit: number;
    max_death_fodder_squads: number;
  };
  economy_and_turn_rules: {
    starting_hype: number;
    passive_hype_per_turn: number;
    max_hype: number;
    player1_turn1_cp_penalty_per_active_flank: number;
    min_cp_per_active_flank: number;
    cp_per_unit_activation: number;
    max_activations_per_unit_per_turn: number;
    counterattacks_enabled: boolean;
    flank_crossing_mov_toll: number;
    diagonal_movement_allowed: boolean;
  };
  closing_bell: {
    final_rounds_count: number;
    all_units_atk_bonus: number;
    all_units_crit_bonus_pct: number;
    healing_disabled: boolean;
    tiebreakers_in_order: string[];
  };
  win_conditions: {
    hostile_takeover: string;
    market_monopoly: {
      exchange_points_required: number;
      consecutive_turns_required: number;
      center_exchange_point_footprint: string;
    };
  };
  terrain: Record<CoreTileType, GameConfigTerrainEntry>;
  combat_formulas: {
    squad_model_multipliers: {
      '3_models': SquadModelThreshold[];
      '2_models': SquadModelThreshold[];
      '1_model': SquadModelThreshold[];
    };
    charge_atk_bonus_pct: number;
    charge_min_tiles_moved: number;
    anti_large_atk_bonus_pct: number;
    bravery_atk_bonus_per_point_pct: number;
    armor_piercing_def_ignore_pct: number;
    shield_missile_siege_mitigation_pct: number;
    min_final_damage: number;
    hit_rates: {
      melee_base_pct: number;
      ranged_sf_base_pct: number;
      ranged_sf_falloff_per_tile_beyond_2_pct: number;
      ray_trace_sniper_falloff_per_tile_beyond_2_pct: number;
      siege_base_pct: number;
      siege_falloff_per_tile_beyond_4_pct: number;
      clamp_min_pct: number;
      clamp_max_pct: number;
    };
    crit_rates: {
      base_pct: number;
      precise_sf_pct: number;
      closing_bell_bonus_pct: number;
      damage_multiplier: number;
    };
  };
  live_market_meta: {
    tickers: Record<Faction, TickerSymbol>;
    open_market_window_et: string;
    after_hours_mode: string;
    vix_macro_modifier_cap: number;
    shifts: MarketShiftRule[];
  };
  visual_palette_and_ui: {
    standee_base_style: string;
    standee_base_colors_hex: Record<UnitClass, string>;
    team_cues: Record<
      'player_1' | 'player_2',
      { symbol: string; color_hex: string; hp_bar_hex: string }
    >;
    active_selection_glow_hex: string;
    dpr_cap: number;
    responsive_breakpoints: Record<string, unknown>;
    camera_presets_ux_v2: Record<string, unknown>;
  };
}

/** Matches entries in `public/data/tiles.json` */
export interface TileDef {
  ascii: AsciiTileChar;
  in_world_name: string;
  tier: 'v1.0_core' | 'v1.1_extension';
  mov_cost_1x1: number | null;
  mov_cost_stepping_down?: number;
  mov_cost_note?: string;
  start_on_road_bonus_mov?: number;
  min_width_tiles?: number;
  is_edge_overlay?: boolean;
  dynamic_spawn_condition?: string;
  passable_2x2: boolean;
  passable_2x2_note?: string;
  cover_def_bonus: number | null;
  cover_note?: string;
  ranged_hit_mod_pct: number | null;
  melee_hit_mod_pct?: number;
  hit_mod_note?: string;
  hit_mod_ignored_by?: string[];
  crit_bonus_pct?: number;
  hp_or_hype_effect: string | null;
  line_of_sight: string;
  fog_interaction: string;
  surface_palette: string;
}

export interface TilesFile {
  schema_version: string;
  source_doc_id: string;
  desaturation_guardrails: {
    floor_max_saturation_pct: number;
    prop_max_saturation_pct: number;
    note: string;
  };
  core_tile_count: number;
  extension_tile_count: number;
  core_tiles: Record<CoreTileType, TileDef>;
  extension_tiles: Record<ExtensionTileType, TileDef>;
}

/** Matches `public/data/asset_manifest.json` */
export interface AssetFileRef {
  file_id: string;
  filename: string;
  view_url: string;
}

export interface AssetEntityEntry {
  id: string;
  name: string;
  faction: Faction;
  category: 'base_unit' | 'signature_unit' | 'spawn_token' | 'executive' | 'goddess';
  idle_cutout: AssetFileRef | null;
  idle_cutout_legacy_hdd_sheet?: AssetFileRef | null;
  attack_sprite: AssetFileRef | null;
  hyperscale_attack_sprite?: AssetFileRef | null;
  reaction_sprite: AssetFileRef | null;
  hyperscale_cutin: AssetFileRef | null;
}

export interface AssetManifest {
  schema_version: string;
  game_version: string;
  coverage_summary: Record<string, unknown>;
  missing_sprites: unknown[];
  unmatched_drive_files: unknown[];
  duplicate_drive_files: Array<{
    entity_name: string;
    canonical_file_id: string;
    canonical_filename: string;
    duplicate_file_id: string;
    duplicate_filename: string;
    note: string;
  }>;
  filename_casing_discrepancies: Array<{
    entity_id: string;
    canonical_name: string;
    sprite_type: string;
    filename_parsed_name: string;
    file_id: string;
    filename: string;
  }>;
  superseded_files: Array<{
    file_id: string;
    filename: string;
    view_url: string;
    reason: string;
  }>;
  entities: Record<string, AssetEntityEntry>;
}

/** Matches `public/data/market_state.json` & `market_state.schema.json` */
export interface MarketTickerSnapshot {
  symbol: TickerSymbol;
  close: number;
  prev_close: number;
  daily_change_pct: number;
  trend_5d_pct: number;
  buff_tier: MarketBuffTier;
}

export interface MarketVixSnapshot {
  close: number;
  prev_close: number;
  change_pct: number;
  regime: VixRegime;
}

export interface MarketFallbackDefaults {
  vix_close: 18.0;
  vix_regime: 'normal';
  daily_change_pct: 0.0;
  trend_5d_pct: 0.0;
  buff_tier: 'neutral_day';
}

export interface MarketState {
  schema_version: string;
  updated_at_iso: string;
  market_date: string;
  source: string;
  is_market_holiday: boolean;
  stale_after_hours: number;
  vix: MarketVixSnapshot;
  tickers: Record<FactionKey, MarketTickerSnapshot>;
  fallback_defaults: MarketFallbackDefaults;
  market_session: MarketSession;
  fog_of_war_active: boolean;
}

/** Matches `public/data/maps/*.json` */
export interface MapExchangePointDef {
  id: string;
  name: string;
  flank: FlankIndex;
  /** Array of `[col, row]` tuples */
  tiles: Array<[number, number]>;
}

export interface MapDeployRows {
  p2_north: number[];
  p1_south: number[];
}

export interface MapArtPalette {
  plain_a: string;
  plain_b: string;
  ambient: string;
}

export interface MapArtTheme {
  backdrop_id: string;
  day_palette: MapArtPalette;
  night_palette: MapArtPalette;
  perimeter_props: string[];
}

export interface MapDef {
  schema_version: string;
  map_id: string;
  name: string;
  tier: MatchTierId;
  cols: number;
  rows: number;
  total_tiles: number;
  flanks: [number, number, number];
  deploy_rows: MapDeployRows;
  hazard_type: HazardTileType;
  v11_extensions_enabled_default: boolean;
  symmetry: MapSymmetry;
  symmetry_note?: string;
  sig_2x2_verified: boolean;
  seasonal?: string;
  limited_time_holiday?: boolean;
  high_ground_overrides?: Record<string, HighGroundThemeId>;
  hazard_overrides?: Record<string, TileType>;
  custom_assets?: Record<string, string | readonly string[] | undefined> & {
    plain_variants?: readonly [string, string, string];
    exchange_point?: string;
  };
  tile_asset_overrides?: Record<string, string>;
  tactical_identity: string;
  exchange_points: MapExchangePointDef[];
  art_theme: MapArtTheme;
  ascii_grid: string[];
  snow_variant_grid?: string[];
}

/** Matches `public/data/maps/index.json` */
export interface MapIndexEntry {
  map_id: string;
  name: string;
  tier: MatchTierId;
  cols: number;
  rows: number;
  total_tiles: number;
  flanks: [number, number, number];
  hazard_type: HazardTileType;
  exchange_point_count: number;
  symmetry: MapSymmetry;
  sig_2x2_verified: boolean;
  seasonal?: string;
  file: string;
}

export interface MapIndexFile {
  schema_version: string;
  source_doc_id: string;
  count: number;
  tiers: Record<MatchTierId, string[]>;
  maps: MapIndexEntry[];
}

export interface ParsedTile {
  x: number;
  y: number;
  ascii: AsciiTileChar;
  /** Effective gameplay tile type after ruleset flags (`enableV11Terrain`, `enableVixHazards`). */
  type: TileType;
  /** Raw authored tile type prior to Classic Core-7 / VIX degradation (for set dressing). */
  rawType: TileType;
  flank: FlankIndex;
  isFlankBorderWest: boolean;
  isFlankBorderEast: boolean;
  exchangePointId: string | null;
}

export interface ParsedMap {
  def: MapDef;
  /** Row-major `[y][x]` tile grid */
  tiles: ParsedTile[][];
  /** Inclusive `[startCol, endCol]` bounds for Left (0), Center (1), Right (2) */
  flankColumns: [[number, number], [number, number], [number, number]];
}

// ---------------------------------------------------------------------------
// Local Runtime Sprite & Audio Manifests
// ---------------------------------------------------------------------------

export interface ModelCountSpriteSet {
  idle: string;
  attack?: string | null;
  reaction?: string | null;
}

export interface SpriteIndexEntry {
  idle: string | null;
  attack?: string | null;
  reaction?: string | null;
  hyperscaleIdle?: string | null;
  hyperscaleAttack?: string | null;
  hyperscaleReaction?: string | null;
  hyperscaleCutin?: string | null;
  modelVariants?: Partial<Record<'1' | '2', ModelCountSpriteSet>>;
  width?: number;
  height?: number;
}

export interface SpriteIndex {
  schema_version: string;
  generated_at?: string;
  sprites: Record<string, SpriteIndexEntry>;
}

export interface AudioCueDef {
  id: string;
  category: 'music' | 'ui' | 'movement' | 'combat' | 'skill';
  src: string[];
  loop?: boolean;
  volume?: number;
  crossfade_sec?: number;
  description?: string;
}

export interface AudioManifest {
  schema_version: string;
  cues: Record<string, AudioCueDef>;
}

// ---------------------------------------------------------------------------
// Aggregated Canonical Data Bundle
// ---------------------------------------------------------------------------

export type AnyUnitDef =
  | UnitDef
  | SignatureDef
  | SpawnTokenDef
  | ExecutiveDef
  | GoddessDef;

export interface CanonicalGameData {
  config: GameConfig;
  units: UnitsFile;
  signatures: SignaturesFile;
  executives: ExecutivesFile;
  goddesses: GoddessesFile;
  tiles: TilesFile;
  mapIndex: MapIndexFile;
  assetManifest?: AssetManifest;
  unitsById: Record<string, UnitDef>;
  signaturesById: Record<string, SignatureDef>;
  tokensById: Record<string, SpawnTokenDef>;
  executivesById: Record<string, ExecutiveDef>;
  goddessesById: Record<string, GoddessDef>;
  goddessesByFaction: Record<Faction, GoddessDef>;
  tileDefsByType: Record<TileType, TileDef>;
}

// ---------------------------------------------------------------------------
// Match Rules & Canon Flags
// ---------------------------------------------------------------------------

export interface MatchRules {
  tier: MatchTierId;
  mapId: string;
  /** Default `true` — enables `high_ground`, static `hazard_*`, and `wall` LOS mechanics. */
  enableV11Terrain: boolean;
  /** Default `false` — Ranked keeps Volatility Rifts visual-only unless opted in. */
  enableVixHazards: boolean;
  /** Locked at match start from market_session / override. */
  fogOfWarActive: boolean;
  /** When `true`, bypasses live ticker snapshot and locks `fallback_defaults`. */
  neutralMarketMode: boolean;
  isRanked?: boolean;
  allowUndoMove?: boolean;
  p1StartingFaction?: Faction;
  p2StartingFaction?: Faction;
}

// ---------------------------------------------------------------------------
// Immutable Game State, Effects, Units & Events
// ---------------------------------------------------------------------------

export type ActiveEffectKind =
  | 'WALLED_GARDEN_DEF'
  | 'INDEXED_HIT'
  | 'BOOST_POST_ATK'
  | 'BLACKWELL_ATK'
  | 'ULTRA_MARGINS'
  | 'METAVERSE_PIVOT'
  | 'GUIDANCE_BEAT'
  | 'GUIDANCE_MISS'
  | 'HYPEPASS_PLUS'
  | 'APPLACARE_REGEN'
  | 'PREMIUM_ONLY'
  | 'TWODRIVE_HIDE'
  | 'DONT_BE_EVIL'
  | 'ANTITRUST_LAWSUIT'
  | 'PROPILOT_LOCK'
  | 'PROPILOT_365_LOCK'
  | 'FROZEN'
  | 'STUNNED'
  | 'SLOW_MOV'
  | 'NO_MOVE_THIS_TURN'
  | 'HIJACKED'
  | 'SHADOWBANNED'
  | 'HAZARD_LITIGATION_SLOW'
  | 'MARKET_META'
  | 'PREMIUM_MARGINS_P1'
  | 'HYPE_FREEZE'
  | 'CUSTOM';

export type EffectExpiryTiming =
  | 'end_of_owner_turn'
  | 'start_of_owner_turn'
  | 'end_of_enemy_turn'
  | 'end_of_round'
  | 'permanent';

export interface ActiveEffect {
  id: string;
  kind: ActiveEffectKind;
  sourcePlayer: PlayerId;
  sourceUnitId?: string;
  sourceSkillId?: string;
  targetScope: 'unit' | 'flank' | 'player' | 'global';
  targetPlayer?: PlayerId;
  targetFlank?: FlankIndex;
  targetUnitId?: string;
  remainingTurns: number;
  expiresAt: EffectExpiryTiming;
  atkDelta?: number;
  atkPctDelta?: number;
  defDelta?: number;
  movDelta?: number;
  hitPctDelta?: number;
  critPctDelta?: number;
  hypeDiscount?: number;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface UnitInstance {
  instanceId: string;
  defId: string;
  name: string;
  owner: PlayerId;
  originalOwner: PlayerId;
  faction: Faction;
  unitClass: UnitClass;
  roleCategory: UnitRoleCategory;
  tier: UnitTier | 'Executive' | 'Signature' | 'Goddess' | 'Token';
  footprint: Footprint;
  /** Top-left anchor column (0-based) */
  x: number;
  /** Top-left anchor row (0-based) */
  y: number;
  hp: number;
  maxHp: number;
  atk: number;
  def: number;
  mov: number;
  baseModels: number;
  cost: number;
  rangeMin: number;
  rangeMax: number;
  /** Normalized integer percentage (e.g. `10` for +10%, converted from units.json `0.1`). */
  hitBonusPct: number;
  traits: string[];
  isElite: boolean;
  isUnstealable: boolean;
  isLarge: boolean;
  isHyperscale: boolean;
  hyperscaleActivatedTurn: number | null;
  leadership: number;
  bravery: number;
  braveryFlankAtkBonusPct: number;
  hasActivatedThisTurn: boolean;
  hasMovedThisTurn: boolean;
  hasAttackedThisTurn: boolean;
  tilesMovedThisTurn: number;
  canMoveThisTurn: boolean;
  /** Tracks APP-TNK-3 Ceramic Shieldwall per engagement */
  firstEngagementDamageReduced: boolean;
  /** Tracks whether Asha's Savior passive has already rescued this unit once this match */
  saviorTriggered?: boolean;
  /** Metty — The Algorithm permanent +ATK / -DEF stacks */
  algorithmAtkStacks: number;
  algorithmDefStacks: number;
  shadowbanned: boolean;
  shadowbanReturnPos: GridPos | null;
  shadowbanRemainingRounds: number;
  hijackedBy: PlayerId | null;
  hiddenByTwoDrive: boolean;
  revealedByPaidHype: boolean;
  alive: boolean;
  effects: ActiveEffect[];
}

export interface ExchangePointState {
  id: string;
  name: string;
  flank: FlankIndex;
  tiles: GridPos[];
  owner: PlayerId | null;
  capturedAtTurn: number | null;
  lastHypeRoundByPlayer?: Record<PlayerId, number | null>;
}

export interface ProPilotPendingPrompt {
  unitInstanceIds: string[];
  sourceSkillId: string;
  perUnitCost: number;
  bulkBuyoutCost: number | null;
  siphonToOpponent: boolean;
}

export interface PlayerState {
  id: PlayerId;
  faction: Faction | null;
  goddessId: string | null;
  hype: number;
  flankCp: [number, number, number];
  nextTurnBonusCp: [number, number, number];
  nextTurnSiphonedCp: [number, number, number];
  initialUnitCount: number;
  totalDamageDealt: number;
  kills: number;
  monopolyTurnsHeld: number;
  hypepassActiveTurns: number;
  proPilotPromptPending: ProPilotPendingPrompt | null;
  draftUnitIds: string[];
  /** Tracks whether any CP, move, attack, or skill occurred this turn (start-of-turn gates). */
  hasActedThisTurn: boolean;
  webCrawlingEnteredUnitIds: string[];
  webCrawlingHypeGainedThisTurn: number;
  volatilityRiftHypeGainedThisTurn: boolean;
  premiumMarginsPhase1Active: boolean;
  /** Per-skill remaining cooldown turns (normalized skillId -> turns remaining). */
  skillCooldowns?: Record<string, number>;
  /** Turn number on which a skill's cooldown was set (prevents decrement on cast turn). */
  skillLastCastTurn?: Record<string, number>;
}

export interface UndoSnapshot {
  unitInstanceId: string;
  prevX: number;
  prevY: number;
  prevTilesMovedThisTurn: number;
  prevHasMovedThisTurn: boolean;
  prevHasActivatedThisTurn: boolean;
  prevFlankCp: [number, number, number];
  prevExchangePointOwners: Record<string, PlayerId | null>;
  prevExchangePointCapturedAtTurn?: Record<string, number | null>;
  prevExchangePointLastHypeRoundByPlayer?: Record<string, Record<PlayerId, number | null>>;
  exchangeCaptureHypeGranted?: number;
  prevMonopolyTurnsHeld?: Record<PlayerId, number>;
  prevRevealedEnemyIds: string[];
  prevPlayerHasActedThisTurn: boolean;
  locked: boolean;
  lockReason?: string;
}

export type BattleEventType =
  | 'MATCH_START'
  | 'GODDESS_PICKED'
  | 'DRAFT_SUBMITTED'
  | 'UNIT_DEPLOYED'
  | 'TURN_START'
  | 'TURN_END'
  | 'MOVE'
  | 'FLANK_CROSS'
  | 'UNDO_MOVE'
  | 'ATTACK'
  | 'ATTACK_MISS'
  | 'DAMAGE'
  | 'HEAL'
  | 'UNIT_DEFEAT'
  | 'SKILL_CAST'
  | 'HYPERSCALE_TRANSFORM'
  | 'HYPERSCALE_REVERT'
  | 'HYPE_CHANGE'
  | 'CP_CHANGE'
  | 'EXCHANGE_CAPTURE'
  | 'MONOPOLY_TICK'
  | 'MONOPOLY_RESET'
  | 'SUNSET'
  | 'UNIT_STOLEN'
  | 'UNIT_HIJACKED'
  | 'UNIT_HIJACK_RETURN'
  | 'UNIT_SHADOWBANNED'
  | 'UNIT_SHADOWBAN_RETURN'
  | 'UNITS_SWAPPED'
  | 'TOKEN_SPAWNED'
  | 'HAZARD_TRIGGER'
  | 'MONETIZED_FLANK_ROTATE'
  | 'EARNINGS_CALL'
  | 'CLOSING_BELL_START'
  | 'PROPILOT_PROMPT'
  | 'PROPILOT_RESOLVED'
  | 'FOW_REVEAL'
  | 'PASSIVE_TRIGGER'
  | 'EFFECT_APPLIED'
  | 'EFFECT_EXPIRED'
  | 'STRUCTURE_DAMAGED'
  | 'STRUCTURE_COLLAPSED'
  | 'MATCH_END';

export type HighGroundThemeId =
  | 'hg_office'
  | 'hg_datacenter'
  | 'hg_retail'
  | 'cc_hg_brick_hall'
  | 'hg_cv_chalet'
  | 'hg_pe_station'
  | 'hg_np_workshop'
  | 'hg_np_ice_tower';
export type HighGroundDamageState = 'intact' | 'cracked' | 'collapsed';

export interface HighGroundStructureState {
  id: string;
  x: number;
  y: number;
  theme: HighGroundThemeId;
  structureHp: number;
  maxStructureHp: number;
  damageState: HighGroundDamageState;
  spriteKey: string;
  type: 'high_ground' | 'rubble';
  isHighGround: boolean;
  passableLowCover: boolean;
}

export interface BattleEvent {
  seq: number;
  turn: number;
  round: number;
  type: BattleEventType;
  player?: PlayerId;
  actorId?: string;
  targetId?: string;
  flank?: FlankIndex;
  pos?: GridPos;
  value?: number;
  secondaryValue?: number;
  isCrit?: boolean;
  isTrueDamage?: boolean;
  skillId?: string;
  message: string;
  payload?: Record<string, string | number | boolean | null>;
}

export interface MatchWinner {
  winner: PlayerId;
  reason: WinReason;
  detail: string;
}

export interface GameState {
  schemaVersion: string;
  matchId: string;
  matchSeed: number;
  rngState: number;
  rngSeq: number;
  actionSeq: number;
  stateHash: string;
  phase: MatchPhase;
  rules: MatchRules;
  lockedMarketState: MarketState;
  mapId: string;
  cols: number;
  rows: number;
  flanks: [number, number, number];
  flankColumns: [[number, number], [number, number], [number, number]];
  /** Row-major `[y][x]` effective gameplay tile grid */
  tiles: TileType[][];
  /** Tracked High-Ground v2.1 building HP/damage states keyed by `"x,y"`. */
  highGroundStructures?: Record<string, HighGroundStructureState>;
  round: number;
  roundCap: number;
  closingBellStartRound: number;
  closingBellActive: boolean;
  activePlayer: PlayerId;
  /** Global 1-based turn counter (P1 T1 = 1, P2 T1 = 2, P1 T2 = 3, ...) */
  turnNumber: number;
  monetizedFlank: FlankIndex;
  monetizedFlankLastRotatedRound: number;
  players: Record<PlayerId, PlayerState>;
  units: Record<string, UnitInstance>;
  exchangePoints: ExchangePointState[];
  globalEffects: ActiveEffect[];
  pendingUndo: UndoSnapshot | null;
  events: BattleEvent[];
  winner: MatchWinner | null;
}

// ---------------------------------------------------------------------------
// Actions, Errors, Results & Combat Forecast
// ---------------------------------------------------------------------------

export type Action =
  | { type: 'PICK_GODDESS'; player: PlayerId; goddessId: string }
  | { type: 'SUBMIT_DRAFT'; player: PlayerId; unitIds: string[] }
  | { type: 'PLACE_UNIT'; player: PlayerId; unitId: string; x: number; y: number }
  | { type: 'CONFIRM_DEPLOY'; player: PlayerId }
  | { type: 'MOVE'; player?: PlayerId; unitId: string; toX: number; toY: number; path?: GridPos[] }
  | { type: 'ATTACK'; player?: PlayerId; attackerId: string; targetId: string }
  | {
      type: 'DEMOLISH_HIGH_GROUND';
      player?: PlayerId;
      attackerId: string;
      targetX: number;
      targetY: number;
    }
  | {
      type: 'USE_SKILL';
      player?: PlayerId;
      actorId: string;
      skillId: string;
      targetUnitId?: string;
      targetUnitIds?: string[];
      secondaryUnitId?: string;
      targetFlank?: FlankIndex;
      targetPos?: GridPos;
    }
  | { type: 'ACTIVATE_HYPERSCALE'; player?: PlayerId }
  | { type: 'SUNSET_UNIT'; player?: PlayerId; unitId: string }
  | {
      type: 'RESOLVE_PROPILOT';
      player?: PlayerId;
      payUnitIds: string[];
      bulkBuyout?: boolean;
    }
  | { type: 'REVEAL_TWODRIVE_UNIT'; player?: PlayerId; unitId: string }
  | { type: 'UNDO_MOVE'; player?: PlayerId }
  | { type: 'END_TURN'; player?: PlayerId }
  | { type: 'FORFEIT'; player: PlayerId };

export type ActionErrorCode =
  | 'WRONG_PHASE'
  | 'WRONG_PLAYER'
  | 'INVALID_ACTION'
  | 'INVALID_UNIT'
  | 'INVALID_DRAFT'
  | 'INVALID_SKILL'
  | 'INVALID_TARGET'
  | 'INVALID_TARGET_NON_ELITE_ONLY'
  | 'OUT_OF_BOUNDS'
  | 'OCCUPIED'
  | 'IMPASSABLE_RIVER'
  | 'IMPASSABLE_WALL'
  | 'INSUFFICIENT_MOV'
  | 'INSUFFICIENT_CP'
  | 'INSUFFICIENT_HYPE'
  | 'BLOCKED_BY_CUDA_LOCK_IN'
  | 'BLOCKED_BY_WEB_CRAWLING'
  | 'FLANK_BORDER_STRADDLE'
  | 'START_OF_TURN_ONLY'
  | 'UNIT_ALREADY_ACTED'
  | 'UNIT_ALREADY_MOVED'
  | 'UNIT_ALREADY_ATTACKED'
  | 'UNIT_CANNOT_MOVE'
  | 'FROZEN'
  | 'STUNNED'
  | 'HIGH_GROUND_TARGET_BLOCKED'
  | 'NOT_ACTIVE_HIGH_GROUND'
  | 'OUT_OF_RANGE'
  | 'LINE_OF_SIGHT_BLOCKED'
  | 'TARGET_CONCEALED'
  | 'ATTACKS_BLOCKED'
  | 'PREMIUM_ONLY_BLOCKED'
  | 'HEALING_DISABLED_CLOSING_BELL'
  | 'HP_NOT_UNDER_30_PCT'
  | 'SUNSET_INVALID_UNIT'
  | 'SUNSET_OUTSIDE_MONETIZED_FLANK'
  | 'UNSTEALABLE'
  | 'LOCKDOWN_IMMUNE'
  | 'SKILL_ON_COOLDOWN'
  | 'UNDO_LOCKED_NO_MOVE'
  | 'UNDO_LOCKED_AFTER_ACTION'
  | 'UNDO_LOCKED_REVEAL_OCCURRED'
  | 'PROPILOT_PENDING';

export type ActionResult =
  | { ok: true; state: GameState; events: BattleEvent[] }
  | { ok: false; state: GameState; error: ActionErrorCode; message: string };

export interface CombatForecast {
  attackerId: string;
  targetId: string;
  canAttack: boolean;
  reason?: ActionErrorCode;
  distance: number;
  isRanged: boolean;
  isSiege: boolean;
  hitPct: number;
  critPct: number;
  baseDamage: number;
  expectedDamage: number;
  critDamage: number;
  isLethal: boolean;
  critIsLethal: boolean;
  terrainDefBonus: number;
  terrainHitPenaltyPct: number;
  highGroundModifierPct: number;
  highGroundRangeBonus?: number;
  losBlocked: boolean;
  modifiers: string[];
}

// ---------------------------------------------------------------------------
// Visibility (Forecast of War) & Replay Log
// ---------------------------------------------------------------------------

export interface VisibilityView {
  viewer: PlayerId | 'spectator';
  fogOfWarActive: boolean;
  /** Row-major `[y][x]` boolean matrix */
  visibleTiles: boolean[][];
  visibleUnitIds: string[];
  concealedEnemyCount: number;
  revealedByEffects: string[];
}

export interface ReplayActionEntry {
  seq: number;
  player: PlayerId;
  action: Action;
  packetHex?: string;
  stateHashAfter: string;
  turn: number;
  round: number;
}

export interface ReplayLog {
  schemaVersion: string;
  matchId: string;
  matchSeed: number;
  rules: MatchRules;
  lockedMarketState: MarketState;
  createdAtIso: string;
  actions: ReplayActionEntry[];
  finalStateHash: string;
  winner: MatchWinner | null;
}
