/**
 * Nasdaqia Tactics Online — High-Ground v2.1 Typed Integration Bridge
 *
 * Wraps the canonical drop-in `highGroundMechanics.js` module and
 * `public/data/high_ground_rules.json` single source of truth so movement,
 * combat, FoW, demolition, AI, rendering, and UI all share identical math.
 */

import highGroundRulesJson from '../../public/data/high_ground_rules.json';
import {
  DEFAULT_HIGH_GROUND_RULES,
  applyStructureHit,
  canTargetUnitOnHighGround,
  computeCollapseFallPenalty,
  createHighGroundTile,
  getHighGroundMoveCost,
  getHighGroundOffenseMods,
  getStructureState,
  isActiveHighGround,
  isRangedQualifier,
  normalizeUnitType,
  shouldShowHighGroundBadge,
  type ApplyStructureHitResult,
  type CollapseFallPenaltyResult,
  type HighGroundOffenseMods,
  type HighGroundRules,
  type HighGroundTargetingResult,
  type HighGroundUnitLike,
} from './highGroundMechanics.js';
import type {
  GameState,
  HighGroundDamageState,
  HighGroundStructureState,
  HighGroundThemeId,
  UnitInstance,
} from './types';

export const HIGH_GROUND_RULES: Readonly<HighGroundRules> = highGroundRulesJson as HighGroundRules;

export {
  DEFAULT_HIGH_GROUND_RULES,
  applyStructureHit,
  canTargetUnitOnHighGround,
  computeCollapseFallPenalty,
  createHighGroundTile,
  getHighGroundMoveCost,
  getHighGroundOffenseMods,
  getStructureState,
  isActiveHighGround,
  isRangedQualifier,
  normalizeUnitType,
  shouldShowHighGroundBadge,
};

export type {
  ApplyStructureHitResult,
  CollapseFallPenaltyResult,
  HighGroundOffenseMods,
  HighGroundRules,
  HighGroundTargetingResult,
  HighGroundUnitLike,
};

import { normalizeMapId } from './seasonal';

const MAP_HIGH_GROUND_THEMES: Readonly<Record<string, HighGroundThemeId>> = {
  small_silicon_strip: 'hg_office',
  small_data_center_bridges: 'hg_datacenter',
  small_christmas_village: 'hg_cv_chalet',
  medium_cloud_campus: 'cc_hg_brick_hall',
  large_fab_foundry: 'hg_datacenter',
  large_metaverse_plaza: 'hg_datacenter',
  medium_ipo_trading_floor: 'hg_retail',
  small_garage_startup: 'hg_retail',
  medium_antitrust_canyon: 'hg_office',
  medium_polar_express_depot: 'hg_pe_station',
  medium_new_years_2027: 'hg_office',
  large_wall_street_corridor: 'hg_office',
  large_north_pole: 'hg_np_workshop',
};

export function getHighGroundThemeForMap(mapId: string): HighGroundThemeId {
  return MAP_HIGH_GROUND_THEMES[normalizeMapId(mapId)] ?? 'hg_office';
}

export function highGroundKey(x: number, y: number): string {
  return `${x},${y}`;
}

function getFootprintTilesForUnit(unit: Pick<UnitInstance, 'x' | 'y' | 'footprint'>) {
  if (unit.footprint === '2x2') {
    return [
      { x: unit.x, y: unit.y },
      { x: unit.x + 1, y: unit.y },
      { x: unit.x, y: unit.y + 1 },
      { x: unit.x + 1, y: unit.y + 1 },
    ];
  }
  return [{ x: unit.x, y: unit.y }];
}

/**
 * Adapts a `UnitInstance` into the role/range shape expected by `highGroundMechanics.js`.
 * Critically maps game `unitClass` `'Long Distance'` -> `'long_range'`,
 * `'Special Forces'` -> `'special_forces'`, `'Siege'` -> `'siege'`, `'Signature'` -> `'signature'`.
 */
export function toHighGroundUnitAdapter(
  unit: Pick<UnitInstance, 'instanceId' | 'unitClass' | 'roleCategory' | 'rangeMax' | 'hp' | 'maxHp'>
): HighGroundUnitLike {
  let type: string = unit.unitClass;
  if (unit.unitClass === 'Long Distance') type = 'long_range';
  else if (unit.unitClass === 'Special Forces') type = 'special_forces';
  else if (unit.unitClass === 'Siege') type = 'siege';
  else if (unit.unitClass === 'Signature' || unit.roleCategory === 'signature') type = 'signature';

  return {
    id: unit.instanceId,
    type,
    role: unit.roleCategory,
    class: unit.unitClass,
    range: unit.rangeMax,
    baseRange: unit.rangeMax,
    isSignature: unit.roleCategory === 'signature' || unit.unitClass === 'Signature',
    hp: unit.hp,
    maxHp: unit.maxHp,
  };
}

export function createHighGroundStructureState(
  x: number,
  y: number,
  theme: HighGroundThemeId,
  structureHp?: number
): HighGroundStructureState {
  const obj = createHighGroundTile({
    id: `hg_${x}_${y}`,
    theme,
    structureHp,
    rules: HIGH_GROUND_RULES,
  });
  return {
    id: obj.id ?? `hg_${x}_${y}`,
    x,
    y,
    theme,
    structureHp: obj.structureHp,
    maxStructureHp: obj.maxStructureHp,
    damageState: obj.damageState as HighGroundDamageState,
    spriteKey: obj.spriteKey,
    type: obj.type === 'rubble' ? 'rubble' : 'high_ground',
    isHighGround: obj.isHighGround,
    passableLowCover: obj.passableLowCover,
  };
}

export function buildInitialHighGroundStructures(
  mapId: string,
  tiles: readonly (readonly string[])[],
  enableV11Terrain: boolean,
  tileThemeOverrides?: Readonly<Record<string, HighGroundThemeId>>
): Record<string, HighGroundStructureState> {
  const out: Record<string, HighGroundStructureState> = {};
  if (!enableV11Terrain) return out;
  const theme = getHighGroundThemeForMap(mapId);
  for (let y = 0; y < tiles.length; y++) {
    const row = tiles[y];
    for (let x = 0; x < row.length; x++) {
      if (row[x] === 'high_ground') {
        const key = highGroundKey(x, y);
        const tileTheme = tileThemeOverrides?.[key] ?? theme;
        out[key] = createHighGroundStructureState(x, y, tileTheme);
      }
    }
  }
  return out;
}

/**
 * Looks up the high-ground structure metadata at `(x, y)`.
 * Synthesizes a default intact structure when tests/sandboxes mutate `state.tiles[y][x] = 'high_ground'`
 * directly without calling `createInitialState`.
 */
export function getHighGroundStructureAt(
  state: Pick<GameState, 'tiles' | 'rules' | 'mapId' | 'highGroundStructures'>,
  x: number,
  y: number
): HighGroundStructureState | null {
  if (!state?.rules?.enableV11Terrain) return null;
  const existing = state.highGroundStructures?.[highGroundKey(x, y)];
  if (existing) return existing;
  if (state.tiles?.[y]?.[x] === 'high_ground') {
    return createHighGroundStructureState(x, y, getHighGroundThemeForMap(state.mapId));
  }
  return null;
}

export function isTileActiveHighGround(
  state: Pick<GameState, 'tiles' | 'rules' | 'mapId' | 'highGroundStructures'>,
  x: number,
  y: number
): boolean {
  if (!state?.rules?.enableV11Terrain) return false;
  const st = getHighGroundStructureAt(state, x, y);
  return isActiveHighGround(st);
}

export function getUnitActiveHighGroundTile(
  state: Pick<GameState, 'tiles' | 'rules' | 'mapId' | 'highGroundStructures'>,
  unit: Pick<UnitInstance, 'x' | 'y' | 'footprint'>
): HighGroundStructureState | null {
  if (!state?.rules?.enableV11Terrain) return null;
  for (const pos of getFootprintTilesForUnit(unit)) {
    const st = getHighGroundStructureAt(state, pos.x, pos.y);
    if (st && isActiveHighGround(st)) {
      return st;
    }
  }
  return null;
}

export function shouldShowUnitHighGroundBadge(
  state: Pick<GameState, 'tiles' | 'rules' | 'mapId' | 'highGroundStructures'>,
  unit: UnitInstance | null | undefined
): boolean {
  if (!unit || !state?.rules?.enableV11Terrain) return false;
  const hgTile = getUnitActiveHighGroundTile(state, unit);
  return shouldShowHighGroundBadge(toHighGroundUnitAdapter(unit), hgTile);
}

export function getHighGroundOffenseForUnit(
  state: Pick<GameState, 'tiles' | 'rules' | 'mapId' | 'highGroundStructures'>,
  unit: UnitInstance
): HighGroundOffenseMods {
  if (!state?.rules?.enableV11Terrain) {
    return {
      bonusRange: 0,
      bonusHitPct: 0,
      visionBonus: 0,
      clearOverlooksAdjacentCover: false,
    };
  }
  const hgTile = getUnitActiveHighGroundTile(state, unit);
  return getHighGroundOffenseMods({
    attacker: toHighGroundUnitAdapter(unit),
    attackerTile: hgTile,
    rules: HIGH_GROUND_RULES,
  });
}

export function canUnitTargetHighGroundDefender(
  state: Pick<GameState, 'tiles' | 'rules' | 'mapId' | 'highGroundStructures'>,
  attacker: UnitInstance,
  defender: UnitInstance
): HighGroundTargetingResult {
  if (!state.rules.enableV11Terrain) {
    return { allowed: true, reason: 'v11_terrain_disabled' };
  }
  const defTile = getUnitActiveHighGroundTile(state, defender);
  return canTargetUnitOnHighGround({
    attacker: toHighGroundUnitAdapter(attacker),
    defenderTile: defTile,
    rules: HIGH_GROUND_RULES,
  });
}
