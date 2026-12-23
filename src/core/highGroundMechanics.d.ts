export interface HighGroundRules {
  schema_version?: string;
  movement: {
    climb_cost_mov: number;
    exit_cost_mov: number;
    applies_to_sizes: readonly string[];
    climb_replaces_base_tile_cost?: boolean;
    exit_replaces_base_tile_cost?: boolean;
  };
  offense_from_high_ground: {
    bonus_range: number;
    bonus_hit_pct: number;
    qualifying_unit_types: readonly string[];
    min_base_range_qualifies: number;
  };
  targeting_high_ground_units: {
    allowed_attacker_types: readonly string[];
    min_base_range_qualifies?: number;
    standard_melee_can_target_directly: boolean;
  };
  demolition: {
    max_structure_hp: number;
    hits_to_cracked?: number;
    hits_to_collapse?: number;
    ground_units_can_attack_structure?: boolean;
    state_on_full_hp: 'intact' | 'cracked' | 'collapsed' | string;
    state_on_damaged: 'intact' | 'cracked' | 'collapsed' | string;
    state_on_zero_hp: 'intact' | 'cracked' | 'collapsed' | string;
    collapsed_tile_type: 'rubble' | string;
    collapsed_passable_low_cover: boolean;
    collapsed_blocks_climb_rules?: boolean;
  };
  collapse_fall_penalty: {
    fall_damage_pct: number;
    damage_basis: 'max_hp' | string;
    damage_rounding: 'round' | 'floor' | 'ceil' | string;
    minimum_damage_if_alive: number;
    apply_stun_turns: number;
    cannot_counter_turns: number;
    replaces_legacy_one_third_hp_drop?: boolean;
    instant_kill_below_one_third_hp: boolean;
  };
  vision_and_cover: {
    fog_of_war_vision_bonus_manhattan: number;
    clear_overlooks_adjacent_cover: boolean;
  };
}

export interface HighGroundUnitLike {
  id?: string | null;
  type?: string;
  role?: string;
  class?: string;
  range?: number;
  baseRange?: number;
  isSignature?: boolean;
  hp?: number;
  maxHp?: number;
}

export interface HighGroundTileLike {
  id?: string;
  type?: string;
  isHighGround?: boolean;
  theme?: string;
  structureHp?: number;
  maxStructureHp?: number;
  damageState?: 'intact' | 'cracked' | 'collapsed' | string;
  spriteKey?: string;
  passableLowCover?: boolean;
}

export interface HighGroundTileObject {
  id: string | undefined;
  type: string;
  isHighGround: boolean;
  theme: string;
  structureHp: number;
  maxStructureHp: number;
  damageState: string;
  spriteKey: string;
  passableLowCover: boolean;
}

export interface HighGroundOffenseMods {
  bonusRange: number;
  bonusHitPct: number;
  visionBonus: number;
  clearOverlooksAdjacentCover: boolean;
}

export interface HighGroundTargetingResult {
  allowed: boolean;
  reason: string;
}

export interface CollapseFallPenaltyResult {
  unitId: string | null;
  damage: number;
  previousHp: number;
  nextHp: number;
  stunnedTurns: number;
  cannotCounterTurns: number;
  ko: boolean;
}

export interface ApplyStructureHitResult {
  tile: HighGroundTileObject;
  didHit: boolean;
  collapsed: boolean;
  previousState: string;
  nextState: string;
  fallPenalties: CollapseFallPenaltyResult[];
  reason: string;
}

export declare const DEFAULT_HIGH_GROUND_RULES: Readonly<HighGroundRules>;

export declare function normalizeUnitType(unit: HighGroundUnitLike | null | undefined): string;

export declare function isActiveHighGround(tile: HighGroundTileLike | null | undefined): boolean;

export declare function getStructureState(
  structureHp: number,
  rules?: HighGroundRules
): string;

export declare function createHighGroundTile(opts?: {
  id?: string;
  theme?: string;
  structureHp?: number;
  rules?: HighGroundRules;
}): HighGroundTileObject;

export declare function getHighGroundMoveCost(opts: {
  fromTile: HighGroundTileLike | null | undefined;
  toTile: HighGroundTileLike | null | undefined;
  baseTileCost?: number;
  unitSize?: string;
  rules?: HighGroundRules;
}): number;

export declare function isRangedQualifier(
  unit: HighGroundUnitLike | null | undefined,
  rules?: HighGroundRules
): boolean;

export declare function getHighGroundOffenseMods(opts: {
  attacker: HighGroundUnitLike | null | undefined;
  attackerTile: HighGroundTileLike | null | undefined;
  rules?: HighGroundRules;
}): HighGroundOffenseMods;

export declare function canTargetUnitOnHighGround(opts: {
  attacker: HighGroundUnitLike | null | undefined;
  defenderTile: HighGroundTileLike | null | undefined;
  rules?: HighGroundRules;
}): HighGroundTargetingResult;

export declare function computeCollapseFallPenalty(
  unit: HighGroundUnitLike | null | undefined,
  rules?: HighGroundRules
): CollapseFallPenaltyResult;

export declare function applyStructureHit(opts: {
  tile: HighGroundTileObject;
  hits?: number;
  unitsOnTile?: HighGroundUnitLike[];
  rules?: HighGroundRules;
}): ApplyStructureHitResult;

export declare function shouldShowHighGroundBadge(
  unit: HighGroundUnitLike | null | undefined,
  tile: HighGroundTileLike | null | undefined
): boolean;
