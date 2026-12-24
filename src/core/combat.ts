/**
 * Nasdaqia Tactics Online v1 — Canonical Combat Math & Forecast Engine
 *
 * Implements exact locked v1.0 formulas with ZERO counterattacks:
 * - Squad Model Multipliers: 100/67/33 (3-model), 100/50 (2-model), 100 (1-model)
 * - Bravery +5%/pt same flank, Charge +15% (2+ tiles moved), Anti-Large +25%,
 *   Open-Weights Llama +15% extra Charge with 2+ Algorithm stacks,
 *   Project Zero +20% inside Monetized Flank
 * - Appla Premium Margins Phase 1 (+1/+1) & Phase 2 (+1/+2/+1 Elite)
 * - Live Market Meta strictly on Goddess ATK/DEF ONLY
 * - Hyperscale Form (+2/+2/+1) on Goddess ONLY
 * - Closing Bell (+1 ATK, +4% Crit)
 * - Mossi Rage Bait (+2 ATK, Effective DEF = 0, -2 MOV min 1)
 * - Armor-Piercing ignores 50% Effective DEF (floor)
 * - Shield -25% vs Missile/Siege; Azure Firewall -50% vs Siege
 * - Ceramic Shieldwall first hit per engagement -50%
 * - Terrain Hit Penalty: grove -10%, rubble -15%, vs Ranged & Siege ONLY;
 *   ignored by ALP-RNG-3 (Street View Marksman)
 * - High Ground (v1.1+): +1 DEF vs lower, +10% Ranged/SF down, -10% melee from below
 * - Wall LOS blocking (Siege arcs over)
 * - Demmy Zero Privacy: 100% Hit inside Demmy's flank
 * - Hit clamped [35, 100], Base Crit 6% / Precise 12% / Closing Bell +4% / Bucky +8%
 *   / Volatility Rift +10%, Crit 1.5x rounded
 */

import { hasLineOfSight, isTileVisibleToPlayer, isUnitVisibleToPlayer } from './fow';
import {
  HIGH_GROUND_RULES,
  canUnitTargetHighGroundDefender,
  computeCollapseFallPenalty,
  getHighGroundOffenseForUnit,
  getHighGroundStructureAt,
  isTileActiveHighGround,
  toHighGroundUnitAdapter,
  type CollapseFallPenaltyResult,
} from './highGround';
import { getGoddessMarketModifier } from './marketFeed';
import {
  getEffectiveTerrainStats,
  getEffectiveTileType,
  getUnitPrimaryFlank,
  getUnitTiles,
  hasAlphaInMatch,
  hasTrait,
  isEliteOrLeader,
  isLockdownImmune,
  isUnitActiveOnBoard,
  isUnitFrozen,
  isUnitStunned,
  manhattanDistance,
  minUnitDistance,
} from './movement';
import { rollD100 } from './rng';
import type { RngCursor } from './rng';
import type {
  ActionErrorCode,
  CombatForecast,
  FlankIndex,
  GameState,
  GridPos,
  HighGroundStructureState,
  PlayerId,
  UnitInstance,
} from './types';

// ---------------------------------------------------------------------------
// Unit Count, Algorithm Stacks & Squad Model Multipliers
// ---------------------------------------------------------------------------

export function getLiveUnitCount(state: GameState, player: PlayerId): number {
  let count = 0;
  for (const u of Object.values(state.units)) {
    if (u.owner === player && isUnitActiveOnBoard(u)) {
      count += 1;
    }
  }
  return count;
}

export function getAlgorithmFlankStacks(state: GameState, flank: FlankIndex): number {
  const key = `algorithmFlankStacks_${flank}`;
  for (const eff of state.globalEffects) {
    if (eff.kind === 'CUSTOM' && typeof eff.metadata?.[key] === 'number') {
      return eff.metadata[key] as number;
    }
  }
  // Fallback: inspect live Metty squads in that flank
  let maxStacks = 0;
  for (const u of Object.values(state.units)) {
    if (
      isUnitActiveOnBoard(u) &&
      u.faction === 'Metty' &&
      u.roleCategory === 'base' &&
      getUnitPrimaryFlank(u, state.flankColumns) === flank
    ) {
      if (u.algorithmAtkStacks > maxStacks) maxStacks = u.algorithmAtkStacks;
    }
  }
  return maxStacks;
}

export function getSquadModelInfo(unit: Pick<UnitInstance, 'hp' | 'maxHp' | 'baseModels'>): {
  models: number;
  atkMultiplier: number;
} {
  if (unit.hp <= 0) {
    return { models: 0, atkMultiplier: 0 };
  }
  if (unit.baseModels <= 1 || unit.maxHp <= 0) {
    return { models: 1, atkMultiplier: 1.0 };
  }

  // Exact rational integer checks avoid float drift (e.g., 8/12 = 66.67% < 67%)
  const hpScaled = unit.hp * 100;
  if (unit.baseModels === 3) {
    if (hpScaled >= 67 * unit.maxHp) return { models: 3, atkMultiplier: 1.0 };
    if (hpScaled >= 34 * unit.maxHp) return { models: 2, atkMultiplier: 0.67 };
    return { models: 1, atkMultiplier: 0.33 };
  }
  if (unit.baseModels === 2) {
    if (hpScaled >= 51 * unit.maxHp) return { models: 2, atkMultiplier: 1.0 };
    return { models: 1, atkMultiplier: 0.5 };
  }
  return { models: 1, atkMultiplier: 1.0 };
}

export function formatSquadAtkPct(atkMultiplier: number): string {
  return `${Math.round(atkMultiplier * 100)}%`;
}

export function getSquadModelBreakpoints(maxHp: number, baseModels: number): number[] {
  if (maxHp <= 0) return [];
  if (baseModels === 3) {
    return [Math.ceil(maxHp * 0.34), Math.ceil(maxHp * 0.67)];
  }
  if (baseModels === 2) {
    return [Math.ceil(maxHp * 0.51)];
  }
  return [];
}

export function getPremiumMarginsBonuses(
  state: GameState,
  unit: UnitInstance
): { atk: number; def: number; labels: string[] } {
  const ownerState = state.players[unit.owner];
  if (unit.faction !== 'Appla' || ownerState.faction !== 'Appla') {
    return { atk: 0, def: 0, labels: [] };
  }
  let atk = 0;
  let def = 0;
  const labels: string[] = [];

  if (ownerState.premiumMarginsPhase1Active) {
    atk += 1;
    def += 1;
    labels.push('Premium Margins P1 (+1 ATK/+1 DEF)');
  }

  const enemy: PlayerId = unit.owner === 'p1' ? 'p2' : 'p1';
  const myCount = getLiveUnitCount(state, unit.owner);
  const enemyCount = getLiveUnitCount(state, enemy);
  const diff = enemyCount - myCount;

  if (diff >= 4) {
    atk += 2;
    labels.push('Premium Margins P2 (+2 ATK)');
    if (unit.isElite || unit.tier === 'Elite') {
      atk += 1;
      labels.push('Premium Margins P2 Elite (+1 ATK)');
    }
  } else if (diff >= 2) {
    atk += 1;
    labels.push('Premium Margins P2 (+1 ATK)');
  }

  return { atk, def, labels };
}

// ---------------------------------------------------------------------------
// Best Defensive Cover & Elevation Helpers
// ---------------------------------------------------------------------------

export function getBestDefenderCover(
  state: GameState,
  defender: UnitInstance
): {
  defBonus: number;
  rangedHitPenaltyPct: number;
  onHighGround: boolean;
} {
  const tiles = getUnitTiles(defender);
  let bestDef = Number.NEGATIVE_INFINITY;
  let bestPen = 0;
  let onHighGround = false;

  for (const t of tiles) {
    const stats = getEffectiveTerrainStats(state, t.x, t.y);
    if (stats.isHighGround) onHighGround = true;

    // Track strongest terrain cover across all 4 tiles for 2x2 Signatures
    const tileDef = stats.isHighGround ? 0 : stats.defBonus;
    if (
      tileDef > bestDef ||
      (tileDef === bestDef && stats.rangedHitPenaltyPct < bestPen)
    ) {
      bestDef = tileDef;
      bestPen = stats.rangedHitPenaltyPct;
    }
  }

  if (bestDef === Number.NEGATIVE_INFINITY) bestDef = 0;
  return { defBonus: bestDef, rangedHitPenaltyPct: bestPen, onHighGround };
}

function getUnitHighGround(state: GameState, unit: UnitInstance): boolean {
  if (!state.rules.enableV11Terrain) return false;
  return getUnitTiles(unit).some(
    (t) => getEffectiveTileType(state, t.x, t.y) === 'high_ground'
  );
}

function getClosestTilePair(
  a: UnitInstance,
  b: UnitInstance
): { from: GridPos; to: GridPos; distance: number } {
  const taList = getUnitTiles(a);
  const tbList = getUnitTiles(b);
  let bestDist = Number.POSITIVE_INFINITY;
  let bestFrom = taList[0];
  let bestTo = tbList[0];
  for (const ta of taList) {
    for (const tb of tbList) {
      const d = manhattanDistance(ta, tb);
      if (d < bestDist) {
        bestDist = d;
        bestFrom = ta;
        bestTo = tb;
      }
    }
  }
  return { from: bestFrom, to: bestTo, distance: bestDist };
}

// ---------------------------------------------------------------------------
// Aura Lookups
// ---------------------------------------------------------------------------

function hasGoddessInSameFlank(state: GameState, unit: UnitInstance): UnitInstance | null {
  const flank = getUnitPrimaryFlank(unit, state.flankColumns);
  for (const u of Object.values(state.units)) {
    if (
      isUnitActiveOnBoard(u) &&
      u.owner === unit.owner &&
      u.roleCategory === 'goddess' &&
      getUnitPrimaryFlank(u, state.flankColumns) === flank
    ) {
      return u;
    }
  }
  return null;
}

function hasUnitDefInFlank(
  state: GameState,
  defId: string,
  flank: FlankIndex,
  ownerFilter?: PlayerId
): boolean {
  return Object.values(state.units).some(
    (u) =>
      isUnitActiveOnBoard(u) &&
      u.defId === defId &&
      getUnitPrimaryFlank(u, state.flankColumns) === flank &&
      (ownerFilter === undefined || u.owner === ownerFilter)
  );
}

function hasEnemyMossiInFlank(state: GameState, unit: UnitInstance): boolean {
  const flank = getUnitPrimaryFlank(unit, state.flankColumns);
  const enemy: PlayerId = unit.owner === 'p1' ? 'p2' : 'p1';
  return hasUnitDefInFlank(state, 'MET-EXC-2', flank, enemy);
}

function hasEnemyRexStudioInFlank(state: GameState, unit: UnitInstance): boolean {
  const flank = getUnitPrimaryFlank(unit, state.flankColumns);
  const enemy: PlayerId = unit.owner === 'p1' ? 'p2' : 'p1';
  return hasUnitDefInFlank(state, 'APP-SIG-1', flank, enemy);
}

function hasFriendlyCraigySkyTagOnTarget(
  state: GameState,
  attacker: UnitInstance,
  defender: UnitInstance
): boolean {
  if (attacker.unitClass !== 'Long Distance' && attacker.unitClass !== 'Siege') {
    return false;
  }
  const attackerFlank = getUnitPrimaryFlank(attacker, state.flankColumns);
  return Object.values(state.units).some(
    (u) =>
      isUnitActiveOnBoard(u) &&
      u.owner === attacker.owner &&
      u.defId === 'APP-EXC-2' &&
      getUnitPrimaryFlank(u, state.flankColumns) === attackerFlank &&
      minUnitDistance(u, defender) <= 2
  );
}

function effectAppliesToUnit(
  state: GameState,
  eff: GameState['globalEffects'][number],
  unit: UnitInstance
): boolean {
  if (eff.remainingTurns <= 0) return false;
  const flank = getUnitPrimaryFlank(unit, state.flankColumns);
  if (eff.targetScope === 'global') return true;
  if (eff.targetScope === 'unit') return eff.targetUnitId === unit.instanceId;
  if (eff.targetScope === 'player') {
    if (eff.targetPlayer !== unit.owner) return false;
    if (eff.kind === 'ULTRA_MARGINS') return unit.isElite || unit.tier === 'Elite';
    return true;
  }
  if (eff.targetScope === 'flank') {
    return eff.targetPlayer === unit.owner && eff.targetFlank === flank;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Effective Stat Snapshot (for UI inspection & combat tests)
// ---------------------------------------------------------------------------

export interface EffectiveUnitStats {
  atk: number;
  def: number;
  hitBonusPct: number;
  critBonusPct: number;
  models: number;
  atkMultiplier: number;
  rageBaited: boolean;
  modifiers: string[];
}

export function computeEffectiveStats(
  state: GameState,
  unit: UnitInstance,
  options?: { isAttacking?: boolean; target?: UnitInstance }
): EffectiveUnitStats {
  const modifiers: string[] = [];
  const primaryFlank = getUnitPrimaryFlank(unit, state.flankColumns);
  let flatAtk = 0;
  let flatDef = 0;
  let pctAtkBonus = 0;
  let hitBonus = unit.hitBonusPct;
  let critBonus = 0;

  if (unit.hitBonusPct > 0) {
    modifiers.push(`Accuracy +${unit.hitBonusPct}%`);
  }

  // Live Market Meta — strictly Goddess ATK/DEF ONLY
  if (unit.roleCategory === 'goddess') {
    const marketMod = getGoddessMarketModifier(state.lockedMarketState, unit.faction);
    if (marketMod.atk !== 0 || marketMod.def !== 0) {
      flatAtk += marketMod.atk;
      flatDef += marketMod.def;
      modifiers.push(
        `Market (${marketMod.symbol}): ${marketMod.atk >= 0 ? '+' : ''}${marketMod.atk} ATK / ${marketMod.def >= 0 ? '+' : ''}${marketMod.def} DEF`
      );
    }
    if (unit.isHyperscale) {
      flatAtk += 2;
      flatDef += 2;
      modifiers.push('Hyperscale (+2 ATK/+2 DEF)');
    }
  }

  // Metty — The Algorithm stacks (squads)
  if (unit.algorithmAtkStacks !== 0) {
    flatAtk += unit.algorithmAtkStacks;
    modifiers.push(`The Algorithm (+${unit.algorithmAtkStacks} ATK)`);
  }
  if (unit.algorithmDefStacks !== 0) {
    flatDef -= unit.algorithmDefStacks;
    modifiers.push(`The Algorithm (-${unit.algorithmDefStacks} DEF)`);
  }

  // Closing Bell
  if (state.closingBellActive) {
    flatAtk += 1;
    critBonus += 4;
    modifiers.push('Closing Bell (+1 ATK / +4% Crit)');
  }

  // Appla — Premium Margins
  const pm = getPremiumMarginsBonuses(state, unit);
  flatAtk += pm.atk;
  flatDef += pm.def;
  modifiers.push(...pm.labels);

  // Unit-local effects
  for (const eff of unit.effects) {
    if (eff.remainingTurns <= 0) continue;
    if (typeof eff.atkDelta === 'number') flatAtk += eff.atkDelta;
    if (typeof eff.atkPctDelta === 'number') pctAtkBonus += eff.atkPctDelta;
    if (typeof eff.defDelta === 'number') flatDef += eff.defDelta;
    if (typeof eff.hitPctDelta === 'number') hitBonus += eff.hitPctDelta;
    if (typeof eff.critPctDelta === 'number') critBonus += eff.critPctDelta;
  }

  // Global/player/flank effects
  const formatEffectKind = (kind: string): string => {
    switch (kind) {
      case 'WALLED_GARDEN_DEF': return 'Walled Garden';
      case 'BOOST_POST_ATK': return 'Boost Post';
      case 'INDEXED_HIT': return 'Indexed';
      case 'BLACKWELL_ATK': return 'Blackwell Surge';
      case 'ULTRA_MARGINS': return 'Ultra Margins';
      case 'GUIDANCE_BEAT': return 'Guidance Beat';
      case 'GUIDANCE_MISS': return 'Guidance Miss';
      case 'DONT_BE_EVIL': return 'Dont Be Evil';
      case 'ANTITRUST_LAWSUIT': return 'Antitrust Lawsuit';
      case 'PREMIUM_MARGINS_P1': return 'Premium Margins';
      default:
        return kind
          .toLowerCase()
          .replace(/_/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase());
    }
  };
  for (const eff of state.globalEffects) {
    if (!effectAppliesToUnit(state, eff, unit)) continue;
    const label = formatEffectKind(eff.kind);
    if (typeof eff.atkDelta === 'number') {
      flatAtk += eff.atkDelta;
      modifiers.push(`${label} (${eff.atkDelta >= 0 ? '+' : ''}${eff.atkDelta} ATK)`);
    }
    if (typeof eff.atkPctDelta === 'number') {
      pctAtkBonus += eff.atkPctDelta;
      modifiers.push(`${label} (${eff.atkPctDelta >= 0 ? '+' : ''}${eff.atkPctDelta}% ATK)`);
    }
    if (typeof eff.defDelta === 'number') {
      flatDef += eff.defDelta;
      modifiers.push(`${label} (${eff.defDelta >= 0 ? '+' : ''}${eff.defDelta} DEF)`);
    }
    if (typeof eff.hitPctDelta === 'number') {
      hitBonus += eff.hitPctDelta;
      modifiers.push(`${label} (${eff.hitPctDelta >= 0 ? '+' : ''}${eff.hitPctDelta}% Hit)`);
    }
    if (typeof eff.critPctDelta === 'number') {
      critBonus += eff.critPctDelta;
      modifiers.push(`${label} (${eff.critPctDelta >= 0 ? '+' : ''}${eff.critPctDelta}% Crit)`);
    }
  }

  // Rex Studio — Blue Bubble (-1 ATK / -1 DEF to non-Elite enemies in flank)
  if (!isEliteOrLeader(unit) && hasEnemyRexStudioInFlank(state, unit)) {
    flatAtk -= 1;
    flatDef -= 1;
    modifiers.push('Blue Bubble (-1 ATK / -1 DEF)');
  }

  // Mossi — Rage Bait (+2 ATK, Effective DEF = 0)
  const rageBaited = !isLockdownImmune(unit) && hasEnemyMossiInFlank(state, unit);
  if (rageBaited) {
    flatAtk += 2;
    modifiers.push('Rage Bait (+2 ATK / DEF=0)');
  }

  // Friendly Executive Passives
  const enemy: PlayerId = unit.owner === 'p1' ? 'p2' : 'p1';
  if (hasUnitDefInFlank(state, 'MIC-EXC-1', primaryFlank, unit.owner)) {
    hitBonus += 11;
    modifiers.push('Cloud Services (+11% Hit)');
  }
  if (hasUnitDefInFlank(state, 'NIV-EXC-2', primaryFlank, unit.owner)) {
    critBonus += 8;
    modifiers.push('CUDA Lock-In (+8% Crit)');
  }
  if (hasUnitDefInFlank(state, 'MET-EXC-1', primaryFlank, enemy)) {
    // Boz applies against attackers hitting friendly units in Boz's flank — handled in forecastCombat
  }

  // Conditional combat ATK % bonuses
  const modelInfo = getSquadModelInfo(unit);
  if (options?.isAttacking) {
    const goddess = hasGoddessInSameFlank(state, unit);
    if (goddess && goddess.braveryFlankAtkBonusPct > 0) {
      pctAtkBonus += goddess.braveryFlankAtkBonusPct;
      modifiers.push(`Bravery (+${goddess.braveryFlankAtkBonusPct}% ATK)`);
    }

    if (hasTrait(unit, 'Charge') && unit.tilesMovedThisTurn >= 2) {
      pctAtkBonus += 15;
      modifiers.push('Charge (+15% ATK)');
      if (unit.defId === 'MET-CAV-3' && getAlgorithmFlankStacks(state, primaryFlank) >= 2) {
        pctAtkBonus += 15;
        modifiers.push('Open-Weights Llama (+15% Charge)');
      }
    }

    if (
      options.target &&
      (hasTrait(unit, 'Anti-large') || hasTrait(unit, 'Anti-Large')) &&
      options.target.isLarge
    ) {
      pctAtkBonus += 25;
      modifiers.push('Anti-Large (+25% ATK)');
    }

    if (
      options.target &&
      unit.defId === 'ALP-SPC-3' &&
      hasAlphaInMatch(state) &&
      (primaryFlank === state.monetizedFlank ||
        getUnitPrimaryFlank(options.target, state.flankColumns) === state.monetizedFlank)
    ) {
      pctAtkBonus += 20;
      modifiers.push('Project Zero (+20% ATK)');
    }
  }

  const effectiveAtk = Math.max(
    0,
    (unit.atk + flatAtk) * modelInfo.atkMultiplier * (1 + pctAtkBonus / 100)
  );
  const effectiveDef = rageBaited ? 0 : Math.max(0, unit.def + flatDef);

  return {
    atk: effectiveAtk,
    def: effectiveDef,
    hitBonusPct: hitBonus,
    critBonusPct: critBonus,
    models: modelInfo.models,
    atkMultiplier: modelInfo.atkMultiplier,
    rageBaited,
    modifiers,
  };
}

// ---------------------------------------------------------------------------
// Attack Legality & Combat Forecast
// ---------------------------------------------------------------------------

export function getEffectiveAttackRange(
  state: GameState,
  attacker: UnitInstance
): { min: number; max: number; highGroundBonusRange: number } {
  const bonusRange = state.rules.enableV11Terrain
    ? getHighGroundOffenseForUnit(state, attacker).bonusRange
    : 0;
  return {
    min: attacker.rangeMin,
    max: attacker.rangeMax + bonusRange,
    highGroundBonusRange: bonusRange,
  };
}

export function canUnitAttackCheck(
  state: GameState,
  attacker: UnitInstance
): ActionErrorCode | null {
  if (!isUnitActiveOnBoard(attacker)) return 'INVALID_UNIT';
  if (attacker.hasAttackedThisTurn || attacker.hasActivatedThisTurn) {
    return 'UNIT_ALREADY_ATTACKED';
  }
  if (isUnitFrozen(attacker)) return 'FROZEN';
  if (isUnitStunned(attacker)) return 'STUNNED';

  // Sundy — Don't Be Evil blocks ALL attacks for both players
  if (state.globalEffects.some((e) => e.kind === 'DONT_BE_EVIL' && e.remainingTurns > 0)) {
    return 'ATTACKS_BLOCKED';
  }

  // Craigy — Premium Only blocks non-Elite / non-leader units from attacking
  if (
    state.globalEffects.some((e) => e.kind === 'PREMIUM_ONLY' && e.remainingTurns > 0) &&
    !isEliteOrLeader(attacker)
  ) {
    return 'PREMIUM_ONLY_BLOCKED';
  }

  return null;
}

export function forecastCombat(
  state: GameState,
  attackerId: string,
  targetId: string
): CombatForecast {
  const attacker = state.units[attackerId];
  const target = state.units[targetId];

  const invalid = (reason: ActionErrorCode, losBlocked = false, dist = 0): CombatForecast => ({
    attackerId,
    targetId,
    canAttack: false,
    reason,
    distance: dist,
    isRanged: false,
    isSiege: false,
    hitPct: 0,
    critPct: 0,
    baseDamage: 0,
    expectedDamage: 0,
    critDamage: 0,
    isLethal: false,
    critIsLethal: false,
    terrainDefBonus: 0,
    terrainHitPenaltyPct: 0,
    highGroundModifierPct: 0,
    highGroundRangeBonus: 0,
    losBlocked,
    modifiers: [reason],
  });

  if (!attacker || !target || !isUnitActiveOnBoard(attacker) || !isUnitActiveOnBoard(target)) {
    return invalid('INVALID_TARGET');
  }
  if (attacker.owner === target.owner) {
    return invalid('INVALID_TARGET');
  }

  const pair = getClosestTilePair(attacker, target);
  const distance = pair.distance;

  const isSiege = attacker.unitClass === 'Siege' || hasTrait(attacker, 'Siege');
  const isMissile = attacker.unitClass === 'Long Distance' || hasTrait(attacker, 'Missile');
  const isSpecialForces = attacker.unitClass === 'Special Forces';
  const isRanged = isMissile || isSpecialForces || (!isSiege && distance > 1);

  const atkBlockReason = canUnitAttackCheck(state, attacker);
  const skyTagActive = hasFriendlyCraigySkyTagOnTarget(state, attacker, target);
  const effectiveRange = getEffectiveAttackRange(state, attacker);

  // Range check (bypassed by Craigy SkyTag for Long Distance & Siege in Craigy's flank)
  const inRange =
    skyTagActive || (distance >= effectiveRange.min && distance <= effectiveRange.max);

  // FoW visibility check (SkyTag also reveals target)
  const visible =
    !state.rules.fogOfWarActive ||
    skyTagActive ||
    isUnitVisibleToPlayer(state, attacker.owner, target);

  // Line of sight check (Wall blocks Ranged/SF/non-Siege; Siege arcs over)
  const losBlocked =
    state.rules.enableV11Terrain &&
    !isSiege &&
    distance > 1 &&
    !hasLineOfSight(state, pair.from, pair.to);

  // Compute damage & hit% even when previewing out-of-turn/blocked if valid target
  const atkStats = computeEffectiveStats(state, attacker, { isAttacking: true, target });
  const defStats = computeEffectiveStats(state, target);
  const cover = getBestDefenderCover(state, target);

  const atkHigh = getUnitHighGround(state, attacker);
  const defHigh = getUnitHighGround(state, target);
  const hgOffense = state.rules.enableV11Terrain
    ? getHighGroundOffenseForUnit(state, attacker)
    : { bonusRange: 0, bonusHitPct: 0, visionBonus: 0, clearOverlooksAdjacentCover: false };
  const hgTargetCheck =
    state.rules.enableV11Terrain && defHigh
      ? canUnitTargetHighGroundDefender(state, attacker, target)
      : { allowed: true, reason: 'target_not_on_high_ground' };

  const modifiers = [...atkStats.modifiers];
  if (skyTagActive) modifiers.push('SkyTag (range & FoW bypass)');
  if (hgOffense.bonusRange > 0) modifiers.push(`High Ground (+${hgOffense.bonusRange} Range)`);
  if (!hgTargetCheck.allowed) {
    modifiers.push('High Ground — Melee must demolish building');
  }

  // Effective DEF incl. terrain cover (unless Mossi Rage Bait sets Effective DEF = 0!)
  let terrainDefBonus = cover.defBonus;
  if (state.rules.enableV11Terrain && defHigh && !atkHigh) {
    terrainDefBonus += 1;
    modifiers.push('High Ground Defender (+1 DEF)');
  }

  let effectiveDef = defStats.rageBaited ? 0 : Math.max(0, defStats.def + terrainDefBonus);

  // Armor-Piercing ignores 50% Effective DEF (rounded down)
  const isAp = hasTrait(attacker, 'AP') || hasTrait(attacker, 'Armor-Piercing');
  if (isAp) {
    const ignored = Math.floor(effectiveDef * 0.5);
    effectiveDef = effectiveDef - ignored;
    modifiers.push(`Armor-Piercing (-${ignored} DEF)`);
  }

  // Mitigation multiplier (Shield / Azure Firewall / Ceramic Shieldwall)
  let mitigationMult = 1.0;
  const targetHasShield = hasTrait(target, 'Shield');
  if (isSiege && target.defId === 'MIC-TNK-3') {
    mitigationMult *= 0.5;
    modifiers.push('Azure Firewall (-50% Siege dmg)');
  } else if (targetHasShield && (isMissile || isSiege)) {
    mitigationMult *= 0.75;
    modifiers.push('Shield (-25% Missile/Siege dmg)');
  }

  if (target.defId === 'APP-TNK-3' && !target.firstEngagementDamageReduced) {
    mitigationMult *= 0.5;
    modifiers.push('Ceramic Shieldwall (-50% first hit)');
  }

  const baseDamage = Math.max(1, Math.round((atkStats.atk - effectiveDef) * mitigationMult));
  const critDamage = Math.max(1, Math.round(baseDamage * 1.5));

  // Hit % Calculation
  const attackerFlank = getUnitPrimaryFlank(attacker, state.flankColumns);
  const defenderFlank = getUnitPrimaryFlank(target, state.flankColumns);
  const zeroPrivacyActive = hasUnitDefInFlank(state, 'ALP-EXC-2', attackerFlank);

  let terrainHitPenaltyPct = 0;
  let highGroundModifierPct = 0;
  let hitPct: number;

  if (zeroPrivacyActive) {
    hitPct = 100;
    modifiers.push('Zero Privacy (100% Hit)');
  } else {
    if (isSiege) {
      const falloff = skyTagActive ? 0 : Math.max(0, distance - 4) * 4;
      hitPct = 70 - falloff;
    } else if (isRanged) {
      const perTile = attacker.defId === 'NIV-RNG-3' ? 4 : 8;
      const falloff = skyTagActive ? 0 : Math.max(0, distance - 2) * perTile;
      hitPct = 80 - falloff;
      if (attacker.defId === 'NIV-RNG-3' && distance > 2) {
        modifiers.push('Ray-Trace Sniper (-4%/tile)');
      }
    } else {
      hitPct = 80;
    }

    // CANON FIX #1 & #2: Terrain Hit Penalty applies to Ranged & Siege ONLY;
    // ALP-RNG-3 (Street View Marksman) ignores both Grove (-10%) and Rubble (-15%).
    if ((isRanged || isSiege) && cover.rangedHitPenaltyPct !== 0) {
      if (attacker.defId === 'ALP-RNG-3') {
        modifiers.push('Street View Marksman (ignores cover penalty)');
      } else {
        terrainHitPenaltyPct = cover.rangedHitPenaltyPct;
        hitPct += terrainHitPenaltyPct;
        modifiers.push(`Terrain Cover (${terrainHitPenaltyPct}% Hit)`);
      }
    }

    // High-Ground v2.1 offense bonus (+5% Hit & +1 Range for qualifying ranged units firing FROM high ground)
    if (state.rules.enableV11Terrain && hgOffense.bonusHitPct > 0) {
      highGroundModifierPct = hgOffense.bonusHitPct;
      hitPct += hgOffense.bonusHitPct;
      modifiers.push(`High Ground (+${hgOffense.bonusHitPct}% Hit)`);
    }

    if (hasTrait(attacker, 'Precise')) {
      hitPct += 10;
      modifiers.push('Precise (+10% Hit)');
    }

    // Attacker hit bonuses/penalties (includes ALP-RNG hitBonusPct, Indexed +20%,
    // Cloud Services +11%, Guidance Beat +10% / Miss -5%)
    hitPct += atkStats.hitBonusPct;

    // Boz — Reality Distortion (-12% Hit when attacking friendlies in Boz's flank)
    if (hasUnitDefInFlank(state, 'MET-EXC-1', defenderFlank, target.owner)) {
      hitPct -= 12;
      modifiers.push('Reality Distortion (-12% Hit)');
    }

    hitPct = Math.max(35, Math.min(100, Math.round(hitPct)));
  }

  // Crit % Calculation
  const isPrecise = hasTrait(attacker, 'Precise');
  let critPct = isPrecise ? 12 : 6;
  critPct += atkStats.critBonusPct;

  if (
    state.rules.enableV11Terrain &&
    getEffectiveTileType(state, pair.from.x, pair.from.y) === 'hazard_volatility_rift'
  ) {
    critPct += 10;
    modifiers.push('Volatility Rift (+10% Crit)');
  }
  critPct = Math.max(0, Math.min(100, critPct));

  const expectedDamage =
    (hitPct / 100) * (((100 - critPct) / 100) * baseDamage + (critPct / 100) * critDamage);

  let canAttack = true;
  let reason: ActionErrorCode | undefined;
  if (atkBlockReason) {
    canAttack = false;
    reason = atkBlockReason;
  } else if (!inRange) {
    canAttack = false;
    reason = 'OUT_OF_RANGE';
  } else if (!visible) {
    canAttack = false;
    reason = 'TARGET_CONCEALED';
  } else if (!hgTargetCheck.allowed) {
    canAttack = false;
    reason = 'HIGH_GROUND_TARGET_BLOCKED';
  } else if (losBlocked) {
    canAttack = false;
    reason = 'LINE_OF_SIGHT_BLOCKED';
  }

  return {
    attackerId,
    targetId,
    canAttack,
    reason,
    distance,
    isRanged,
    isSiege,
    hitPct,
    critPct,
    baseDamage,
    expectedDamage: Math.round(expectedDamage * 100) / 100,
    critDamage,
    isLethal: baseDamage >= target.hp,
    critIsLethal: critDamage >= target.hp,
    terrainDefBonus,
    terrainHitPenaltyPct,
    highGroundModifierPct,
    highGroundRangeBonus: hgOffense.bonusRange,
    losBlocked,
    modifiers,
  };
}

export function getAttackableTargets(
  state: GameState,
  attackerId: string
): CombatForecast[] {
  const attacker = state.units[attackerId];
  if (!attacker || !isUnitActiveOnBoard(attacker)) return [];
  if (canUnitAttackCheck(state, attacker) !== null) return [];

  const effectiveRange = getEffectiveAttackRange(state, attacker);
  const isLongOrSiege = attacker.unitClass === 'Long Distance' || attacker.unitClass === 'Siege';
  const attackerFlank = getUnitPrimaryFlank(attacker, state.flankColumns);
  const friendlyCraigy = isLongOrSiege
    ? Object.values(state.units).find(
        (u) =>
          isUnitActiveOnBoard(u) &&
          u.owner === attacker.owner &&
          u.defId === 'APP-EXC-2' &&
          getUnitPrimaryFlank(u, state.flankColumns) === attackerFlank
      ) ?? null
    : null;

  const results: CombatForecast[] = [];
  for (const target of Object.values(state.units)) {
    if (!isUnitActiveOnBoard(target) || target.owner === attacker.owner) continue;
    const dist = minUnitDistance(attacker, target);
    const inRange = dist >= effectiveRange.min && dist <= effectiveRange.max;
    if (!inRange) {
      if (!friendlyCraigy || minUnitDistance(friendlyCraigy, target) > 2) continue;
    }
    const fc = forecastCombat(state, attackerId, target.instanceId);
    if (fc.canAttack) results.push(fc);
  }
  results.sort((a, b) => a.distance - b.distance || a.targetId.localeCompare(b.targetId));
  return results;
}

export interface DemolishStructureForecast {
  canDemolish: boolean;
  reason?: ActionErrorCode;
  x: number;
  y: number;
  structure: HighGroundStructureState | null;
  distance: number;
  willCollapse: boolean;
  unitsOnTile: UnitInstance[];
  fallPreview: CollapseFallPenaltyResult[];
}

export function forecastDemolishStructure(
  state: GameState,
  attackerId: string,
  targetX: number,
  targetY: number
): DemolishStructureForecast {
  const empty = (reason: ActionErrorCode, distance = 0): DemolishStructureForecast => ({
    canDemolish: false,
    reason,
    x: targetX,
    y: targetY,
    structure: null,
    distance,
    willCollapse: false,
    unitsOnTile: [],
    fallPreview: [],
  });

  if (!state.rules.enableV11Terrain) {
    return empty('NOT_ACTIVE_HIGH_GROUND');
  }
  const attacker = state.units[attackerId];
  if (!attacker || !isUnitActiveOnBoard(attacker)) {
    return empty('INVALID_UNIT');
  }
  if (targetX < 0 || targetY < 0 || targetX >= state.cols || targetY >= state.rows) {
    return empty('OUT_OF_BOUNDS');
  }
  if (!isTileActiveHighGround(state, targetX, targetY)) {
    return empty('NOT_ACTIVE_HIGH_GROUND');
  }
  const structure = getHighGroundStructureAt(state, targetX, targetY);
  if (!structure) {
    return empty('NOT_ACTIVE_HIGH_GROUND');
  }

  const attackerTiles = getUnitTiles(attacker);
  if (attackerTiles.some((t) => t.x === targetX && t.y === targetY)) {
    return empty('INVALID_TARGET');
  }

  let bestFrom = attackerTiles[0];
  let distance = Number.POSITIVE_INFINITY;
  for (const t of attackerTiles) {
    const d = manhattanDistance(t, { x: targetX, y: targetY });
    if (d < distance) {
      distance = d;
      bestFrom = t;
    }
  }

  const unitsOnTile = Object.values(state.units).filter(
    (u) =>
      isUnitActiveOnBoard(u) &&
      getUnitTiles(u).some((t) => t.x === targetX && t.y === targetY)
  );
  const willCollapse = structure.structureHp <= 1;
  const fallPreview = willCollapse
    ? unitsOnTile.map((u) => computeCollapseFallPenalty(toHighGroundUnitAdapter(u), HIGH_GROUND_RULES))
    : [];

  const atkBlockReason = canUnitAttackCheck(state, attacker);
  const effectiveRange = getEffectiveAttackRange(state, attacker);
  const isSiege = attacker.unitClass === 'Siege' || hasTrait(attacker, 'Siege');
  const inRange = distance >= effectiveRange.min && distance <= effectiveRange.max;
  const visible =
    !state.rules.fogOfWarActive ||
    isTileVisibleToPlayer(state, attacker.owner, { x: targetX, y: targetY });
  const losBlocked =
    !isSiege && distance > 1 && !hasLineOfSight(state, bestFrom, { x: targetX, y: targetY });

  let canDemolish = true;
  let reason: ActionErrorCode | undefined;
  if (atkBlockReason) {
    canDemolish = false;
    reason = atkBlockReason;
  } else if (!inRange) {
    canDemolish = false;
    reason = 'OUT_OF_RANGE';
  } else if (!visible) {
    canDemolish = false;
    reason = 'TARGET_CONCEALED';
  } else if (losBlocked) {
    canDemolish = false;
    reason = 'LINE_OF_SIGHT_BLOCKED';
  }

  return {
    canDemolish,
    reason,
    x: targetX,
    y: targetY,
    structure,
    distance,
    willCollapse,
    unitsOnTile,
    fallPreview,
  };
}

export function getDemolishableHighGroundTargets(
  state: GameState,
  attackerId: string
): DemolishStructureForecast[] {
  if (!state.rules.enableV11Terrain) return [];
  const attacker = state.units[attackerId];
  if (!attacker || !isUnitActiveOnBoard(attacker)) return [];
  if (canUnitAttackCheck(state, attacker) !== null) return [];

  const seen = new Set<string>();
  const results: DemolishStructureForecast[] = [];

  const checkCoord = (x: number, y: number) => {
    const key = `${x},${y}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (!isTileActiveHighGround(state, x, y)) return;
    const fc = forecastDemolishStructure(state, attackerId, x, y);
    if (fc.canDemolish) results.push(fc);
  };

  if (state.highGroundStructures) {
    for (const s of Object.values(state.highGroundStructures)) {
      if (s.isHighGround && s.damageState !== 'collapsed' && s.structureHp > 0) {
        checkCoord(s.x, s.y);
      }
    }
  }
  for (let y = 0; y < state.rows; y++) {
    for (let x = 0; x < state.cols; x++) {
      if (state.tiles[y]?.[x] === 'high_ground') {
        checkCoord(x, y);
      }
    }
  }

  results.sort((a, b) => a.distance - b.distance || a.y - b.y || a.x - b.x);
  return results;
}

export interface AttackResolution {
  forecast: CombatForecast;
  hitRoll: number;
  critRoll: number | null;
  didHit: boolean;
  isCrit: boolean;
  damageDealt: number;
  cursor: RngCursor;
}

/**
 * Pure deterministic dice resolution for a validated combat forecast.
 * Advances `mission_rng` strictly in order: hitRoll (1-100), then critRoll (1-100) if hit.
 */
export function resolveCombatRoll(
  forecast: CombatForecast,
  cursor: RngCursor
): AttackResolution {
  const hitStep = rollD100(cursor);
  const hitRoll = hitStep.value;
  let nextCursor = hitStep.cursor;

  if (hitRoll > forecast.hitPct) {
    return {
      forecast,
      hitRoll,
      critRoll: null,
      didHit: false,
      isCrit: false,
      damageDealt: 0,
      cursor: nextCursor,
    };
  }

  const critStep = rollD100(nextCursor);
  const critRoll = critStep.value;
  nextCursor = critStep.cursor;

  const isCrit = critRoll <= forecast.critPct;
  const damageDealt = isCrit ? forecast.critDamage : forecast.baseDamage;

  return {
    forecast,
    hitRoll,
    critRoll,
    didHit: true,
    isCrit,
    damageDealt,
    cursor: nextCursor,
  };
}

/**
 * True-damage helper (ignores DEF, Shield, Ceramic Shieldwall, and Terrain DEF).
 */
export function computeTrueDamage(flatOrMaxHp: number, pct?: number): number {
  if (pct === undefined) {
    return Math.max(0, Math.round(flatOrMaxHp));
  }
  const scaled = Math.round(flatOrMaxHp) * Math.round(pct);
  return Math.max(1, Math.floor((scaled + 99) / 100));
}
