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

export function getFootprintTiles(x: number, y: number, footprint: Footprint): GridPos[] {
  if (footprint === '2x2') {
    return [
      { x, y },
      { x: x + 1, y },
      { x, y: y + 1 },
      { x: x + 1, y: y + 1 },
    ];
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
      e.kind === 'FROZEN' ||
      e.kind === 'NO_MOVE_THIS_TURN' ||
      e.kind === 'PROPILOT_LOCK' ||
      e.kind === 'PROPILOT_365_LOCK'
  );
}

export function isUnitFrozen(unit: UnitInstance): boolean {
  return unit.effects.some((e) => e.kind === 'FROZEN');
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

  // 2. Alpha Bot — Web Crawling (enemy-only sticky lock)
  const alphaBot = getAlphaBotInFlank(state, fromFlank);
  if (alphaBot && alphaBot.owner !== unit.owner) {
    return 'BLOCKED_BY_WEB_CRAWLING';
  }

  return null;
}

export function hasFlankTollWaiver(
  state: GameState,
  unit: UnitInstance,
  startFlank: FlankIndex
): boolean {
  const alphaBot = getAlphaBotInFlank(state, startFlank);
  if (alphaBot && alphaBot.owner === unit.owner) {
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
    if (typeof eff.movDelta === 'number') {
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
    const newlyEntered = destTiles.filter((dt) => !prevSet.has(`${dt.x},${dt.y}`));
    const checkedTiles = newlyEntered.length > 0 ? newlyEntered : destTiles;

    for (const dt of checkedTiles) {
      const tileType = getEffectiveTileType(state, dt.x, dt.y);
      if (!tileType) continue;
      if (tileType === 'high_ground') {
        const stepCost = startOnHighGround ? 1 : 2;
        if (stepCost > terrainCost) terrainCost = stepCost;
      } else {
        const stats = getEffectiveTerrainStats(state, dt.x, dt.y);
        const stepCost = stats.movCost ?? 1;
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
  const alphaBotOwnerInFlank: [PlayerId | null, PlayerId | null, PlayerId | null] = [null, null, null];
  const unitList = Object.values(state.units);
  for (let i = 0; i < unitList.length; i++) {
    const u = unitList[i];
    if (!isUnitActiveOnBoard(u)) continue;
    const f = getFlankForX(u.x, state.flankColumns);
    if (u.defId === 'NIV-EXC-2') buckyInFlank[f] = true;
    if (u.defId === 'ALP-SIG-1') alphaBotOwnerInFlank[f] = u.owner;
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
    const curOnHG = is2x2
      ? isHighGround[cy * cols + cx] === 1 ||
        isHighGround[cy * cols + cx + 1] === 1 ||
        isHighGround[(cy + 1) * cols + cx] === 1 ||
        isHighGround[(cy + 1) * cols + cx + 1] === 1
      : isHighGround[minIdx] === 1;

    for (let d = 0; d < 4; d++) {
      const nx = cx + ORTHO_DIRS[d].x;
      const ny = cy + ORTHO_DIRS[d].y;
      if (nx < 0 || ny < 0 || nx > maxX || ny > maxY) continue;

      const toFlank = getFlankForX(nx, state.flankColumns);
      const crossesFlank = toFlank !== fromFlank;

      // Hard exit locks strictly override toll waivers
      if (crossesFlank) {
        if (buckyInFlank[fromFlank]) continue;
        const abOwner = alphaBotOwnerInFlank[fromFlank];
        if (abOwner !== null && abOwner !== unit.owner) continue;
      }

      const nIdx = ny * cols + nx;
      let terrainCost = 1;

      if (!is2x2) {
        if (passable[nIdx] === 0 || occ[nIdx] === 2) continue;
        if (!ignoreTerrain) {
          terrainCost =
            isHighGround[nIdx] === 1 ? (curOnHG ? 1 : 2) : tileMovCost[nIdx];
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
          const checkCell = (cellX: number, cellY: number, cellIdx: number) => {
            // Only newly entered tiles contribute to step cost
            if (cellX >= cx && cellX <= cx + 1 && cellY >= cy && cellY <= cy + 1) {
              return;
            }
            const sc =
              isHighGround[cellIdx] === 1 ? (curOnHG ? 1 : 2) : tileMovCost[cellIdx];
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
    for (let i = 1; i < revPath.length; i++) {
      const pf = getFlankForX(revPath[i - 1].x, state.flankColumns);
      const nf = getFlankForX(revPath[i].x, state.flankColumns);
      if (nf !== pf) flanksEntered.push(nf);
    }
    results.push({
      x,
      y,
      cost: bestCost[idx],
      path: revPath,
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
 * `BLOCKED_BY_WEB_CRAWLING`, `INSUFFICIENT_MOV`, `OCCUPIED`, etc.).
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
    for (let i = 1; i < explicitPath.length; i++) {
      const prev = explicitPath[i - 1];
      const next = explicitPath[i];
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
      path: explicitPath,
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
