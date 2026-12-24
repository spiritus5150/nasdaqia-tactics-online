/**
 * highGroundMechanics.js — Nasdaqia Tactics Online (High-Ground v2.0)
 * Drop-in ES6 module implementing canonical High-Ground v2.0 rules.
 *
 * Compatible with browser ES modules and Node.js (ESM).
 * All rule constants can be overridden by passing a custom `rules` object
 * (e.g. loaded from `high_ground_rules.json`).
 */

export const DEFAULT_HIGH_GROUND_RULES = Object.freeze({
  movement: Object.freeze({
    climb_cost_mov: 2,
    exit_cost_mov: 2,
    applies_to_sizes: ['1x1', '2x2'],
  }),
  offense_from_high_ground: Object.freeze({
    bonus_range: 1,
    bonus_hit_pct: 5,
    qualifying_unit_types: ['long_range', 'special_forces', 'siege'],
    min_base_range_qualifies: 2,
  }),
  targeting_high_ground_units: Object.freeze({
    allowed_attacker_types: ['long_range', 'special_forces', 'siege', 'signature'],
    min_base_range_qualifies: 2,
    standard_melee_can_target_directly: false,
  }),
  demolition: Object.freeze({
    max_structure_hp: 2,
    state_on_full_hp: 'intact',
    state_on_damaged: 'cracked',
    state_on_zero_hp: 'collapsed',
    collapsed_tile_type: 'rubble',
    collapsed_passable_low_cover: true,
  }),
  collapse_fall_penalty: Object.freeze({
    fall_damage_pct: 0.35,
    damage_basis: 'max_hp',
    damage_rounding: 'round',
    minimum_damage_if_alive: 1,
    apply_stun_turns: 1,
    cannot_counter_turns: 1,
    instant_kill_below_one_third_hp: false,
  }),
  vision_and_cover: Object.freeze({
    fog_of_war_vision_bonus_manhattan: 1,
    clear_overlooks_adjacent_cover: true,
  }),
});

/** Normalize unit role/type strings like "Long-Range", "Special Forces", "long_range". */
export function normalizeUnitType(unit) {
  const raw = String(unit?.type ?? unit?.role ?? unit?.class ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (raw === 'longrange' || raw === 'ranged' || raw === 'sniper') return 'long_range';
  if (raw === 'specialforces' || raw === 'spec_ops' || raw === 'special') return 'special_forces';
  if (raw === 'signatures') return 'signature';
  return raw;
}

/** True when a tile is currently an active (non-collapsed) high-ground structure. */
export function isActiveHighGround(tile) {
  if (!tile) return false;
  if (tile.damageState === 'collapsed' || tile.structureHp === 0) return false;
  return tile.type === 'high_ground' || Boolean(tile.isHighGround);
}

/** Returns structure state ('intact' | 'cracked' | 'collapsed') from current HP. */
export function getStructureState(structureHp, rules = DEFAULT_HIGH_GROUND_RULES) {
  const maxHp = rules.demolition.max_structure_hp;
  if (structureHp <= 0) return rules.demolition.state_on_zero_hp;
  if (structureHp < maxHp) return rules.demolition.state_on_damaged;
  return rules.demolition.state_on_full_hp;
}

/** Create a fresh high-ground tile state object. */
export function createHighGroundTile({
  id,
  theme = 'hg_office',
  structureHp,
  rules = DEFAULT_HIGH_GROUND_RULES,
} = {}) {
  const hp = structureHp ?? rules.demolition.max_structure_hp;
  const state = getStructureState(hp, rules);
  return {
    id,
    type: state === 'collapsed' ? rules.demolition.collapsed_tile_type : 'high_ground',
    isHighGround: state !== 'collapsed',
    theme,
    structureHp: Math.max(0, hp),
    maxStructureHp: rules.demolition.max_structure_hp,
    damageState: state,
    spriteKey: `${theme}_${state}`,
    passableLowCover: state === 'collapsed' ? rules.demolition.collapsed_passable_low_cover : false,
  };
}

/**
 * Movement cost between adjacent tiles for 1x1 and 2x2 units.
 * - Entering active high ground from normal ground costs `climb_cost_mov` (2 MOV).
 * - Exiting active high ground onto normal ground costs `exit_cost_mov` (2 MOV).
 * - Moving directly between two active high-ground tiles costs `baseTileCost` (default 1).
 */
export function getHighGroundMoveCost({
  fromTile,
  toTile,
  baseTileCost = 1,
  unitSize = '1x1',
  rules = DEFAULT_HIGH_GROUND_RULES,
}) {
  const sizeApplies = rules.movement.applies_to_sizes.includes(unitSize);
  if (!sizeApplies) return baseTileCost;

  const fromHG = isActiveHighGround(fromTile);
  const toHG = isActiveHighGround(toTile);

  if (!fromHG && toHG) return rules.movement.climb_cost_mov;
  if (fromHG && !toHG) return rules.movement.exit_cost_mov;
  return baseTileCost;
}

/** True if a unit qualifies for High-Ground ranged offense bonuses. */
export function isRangedQualifier(unit, rules = DEFAULT_HIGH_GROUND_RULES) {
  const role = normalizeUnitType(unit);
  const baseRange = Number(unit?.baseRange ?? unit?.range ?? 1);
  return (
    rules.offense_from_high_ground.qualifying_unit_types.includes(role) ||
    baseRange >= rules.offense_from_high_ground.min_base_range_qualifies
  );
}

/**
 * Compute effective range & hit modifiers when firing FROM `attackerTile`.
 * Returns `{ bonusRange, bonusHitPct, visionBonus, clearOverlooksAdjacentCover }`.
 */
export function getHighGroundOffenseMods({
  attacker,
  attackerTile,
  rules = DEFAULT_HIGH_GROUND_RULES,
}) {
  if (!isActiveHighGround(attackerTile)) {
    return {
      bonusRange: 0,
      bonusHitPct: 0,
      visionBonus: 0,
      clearOverlooksAdjacentCover: false,
    };
  }
  const qualifies = isRangedQualifier(attacker, rules);
  return {
    bonusRange: qualifies ? rules.offense_from_high_ground.bonus_range : 0,
    bonusHitPct: qualifies ? rules.offense_from_high_ground.bonus_hit_pct : 0,
    visionBonus: rules.vision_and_cover.fog_of_war_vision_bonus_manhattan,
    clearOverlooksAdjacentCover: Boolean(rules.vision_and_cover.clear_overlooks_adjacent_cover),
  };
}

/**
 * Whether `attacker` can directly target a unit standing on `defenderTile`.
 * On active high ground, ONLY Long-Range, Special Forces, Siege, or Signatures can target directly.
 */
export function canTargetUnitOnHighGround({
  attacker,
  defenderTile,
  rules = DEFAULT_HIGH_GROUND_RULES,
}) {
  if (!isActiveHighGround(defenderTile)) {
    return { allowed: true, reason: 'target_not_on_high_ground' };
  }
  const role = normalizeUnitType(attacker);
  const minBaseRange = rules.targeting_high_ground_units.min_base_range_qualifies ?? 2;
  const baseRange = Number(attacker?.baseRange ?? attacker?.range ?? 1);
  const allowed =
    rules.targeting_high_ground_units.allowed_attacker_types.includes(role) ||
    Boolean(attacker?.isSignature) ||
    baseRange >= minBaseRange;
  return {
    allowed,
    reason: allowed ? 'eligible_high_ground_attacker' : 'melee_must_demolish_structure',
  };
}

/**
 * Computes collapse fall damage (flat 35% max HP by default) and stun/cannot-counter status.
 * Does NOT apply legacy 1/3 HP drop or instant-kill below 1/3 HP.
 */
export function computeCollapseFallPenalty(unit, rules = DEFAULT_HIGH_GROUND_RULES) {
  const maxHp = Number(unit?.maxHp ?? unit?.hp ?? 0);
  const currentHp = Number(unit?.hp ?? maxHp);
  const pct = rules.collapse_fall_penalty.fall_damage_pct;
  const rawDmg = maxHp * pct;
  let damage =
    rules.collapse_fall_penalty.damage_rounding === 'floor'
      ? Math.floor(rawDmg)
      : rules.collapse_fall_penalty.damage_rounding === 'ceil'
        ? Math.ceil(rawDmg)
        : Math.round(rawDmg);
  if (maxHp > 0 && damage < rules.collapse_fall_penalty.minimum_damage_if_alive) {
    damage = rules.collapse_fall_penalty.minimum_damage_if_alive;
  }
  const nextHp = Math.max(0, currentHp - damage);
  return {
    unitId: unit?.id ?? null,
    damage,
    previousHp: currentHp,
    nextHp,
    stunnedTurns: nextHp > 0 ? rules.collapse_fall_penalty.apply_stun_turns : 0,
    cannotCounterTurns: nextHp > 0 ? rules.collapse_fall_penalty.cannot_counter_turns : 0,
    ko: nextHp === 0,
  };
}

/**
 * Apply 1 demolition hit (or `hits` hits) to a high-ground tile.
 * Pure function — returns updated tile, transition metadata, and fall penalties if collapsed.
 */
export function applyStructureHit({
  tile,
  hits = 1,
  unitsOnTile = [],
  rules = DEFAULT_HIGH_GROUND_RULES,
}) {
  if (!isActiveHighGround(tile)) {
    return {
      tile,
      didHit: false,
      collapsed: false,
      previousState: tile?.damageState ?? 'collapsed',
      nextState: tile?.damageState ?? 'collapsed',
      fallPenalties: [],
      reason: 'tile_not_active_high_ground',
    };
  }

  const prevState = getStructureState(tile.structureHp, rules);
  const nextHp = Math.max(0, tile.structureHp - Math.max(1, hits));
  const nextState = getStructureState(nextHp, rules);
  const collapsed = nextState === rules.demolition.state_on_zero_hp;
  const theme = tile.theme || 'hg_office';

  const updatedTile = {
    ...tile,
    structureHp: nextHp,
    damageState: nextState,
    spriteKey: `${theme}_${nextState}`,
    type: collapsed ? rules.demolition.collapsed_tile_type : 'high_ground',
    isHighGround: !collapsed,
    passableLowCover: collapsed ? rules.demolition.collapsed_passable_low_cover : false,
  };

  const fallPenalties = collapsed
    ? unitsOnTile.map((u) => computeCollapseFallPenalty(u, rules))
    : [];

  return {
    tile: updatedTile,
    didHit: true,
    collapsed,
    previousState: prevState,
    nextState,
    fallPenalties,
    reason: collapsed ? 'structure_collapsed_to_rubble' : 'structure_cracked',
  };
}

/**
 * Whether to render the floating High-Ground status badge above `unit`.
 * True ONLY when a living unit is standing on active (`intact` or `cracked`) high ground.
 * False on `collapsed` rubble, flat terrain, or when unit is null/KO'd.
 */
export function shouldShowHighGroundBadge(unit, tile) {
  if (!unit || !tile) return false;
  if (unit.hp !== undefined && Number(unit.hp) <= 0) return false;
  return isActiveHighGround(tile);
}
