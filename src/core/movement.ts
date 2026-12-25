/**
 * Nasdaqia Tactics Online v1 — Canonical Movement, Footprint & Terrain Math
 *
 * Enforces every canon-vs-prototype fix:
 * 1. `grove` = -10% Hit / +1 DEF; `rubble` = -15% Hit / +2 DEF.
 * 2. Exact integer Road (`=`) movement: `1 MOV` cost + `+1` starting bonus MOV
 *    if any of the unit's starting tiles is Road.
 * 3. `exchange_point.def_bonus = 0`.
 * 4. True `2x2` Signature anchor/footprint, all-4-tile passability/blocking,
 *    highest-cost newly-entered step rule, single flank-crossing toll on anchor.
 * 5. Hard exit locks (Bucky `CUDA Lock-In` symmetric > Alpha Bot `Web Crawling`
 *    enemy-only) strictly override toll waivers (`Alpha Bot`, `Metaverse Pivot`).
 * 6. v1.1+ terrain extensions (`high_ground` climb=2/down=1, `hazard_*`, `wall`)
 *    cleanly degrade when `rules.enableV11Terrain === false`.
 */

import { HIGH_GROUND_RULES, getHighGroundMoveCost } from './highGround';
import type {
  ActionErrorCode,
  FlankIndex,
  Footprint,
  GameState,
  GridPos,
  PlayerId,
  TileType,
  UnitInstance,
} from './types';

export interface CanonicalTerrainStats {
  movCost: number | null;
  startOnRoadBonusMov: number;
  defBonus: number;
  rangedHitPenaltyPct: number;
  critBonusPct: number;
  concealsInFow: boolean;
  passable: boolean;
  blocksLos: boolean;
  isHighGround: boolean;
  isHazard: boolean;
}

export const FLANK_CROSSING_MOV_TOLL = 3;

export function hasAlphaInMatch(
  state: Pick<GameState, 'players'> | null | undefined
): boolean {
  if (!state) return false;
  return state.players.p1.faction === 'Alpha' || state.players.p2.faction === 'Alpha';
}

export const CANON_TERRAIN_STATS: Readonly<Record<TileType, CanonicalTerrainStats>> = {
  plain: {
    movCost: 1,
    startOnRoadBonusMov: 0,
    defBonus: 0,
    rangedHitPenaltyPct: 0,
    critBonusPct: 0,
    concealsInFow: false,
    passable: true,
    blocksLos: false,
    isHighGround: false,
    isHazard: false,
  },
  road: {
    movCost: 1,
    startOnRoadBonusMov: 1,
    defBonus: 0,
    rangedHitPenaltyPct: 0,
    critBonusPct: 0,
    concealsInFow: false,
    passable: true,
    blocksLos: false,
    isHighGround: false,
    isHazard: false,
  },
  grove: {
    movCost: 2,
    startOnRoadBonusMov: 0,
    defBonus: 1,
    rangedHitPenaltyPct: -10,
    critBonusPct: 0,
    concealsInFow: true,
    passable: true,
    blocksLos: false,
    isHighGround: false,
    isHazard: false,
  },
  rubble: {
    movCost: 2,
    startOnRoadBonusMov: 0,
    defBonus: 2,
    rangedHitPenaltyPct: -15,
    critBonusPct: 0,
    concealsInFow: true,
    passable: true,
    blocksLos: false,
    isHighGround: false,
    isHazard: false,
  },
  river: {
    movCost: null,
    startOnRoadBonusMov: 0,
    defBonus: 0,
    rangedHitPenaltyPct: 0,
    critBonusPct: 0,
    concealsInFow: false,
    passable: false,
    blocksLos: false,
    isHighGround: false,
    isHazard: false,
  },
  bridge: {
    movCost: 1,
    startOnRoadBonusMov: 0,
    defBonus: 0,
    rangedHitPenaltyPct: 0,
    critBonusPct: 0,
    concealsInFow: false,
    passable: true,
    blocksLos: false,
    isHighGround: false,
    isHazard: false,
  },
  exchange_point: {
    movCost: 1,
    startOnRoadBonusMov: 0,
    defBonus: 0,
    rangedHitPenaltyPct: 0,
    critBonusPct: 0,
    concealsInFow: false,
    passable: true,
    blocksLos: false,
    isHighGround: false,
    isHazard: false,
  },
  wall: {
    movCost: null,
    startOnRoadBonusMov: 0,
    defBonus: 0,
    rangedHitPenaltyPct: 0,
    critBonusPct: 0,
    concealsInFow: false,
    passable: false,
    blocksLos: true,
    isHighGround: false,
    isHazard: false,
  },
  high_ground: {
    movCost: 2,
    startOnRoadBonusMov: 0,
    defBonus: 1,
    rangedHitPenaltyPct: 0,
    critBonusPct: 0,
    concealsInFow: false,
    passable: true,
    blocksLos: false,
    isHighGround: true,
    isHazard: false,
  },
  flank_border: {
    movCost: 1,
    startOnRoadBonusMov: 0,
    defBonus: 0,
    rangedHitPenaltyPct: 0,
    critBonusPct: 0,
    concealsInFow: false,
    passable: true,
    blocksLos: false,
    isHighGround: false,
    isHazard: false,
  },
  hazard_cable_pit: {
    movCost: 2,
    startOnRoadBonusMov: 0,
    defBonus: -1,
    rangedHitPenaltyPct: 0,
    critBonusPct: 0,
    concealsInFow: false,
    passable: true,
    blocksLos: false,
    isHighGround: false,
    isHazard: true,
  },
  hazard_server_vent: {
    movCost: 1,
    startOnRoadBonusMov: 0,
    defBonus: 0,
    rangedHitPenaltyPct: -5,
    critBonusPct: 0,
    concealsInFow: false,
    passable: true,
    blocksLos: false,
    isHighGround: false,
    isHazard: true,
  },
  hazard_litigation: {
    movCost: 2,
    startOnRoadBonusMov: 0,
    defBonus: 0,
    rangedHitPenaltyPct: 0,
    critBonusPct: 0,
    concealsInFow: false,
    passable: true,
    blocksLos: false,
    isHighGround: false,
    isHazard: true,
  },
  hazard_construction: {
    movCost: 2,
    startOnRoadBonusMov: 0,
    defBonus: 1,
    rangedHitPenaltyPct: -5,
    critBonusPct: 0,
    concealsInFow: false,
    passable: true,
    blocksLos: false,
    isHighGround: false,
    isHazard: true,
  },
  hazard_volatility_rift: {
    movCost: 1,
    startOnRoadBonusMov: 0,
    defBonus: -1,
    rangedHitPenaltyPct: 0,
    critBonusPct: 10,
    concealsInFow: false,
    passable: true,
    blocksLos: false,
    isHighGround: false,
    isHazard: true,
  },
};

export function getEffectiveTileType(state: GameState, x: number, y: number): TileType | null {
  if (x < 0 || y < 0 || x >= state.cols || y >= state.rows) {
    return null;
  }
  const raw = state.tiles[y]?.[x];
  if (!raw) return null;
  if (!state.rules.enableV11Terrain) {
    if (
      raw === 'high_ground' ||
      raw === 'hazard_cable_pit' ||
      raw === 'hazard_server_vent' ||
      raw === 'hazard_litigation' ||
      raw === 'hazard_construction' ||
      raw === 'hazard_volatility_rift'
    ) {
      return 'plain';
    }
  }
  return raw;
}

export function getEffectiveTerrainStats(
  state: GameState,
  x: number,
  y: number
): CanonicalTerrainStats {
  const t = getEffectiveTileType(state, x, y);
  if (!t) {
    return CANON_TERRAIN_STATS.wall;
  }
  const base = CANON_TERRAIN_STATS[t];
  if (t === 'wall' && !state.rules.enableV11Terrain) {
    return { ...base, blocksLos: false };
  }
  return base;
}

// ---------------------------------------------------------------------------
// Coordinates, Flanks & Footprints
// ---------------------------------------------------------------------------

export function getOpponent(player: PlayerId): PlayerId {
  return player === 'p1' ? 'p2' : 'p1';
}

export function manhattanDistance(a: GridPos, b: GridPos): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function getFlankForX(
  x: number,
  flankColumns: [[number, number], [number, number], [number, number]]
): FlankIndex {
  if (x <= flankColumns[0][1]) return 0;
  if (x <= flankColumns[1][1]) return 1;
  return 2;
}

/**
 * Returns true if a `2x2` footprint anchored at `x` spans across two different
 * flanks (i.e. sits in between a flank border). 1x1 units never straddle.
 */
export function isFootprintStraddlingFlankBorder(
  flankColumns: [[number, number], [number, number], [number, number]],
  x: number,
  footprint: Footprint | '3x3'
): boolean {
  if (footprint === '2x2') {
    return getFlankForX(x, flankColumns) !== getFlankForX(x + 1, flankColumns);
  }
  if (footprint === '3x3') {
    return getFlankForX(x, flankColumns) !== getFlankForX(x + 2, flankColumns);
  }
  return false;
}

export function getFootprintTiles(x: number, y: number, footprint: Footprint | '3x3'): GridPos[] {
  if (footprint === '2x2') {
    return [
      { x, y },
      { x: x + 1, y },
      { x, y: y + 1 },
      { x: x + 1, y: y + 1 },
    ];
  }
  if (footprint === '3x3') {
    const tiles: GridPos[] = [];
    for (let dy = 0; dy < 3; dy++) {
      for (let dx = 0; dx < 3; dx++) {
        tiles.push({ x: x + dx, y: y + dy });
      }
    }
    return tiles;
  }
  return [{ x, y }];
}

export function getUnitTiles(unit: Pick<UnitInstance, 'x' | 'y' | 'footprint'>): GridPos[] {
  return getFootprintTiles(unit.x, unit.y, unit.footprint);
}

export function getUnitTilesAt(
  x: number,
  y: number,
  unit: Pick<UnitInstance, 'footprint'>
): GridPos[] {
  return getFootprintTiles(x, y, unit.footprint);
}

export function getUnitPrimaryFlank(
  unit: Pick<UnitInstance, 'x'>,
  flankColumns: [[number, number], [number, number], [number, number]]
): FlankIndex {
  return getFlankForX(unit.x, flankColumns);
}

export function minUnitDistance(
  a: Pick<UnitInstance, 'x' | 'y' | 'footprint'>,
  b: Pick<UnitInstance, 'x' | 'y' | 'footprint'>
): number {
  const tilesA = getUnitTiles(a);
  const tilesB = getUnitTiles(b);
  let best = Number.POSITIVE_INFINITY;
  for (const ta of tilesA) {
    for (const tb of tilesB) {
      const d = manhattanDistance(ta, tb);
      if (d < best) best = d;
    }
  }
  return best;
}

export function minPosToUnitDistance(
  pos: GridPos,
  unit: Pick<UnitInstance, 'x' | 'y' | 'footprint'>
): number {
  let best = Number.POSITIVE_INFINITY;
  for (const t of getUnitTiles(unit)) {
    const d = manhattanDistance(pos, t);
    if (d < best) best = d;
  }
  return best;
}

export function isUnitActiveOnBoard(unit: UnitInstance): boolean {
  return unit.alive && !unit.shadowbanned;
}

export function getActiveUnits(state: GameState): UnitInstance[] {
  return Object.values(state.units).filter(isUnitActiveOnBoard);
}

export function hasTrait(unit: Pick<UnitInstance, 'traits'>, traitName: string): boolean {
  const target = traitName.toLowerCase();
  return unit.traits.some((t) => {
    const low = t.toLowerCase();
    return low === target || low.startsWith(`${target} `) || low.startsWith(`${target}(`);
  });
}

export function isEliteOrLeader(unit: UnitInstance): boolean {
  return (
    unit.isElite ||
    unit.tier === 'Elite' ||
    unit.roleCategory === 'goddess' ||
    unit.roleCategory === 'executive' ||
    unit.roleCategory === 'signature'
  );
}

export function isNonEliteTargetable(unit: UnitInstance): boolean {
  return !isEliteOrLeader(unit);
}

export function isUnitLockedFromMoving(unit: UnitInstance): boolean {
  if (!unit.canMoveThisTurn) return true;
  return unit.effects.some(
    (e) =>
      e.remainingTurns > 0 &&
      (e.kind === 'FROZEN' ||
        e.kind === 'STUNNED' ||
        e.kind === 'NO_MOVE_THIS_TURN' ||
        e.kind === 'PROPILOT_LOCK' ||
        e.kind === 'PROPILOT_365_LOCK')
  );
}

export function isUnitFrozen(unit: UnitInstance): boolean {
  return unit.effects.some((e) => e.remainingTurns > 0 && e.kind === 'FROZEN');
}

export function isUnitStunned(unit: UnitInstance): boolean {
  return unit.effects.some((e) => e.remainingTurns > 0 && e.kind === 'STUNNED');
}

export function isLockdownImmune(unit: UnitInstance): boolean {
  return unit.defId === 'APP-SPC-3' || hasTrait(unit, 'Lockdown Mode');
}

export function hasUnitOnTile(
  state: GameState,
  x: number,
  y: number,
  excludeUnitId?: string
): UnitInstance | null {
  for (const u of Object.values(state.units)) {
    if (!isUnitActiveOnBoard(u)) continue;
    if (excludeUnitId && u.instanceId === excludeUnitId) continue;
    for (const t of getUnitTiles(u)) {
      if (t.x === x && t.y === y) return u;
    }
  }
  return null;
}

export function findNearestOpenPassableTile(
  state: GameState,
  origin: GridPos,
  footprint: Footprint = '1x1',
  restrictFlank?: FlankIndex,
  excludeUnitId?: string
): GridPos | null {
  const maxX = footprint === '2x2' ? state.cols - 2 : state.cols - 1;
  const maxY = footprint === '2x2' ? state.rows - 2 : state.rows - 1;

  const isFree = (ax: number, ay: number): boolean => {
    if (ax < 0 || ay < 0 || ax > maxX || ay > maxY) return false;
    if (isFootprintStraddlingFlankBorder(state.flankColumns, ax, footprint)) return false;
    if (restrictFlank !== undefined && getFlankForX(ax, state.flankColumns) !== restrictFlank) {
      return false;
    }
    const tiles = getFootprintTiles(ax, ay, footprint);
    for (const t of tiles) {
      const stats = getEffectiveTerrainStats(state, t.x, t.y);
      if (!stats.passable) return false;
      if (hasUnitOnTile(state, t.x, t.y, excludeUnitId)) return false;
    }
    return true;
  };

  if (isFree(origin.x, origin.y)) {
    return { x: origin.x, y: origin.y };
  }

  let best: GridPos | null = null;
  let bestDist = Number.POSITIVE_INFINITY;

  // Deterministic scan: Manhattan distance ASC, then row (y) ASC, then col (x) ASC
  for (let y = 0; y <= maxY; y++) {
    for (let x = 0; x <= maxX; x++) {
      if (!isFree(x, y)) continue;
      const d = Math.abs(x - origin.x) + Math.abs(y - origin.y);
      if (
        d < bestDist ||
        (d === bestDist && best !== null && (y < best.y || (y === best.y && x < best.x)))
      ) {
        bestDist = d;
        best = { x, y };
      }
    }
  }

  return best;
}

// ---------------------------------------------------------------------------
// Active Flank Auras Affecting Movement
// ---------------------------------------------------------------------------

export function getBuckyInFlank(state: GameState, flank: FlankIndex): UnitInstance | null {
  for (const u of Object.values(state.units)) {
    if (!isUnitActiveOnBoard(u)) continue;
    if (u.defId === 'NIV-EXC-2' && getUnitPrimaryFlank(u, state.flankColumns) === flank) {
      return u;
    }
  }
  return null;
}

export function getAlphaBotInFlank(state: GameState, flank: FlankIndex): UnitInstance | null {
  for (const u of Object.values(state.units)) {
    if (!isUnitActiveOnBoard(u)) continue;
    if (u.defId === 'ALP-SIG-1' && getUnitPrimaryFlank(u, state.flankColumns) === flank) {
      return u;
    }
  }
  return null;
}

export function hasAlphaBotInFlank(
  state: GameState,
  flank: FlankIndex,
  owner: PlayerId
): boolean {
  for (const u of Object.values(state.units)) {
    if (!isUnitActiveOnBoard(u)) continue;
    if (
      u.defId === 'ALP-SIG-1' &&
      u.owner === owner &&
      getUnitPrimaryFlank(u, state.flankColumns) === flank
    ) {
      return true;
    }
  }
  return false;
}

export function getMetaversePivotInFlank(
  state: GameState,
  player: PlayerId,
  flank: FlankIndex
): boolean {
  return state.globalEffects.some(
    (e) =>
      e.kind === 'METAVERSE_PIVOT' &&
      e.targetPlayer === player &&
      e.targetFlank === flank &&
      e.remainingTurns > 0
  );
}

/**
 * Checks whether a unit starting in `startFlank` is permitted to step across
 * from `fromFlank` into `toFlank`. Hard locks ALWAYS override toll waivers.
 */
export function checkFlankExitLock(
  state: GameState,
  unit: UnitInstance,
  fromFlank: FlankIndex,
  toFlank: FlankIndex
): ActionErrorCode | null {
  if (fromFlank === toFlank) return null;

  // 1. Bucky — CUDA Lock-In (symmetric hard lock; overrides Alpha Bot toll waiver)
  const bucky = getBuckyInFlank(state, fromFlank);
  if (bucky) {
    return 'BLOCKED_BY_CUDA_LOCK_IN';
  }

  // 2. Alpha Bot — Web Crawling (enemy-only sticky lock; mirror-safe per-owner check)
  if (hasAlphaBotInFlank(state, fromFlank, getOpponent(unit.owner))) {
    return 'BLOCKED_BY_WEB_CRAWLING';
  }

  return null;
}

export function hasFlankTollWaiver(
  state: GameState,
  unit: UnitInstance,
  startFlank: FlankIndex
): boolean {
  if (hasAlphaBotInFlank(state, startFlank, unit.owner)) {
    return true;
  }
  if (getMetaversePivotInFlank(state, unit.owner, startFlank)) {
    return true;
  }
  return false;
}

export function ignoresTerrainMovPenalty(
  state: GameState,
  unit: UnitInstance,
  startFlank: FlankIndex
): boolean {
  return getMetaversePivotInFlank(state, unit.owner, startFlank);
}

export function startsOnRoad(state: GameState, unit: Pick<UnitInstance, 'x' | 'y' | 'footprint'>): boolean {
  return getUnitTiles(unit).some((t) => getEffectiveTileType(state, t.x, t.y) === 'road');
}

/**
 * Calculates effective MOV budget for a unit's activation (excluding the
 * conditional +1 Road start bonus, which `getEffectiveMoveBudget` adds).
 */
export function getEffectiveMov(state: GameState, unit: UnitInstance): number {
  const primaryFlank = getUnitPrimaryFlank(unit, state.flankColumns);
  let mov = unit.mov;

  if (unit.isHyperscale) {
    mov += 1;
  }

  // Active unit effects (Ultra Margins +3, Guidance Beat +2, Guidance Miss -1, Slow -1, Litigation -1)
  for (const eff of unit.effects) {
    if (eff.remainingTurns > 0 && typeof eff.movDelta === 'number') {
      mov += eff.movDelta;
    }
  }

  // Global/player/flank scoped effects
  for (const eff of state.globalEffects) {
    if (eff.remainingTurns <= 0 || typeof eff.movDelta !== 'number') continue;
    if (eff.targetScope === 'global') {
      mov += eff.movDelta;
    } else if (eff.targetScope === 'player' && eff.targetPlayer === unit.owner) {
      if (eff.kind === 'ULTRA_MARGINS') {
        if (unit.isElite || unit.tier === 'Elite') mov += eff.movDelta;
      } else {
        mov += eff.movDelta;
      }
    } else if (
      eff.targetScope === 'flank' &&
      eff.targetPlayer === unit.owner &&
      eff.targetFlank === primaryFlank
    ) {
      mov += eff.movDelta;
    }
  }

  // Enemy aura: Fairwater Behemoth (Bloatware+: -2 MOV min 1)
  // Enemy aura: Mossi (Rage Bait: -2 MOV min 1)
  if (!isLockdownImmune(unit)) {
    for (const other of Object.values(state.units)) {
      if (!isUnitActiveOnBoard(other) || other.owner === unit.owner) continue;
      if (getUnitPrimaryFlank(other, state.flankColumns) !== primaryFlank) continue;
      if (other.defId === 'MIC-SIG-1') {
        mov -= 2;
      }
      if (other.defId === 'MET-EXC-2') {
        mov -= 2;
      }
    }
  }

  return Math.max(1, mov);
}

/**
 * Total MOV budget including exact integer canon `+1` bonus when starting on Road.
 */
export function getEffectiveMoveBudget(state: GameState, unit: UnitInstance): number {
  return getEffectiveMov(state, unit) + (startsOnRoad(state, unit) ? 1 : 0);
}

// ---------------------------------------------------------------------------
// Single-Step Cost & Passability Validation
// ---------------------------------------------------------------------------

export interface StepCheckResult {
  ok: boolean;
  cost: number;
  error?: ActionErrorCode;
  crossesFlank: boolean;
  fromFlank: FlankIndex;
  toFlank: FlankIndex;
}

export function evaluateMoveStep(
  state: GameState,
  unit: UnitInstance,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  startFlank: FlankIndex,
  isFinalDestination: boolean
): StepCheckResult {
  const fromFlank = getFlankForX(fromX, state.flankColumns);
  const toFlank = getFlankForX(toX, state.flankColumns);
  const crossesFlank = fromFlank !== toFlank;

  // Orthogonal single-tile step only
  if (Math.abs(toX - fromX) + Math.abs(toY - fromY) !== 1) {
    return {
      ok: false,
      cost: Number.POSITIVE_INFINITY,
      error: 'INVALID_ACTION',
      crossesFlank,
      fromFlank,
      toFlank,
    };
  }

  // 2x2 Signatures may never stop straddling a flank border
  if (isFinalDestination && isFootprintStraddlingFlankBorder(state.flankColumns, toX, unit.footprint)) {
    return {
      ok: false,
      cost: Number.POSITIVE_INFINITY,
      error: 'FLANK_BORDER_STRADDLE',
      crossesFlank,
      fromFlank,
      toFlank,
    };
  }

  const destTiles = getUnitTilesAt(toX, toY, unit);
  const prevTiles = getUnitTilesAt(fromX, fromY, unit);
  const prevSet = new Set(prevTiles.map((t) => `${t.x},${t.y}`));

  // Check bounds, terrain passability, and collisions across ALL destination tiles
  for (const dt of destTiles) {
    if (dt.x < 0 || dt.y < 0 || dt.x >= state.cols || dt.y >= state.rows) {
      return {
        ok: false,
        cost: Number.POSITIVE_INFINITY,
        error: 'OUT_OF_BOUNDS',
        crossesFlank,
        fromFlank,
        toFlank,
      };
    }
    const tileType = getEffectiveTileType(state, dt.x, dt.y);
    if (tileType === 'river') {
      return {
        ok: false,
        cost: Number.POSITIVE_INFINITY,
        error: 'IMPASSABLE_RIVER',
        crossesFlank,
        fromFlank,
        toFlank,
      };
    }
    if (tileType === 'wall') {
      return {
        ok: false,
        cost: Number.POSITIVE_INFINITY,
        error: 'IMPASSABLE_WALL',
        crossesFlank,
        fromFlank,
        toFlank,
      };
    }
    const occupant = hasUnitOnTile(state, dt.x, dt.y, unit.instanceId);
    if (occupant) {
      if (occupant.owner !== unit.owner) {
        return {
          ok: false,
          cost: Number.POSITIVE_INFINITY,
          error: 'OCCUPIED',
          crossesFlank,
          fromFlank,
          toFlank,
        };
      }
      if (isFinalDestination) {
        return {
          ok: false,
          cost: Number.POSITIVE_INFINITY,
          error: 'OCCUPIED',
          crossesFlank,
          fromFlank,
          toFlank,
        };
      }
    }
  }

  // Hard flank exit lock check (strictly overrides toll waivers!)
  if (crossesFlank) {
    const lockError = checkFlankExitLock(state, unit, fromFlank, toFlank);
    if (lockError) {
      return {
        ok: false,
        cost: Number.POSITIVE_INFINITY,
        error: lockError,
        crossesFlank,
        fromFlank,
        toFlank,
      };
    }
  }

  // Determine highest terrain cost across newly entered destination tiles
  let terrainCost = 1;
  const ignoreTerrain = ignoresTerrainMovPenalty(state, unit, startFlank);
  if (!ignoreTerrain) {
    const startOnHighGround = prevTiles.some(
      (pt) => getEffectiveTileType(state, pt.x, pt.y) === 'high_ground'
    );
    const destOnHighGround = destTiles.some(
      (dt) => getEffectiveTileType(state, dt.x, dt.y) === 'high_ground'
    );
    const hgTransitionCost = getHighGroundMoveCost({
      fromTile: { type: startOnHighGround ? 'high_ground' : 'plain', isHighGround: startOnHighGround },
      toTile: { type: destOnHighGround ? 'high_ground' : 'plain', isHighGround: destOnHighGround },
      baseTileCost: 1,
      unitSize: unit.footprint,
      rules: HIGH_GROUND_RULES,
    });
    if (startOnHighGround !== destOnHighGround) {
      terrainCost = Math.max(terrainCost, hgTransitionCost);
    }

    const newlyEntered = destTiles.filter((dt) => !prevSet.has(`${dt.x},${dt.y}`));
    const checkedTiles = newlyEntered.length > 0 ? newlyEntered : destTiles;

    for (const dt of checkedTiles) {
      const tileType = getEffectiveTileType(state, dt.x, dt.y);
      if (!tileType) continue;
      if (tileType === 'high_ground') {
        const stepCost = startOnHighGround ? 1 : HIGH_GROUND_RULES.movement.climb_cost_mov;
        if (stepCost > terrainCost) terrainCost = stepCost;
      } else {
        const stats = getEffectiveTerrainStats(state, dt.x, dt.y);
        const baseCost = stats.movCost ?? 1;
        const stepCost = startOnHighGround && !destOnHighGround
          ? Math.max(baseCost, hgTransitionCost)
          : baseCost;
        if (stepCost > terrainCost) terrainCost = stepCost;
      }
    }
  }

  // Flank-crossing toll (+3 MOV) paid once when anchor crosses boundary
  let toll = 0;
  if (crossesFlank && !hasFlankTollWaiver(state, unit, startFlank)) {
    toll = FLANK_CROSSING_MOV_TOLL;
  }

  return {
    ok: true,
    cost: terrainCost + toll,
    crossesFlank,
    fromFlank,
    toFlank,
  };
}

/**
 * Evaluates a `2x2` Signature full-commit horizontal crossing across a flank border
 * from flush edge `(fromX, fromY)` through straddling `(fromX + dir, fromY)` to
 * flush destination edge `(toX, toY)` (`toX === fromX + 2 * dir`, `toY === fromY`).
 *
 * - Without toll waiver: `max(step1Terrain, step2Terrain) + FLANK_CROSSING_MOV_TOLL` (4 MOV on plains)
 * - With toll waiver (Alpha Bot / Metaverse Pivot): `step1Terrain + step2Terrain` (2 MOV on plains)
 */
export function evaluateSignatureBorderCommit(
  state: GameState,
  unit: UnitInstance,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  startFlank: FlankIndex,
  isFinalDestination: boolean
): StepCheckResult {
  const fromFlank = getFlankForX(fromX, state.flankColumns);
  const toFlank = getFlankForX(toX, state.flankColumns);
  const crossesFlank = fromFlank !== toFlank;

  if (
    unit.footprint !== '2x2' ||
    toY !== fromY ||
    Math.abs(toX - fromX) !== 2 ||
    !crossesFlank
  ) {
    return {
      ok: false,
      cost: Number.POSITIVE_INFINITY,
      error: 'INVALID_ACTION',
      crossesFlank,
      fromFlank,
      toFlank,
    };
  }

  const dir = toX > fromX ? 1 : -1;
  const midX = fromX + dir;
  if (
    !isFootprintStraddlingFlankBorder(state.flankColumns, midX, '2x2') ||
    isFootprintStraddlingFlankBorder(state.flankColumns, toX, '2x2')
  ) {
    return {
      ok: false,
      cost: Number.POSITIVE_INFINITY,
      error: 'FLANK_BORDER_STRADDLE',
      crossesFlank,
      fromFlank,
      toFlank,
    };
  }

  // Hard flank exit lock check (strictly overrides toll waivers!)
  const lockError = checkFlankExitLock(state, unit, fromFlank, toFlank);
  if (lockError) {
    return {
      ok: false,
      cost: Number.POSITIVE_INFINITY,
      error: lockError,
      crossesFlank: true,
      fromFlank,
      toFlank,
    };
  }

  const midTiles = getUnitTilesAt(midX, fromY, unit);
  const destTiles = getUnitTilesAt(toX, toY, unit);

  // Check bounds, passability, and enemy collisions across intermediate AND destination footprints
  for (const t of [...midTiles, ...destTiles]) {
    if (t.x < 0 || t.y < 0 || t.x >= state.cols || t.y >= state.rows) {
      return {
        ok: false,
        cost: Number.POSITIVE_INFINITY,
        error: 'OUT_OF_BOUNDS',
        crossesFlank: true,
        fromFlank,
        toFlank,
      };
    }
    const tileType = getEffectiveTileType(state, t.x, t.y);
    if (tileType === 'river') {
      return {
        ok: false,
        cost: Number.POSITIVE_INFINITY,
        error: 'IMPASSABLE_RIVER',
        crossesFlank: true,
        fromFlank,
        toFlank,
      };
    }
    if (tileType === 'wall') {
      return {
        ok: false,
        cost: Number.POSITIVE_INFINITY,
        error: 'IMPASSABLE_WALL',
        crossesFlank: true,
        fromFlank,
        toFlank,
      };
    }
    const occupant = hasUnitOnTile(state, t.x, t.y, unit.instanceId);
    if (occupant && occupant.owner !== unit.owner) {
      return {
        ok: false,
        cost: Number.POSITIVE_INFINITY,
        error: 'OCCUPIED',
        crossesFlank: true,
        fromFlank,
        toFlank,
      };
    }
  }

  if (isFinalDestination) {
    for (const dt of destTiles) {
      const occupant = hasUnitOnTile(state, dt.x, dt.y, unit.instanceId);
      if (occupant) {
        return {
          ok: false,
          cost: Number.POSITIVE_INFINITY,
          error: 'OCCUPIED',
          crossesFlank: true,
          fromFlank,
          toFlank,
        };
      }
    }
  }

  let step1Terrain = 1;
  let step2Terrain = 1;
  const ignoreTerrain = ignoresTerrainMovPenalty(state, unit, startFlank);
  if (!ignoreTerrain) {
    const climbCost = HIGH_GROUND_RULES.movement.climb_cost_mov;
    const exitCost = HIGH_GROUND_RULES.movement.exit_cost_mov;
    const prevTiles = getUnitTilesAt(fromX, fromY, unit);
    const startOnHighGround = prevTiles.some(
      (pt) => getEffectiveTileType(state, pt.x, pt.y) === 'high_ground'
    );
    const midOnHighGround = midTiles.some(
      (mt) => getEffectiveTileType(state, mt.x, mt.y) === 'high_ground'
    );
    if (startOnHighGround !== midOnHighGround) {
      step1Terrain = Math.max(step1Terrain, startOnHighGround ? exitCost : climbCost);
    }
    const col1X = dir > 0 ? midX + 1 : midX;
    for (const cy of [fromY, fromY + 1]) {
      const tt = getEffectiveTileType(state, col1X, cy);
      if (!tt) continue;
      const sc =
        tt === 'high_ground'
          ? startOnHighGround
            ? 1
            : climbCost
          : (getEffectiveTerrainStats(state, col1X, cy).movCost ?? 1);
      if (sc > step1Terrain) step1Terrain = sc;
    }

    const destTiles = getUnitTilesAt(toX, toY, unit);
    const destOnHighGround = destTiles.some(
      (dt) => getEffectiveTileType(state, dt.x, dt.y) === 'high_ground'
    );
    if (midOnHighGround !== destOnHighGround) {
      step2Terrain = Math.max(step2Terrain, midOnHighGround ? exitCost : climbCost);
    }
    const col2X = dir > 0 ? toX + 1 : toX;
    for (const cy of [fromY, fromY + 1]) {
      const tt = getEffectiveTileType(state, col2X, cy);
      if (!tt) continue;
      const sc =
        tt === 'high_ground'
          ? midOnHighGround
            ? 1
            : climbCost
          : (getEffectiveTerrainStats(state, col2X, cy).movCost ?? 1);
      if (sc > step2Terrain) step2Terrain = sc;
    }
  }

  const tollWaived = hasFlankTollWaiver(state, unit, startFlank);
  const totalCost = tollWaived
    ? step1Terrain + step2Terrain
    : Math.max(step1Terrain, step2Terrain) + FLANK_CROSSING_MOV_TOLL;

  return {
    ok: true,
    cost: totalCost,
    crossesFlank: true,
    fromFlank,
    toFlank,
  };
}

// ---------------------------------------------------------------------------
// Dijkstra / BFS Legal Move Finder & Explicit Path Validator
// ---------------------------------------------------------------------------

export interface ReachableMove {
  x: number;
  y: number;
  cost: number;
  path: GridPos[];
  flanksEntered: FlankIndex[];
  crossesFlank: boolean;
}

const ORTHO_DIRS: readonly GridPos[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

export function getLegalMoves(
  state: GameState,
  unitId: string
): ReachableMove[] {
  const unit = state.units[unitId];
  if (!unit || !isUnitActiveOnBoard(unit)) return [];
  if (isUnitLockedFromMoving(unit) || unit.hasMovedThisTurn || unit.hasActivatedThisTurn) {
    return [];
  }

  const cols = state.cols;
  const rows = state.rows;
  const budget = getEffectiveMoveBudget(state, unit);
  const startFlank = getUnitPrimaryFlank(unit, state.flankColumns);
  const is2x2 = unit.footprint === '2x2';
  const maxX = is2x2 ? cols - 2 : cols - 1;
  const maxY = is2x2 ? rows - 2 : rows - 1;
  const ignoreTerrain = ignoresTerrainMovPenalty(state, unit, startFlank);
  const hasTollWaiver = hasFlankTollWaiver(state, unit, startFlank);
  const v11 = state.rules.enableV11Terrain;

  // Precompute occupancy grid once: 0 = empty, 1 = friendly, 2 = enemy
  const occ = new Uint8Array(cols * rows);
  const buckyInFlank: [boolean, boolean, boolean] = [false, false, false];
  const enemyAlphaBotInFlank: [boolean, boolean, boolean] = [false, false, false];
  const unitList = Object.values(state.units);
  for (let i = 0; i < unitList.length; i++) {
    const u = unitList[i];
    if (!isUnitActiveOnBoard(u)) continue;
    const f = getFlankForX(u.x, state.flankColumns);
    if (u.defId === 'NIV-EXC-2') buckyInFlank[f] = true;
    if (u.defId === 'ALP-SIG-1' && u.owner !== unit.owner) enemyAlphaBotInFlank[f] = true;
    if (u.instanceId === unit.instanceId) continue;
    const code = u.owner === unit.owner ? 1 : 2;
    occ[u.y * cols + u.x] = code;
    if (u.footprint === '2x2') {
      occ[u.y * cols + (u.x + 1)] = code;
      occ[(u.y + 1) * cols + u.x] = code;
      occ[(u.y + 1) * cols + (u.x + 1)] = code;
    }
  }

  // Precompute passability / base movCost grid once
  const totalCells = cols * rows;
  const passable = new Uint8Array(totalCells);
  const tileMovCost = new Uint8Array(totalCells);
  const isHighGround = new Uint8Array(totalCells);
  for (let y = 0; y < rows; y++) {
    const row = state.tiles[y];
    const rowOff = y * cols;
    for (let x = 0; x < cols; x++) {
      let raw = row[x];
      if (!v11 && (raw === 'high_ground' || raw.startsWith('hazard_'))) {
        raw = 'plain';
      }
      const stats = CANON_TERRAIN_STATS[raw];
      if (stats.passable) {
        passable[rowOff + x] = 1;
        tileMovCost[rowOff + x] = stats.movCost ?? 1;
        if (stats.isHighGround) isHighGround[rowOff + x] = 1;
      }
    }
  }

  const INF = 0x3fffffff;
  const bestCost = new Int32Array(totalCells);
  bestCost.fill(INF);
  const parent = new Int32Array(totalCells);
  parent.fill(-1);

  const startIdx = unit.y * cols + unit.x;
  bestCost[startIdx] = 0;

  // Compact priority queue (simple array; small board <= 576 tiles, typically <60 visited)
  const queueIdx: number[] = [startIdx];
  const queueCost: number[] = [0];

  while (queueIdx.length > 0) {
    let minPos = 0;
    let minCost = queueCost[0];
    let minIdx = queueIdx[0];
    for (let i = 1; i < queueIdx.length; i++) {
      const c = queueCost[i];
      const idx = queueIdx[i];
      if (c < minCost || (c === minCost && idx < minIdx)) {
        minPos = i;
        minCost = c;
        minIdx = idx;
      }
    }
    const last = queueIdx.length - 1;
    queueIdx[minPos] = queueIdx[last];
    queueCost[minPos] = queueCost[last];
    queueIdx.pop();
    queueCost.pop();

    if (minCost > bestCost[minIdx]) continue;

    const cx = minIdx % cols;
    const cy = (minIdx - cx) / cols;
    const fromFlank = getFlankForX(cx, state.flankColumns);
    const curStraddles = is2x2 && isFootprintStraddlingFlankBorder(state.flankColumns, cx, '2x2');
    const curOnHG = is2x2
      ? isHighGround[cy * cols + cx] === 1 ||
        isHighGround[cy * cols + cx + 1] === 1 ||
        isHighGround[(cy + 1) * cols + cx] === 1 ||
        isHighGround[(cy + 1) * cols + cx + 1] === 1
      : isHighGround[minIdx] === 1;

    for (let d = 0; d < 4; d++) {
      const dx = ORTHO_DIRS[d].x;
      const dy = ORTHO_DIRS[d].y;
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx > maxX || ny > maxY) continue;

      // Defensive: if a 2x2 unit ever started on a straddling column, disallow sliding along the border
      if (curStraddles && dy !== 0) continue;

      // 2x2 Signature Flank Border Rule: never stop on a straddling anchor — either stay on the edge
      // or fully commit horizontally across the border into the destination flank.
      if (is2x2 && dy === 0 && isFootprintStraddlingFlankBorder(state.flankColumns, nx, '2x2')) {
        const commitX = cx + 2 * dx;
        if (commitX < 0 || commitX > maxX) continue;
        if (isFootprintStraddlingFlankBorder(state.flankColumns, commitX, '2x2')) continue;

        const commitFlank = getFlankForX(commitX, state.flankColumns);
        if (commitFlank === fromFlank) continue;

        // Hard exit locks strictly override toll waivers
        if (buckyInFlank[fromFlank]) continue;
        if (enemyAlphaBotInFlank[fromFlank]) continue;

        const midIdx = cy * cols + nx;
        const commitIdx = cy * cols + commitX;
        const m0 = midIdx;
        const m1 = midIdx + 1;
        const m2 = midIdx + cols;
        const m3 = midIdx + cols + 1;
        const c0 = commitIdx;
        const c1 = commitIdx + 1;
        const c2 = commitIdx + cols;
        const c3 = commitIdx + cols + 1;

        if (
          passable[m0] === 0 ||
          passable[m1] === 0 ||
          passable[m2] === 0 ||
          passable[m3] === 0 ||
          passable[c0] === 0 ||
          passable[c1] === 0 ||
          passable[c2] === 0 ||
          passable[c3] === 0 ||
          occ[m0] === 2 ||
          occ[m1] === 2 ||
          occ[m2] === 2 ||
          occ[m3] === 2 ||
          occ[c0] === 2 ||
          occ[c1] === 2 ||
          occ[c2] === 2 ||
          occ[c3] === 2
        ) {
          continue;
        }

        let step1Terrain = 1;
        let step2Terrain = 1;
        if (!ignoreTerrain) {
          const climbCost = HIGH_GROUND_RULES.movement.climb_cost_mov;
          const exitCost = HIGH_GROUND_RULES.movement.exit_cost_mov;
          const midOnHG =
            isHighGround[m0] === 1 ||
            isHighGround[m1] === 1 ||
            isHighGround[m2] === 1 ||
            isHighGround[m3] === 1;
          if (curOnHG !== midOnHG) {
            step1Terrain = Math.max(step1Terrain, curOnHG ? exitCost : climbCost);
          }
          const col1X = dx > 0 ? nx + 1 : nx;
          const col1Top = cy * cols + col1X;
          const col1Bot = (cy + 1) * cols + col1X;
          const s1a = isHighGround[col1Top] === 1 ? (curOnHG ? 1 : climbCost) : tileMovCost[col1Top];
          const s1b = isHighGround[col1Bot] === 1 ? (curOnHG ? 1 : climbCost) : tileMovCost[col1Bot];
          step1Terrain = Math.max(step1Terrain, s1a, s1b);

          const commitOnHG =
            isHighGround[c0] === 1 ||
            isHighGround[c1] === 1 ||
            isHighGround[c2] === 1 ||
            isHighGround[c3] === 1;
          if (midOnHG !== commitOnHG) {
            step2Terrain = Math.max(step2Terrain, midOnHG ? exitCost : climbCost);
          }
          const col2X = dx > 0 ? commitX + 1 : commitX;
          const col2Top = cy * cols + col2X;
          const col2Bot = (cy + 1) * cols + col2X;
          const s2a = isHighGround[col2Top] === 1 ? (midOnHG ? 1 : climbCost) : tileMovCost[col2Top];
          const s2b = isHighGround[col2Bot] === 1 ? (midOnHG ? 1 : climbCost) : tileMovCost[col2Bot];
          step2Terrain = Math.max(step2Terrain, s2a, s2b);
        }

        const commitCost = hasTollWaiver
          ? step1Terrain + step2Terrain
          : Math.max(step1Terrain, step2Terrain) + FLANK_CROSSING_MOV_TOLL;
        const nextCost = minCost + commitCost;
        if (nextCost > budget || nextCost >= bestCost[commitIdx]) continue;

        bestCost[commitIdx] = nextCost;
        parent[commitIdx] = minIdx;
        queueIdx.push(commitIdx);
        queueCost.push(nextCost);
        continue;
      }

      const toFlank = getFlankForX(nx, state.flankColumns);
      const crossesFlank = toFlank !== fromFlank;

      // Hard exit locks strictly override toll waivers
      if (crossesFlank) {
        if (buckyInFlank[fromFlank]) continue;
        if (enemyAlphaBotInFlank[fromFlank]) continue;
      }

      const nIdx = ny * cols + nx;
      let terrainCost = 1;

      if (!is2x2) {
        if (passable[nIdx] === 0 || occ[nIdx] === 2) continue;
        if (!ignoreTerrain) {
          const climbCost = HIGH_GROUND_RULES.movement.climb_cost_mov;
          const exitCost = HIGH_GROUND_RULES.movement.exit_cost_mov;
          const destOnHG = isHighGround[nIdx] === 1;
          if (!curOnHG && destOnHG) {
            terrainCost = climbCost;
          } else if (curOnHG && !destOnHG) {
            terrainCost = Math.max(tileMovCost[nIdx], exitCost);
          } else {
            terrainCost = destOnHG ? 1 : tileMovCost[nIdx];
          }
        }
      } else {
        const i0 = nIdx;
        const i1 = nIdx + 1;
        const i2 = nIdx + cols;
        const i3 = nIdx + cols + 1;
        if (
          passable[i0] === 0 ||
          passable[i1] === 0 ||
          passable[i2] === 0 ||
          passable[i3] === 0 ||
          occ[i0] === 2 ||
          occ[i1] === 2 ||
          occ[i2] === 2 ||
          occ[i3] === 2
        ) {
          continue;
        }
        if (!ignoreTerrain) {
          const climbCost = HIGH_GROUND_RULES.movement.climb_cost_mov;
          const exitCost = HIGH_GROUND_RULES.movement.exit_cost_mov;
          const destOnHG =
            isHighGround[i0] === 1 ||
            isHighGround[i1] === 1 ||
            isHighGround[i2] === 1 ||
            isHighGround[i3] === 1;
          if (curOnHG !== destOnHG) {
            terrainCost = Math.max(terrainCost, curOnHG ? exitCost : climbCost);
          }
          const checkCell = (cellX: number, cellY: number, cellIdx: number) => {
            // Only newly entered tiles contribute to step cost
            if (cellX >= cx && cellX <= cx + 1 && cellY >= cy && cellY <= cy + 1) {
              return;
            }
            const sc =
              isHighGround[cellIdx] === 1 ? (curOnHG ? 1 : climbCost) : tileMovCost[cellIdx];
            if (sc > terrainCost) terrainCost = sc;
          };
          checkCell(nx, ny, i0);
          checkCell(nx + 1, ny, i1);
          checkCell(nx, ny + 1, i2);
          checkCell(nx + 1, ny + 1, i3);
        }
      }

      const toll = crossesFlank && !hasTollWaiver ? FLANK_CROSSING_MOV_TOLL : 0;
      const nextCost = minCost + terrainCost + toll;
      if (nextCost > budget || nextCost >= bestCost[nIdx]) continue;

      bestCost[nIdx] = nextCost;
      parent[nIdx] = minIdx;
      queueIdx.push(nIdx);
      queueCost.push(nextCost);
    }
  }

  const results: ReachableMove[] = [];
  for (let idx = 0; idx < totalCells; idx++) {
    if (idx === startIdx || bestCost[idx] >= INF) continue;
    const x = idx % cols;
    const y = (idx - x) / cols;
    // 2x2 Signatures may never rest straddling a flank border
    if (is2x2 && isFootprintStraddlingFlankBorder(state.flankColumns, x, '2x2')) {
      continue;
    }
    // Disallow resting on friendly-occupied tiles (pass-through only)
    if (occ[idx] !== 0) continue;
    if (
      is2x2 &&
      (occ[idx + 1] !== 0 || occ[idx + cols] !== 0 || occ[idx + cols + 1] !== 0)
    ) {
      continue;
    }
    const revPath: GridPos[] = [];
    let cur = idx;
    while (cur !== -1) {
      const px = cur % cols;
      const py = (cur - px) / cols;
      revPath.push({ x: px, y: py });
      cur = parent[cur];
    }
    revPath.reverse();
    const flanksEntered: FlankIndex[] = [];
    const expandedPath: GridPos[] = revPath.length > 0 ? [revPath[0]] : [];
    for (let i = 1; i < revPath.length; i++) {
      const prevPt = revPath[i - 1];
      const nextPt = revPath[i];
      if (is2x2 && prevPt.y === nextPt.y && Math.abs(nextPt.x - prevPt.x) === 2) {
        expandedPath.push({ x: (prevPt.x + nextPt.x) / 2, y: nextPt.y });
      }
      expandedPath.push(nextPt);
      const pf = getFlankForX(prevPt.x, state.flankColumns);
      const nf = getFlankForX(nextPt.x, state.flankColumns);
      if (nf !== pf) flanksEntered.push(nf);
    }
    results.push({
      x,
      y,
      cost: bestCost[idx],
      path: expandedPath,
      flanksEntered,
      crossesFlank: flanksEntered.length > 0,
    });
  }

  return results;
}

export interface MoveValidationResult {
  ok: boolean;
  error?: ActionErrorCode;
  message?: string;
  cost: number;
  path: GridPos[];
  flanksEntered: FlankIndex[];
  crossesFlank: boolean;
}

/**
 * Validates a `MOVE` action to `(toX, toY)` (optionally along an explicit path).
 * Produces exact error codes (`IMPASSABLE_RIVER`, `BLOCKED_BY_CUDA_LOCK_IN`,
 * `BLOCKED_BY_WEB_CRAWLING`, `FLANK_BORDER_STRADDLE`, `INSUFFICIENT_MOV`, `OCCUPIED`, etc.).
 */
export function validateMoveAction(
  state: GameState,
  unit: UnitInstance,
  toX: number,
  toY: number,
  explicitPath?: GridPos[]
): MoveValidationResult {
  const maxX = unit.footprint === '2x2' ? state.cols - 2 : state.cols - 1;
  const maxY = unit.footprint === '2x2' ? state.rows - 2 : state.rows - 1;

  if (toX < 0 || toY < 0 || toX > maxX || toY > maxY) {
    return {
      ok: false,
      error: 'OUT_OF_BOUNDS',
      message: `Destination (${toX},${toY}) is out of bounds for ${unit.footprint} footprint`,
      cost: 0,
      path: [],
      flanksEntered: [],
      crossesFlank: false,
    };
  }
  if (isFootprintStraddlingFlankBorder(state.flankColumns, toX, unit.footprint)) {
    return {
      ok: false,
      error: 'FLANK_BORDER_STRADDLE',
      message: '2x2 Signatures cannot sit across flank borders — stop at the edge or commit fully across.',
      cost: 0,
      path: [],
      flanksEntered: [],
      crossesFlank: false,
    };
  }
  if (toX === unit.x && toY === unit.y) {
    return {
      ok: false,
      error: 'INVALID_ACTION',
      message: 'Destination equals current position',
      cost: 0,
      path: [],
      flanksEntered: [],
      crossesFlank: false,
    };
  }
  if (isUnitFrozen(unit)) {
    return {
      ok: false,
      error: 'FROZEN',
      message: `${unit.name} is frozen and cannot move`,
      cost: 0,
      path: [],
      flanksEntered: [],
      crossesFlank: false,
    };
  }
  if (isUnitStunned(unit)) {
    return {
      ok: false,
      error: 'STUNNED',
      message: `${unit.name} is stunned and cannot move`,
      cost: 0,
      path: [],
      flanksEntered: [],
      crossesFlank: false,
    };
  }
  if (isUnitLockedFromMoving(unit)) {
    return {
      ok: false,
      error: 'UNIT_CANNOT_MOVE',
      message: `${unit.name} cannot move this turn`,
      cost: 0,
      path: [],
      flanksEntered: [],
      crossesFlank: false,
    };
  }

  const startFlank = getUnitPrimaryFlank(unit, state.flankColumns);
  const budget = getEffectiveMoveBudget(state, unit);

  // If explicit path is provided, validate it step-by-step directly
  if (explicitPath && explicitPath.length >= 2) {
    const start = explicitPath[0];
    const end = explicitPath[explicitPath.length - 1];
    if (start.x !== unit.x || start.y !== unit.y || end.x !== toX || end.y !== toY) {
      return {
        ok: false,
        error: 'INVALID_ACTION',
        message: 'Explicit path endpoints do not match unit origin and destination',
        cost: 0,
        path: [],
        flanksEntered: [],
        crossesFlank: false,
      };
    }
    let totalCost = 0;
    const flanksEntered: FlankIndex[] = [];
    const normalizedPath: GridPos[] = [explicitPath[0]];
    const visited = new Set<string>([`${start.x},${start.y}`]);
    let i = 1;
    while (i < explicitPath.length) {
      const prev = explicitPath[i - 1];
      const next = explicitPath[i];
      const nextKey = `${next.x},${next.y}`;
      if (visited.has(nextKey)) {
        return {
          ok: false,
          error: 'INVALID_ACTION',
          message: 'Explicit path cannot revisit tiles.',
          cost: totalCost,
          path: [],
          flanksEntered: [],
          crossesFlank: false,
        };
      }

      // 2x2 Signature full-commit border crossing: (prev) -> (mid straddling) -> (landing)
      if (
        unit.footprint === '2x2' &&
        isFootprintStraddlingFlankBorder(state.flankColumns, next.x, '2x2')
      ) {
        if (i + 1 >= explicitPath.length) {
          return {
            ok: false,
            error: 'FLANK_BORDER_STRADDLE',
            message: '2x2 Signatures cannot stop straddling a flank border.',
            cost: totalCost,
            path: [],
            flanksEntered: [],
            crossesFlank: false,
          };
        }
        const landing = explicitPath[i + 1];
        const landingKey = `${landing.x},${landing.y}`;
        if (visited.has(landingKey)) {
          return {
            ok: false,
            error: 'INVALID_ACTION',
            message: 'Explicit path cannot revisit tiles.',
            cost: totalCost,
            path: [],
            flanksEntered: [],
            crossesFlank: false,
          };
        }
        const isFinal = i + 1 === explicitPath.length - 1;
        if (
          next.y !== prev.y ||
          landing.y !== prev.y ||
          landing.x - next.x !== next.x - prev.x
        ) {
          return {
            ok: false,
            error: 'FLANK_BORDER_STRADDLE',
            message: '2x2 Signatures must cross flank borders straight through without turning on the border.',
            cost: totalCost,
            path: [],
            flanksEntered: [],
            crossesFlank: false,
          };
        }
        const commitStep = evaluateSignatureBorderCommit(
          state,
          unit,
          prev.x,
          prev.y,
          landing.x,
          landing.y,
          startFlank,
          isFinal
        );
        if (!commitStep.ok) {
          return {
            ok: false,
            error: commitStep.error ?? 'INVALID_ACTION',
            message: `Border crossing blocked at (${landing.x},${landing.y}): ${commitStep.error}`,
            cost: totalCost,
            path: [],
            flanksEntered: [],
            crossesFlank: commitStep.crossesFlank,
          };
        }
        totalCost += commitStep.cost;
        if (commitStep.crossesFlank) flanksEntered.push(commitStep.toFlank);
        visited.add(nextKey);
        visited.add(landingKey);
        normalizedPath.push(next, landing);
        i += 2;
        continue;
      }

      // Direct 2-tile border-commit hop in explicit path: (prev) -> (landing)
      if (
        unit.footprint === '2x2' &&
        next.y === prev.y &&
        Math.abs(next.x - prev.x) === 2 &&
        isFootprintStraddlingFlankBorder(state.flankColumns, (prev.x + next.x) / 2, '2x2')
      ) {
        const midX = (prev.x + next.x) / 2;
        const midKey = `${midX},${prev.y}`;
        if (visited.has(midKey)) {
          return {
            ok: false,
            error: 'INVALID_ACTION',
            message: 'Explicit path cannot revisit tiles.',
            cost: totalCost,
            path: [],
            flanksEntered: [],
            crossesFlank: false,
          };
        }
        const isFinal = i === explicitPath.length - 1;
        const commitStep = evaluateSignatureBorderCommit(
          state,
          unit,
          prev.x,
          prev.y,
          next.x,
          next.y,
          startFlank,
          isFinal
        );
        if (!commitStep.ok) {
          return {
            ok: false,
            error: commitStep.error ?? 'INVALID_ACTION',
            message: `Border crossing blocked at (${next.x},${next.y}): ${commitStep.error}`,
            cost: totalCost,
            path: [],
            flanksEntered: [],
            crossesFlank: commitStep.crossesFlank,
          };
        }
        totalCost += commitStep.cost;
        if (commitStep.crossesFlank) flanksEntered.push(commitStep.toFlank);
        visited.add(midKey);
        visited.add(nextKey);
        normalizedPath.push({ x: midX, y: prev.y }, next);
        i += 1;
        continue;
      }

      const isFinal = i === explicitPath.length - 1;
      const step = evaluateMoveStep(state, unit, prev.x, prev.y, next.x, next.y, startFlank, isFinal);
      if (!step.ok) {
        return {
          ok: false,
          error: step.error ?? 'INVALID_ACTION',
          message: `Move blocked at (${next.x},${next.y}): ${step.error}`,
          cost: totalCost,
          path: [],
          flanksEntered: [],
          crossesFlank: step.crossesFlank,
        };
      }
      totalCost += step.cost;
      if (step.crossesFlank) flanksEntered.push(step.toFlank);
      visited.add(nextKey);
      normalizedPath.push(next);
      i += 1;
    }
    if (totalCost > budget) {
      return {
        ok: false,
        error: 'INSUFFICIENT_MOV',
        message: `Path costs ${totalCost} MOV, exceeding budget ${budget}`,
        cost: totalCost,
        path: [],
        flanksEntered: [],
        crossesFlank: flanksEntered.length > 0,
      };
    }
    return {
      ok: true,
      cost: totalCost,
      path: normalizedPath,
      flanksEntered,
      crossesFlank: flanksEntered.length > 0,
    };
  }

  // Direct single-step check produces the most accurate error reason
  if (Math.abs(toX - unit.x) + Math.abs(toY - unit.y) === 1) {
    const step = evaluateMoveStep(state, unit, unit.x, unit.y, toX, toY, startFlank, true);
    if (!step.ok) {
      return {
        ok: false,
        error: step.error ?? 'INVALID_ACTION',
        message: `Cannot step to (${toX},${toY}): ${step.error}`,
        cost: 0,
        path: [],
        flanksEntered: [],
        crossesFlank: step.crossesFlank,
      };
    }
    if (step.cost > budget) {
      return {
        ok: false,
        error: 'INSUFFICIENT_MOV',
        message: `Step costs ${step.cost} MOV, exceeding budget ${budget}`,
        cost: step.cost,
        path: [],
        flanksEntered: [],
        crossesFlank: step.crossesFlank,
      };
    }
    return {
      ok: true,
      cost: step.cost,
      path: [
        { x: unit.x, y: unit.y },
        { x: toX, y: toY },
      ],
      flanksEntered: step.crossesFlank ? [step.toFlank] : [],
      crossesFlank: step.crossesFlank,
    };
  }

  // General multi-step Dijkstra lookup
  const moves = getLegalMoves(state, unit.instanceId);
  const found = moves.find((m) => m.x === toX && m.y === toY);
  if (found) {
    return {
      ok: true,
      cost: found.cost,
      path: found.path,
      flanksEntered: found.flanksEntered,
      crossesFlank: found.crossesFlank,
    };
  }

  // Diagnose exact rejection reason for multi-step failures
  const destTiles = getUnitTilesAt(toX, toY, unit);
  for (const dt of destTiles) {
    const t = getEffectiveTileType(state, dt.x, dt.y);
    if (t === 'river') {
      return {
        ok: false,
        error: 'IMPASSABLE_RIVER',
        message: 'Destination overlaps impassable river',
        cost: 0,
        path: [],
        flanksEntered: [],
        crossesFlank: false,
      };
    }
    if (t === 'wall') {
      return {
        ok: false,
        error: 'IMPASSABLE_WALL',
        message: 'Destination overlaps impassable wall',
        cost: 0,
        path: [],
        flanksEntered: [],
        crossesFlank: false,
      };
    }
    if (hasUnitOnTile(state, dt.x, dt.y, unit.instanceId)) {
      return {
        ok: false,
        error: 'OCCUPIED',
        message: 'Destination is occupied',
        cost: 0,
        path: [],
        flanksEntered: [],
        crossesFlank: false,
      };
    }
  }

  const destFlank = getFlankForX(toX, state.flankColumns);
  if (destFlank !== startFlank) {
    const lockErr = checkFlankExitLock(state, unit, startFlank, destFlank);
    if (lockErr) {
      return {
        ok: false,
        error: lockErr,
        message: `Flank exit blocked: ${lockErr}`,
        cost: 0,
        path: [],
        flanksEntered: [],
        crossesFlank: true,
      };
    }
  }

  return {
    ok: false,
    error: 'INSUFFICIENT_MOV',
    message: `Destination (${toX},${toY}) is unreachable within ${budget} MOV`,
    cost: 0,
    path: [],
    flanksEntered: [],
    crossesFlank: destFlank !== startFlank,
  };
}
