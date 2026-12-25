/**
 * Nasdaqia Tactics Online v1 — Forecast of War (Fog of War) & LOS Engine
 *
 * Implements canonical visibility rules:
 * - Standard vision: 3-tile Manhattan; Fast Movers, Special Forces & Goddesses: 4.
 * - v1.1+ `high_ground`: +1 bonus Manhattan vision radius.
 * - `grove` / `rubble`: conceal units unless a friendly unit is orthogonally
 *   adjacent (Manhattan distance = 1), inside a controlled Exchange Point
 *   reveal zone, or revealed by effect (SkyTag / Zero Privacy / Earnings Call Ping).
 * - `wall` (`#`): blocks vision rays behind pillar & Ranged LOS (Siege arcs over).
 * - Outer Exchange Point: 3-tile Manhattan radius reveal.
 * - Center 2x2 Exchange Point: symmetric 4-row vertical extension corridor
 *   down the Center flank into both halves of the board.
 * - Server-safe state sanitizer `getVisibleState(state, viewer)`.
 */

import { isTileActiveHighGround } from './highGround';
import {
  getEffectiveTerrainStats,
  getEffectiveTileType,
  getUnitPrimaryFlank,
  getUnitTiles,
  isUnitActiveOnBoard,
  manhattanDistance,
  minPosToUnitDistance,
} from './movement';
import type {
  FlankIndex,
  GameState,
  GridPos,
  PlayerId,
  UnitInstance,
  VisibilityView,
} from './types';

export function getUnitVisionRadius(state: GameState, unit: UnitInstance): number {
  let radius =
    unit.unitClass === 'Fast Mover' ||
    unit.unitClass === 'Special Forces' ||
    unit.unitClass === 'Goddess'
      ? 4
      : 3;

  if (state.rules.enableV11Terrain) {
    const onHighGround = getUnitTiles(unit).some(
      (t) => isTileActiveHighGround(state, t.x, t.y)
    );
    if (onHighGround) {
      radius += 1;
    }
  }

  return radius;
}

/**
 * Checks line of sight between two grid tiles using Bresenham/supercover
 * sampling. Strictly intermediate `wall` tiles block LOS when
 * `rules.enableV11Terrain` is enabled; `river`, `grove`, and `rubble` are clear.
 */
export function hasLineOfSight(
  state: GameState,
  from: GridPos,
  to: GridPos
): boolean {
  if (!state.rules.enableV11Terrain) return true;
  if (from.x === to.x && from.y === to.y) return true;

  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const steps = Math.max(Math.abs(dx), Math.abs(dy)) * 2;

  let prevX = from.x;
  let prevY = from.y;

  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const fx = from.x + dx * t;
    const fy = from.y + dy * t;
    const sx = Math.round(fx);
    const sy = Math.round(fy);

    if (sx === from.x && sy === from.y) continue;
    if (sx === to.x && sy === to.y) continue;
    if (sx === prevX && sy === prevY) continue;

    const tile = getEffectiveTileType(state, sx, sy);
    if (tile === 'wall') {
      return false;
    }
    prevX = sx;
    prevY = sy;
  }

  // Exact integer supercover check for diagonal midpoint grazing a wall
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  if (absDx === absDy && absDx > 1) {
    const stepX = dx > 0 ? 1 : -1;
    const stepY = dy > 0 ? 1 : -1;
    for (let k = 1; k < absDx; k++) {
      const mx = from.x + stepX * k;
      const my = from.y + stepY * k;
      if (getEffectiveTileType(state, mx, my) === 'wall') {
        return false;
      }
    }
  }

  return true;
}

export function isTileInExchangePointReveal(
  state: GameState,
  viewer: PlayerId,
  pos: GridPos
): boolean {
  for (const ep of state.exchangePoints) {
    if (ep.owner !== viewer || ep.tiles.length === 0) continue;

    if (ep.tiles.length === 4 || ep.id === 'XP_CENTER') {
      // Center 2x2 Exchange Point: reveals a 4-row vertical corridor extending
      // into both halves across the Center pad columns (+/-1 col for 4-col width
      // with strict 180-degree rotational symmetry).
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (const t of ep.tiles) {
        if (t.x < minX) minX = t.x;
        if (t.x > maxX) maxX = t.x;
        if (t.y < minY) minY = t.y;
        if (t.y > maxY) maxY = t.y;
      }
      const inHoriz = pos.x >= minX - 1 && pos.x <= maxX + 1;
      const inVert = pos.y >= minY - 4 && pos.y <= maxY + 4;
      if (inHoriz && inVert) return true;
    } else {
      // Outer single-tile Exchange Point: 3-tile Manhattan radius reveal
      for (const t of ep.tiles) {
        if (manhattanDistance(pos, t) <= 3) return true;
      }
    }
  }
  return false;
}

export function isFlankRevealedByZeroPrivacy(state: GameState, flank: FlankIndex): boolean {
  return Object.values(state.units).some(
    (u) =>
      isUnitActiveOnBoard(u) &&
      u.defId === 'ALP-EXC-2' &&
      getUnitPrimaryFlank(u, state.flankColumns) === flank
  );
}

export function isUnitRevealedByEarningsCallPing(state: GameState, unitId: string): boolean {
  return state.globalEffects.some(
    (e) =>
      e.kind === 'CUSTOM' &&
      e.remainingTurns > 0 &&
      e.metadata?.earningsCallPingUnitId === unitId
  );
}

export function isUnitRevealedByCraigySkyTag(
  state: GameState,
  viewer: PlayerId,
  target: UnitInstance
): boolean {
  return Object.values(state.units).some(
    (u) =>
      isUnitActiveOnBoard(u) &&
      u.owner === viewer &&
      u.defId === 'APP-EXC-2' &&
      minPosToUnitDistance({ x: u.x, y: u.y }, target) <= 2
  );
}

function isTileConcealed(state: GameState, x: number, y: number): boolean {
  return getEffectiveTerrainStats(state, x, y).concealsInFow;
}

function hasViewerUnitWithinRange(
  state: GameState,
  viewer: PlayerId,
  pos: GridPos,
  maxDist: number,
  checkLos: boolean
): boolean {
  for (const u of Object.values(state.units)) {
    if (!isUnitActiveOnBoard(u) || u.owner !== viewer) continue;
    for (const ut of getUnitTiles(u)) {
      if (manhattanDistance(ut, pos) <= maxDist) {
        if (!checkLos || hasLineOfSight(state, ut, pos)) {
          return true;
        }
      }
    }
  }
  return false;
}

export function isTileVisibleToPlayer(
  state: GameState,
  viewer: PlayerId,
  pos: GridPos
): boolean {
  if (!state.rules.fogOfWarActive) return true;
  if (pos.x < 0 || pos.y < 0 || pos.x >= state.cols || pos.y >= state.rows) {
    return false;
  }

  // Demmy — Zero Privacy reveals his entire flank to both players
  const flank =
    pos.x <= state.flankColumns[0][1]
      ? 0
      : pos.x <= state.flankColumns[1][1]
      ? 1
      : 2;
  if (isFlankRevealedByZeroPrivacy(state, flank)) {
    return true;
  }

  // Controlled Exchange Point reveal zones pierce concealment
  if (isTileInExchangePointReveal(state, viewer, pos)) {
    return true;
  }

  // Craigy — SkyTag reveals tiles/enemies within 2 tiles of Craigy
  for (const u of Object.values(state.units)) {
    if (!isUnitActiveOnBoard(u) || u.owner !== viewer) continue;
    if (u.defId === 'APP-EXC-2' && manhattanDistance({ x: u.x, y: u.y }, pos) <= 2) {
      return true;
    }
  }

  // Direct unit vision (respecting wall LOS when v1.1 terrain is enabled)
  for (const u of Object.values(state.units)) {
    if (!isUnitActiveOnBoard(u) || u.owner !== viewer) continue;
    const radius = getUnitVisionRadius(state, u);
    for (const ut of getUnitTiles(u)) {
      if (manhattanDistance(ut, pos) <= radius && hasLineOfSight(state, ut, pos)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Determines whether a specific unit is visible to `viewer`.
 * Concealing tiles (`grove`/`rubble`) hide enemies unless adjacent (dist <= 1),
 * inside an active Exchange Point reveal zone, or revealed by ability/ping.
 */
export function isUnitVisibleToPlayer(
  state: GameState,
  viewer: PlayerId,
  unit: UnitInstance
): boolean {
  if (!isUnitActiveOnBoard(unit)) return false;
  if (!state.rules.fogOfWarActive) return true;
  if (unit.owner === viewer) return true;

  // Earnings Call Ping reveals a Goddess after casting a skill or transforming
  if (isUnitRevealedByEarningsCallPing(state, unit.instanceId)) return true;

  // Zero Privacy reveals Demmy's entire flank to both players (even inside cover)
  const unitFlank = getUnitPrimaryFlank(unit, state.flankColumns);
  if (isFlankRevealedByZeroPrivacy(state, unitFlank)) return true;

  // Craigy SkyTag reveals enemies within 2 tiles of Craigy (even inside cover)
  if (isUnitRevealedByCraigySkyTag(state, viewer, unit)) return true;

  // A 2x2 unit is visible if ANY of its occupied tiles is spotted
  for (const t of getUnitTiles(unit)) {
    if (isTileInExchangePointReveal(state, viewer, t)) return true;

    const concealed = isTileConcealed(state, t.x, t.y);
    if (concealed) {
      // Strict Manhattan distance 1 (orthogonal adjacency) reveals grove/rubble
      if (hasViewerUnitWithinRange(state, viewer, t, 1, false)) {
        return true;
      }
    } else if (isTileVisibleToPlayer(state, viewer, t)) {
      return true;
    }
  }

  return false;
}

export type UnitCoverStatus = 'none' | 'cover' | 'hidden';

/**
 * Determines the diegetic cover/stealth status of a living unit on the board:
 * - `'none'` if unit is absent/dead or occupies neither `grove` nor `rubble`
 *   (including collapsed High-Ground rubble tiles via `getEffectiveTileType`).
 * - `'cover'` during Open Market (`fogOfWarActive === false`) when occupying
 *   `grove` or `rubble`.
 * - During Forecast of War (`fogOfWarActive === true`) when occupying `grove`
 *   or `rubble`: `'hidden'` while concealed from the opposing player
 *   (`!isUnitVisibleToPlayer(state, opponent, unit)`), or `'cover'` once
 *   spotted (e.g. an enemy moves adjacent at Manhattan distance <= 1, or a
 *   canonical reveal effect / EP reveal zone pierces stealth).
 */
export function getUnitCoverStatus(
  state: GameState | null | undefined,
  unit: UnitInstance | null | undefined
): UnitCoverStatus {
  if (!state || !Array.isArray(state.tiles) || !state.rules || !unit || !isUnitActiveOnBoard(unit)) {
    return 'none';
  }
  const inCover = getUnitTiles(unit).some((t) => {
    const tile = getEffectiveTileType(state, t.x, t.y);
    return tile === 'grove' || tile === 'rubble';
  });
  if (!inCover) return 'none';
  if (!state.rules.fogOfWarActive) return 'cover';
  const opponent: PlayerId = unit.owner === 'p1' ? 'p2' : 'p1';
  return isUnitVisibleToPlayer(state, opponent, unit) ? 'cover' : 'hidden';
}

export function getVisibleEnemyIds(state: GameState, viewer: PlayerId): string[] {
  const allUnits = Object.values(state.units);
  if (!state.rules.fogOfWarActive) {
    return allUnits
      .filter((u) => u.owner !== viewer && isUnitActiveOnBoard(u))
      .map((u) => u.instanceId)
      .sort();
  }

  const zeroPrivacyFlanks: [boolean, boolean, boolean] = [false, false, false];
  const viewerInfos: Array<{ tiles: GridPos[]; radius: number; isCraigy: boolean }> = [];
  const enemyUnits: UnitInstance[] = [];

  for (let i = 0; i < allUnits.length; i++) {
    const u = allUnits[i];
    if (!isUnitActiveOnBoard(u)) continue;
    if (u.defId === 'ALP-EXC-2') {
      zeroPrivacyFlanks[getUnitPrimaryFlank(u, state.flankColumns)] = true;
    }
    if (u.owner === viewer) {
      viewerInfos.push({
        tiles: getUnitTiles(u),
        radius: getUnitVisionRadius(state, u),
        isCraigy: u.defId === 'APP-EXC-2',
      });
    } else {
      enemyUnits.push(u);
    }
  }

  const pingedIds = new Set<string>();
  for (let i = 0; i < state.globalEffects.length; i++) {
    const e = state.globalEffects[i];
    if (e.kind === 'CUSTOM' && e.remainingTurns > 0 && typeof e.metadata?.earningsCallPingUnitId === 'string') {
      pingedIds.add(e.metadata.earningsCallPingUnitId);
    }
  }

  const visibleIds: string[] = [];
  for (let i = 0; i < enemyUnits.length; i++) {
    const enemy = enemyUnits[i];
    if (pingedIds.has(enemy.instanceId)) {
      visibleIds.push(enemy.instanceId);
      continue;
    }
    if (zeroPrivacyFlanks[getUnitPrimaryFlank(enemy, state.flankColumns)]) {
      visibleIds.push(enemy.instanceId);
      continue;
    }

    const eTiles = getUnitTiles(enemy);
    let spotted = false;

    for (let ti = 0; ti < eTiles.length && !spotted; ti++) {
      const t = eTiles[ti];
      if (isTileInExchangePointReveal(state, viewer, t)) {
        spotted = true;
        break;
      }
      const concealed = isTileConcealed(state, t.x, t.y);
      for (let vi = 0; vi < viewerInfos.length && !spotted; vi++) {
        const info = viewerInfos[vi];
        for (let vt = 0; vt < info.tiles.length; vt++) {
          const vPos = info.tiles[vt];
          const d = Math.abs(vPos.x - t.x) + Math.abs(vPos.y - t.y);
          if (info.isCraigy && d <= 2) {
            spotted = true;
            break;
          }
          if (concealed) {
            if (d <= 1) {
              spotted = true;
              break;
            }
          } else if (d <= info.radius && hasLineOfSight(state, vPos, t)) {
            spotted = true;
            break;
          }
        }
      }
    }

    if (spotted) visibleIds.push(enemy.instanceId);
  }

  visibleIds.sort();
  return visibleIds;
}

export function computeVisibilityView(
  state: GameState,
  viewer: PlayerId | 'spectator'
): VisibilityView {
  const visibleTiles: boolean[][] = [];
  const revealedByEffects: string[] = [];

  if (viewer === 'spectator' || !state.rules.fogOfWarActive) {
    for (let y = 0; y < state.rows; y++) {
      visibleTiles.push(new Array<boolean>(state.cols).fill(true));
    }
    const allIds = Object.values(state.units)
      .filter(isUnitActiveOnBoard)
      .map((u) => u.instanceId)
      .sort();
    return {
      viewer,
      fogOfWarActive: state.rules.fogOfWarActive,
      visibleTiles,
      visibleUnitIds: allIds,
      concealedEnemyCount: 0,
      revealedByEffects,
    };
  }

  const allUnits = Object.values(state.units);
  const zeroPrivacyFlanks: [boolean, boolean, boolean] = [false, false, false];
  const viewerInfos: Array<{ tiles: GridPos[]; radius: number; isCraigy: boolean }> = [];
  const activeFriendlyIds: string[] = [];

  for (let i = 0; i < allUnits.length; i++) {
    const u = allUnits[i];
    if (!isUnitActiveOnBoard(u)) continue;
    if (u.defId === 'ALP-EXC-2') {
      zeroPrivacyFlanks[getUnitPrimaryFlank(u, state.flankColumns)] = true;
    }
    if (u.owner === viewer) {
      activeFriendlyIds.push(u.instanceId);
      viewerInfos.push({
        tiles: getUnitTiles(u),
        radius: getUnitVisionRadius(state, u),
        isCraigy: u.defId === 'APP-EXC-2',
      });
    }
  }

  // Precompute viewer-owned Exchange Point reveal zones once outside the y/x loop
  const epCenterBoxes: Array<{ minX: number; maxX: number; minY: number; maxY: number }> = [];
  const epOuterTiles: GridPos[] = [];
  for (let i = 0; i < state.exchangePoints.length; i++) {
    const ep = state.exchangePoints[i];
    if (ep.owner !== viewer || ep.tiles.length === 0) continue;
    if (ep.tiles.length === 4 || ep.id === 'XP_CENTER') {
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (let ti = 0; ti < ep.tiles.length; ti++) {
        const t = ep.tiles[ti];
        if (t.x < minX) minX = t.x;
        if (t.x > maxX) maxX = t.x;
        if (t.y < minY) minY = t.y;
        if (t.y > maxY) maxY = t.y;
      }
      epCenterBoxes.push({ minX: minX - 1, maxX: maxX + 1, minY: minY - 4, maxY: maxY + 4 });
    } else {
      for (let ti = 0; ti < ep.tiles.length; ti++) {
        epOuterTiles.push(ep.tiles[ti]);
      }
    }
  }

  const f0Max = state.flankColumns[0][1];
  const f1Max = state.flankColumns[1][1];

  for (let y = 0; y < state.rows; y++) {
    const row: boolean[] = new Array<boolean>(state.cols);
    for (let x = 0; x < state.cols; x++) {
      const flank: FlankIndex = x <= f0Max ? 0 : x <= f1Max ? 1 : 2;
      if (zeroPrivacyFlanks[flank]) {
        row[x] = true;
        continue;
      }

      let visible = false;
      for (let i = 0; i < epCenterBoxes.length; i++) {
        const b = epCenterBoxes[i];
        if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY) {
          visible = true;
          break;
        }
      }
      if (!visible) {
        for (let i = 0; i < epOuterTiles.length; i++) {
          const t = epOuterTiles[i];
          if (Math.abs(x - t.x) + Math.abs(y - t.y) <= 3) {
            visible = true;
            break;
          }
        }
      }
      if (!visible) {
        const pos: GridPos = { x, y };
        for (let vi = 0; vi < viewerInfos.length && !visible; vi++) {
          const info = viewerInfos[vi];
          for (let vt = 0; vt < info.tiles.length; vt++) {
            const ut = info.tiles[vt];
            const dist = Math.abs(ut.x - x) + Math.abs(ut.y - y);
            if (info.isCraigy && dist <= 2) {
              visible = true;
              break;
            }
            if (dist <= info.radius && hasLineOfSight(state, ut, pos)) {
              visible = true;
              break;
            }
          }
        }
      }
      row[x] = visible;
    }
    visibleTiles.push(row);
  }

  for (const flank of [0, 1, 2] as FlankIndex[]) {
    if (zeroPrivacyFlanks[flank]) {
      revealedByEffects.push(`ZERO_PRIVACY_FLANK_${flank}`);
    }
  }
  for (const e of state.globalEffects) {
    if (e.kind === 'CUSTOM' && e.remainingTurns > 0 && typeof e.metadata?.earningsCallPingUnitId === 'string') {
      revealedByEffects.push(`EARNINGS_PING_${e.metadata.earningsCallPingUnitId}`);
    }
  }

  const visibleEnemyIds = getVisibleEnemyIds(state, viewer);
  let activeEnemyCount = 0;
  for (let i = 0; i < allUnits.length; i++) {
    const u = allUnits[i];
    if (isUnitActiveOnBoard(u) && u.owner !== viewer) {
      activeEnemyCount += 1;
    }
  }
  const concealedEnemyCount = Math.max(0, activeEnemyCount - visibleEnemyIds.length);
  const visibleUnitIds = [...activeFriendlyIds, ...visibleEnemyIds].sort();

  return {
    viewer,
    fogOfWarActive: state.rules.fogOfWarActive,
    visibleTiles,
    visibleUnitIds,
    concealedEnemyCount,
    revealedByEffects,
  };
}

/**
 * Server-safe state sanitizer. Strips all unspotted enemy units from `units`
 * under Forecast of War and masks TwoDrive-hidden enemy unit identities so no
 * hidden information is ever leaked to a client payload.
 */
export function getVisibleState(state: GameState, viewer: PlayerId): GameState {
  const sanitizedUnits: Record<string, UnitInstance> = {};

  for (const [id, u] of Object.entries(state.units)) {
    if (u.owner === viewer) {
      sanitizedUnits[id] = {
        ...u,
        effects: u.effects.map((e) => ({ ...e })),
      };
      continue;
    }

    // Never expose shadowbanned enemies' coordinates/details under FoW
    if (state.rules.fogOfWarActive && !isUnitVisibleToPlayer(state, viewer, u)) {
      continue;
    }

    const cloned: UnitInstance = {
      ...u,
      effects: u.effects.map((e) => ({ ...e })),
    };

    // TwoDrive hides unit name, card/defId, and identifying stats/metadata on opponent's screen
    if (cloned.hiddenByTwoDrive && !cloned.revealedByPaidHype) {
      cloned.name = 'TwoDrive Syncing...';
      cloned.defId = 'HIDDEN_TWODRIVE';
      cloned.unitClass = 'Soldier';
      cloned.roleCategory = 'base';
      cloned.tier = 'Basic';
      cloned.hp = 1;
      cloned.maxHp = 1;
      cloned.atk = 0;
      cloned.def = 0;
      cloned.mov = 0;
      cloned.baseModels = 1;
      cloned.cost = 0;
      cloned.rangeMin = 1;
      cloned.rangeMax = 1;
      cloned.isElite = false;
      cloned.isLarge = false;
      cloned.isUnstealable = false;
      cloned.traits = [];
      cloned.hitBonusPct = 0;
    }

    sanitizedUnits[id] = cloned;
  }

  // Strip hidden enemy references from pendingUndo when sending to opponent
  const sanitizedUndo =
    state.pendingUndo && state.activePlayer === viewer
      ? {
          ...state.pendingUndo,
          prevFlankCp: [...state.pendingUndo.prevFlankCp] as [number, number, number],
          prevExchangePointOwners: { ...state.pendingUndo.prevExchangePointOwners },
          prevExchangePointCapturedAtTurn: state.pendingUndo.prevExchangePointCapturedAtTurn
            ? { ...state.pendingUndo.prevExchangePointCapturedAtTurn }
            : undefined,
          prevExchangePointLastHypeRoundByPlayer: state.pendingUndo
            .prevExchangePointLastHypeRoundByPlayer
            ? Object.fromEntries(
                Object.entries(state.pendingUndo.prevExchangePointLastHypeRoundByPlayer).map(
                  ([k, v]) => [k, { p1: v?.p1 ?? null, p2: v?.p2 ?? null }]
                )
              )
            : undefined,
          exchangeCaptureHypeGranted: state.pendingUndo.exchangeCaptureHypeGranted,
          prevMonopolyTurnsHeld: state.pendingUndo.prevMonopolyTurnsHeld
            ? { ...state.pendingUndo.prevMonopolyTurnsHeld }
            : undefined,
          prevRevealedEnemyIds: [...state.pendingUndo.prevRevealedEnemyIds],
        }
      : null;

  return {
    ...state,
    rules: { ...state.rules },
    flanks: [...state.flanks] as [number, number, number],
    flankColumns: [
      [...state.flankColumns[0]] as [number, number],
      [...state.flankColumns[1]] as [number, number],
      [...state.flankColumns[2]] as [number, number],
    ],
    tiles: state.tiles.map((row) => [...row]),
    highGroundStructures: state.highGroundStructures
      ? Object.fromEntries(
          Object.entries(state.highGroundStructures).map(([k, v]) => [k, { ...v }])
        )
      : undefined,
    players: {
      p1: {
        ...state.players.p1,
        flankCp: [...state.players.p1.flankCp] as [number, number, number],
        nextTurnBonusCp: [...state.players.p1.nextTurnBonusCp] as [number, number, number],
        nextTurnSiphonedCp: [...state.players.p1.nextTurnSiphonedCp] as [number, number, number],
        draftUnitIds:
          viewer === 'p1' || state.phase === 'PLAYING' || state.phase === 'FINISHED'
            ? [...state.players.p1.draftUnitIds]
            : [],
        webCrawlingEnteredUnitIds: [...state.players.p1.webCrawlingEnteredUnitIds],
        skillCooldowns: state.players.p1.skillCooldowns
          ? { ...state.players.p1.skillCooldowns }
          : {},
        skillLastCastTurn: state.players.p1.skillLastCastTurn
          ? { ...state.players.p1.skillLastCastTurn }
          : {},
        proPilotPromptPending: state.players.p1.proPilotPromptPending
          ? {
              ...state.players.p1.proPilotPromptPending,
              unitInstanceIds: [...state.players.p1.proPilotPromptPending.unitInstanceIds],
            }
          : null,
      },
      p2: {
        ...state.players.p2,
        flankCp: [...state.players.p2.flankCp] as [number, number, number],
        nextTurnBonusCp: [...state.players.p2.nextTurnBonusCp] as [number, number, number],
        nextTurnSiphonedCp: [...state.players.p2.nextTurnSiphonedCp] as [number, number, number],
        draftUnitIds:
          viewer === 'p2' || state.phase === 'PLAYING' || state.phase === 'FINISHED'
            ? [...state.players.p2.draftUnitIds]
            : [],
        webCrawlingEnteredUnitIds: [...state.players.p2.webCrawlingEnteredUnitIds],
        skillCooldowns: state.players.p2.skillCooldowns
          ? { ...state.players.p2.skillCooldowns }
          : {},
        skillLastCastTurn: state.players.p2.skillLastCastTurn
          ? { ...state.players.p2.skillLastCastTurn }
          : {},
        proPilotPromptPending: state.players.p2.proPilotPromptPending
          ? {
              ...state.players.p2.proPilotPromptPending,
              unitInstanceIds: [...state.players.p2.proPilotPromptPending.unitInstanceIds],
            }
          : null,
      },
    },
    units: sanitizedUnits,
    exchangePoints: state.exchangePoints.map((ep) => ({
      ...ep,
      tiles: ep.tiles.map((t) => ({ ...t })),
    })),
    globalEffects: state.globalEffects.map((e) => ({
      ...e,
      metadata: e.metadata ? { ...e.metadata } : undefined,
    })),
    pendingUndo: sanitizedUndo,
    events: state.events.filter((ev) => {
      if (!state.rules.fogOfWarActive) return true;
      if (
        ev.type === 'MOVE' ||
        ev.type === 'UNIT_DEPLOYED' ||
        ev.type === 'FLANK_CROSS' ||
        ev.type === 'HAZARD_TRIGGER' ||
        ev.type === 'TOKEN_SPAWNED'
      ) {
        if (ev.player && ev.player !== viewer) {
          if (ev.actorId && !sanitizedUnits[ev.actorId]) return false;
          if (ev.targetId && !sanitizedUnits[ev.targetId]) return false;
        }
      }
      if (ev.type === 'SKILL_CAST') {
        if (ev.player && ev.player !== viewer && ev.actorId && !sanitizedUnits[ev.actorId]) {
          return false;
        }
      }
      return true;
    }),
    winner: state.winner ? { ...state.winner } : null,
  };
}
