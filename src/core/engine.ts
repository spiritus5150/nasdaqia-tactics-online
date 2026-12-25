/**
 * Nasdaqia Tactics Online v1 — Pure Immutable Rules Engine Reducer
 *
 * `applyAction(prevState, action, data)` is strictly pure:
 * - Zero mutation of `prevState`
 * - Deterministic seeded PRNG (`mulberry32`)
 * - Recomputed `stateHash` after every committed action
 * - Full lifecycle: GODDESS_PICK -> ARMY_DRAFT -> DEPLOY -> PLAYING -> FINISHED
 * - All canon rules & edge cases enforced (TC-CAGE, TC-WEB, TC-IDX, TC-2X2,
 *   TC-DEATH, TC-SIG, TC-ASHA, TC-COL, TC-MOS, TC-SUN, TC-UNDO, TC-DET)
 */

import { forecastCombat, forecastDemolishStructure, resolveCombatRoll } from './combat';
import { parseMapGrid } from './dataLoader';
import { getVisibleEnemyIds } from './fow';
import {
  HIGH_GROUND_RULES,
  applyStructureHit,
  buildInitialHighGroundStructures,
  getHighGroundStructureAt,
  highGroundKey,
  toHighGroundUnitAdapter,
} from './highGround';
import { lockMarketState, getGoddessMarketModifier } from './marketFeed';
import {
  findNearestOpenPassableTile,
  getEffectiveTileType,
  getFlankForX,
  getFootprintTiles,
  getOpponent,
  getUnitPrimaryFlank,
  getUnitTiles,
  hasAlphaInMatch,
  hasTrait,
  hasUnitOnTile,
  isFootprintStraddlingFlankBorder,
  isLockdownImmune,
  isUnitActiveOnBoard,
  isUnitFrozen,
  isUnitStunned,
  validateMoveAction,
} from './movement';
import { computeStateHash } from './packets';
import { createRngCursor, nextInt, normalizeSeed } from './rng';
import type { RngCursor } from './rng';
import {
  HYPERSCALE_COST,
  MAX_HYPE,
  addEarningsCallPing,
  addHype,
  applyHeal,
  cloneGameState,
  computeFlankCpForTurn,
  emitEvent,
  evaluateMarketCloseTiebreaker,
  executeSkill,
  findPlayerGoddess,
  isActiveEffectPresent,
  isPlayerHypeFrozen,
  processSimultaneousDeaths,
  spendHype,
  triggerTurnStartSystems,
} from './skills';
import type {
  Action,
  ActionErrorCode,
  ActionResult,
  ActiveEffect,
  BattleEvent,
  CanonicalGameData,
  FlankIndex,
  GameState,
  GoddessDef,
  GridPos,
  HighGroundDamageState,
  HighGroundThemeId,
  MapDef,
  MarketState,
  MatchRules,
  PlayerId,
  PlayerState,
  UnitInstance,
} from './types';

// ---------------------------------------------------------------------------
// Initial State Factory & Unit Instantiation
// ---------------------------------------------------------------------------

export interface CreateMatchOptions {
  data: CanonicalGameData;
  mapDef: MapDef;
  matchSeed: number;
  marketState: MarketState;
  matchId?: string;
  rules?: Partial<MatchRules>;
}

function makeEmptyPlayerState(id: PlayerId): PlayerState {
  return {
    id,
    faction: null,
    goddessId: null,
    hype: 4,
    flankCp: [0, 0, 0],
    nextTurnBonusCp: [0, 0, 0],
    nextTurnSiphonedCp: [0, 0, 0],
    initialUnitCount: 0,
    totalDamageDealt: 0,
    kills: 0,
    monopolyTurnsHeld: 0,
    hypepassActiveTurns: 0,
    proPilotPromptPending: null,
    draftUnitIds: [],
    hasActedThisTurn: false,
    webCrawlingEnteredUnitIds: [],
    webCrawlingHypeGainedThisTurn: 0,
    volatilityRiftHypeGainedThisTurn: false,
    premiumMarginsPhase1Active: false,
    skillCooldowns: {},
    skillLastCastTurn: {},
  };
}

export function createGoddessInstance(
  owner: PlayerId,
  def: GoddessDef,
  instanceId: string,
  x: number,
  y: number
): UnitInstance {
  return {
    instanceId,
    defId: def.id,
    name: def.name,
    owner,
    originalOwner: owner,
    faction: def.faction,
    unitClass: 'Goddess',
    roleCategory: 'goddess',
    tier: 'Goddess',
    footprint: '1x1',
    x,
    y,
    hp: def.human_stats.hp,
    maxHp: def.human_stats.hp,
    atk: def.human_stats.atk,
    def: def.human_stats.def,
    mov: def.human_stats.mov,
    baseModels: 1,
    cost: 0,
    rangeMin: def.range_min,
    rangeMax: def.range_max,
    hitBonusPct: 0,
    traits: ['Goddess', 'Single-Entity', 'Unstealable'],
    isElite: false,
    isUnstealable: true,
    isLarge: false,
    isHyperscale: false,
    hyperscaleActivatedTurn: null,
    leadership: def.human_stats.leadership,
    bravery: def.human_stats.bravery,
    braveryFlankAtkBonusPct: def.bravery_flank_atk_bonus_pct,
    hasActivatedThisTurn: false,
    hasMovedThisTurn: false,
    hasAttackedThisTurn: false,
    tilesMovedThisTurn: 0,
    canMoveThisTurn: true,
    firstEngagementDamageReduced: false,
    saviorTriggered: false,
    algorithmAtkStacks: 0,
    algorithmDefStacks: 0,
    shadowbanned: false,
    shadowbanReturnPos: null,
    shadowbanRemainingRounds: 0,
    hijackedBy: null,
    hiddenByTwoDrive: false,
    revealedByPaidHype: false,
    alive: true,
    effects: [],
  };
}

export function instantiateDraftedUnit(
  data: CanonicalGameData,
  owner: PlayerId,
  defId: string,
  instanceId: string,
  x = 0,
  y = 0
): UnitInstance | null {
  const baseUnit = data.unitsById[defId];
  if (baseUnit) {
    const isLarge =
      hasTrait({ traits: baseUnit.traits }, 'Large') ||
      baseUnit.class === 'Fast Mover' ||
      baseUnit.class === 'Siege';
    return {
      instanceId,
      defId: baseUnit.id,
      name: baseUnit.name,
      owner,
      originalOwner: owner,
      faction: baseUnit.faction,
      unitClass: baseUnit.class,
      roleCategory: 'base',
      tier: baseUnit.tier,
      footprint: '1x1',
      x,
      y,
      hp: baseUnit.hp,
      maxHp: baseUnit.hp,
      atk: baseUnit.atk,
      def: baseUnit.def,
      mov: baseUnit.mov,
      baseModels: baseUnit.models,
      cost: baseUnit.cost,
      rangeMin: baseUnit.range_min,
      rangeMax: baseUnit.range_max,
      // Canonical JSON quirk: units.json stores hit_bonus_pct as decimal fraction (0.1 -> 10)
      hitBonusPct: Math.round(baseUnit.hit_bonus_pct * 100),
      traits: [...baseUnit.traits],
      isElite: baseUnit.tier === 'Elite',
      isUnstealable: false,
      isLarge,
      isHyperscale: false,
      hyperscaleActivatedTurn: null,
      leadership: 0,
      bravery: 0,
      braveryFlankAtkBonusPct: 0,
      hasActivatedThisTurn: false,
      hasMovedThisTurn: false,
      hasAttackedThisTurn: false,
      tilesMovedThisTurn: 0,
      canMoveThisTurn: true,
      firstEngagementDamageReduced: false,
      saviorTriggered: false,
      algorithmAtkStacks: 0,
      algorithmDefStacks: 0,
      shadowbanned: false,
      shadowbanReturnPos: null,
      shadowbanRemainingRounds: 0,
      hijackedBy: null,
      hiddenByTwoDrive: false,
      revealedByPaidHype: false,
      alive: true,
      effects: [],
    };
  }

  const sig = data.signaturesById[defId];
  if (sig) {
    return {
      instanceId,
      defId: sig.id,
      name: sig.name,
      owner,
      originalOwner: owner,
      faction: sig.faction,
      unitClass: 'Signature',
      roleCategory: 'signature',
      tier: 'Signature',
      footprint: '2x2',
      x,
      y,
      hp: sig.hp,
      maxHp: sig.hp,
      atk: sig.atk,
      def: sig.def,
      mov: sig.mov,
      baseModels: 1,
      cost: sig.cost,
      rangeMin: sig.range_min,
      rangeMax: sig.range_max,
      hitBonusPct: 0,
      traits: [...sig.traits],
      isElite: false,
      isUnstealable: true,
      isLarge: true,
      isHyperscale: false,
      hyperscaleActivatedTurn: null,
      leadership: 0,
      bravery: 0,
      braveryFlankAtkBonusPct: 0,
      hasActivatedThisTurn: false,
      hasMovedThisTurn: false,
      hasAttackedThisTurn: false,
      tilesMovedThisTurn: 0,
      canMoveThisTurn: true,
      firstEngagementDamageReduced: false,
      saviorTriggered: false,
      algorithmAtkStacks: 0,
      algorithmDefStacks: 0,
      shadowbanned: false,
      shadowbanReturnPos: null,
      shadowbanRemainingRounds: 0,
      hijackedBy: null,
      hiddenByTwoDrive: false,
      revealedByPaidHype: false,
      alive: true,
      effects: [],
    };
  }

  const exec = data.executivesById[defId];
  if (exec) {
    return {
      instanceId,
      defId: exec.id,
      name: exec.name,
      owner,
      originalOwner: owner,
      faction: exec.faction,
      unitClass: 'Executive',
      roleCategory: 'executive',
      tier: 'Executive',
      footprint: '1x1',
      x,
      y,
      hp: exec.hp,
      maxHp: exec.hp,
      atk: exec.atk,
      def: exec.def,
      mov: exec.mov,
      baseModels: 1,
      cost: exec.cost,
      rangeMin: exec.range_min,
      rangeMax: exec.range_max,
      hitBonusPct: 0,
      traits: [...exec.traits],
      isElite: false,
      isUnstealable: true,
      isLarge: false,
      isHyperscale: false,
      hyperscaleActivatedTurn: null,
      leadership: 0,
      bravery: 0,
      braveryFlankAtkBonusPct: 0,
      hasActivatedThisTurn: false,
      hasMovedThisTurn: false,
      hasAttackedThisTurn: false,
      tilesMovedThisTurn: 0,
      canMoveThisTurn: true,
      firstEngagementDamageReduced: false,
      saviorTriggered: false,
      algorithmAtkStacks: 0,
      algorithmDefStacks: 0,
      shadowbanned: false,
      shadowbanReturnPos: null,
      shadowbanRemainingRounds: 0,
      hijackedBy: null,
      hiddenByTwoDrive: false,
      revealedByPaidHype: false,
      alive: true,
      effects: [],
    };
  }

  const tok = data.tokensById[defId];
  if (tok) {
    return {
      instanceId,
      defId: tok.id,
      name: tok.name,
      owner,
      originalOwner: owner,
      faction: tok.faction,
      unitClass: 'Death Fodder Token',
      roleCategory: 'token',
      tier: 'Token',
      footprint: '1x1',
      x,
      y,
      hp: tok.hp,
      maxHp: tok.hp,
      atk: tok.atk,
      def: tok.def,
      mov: tok.mov,
      baseModels: 1,
      cost: 0,
      rangeMin: tok.range_min,
      rangeMax: tok.range_max,
      hitBonusPct: 0,
      traits: [...tok.traits],
      isElite: false,
      isUnstealable: false,
      isLarge: false,
      isHyperscale: false,
      hyperscaleActivatedTurn: null,
      leadership: 0,
      bravery: 0,
      braveryFlankAtkBonusPct: 0,
      hasActivatedThisTurn: false,
      hasMovedThisTurn: false,
      hasAttackedThisTurn: false,
      tilesMovedThisTurn: 0,
      canMoveThisTurn: true,
      firstEngagementDamageReduced: false,
      saviorTriggered: false,
      algorithmAtkStacks: 0,
      algorithmDefStacks: 0,
      shadowbanned: false,
      shadowbanReturnPos: null,
      shadowbanRemainingRounds: 0,
      hijackedBy: null,
      hiddenByTwoDrive: false,
      revealedByPaidHype: false,
      alive: true,
      effects: [],
    };
  }

  return null;
}

export function createInitialState(options: CreateMatchOptions): GameState {
  const { data, mapDef, marketState } = options;
  const tier = options.rules?.tier ?? mapDef.tier;
  const tierCfg = data.config.match_tiers[tier];
  const enableV11Terrain = options.rules?.enableV11Terrain ?? true;
  const enableVixHazards = options.rules?.enableVixHazards ?? false;
  const neutralMarketMode = options.rules?.neutralMarketMode ?? false;

  const parsedUpdatedMs = Date.parse(marketState.updated_at_iso);
  const lockTimestamp = Number.isNaN(parsedUpdatedMs) ? new Date(0) : new Date(parsedUpdatedMs);

  const locked = lockMarketState(marketState, {
    neutralMode: neutralMarketMode,
    fogOfWarOverride: options.rules?.fogOfWarActive,
    now: lockTimestamp,
  });

  const parsedMap = parseMapGrid(mapDef, {
    enableV11Terrain,
    enableVixHazards,
    vixRegime: locked.vix.regime,
  });

  const rules: MatchRules = {
    tier,
    mapId: mapDef.map_id,
    enableV11Terrain,
    enableVixHazards,
    fogOfWarActive: locked.fog_of_war_active,
    neutralMarketMode,
    isRanked: options.rules?.isRanked ?? tier === 'medium_ranked',
    allowUndoMove: options.rules?.allowUndoMove ?? true,
    p1StartingFaction: options.rules?.p1StartingFaction,
    p2StartingFaction: options.rules?.p2StartingFaction,
  };

  const seed = normalizeSeed(options.matchSeed);
  const rng = createRngCursor(seed);

  const state: GameState = {
    schemaVersion: '1.0.0',
    matchId: options.matchId ?? `match_${seed.toString(16)}`,
    matchSeed: seed,
    rngState: rng.state,
    rngSeq: rng.seq,
    actionSeq: 0,
    stateHash: '',
    phase: 'GODDESS_PICK',
    rules,
    lockedMarketState: locked,
    mapId: mapDef.map_id,
    cols: mapDef.cols,
    rows: mapDef.rows,
    flanks: [...mapDef.flanks] as [number, number, number],
    flankColumns: [
      [...parsedMap.flankColumns[0]] as [number, number],
      [...parsedMap.flankColumns[1]] as [number, number],
      [...parsedMap.flankColumns[2]] as [number, number],
    ],
    tiles: parsedMap.tiles.map((row) => row.map((t) => t.type)),
    highGroundStructures: buildInitialHighGroundStructures(
      mapDef.map_id,
      parsedMap.tiles.map((row) => row.map((t) => t.type)),
      enableV11Terrain,
      mapDef.high_ground_overrides
    ),
    round: 1,
    roundCap: tierCfg.round_cap,
    closingBellStartRound: tierCfg.closing_bell_start_round,
    closingBellActive: false,
    activePlayer: 'p1',
    turnNumber: 1,
    monetizedFlank: 1,
    monetizedFlankLastRotatedRound: 1,
    players: {
      p1: makeEmptyPlayerState('p1'),
      p2: makeEmptyPlayerState('p2'),
    },
    units: {},
    exchangePoints: mapDef.exchange_points.map((ep) => ({
      id: ep.id,
      name: ep.name,
      flank: ep.flank,
      tiles: ep.tiles.map(([x, y]) => ({ x, y })),
      owner: null,
      capturedAtTurn: null,
      lastHypeRoundByPlayer: { p1: null, p2: null },
    })),
    globalEffects: [],
    pendingUndo: null,
    events: [],
    winner: null,
  };

  const batch: BattleEvent[] = [];
  emitEvent(state, batch, {
    type: 'MATCH_START',
    message: `Match ${state.matchId} initialized on ${mapDef.name} (${tier}).`,
  });
  state.stateHash = computeStateHash(state);
  return state;
}

// ---------------------------------------------------------------------------
// Draft Validation (Anti-Spam & Tier Caps)
// ---------------------------------------------------------------------------

export interface DraftValidationResult {
  ok: boolean;
  message?: string;
  totalCostUsd: number;
  squadCount: number;
  execCount: number;
  sigCount: number;
  deathFodderCount: number;
}

export function validateDraft(
  state: GameState,
  playerId: PlayerId,
  unitIds: string[],
  data: CanonicalGameData
): DraftValidationResult {
  const player = state.players[playerId];
  const tierCfg = data.config.match_tiers[state.rules.tier];
  const maxCopies = data.config.army_draft_limits.max_copies_per_unit;
  const maxFodder = data.config.army_draft_limits.max_death_fodder_squads;

  if (!player.faction) {
    return {
      ok: false,
      message: 'Pick a Goddess before submitting draft.',
      totalCostUsd: 0,
      squadCount: 0,
      execCount: 0,
      sigCount: 0,
      deathFodderCount: 0,
    };
  }

  let totalCents = 0;
  let execCount = 0;
  let sigCount = 0;
  let deathFodderCount = 0;
  const copyCounts = new Map<string, number>();

  for (const id of unitIds) {
    const unitDef = data.unitsById[id];
    const sigDef = data.signaturesById[id];
    const execDef = data.executivesById[id];

    const def = unitDef ?? sigDef ?? execDef;
    if (!def) {
      return {
        ok: false,
        message: `Invalid or non-draftable unit ID: ${id}`,
        totalCostUsd: totalCents / 100,
        squadCount: unitIds.length,
        execCount,
        sigCount,
        deathFodderCount,
      };
    }

    if (def.faction !== player.faction) {
      return {
        ok: false,
        message: `Unit ${id} (${def.faction}) does not match faction ${player.faction}.`,
        totalCostUsd: totalCents / 100,
        squadCount: unitIds.length,
        execCount,
        sigCount,
        deathFodderCount,
      };
    }

    const count = (copyCounts.get(id) ?? 0) + 1;
    copyCounts.set(id, count);
    const unitMaxCopies = execDef || sigDef ? 1 : maxCopies;
    if (count > unitMaxCopies) {
      return {
        ok: false,
        message: `Unit ${id} exceeds max ${unitMaxCopies} ${unitMaxCopies === 1 ? 'copy' : 'copies'} cap.`,
        totalCostUsd: totalCents / 100,
        squadCount: unitIds.length,
        execCount,
        sigCount,
        deathFodderCount,
      };
    }

    totalCents += Math.round(def.cost * 100);

    if (sigDef) {
      sigCount += 1;
    } else if (execDef) {
      execCount += 1;
    } else if (unitDef?.class === 'Death Fodder') {
      deathFodderCount += 1;
    }
  }

  const totalCostUsd = totalCents / 100;
  if (totalCents > Math.round(tierCfg.funding_cap_usd * 100)) {
    return {
      ok: false,
      message: `Draft cost $${totalCostUsd} exceeds $${tierCfg.funding_cap_usd} cap.`,
      totalCostUsd,
      squadCount: unitIds.length,
      execCount,
      sigCount,
      deathFodderCount,
    };
  }
  if (unitIds.length > tierCfg.max_squads) {
    return {
      ok: false,
      message: `Draft count ${unitIds.length} exceeds max ${tierCfg.max_squads} squads.`,
      totalCostUsd,
      squadCount: unitIds.length,
      execCount,
      sigCount,
      deathFodderCount,
    };
  }
  if (execCount > tierCfg.max_executives) {
    return {
      ok: false,
      message: `Executive count ${execCount} exceeds tier cap ${tierCfg.max_executives}.`,
      totalCostUsd,
      squadCount: unitIds.length,
      execCount,
      sigCount,
      deathFodderCount,
    };
  }
  // CANON FIX #4: small.max_signatures = 0
  if (sigCount > tierCfg.max_signatures) {
    return {
      ok: false,
      message: `Signature count ${sigCount} exceeds tier cap ${tierCfg.max_signatures}.`,
      totalCostUsd,
      squadCount: unitIds.length,
      execCount,
      sigCount,
      deathFodderCount,
    };
  }
  if (deathFodderCount > maxFodder) {
    return {
      ok: false,
      message: `Death Fodder count ${deathFodderCount} exceeds max ${maxFodder} cap.`,
      totalCostUsd,
      squadCount: unitIds.length,
      execCount,
      sigCount,
      deathFodderCount,
    };
  }

  return {
    ok: true,
    totalCostUsd,
    squadCount: unitIds.length,
    execCount,
    sigCount,
    deathFodderCount,
  };
}

// ---------------------------------------------------------------------------
// Deployment Helpers
// ---------------------------------------------------------------------------

function getDeployRowBounds(state: GameState, player: PlayerId): [number, number] {
  if (player === 'p2') return [0, 2];
  return [state.rows - 3, state.rows - 1];
}

function isLegalDeployPos(
  state: GameState,
  player: PlayerId,
  unit: UnitInstance,
  x: number,
  y: number
): ActionErrorCode | null {
  const [minRow, maxRow] = getDeployRowBounds(state, player);
  const tiles = getFootprintTiles(x, y, unit.footprint);
  const anchorFlank = getFlankForX(x, state.flankColumns);

  if (isFootprintStraddlingFlankBorder(state.flankColumns, x, unit.footprint)) {
    return 'FLANK_BORDER_STRADDLE';
  }

  for (const t of tiles) {
    if (t.x < 0 || t.y < 0 || t.x >= state.cols || t.y >= state.rows) {
      return 'OUT_OF_BOUNDS';
    }
    if (t.y < minRow || t.y > maxRow) {
      return 'OUT_OF_BOUNDS';
    }
    // 2x2 Signature must lie completely inside a single flank at deployment
    if (unit.footprint === '2x2' && getFlankForX(t.x, state.flankColumns) !== anchorFlank) {
      return 'FLANK_BORDER_STRADDLE';
    }
    const tileType = getEffectiveTileType(state, t.x, t.y);
    if (tileType === 'river') return 'IMPASSABLE_RIVER';
    if (tileType === 'wall') return 'IMPASSABLE_WALL';
    if (hasUnitOnTile(state, t.x, t.y, unit.instanceId)) return 'OCCUPIED';
  }
  return null;
}

function autoPlaceArmy(draft: GameState, player: PlayerId): void {
  const [minRow, maxRow] = getDeployRowBounds(draft, player);
  const backRow = player === 'p2' ? minRow : maxRow;
  const centerX = Math.floor(draft.cols / 2);

  // Place Goddess first in back row center
  const goddess = findPlayerGoddess(draft, player);
  if (goddess) {
    let placed = false;
    for (let dx = 0; dx < draft.cols && !placed; dx++) {
      for (const candidateX of [centerX + dx, centerX - dx]) {
        if (candidateX < 0 || candidateX >= draft.cols) continue;
        if (!isLegalDeployPos(draft, player, goddess, candidateX, backRow)) {
          goddess.x = candidateX;
          goddess.y = backRow;
          placed = true;
          break;
        }
      }
    }
  }

  // Place remaining units (2x2 Signatures first so they always fit a single flank cleanly)
  const rest = Object.values(draft.units)
    .filter((u) => u.owner === player && u.roleCategory !== 'goddess')
    .sort((a, b) => {
      if (a.footprint !== b.footprint) return a.footprint === '2x2' ? -1 : 1;
      return a.instanceId.localeCompare(b.instanceId);
    });

  for (const unit of rest) {
    let placed = false;
    const rowsOrder =
      player === 'p2'
        ? [maxRow, minRow + 1, minRow]
        : [minRow, maxRow - 1, maxRow];
    for (const ry of rowsOrder) {
      for (let rx = 0; rx < draft.cols; rx++) {
        if (!isLegalDeployPos(draft, player, unit, rx, ry)) {
          unit.x = rx;
          unit.y = ry;
          placed = true;
          break;
        }
      }
      if (placed) break;
    }
    if (!placed) {
      // Fallback: nearest open passable tile anywhere in deploy zone
      const fallback = findNearestOpenPassableTile(
        draft,
        { x: centerX, y: backRow },
        unit.footprint,
        undefined,
        unit.instanceId
      );
      if (fallback) {
        unit.x = fallback.x;
        unit.y = fallback.y;
      }
    }
  }
}

// Track deploy confirmations inside a clean internal globalEffect marker
function markDeployConfirmed(draft: GameState, player: PlayerId): boolean {
  let marker = draft.globalEffects.find(
    (e) => e.kind === 'CUSTOM' && e.metadata?.isDeployReadyMarker === true
  );
  if (!marker) {
    marker = {
      id: 'eff_deploy_ready_marker',
      kind: 'CUSTOM',
      sourcePlayer: 'p1',
      targetScope: 'global',
      remainingTurns: 9999,
      expiresAt: 'permanent',
      metadata: { isDeployReadyMarker: true, p1Ready: false, p2Ready: false },
    };
    draft.globalEffects.push(marker);
  }
  const meta = marker.metadata ?? {};
  meta[player === 'p1' ? 'p1Ready' : 'p2Ready'] = true;
  marker.metadata = meta;
  return Boolean(meta.p1Ready && meta.p2Ready);
}

function clearDeployReadyMarker(draft: GameState): void {
  draft.globalEffects = draft.globalEffects.filter(
    (e) => !(e.kind === 'CUSTOM' && e.metadata?.isDeployReadyMarker === true)
  );
}

// ---------------------------------------------------------------------------
// Exchange Point Sticky Capture Helper
// ---------------------------------------------------------------------------

function checkExchangePointCaptures(
  draft: GameState,
  batch: BattleEvent[],
  unit: UnitInstance,
  data?: CanonicalGameData
): { anyChanged: boolean; totalHypeGranted: number } {
  if (!unit.alive) {
    return { anyChanged: false, totalHypeGranted: 0 };
  }
  const epCfg = data?.config?.terrain?.exchange_point;
  const captureHypeBonus = epCfg?.capture_hype_bonus ?? 1;
  const oncePerPlayerPerRound = epCfg?.capture_hype_once_per_player_per_round ?? true;
  const respectsHypeCap = epCfg?.respects_hype_cap ?? true;
  const respectsHypeFreeze = epCfg?.respects_hype_freeze ?? true;
  const maxHype = data?.config?.economy_and_turn_rules?.max_hype ?? MAX_HYPE;

  const occupied = getUnitTiles(unit);
  let anyChanged = false;
  let totalHypeGranted = 0;
  const opp = getOpponent(unit.owner);

  for (const ep of draft.exchangePoints) {
    const overlappingTiles = ep.tiles.filter((et) =>
      occupied.some((ot) => ot.x === et.x && ot.y === et.y)
    );
    if (overlappingTiles.length > 0 && ep.owner !== unit.owner) {
      ep.owner = unit.owner;
      ep.capturedAtTurn = draft.turnNumber;
      anyChanged = true;

      if (!ep.lastHypeRoundByPlayer) {
        ep.lastHypeRoundByPlayer = { p1: null, p2: null };
      }

      const alreadyEarnedThisRound =
        oncePerPlayerPerRound && ep.lastHypeRoundByPlayer[unit.owner] === draft.round;
      const hypeFrozen = respectsHypeFreeze && isPlayerHypeFrozen(draft, unit.owner);
      let hypeGranted = 0;

      if (captureHypeBonus > 0 && !alreadyEarnedThisRound && !hypeFrozen) {
        hypeGranted = addHype(
          draft,
          batch,
          unit.owner,
          captureHypeBonus,
          `Exchange Point Capture (${ep.name})`,
          {
            maxHype: respectsHypeCap ? maxHype : Number.POSITIVE_INFINITY,
            respectFreeze: respectsHypeFreeze,
          }
        );
        ep.lastHypeRoundByPlayer[unit.owner] = draft.round;
      }

      totalHypeGranted += hypeGranted;
      const suppressedByCap =
        !alreadyEarnedThisRound && !hypeFrozen && captureHypeBonus > 0 && hypeGranted === 0;
      const anchorTile = overlappingTiles[0];

      emitEvent(draft, batch, {
        type: 'EXCHANGE_CAPTURE',
        player: unit.owner,
        actorId: unit.instanceId,
        flank: ep.flank,
        pos: { x: anchorTile.x, y: anchorTile.y },
        value: hypeGranted,
        message:
          hypeGranted > 0
            ? `${unit.name} captured ${ep.name} (+${hypeGranted} Hype)`
            : `${unit.name} captured ${ep.name}`,
        payload: {
          exchangePointId: ep.id,
          hypeGranted,
          suppressedByGuardrail: alreadyEarnedThisRound,
          suppressedByFreeze: hypeFrozen,
          suppressedByCap,
        },
      });

      if (draft.players[opp].monopolyTurnsHeld > 0) {
        draft.players[opp].monopolyTurnsHeld = 0;
        emitEvent(draft, batch, {
          type: 'MONOPOLY_RESET',
          player: opp,
          message: `${opp.toUpperCase()} Market Monopoly timer reset by capture of ${ep.name}!`,
        });
      }
    }
  }
  return { anyChanged, totalHypeGranted };
}

// ---------------------------------------------------------------------------
// Pure Reducer: applyAction(prevState, action, data)
// ---------------------------------------------------------------------------

function failAction(
  prevState: GameState,
  error: ActionErrorCode,
  message: string
): ActionResult {
  return { ok: false, state: prevState, error, message };
}

function commit(draft: GameState, batch: BattleEvent[]): ActionResult {
  draft.actionSeq += 1;
  draft.stateHash = computeStateHash(draft);
  return { ok: true, state: draft, events: batch };
}

function lockPendingUndo(draft: GameState, reason: ActionErrorCode): void {
  if (draft.pendingUndo) {
    draft.pendingUndo.locked = true;
    draft.pendingUndo.lockReason = reason;
  }
}

export function applyAction(
  prevState: GameState,
  action: Action,
  data: CanonicalGameData
): ActionResult {
  const actorPlayer: PlayerId =
    ('player' in action && action.player ? action.player : prevState.activePlayer);

  // Forfeit works in any non-finished phase
  if (action.type === 'FORFEIT') {
    if (prevState.phase === 'FINISHED') {
      return failAction(prevState, 'WRONG_PHASE', 'Match already finished.');
    }
    const draft = cloneGameState(prevState);
    const batch: BattleEvent[] = [];
    const winner = getOpponent(action.player);
    draft.winner = {
      winner,
      reason: 'FORFEIT',
      detail: `${action.player.toUpperCase()} forfeited.`,
    };
    draft.phase = 'FINISHED';
    emitEvent(draft, batch, {
      type: 'MATCH_END',
      player: winner,
      message: draft.winner.detail,
    });
    return commit(draft, batch);
  }

  switch (action.type) {
    // -----------------------------------------------------------------------
    // PRE-MATCH: BLIND GODDESS PICK
    // -----------------------------------------------------------------------
    case 'PICK_GODDESS': {
      if (prevState.phase !== 'GODDESS_PICK') {
        return failAction(prevState, 'WRONG_PHASE', 'Not in GODDESS_PICK phase.');
      }
      const gDef = data.goddessesById[action.goddessId];
      if (!gDef) {
        return failAction(prevState, 'INVALID_UNIT', `Unknown goddess ID: ${action.goddessId}`);
      }
      const draft = cloneGameState(prevState);
      const batch: BattleEvent[] = [];
      const pState = draft.players[action.player];
      pState.goddessId = gDef.id;
      pState.faction = gDef.faction;

      // Instantiate unplaced Goddess unit
      const gInstId = `${action.player}_goddess`;
      draft.units[gInstId] = createGoddessInstance(action.player, gDef, gInstId, -1, -1);

      emitEvent(draft, batch, {
        type: 'GODDESS_PICKED',
        player: action.player,
        actorId: gInstId,
        message: `${action.player.toUpperCase()} locked ${gDef.name}.`,
      });

      if (draft.players.p1.goddessId && draft.players.p2.goddessId) {
        draft.phase = 'ARMY_DRAFT';
      }
      return commit(draft, batch);
    }

    // -----------------------------------------------------------------------
    // PRE-MATCH: BLIND ARMY DRAFT
    // -----------------------------------------------------------------------
    case 'SUBMIT_DRAFT': {
      if (prevState.phase !== 'ARMY_DRAFT') {
        return failAction(prevState, 'WRONG_PHASE', 'Not in ARMY_DRAFT phase.');
      }
      const check = validateDraft(prevState, action.player, action.unitIds, data);
      if (!check.ok) {
        return failAction(prevState, 'INVALID_DRAFT', check.message ?? 'Invalid draft.');
      }

      const draft = cloneGameState(prevState);
      const batch: BattleEvent[] = [];
      const pState = draft.players[action.player];
      pState.draftUnitIds = [...action.unitIds];

      // Remove any prior non-goddess drafted units for this player before instantiating
      for (const [uid, u] of Object.entries(draft.units)) {
        if (u.owner === action.player && u.roleCategory !== 'goddess') {
          delete draft.units[uid];
        }
      }

      action.unitIds.forEach((defId, idx) => {
        const instId = `${action.player}_u${idx + 1}`;
        const inst = instantiateDraftedUnit(data, action.player, defId, instId, -1, -1);
        if (inst) {
          draft.units[instId] = inst;
        }
      });

      emitEvent(draft, batch, {
        type: 'DRAFT_SUBMITTED',
        player: action.player,
        value: action.unitIds.length,
        message: `${action.player.toUpperCase()} submitted army draft (${action.unitIds.length} units, $${check.totalCostUsd}).`,
      });

      // Transition to DEPLOY once both players have submitted non-empty drafts or explicitly submitted
      const p1Ready = draft.events.some(
        (e) => e.type === 'DRAFT_SUBMITTED' && e.player === 'p1'
      );
      const p2Ready = draft.events.some(
        (e) => e.type === 'DRAFT_SUBMITTED' && e.player === 'p2'
      );
      if (p1Ready && p2Ready) {
        draft.phase = 'DEPLOY';
        autoPlaceArmy(draft, 'p1');
        autoPlaceArmy(draft, 'p2');
      }
      return commit(draft, batch);
    }

    // -----------------------------------------------------------------------
    // PRE-MATCH: SIMULTANEOUS 3-ROW DEPLOYMENT
    // -----------------------------------------------------------------------
    case 'PLACE_UNIT': {
      if (prevState.phase !== 'DEPLOY') {
        return failAction(prevState, 'WRONG_PHASE', 'Not in DEPLOY phase.');
      }
      const unit = prevState.units[action.unitId];
      if (!unit || unit.owner !== action.player) {
        return failAction(prevState, 'INVALID_UNIT', 'Unit not found or owned by opponent.');
      }
      const err = isLegalDeployPos(prevState, action.player, unit, action.x, action.y);
      if (err) {
        const msg =
          err === 'FLANK_BORDER_STRADDLE'
            ? '2x2 Signatures cannot sit across flank borders — deploy fully inside one flank.'
            : `Illegal deploy tile (${action.x},${action.y}): ${err}`;
        return failAction(prevState, err, msg);
      }
      const draft = cloneGameState(prevState);
      const batch: BattleEvent[] = [];
      draft.units[action.unitId].x = action.x;
      draft.units[action.unitId].y = action.y;
      emitEvent(draft, batch, {
        type: 'UNIT_DEPLOYED',
        player: action.player,
        actorId: action.unitId,
        pos: { x: action.x, y: action.y },
        message: `${unit.name} deployed to (${action.x},${action.y}).`,
      });
      return commit(draft, batch);
    }

    case 'CONFIRM_DEPLOY': {
      if (prevState.phase !== 'DEPLOY') {
        return failAction(prevState, 'WRONG_PHASE', 'Not in DEPLOY phase.');
      }
      const draft = cloneGameState(prevState);
      const batch: BattleEvent[] = [];
      const bothReady = markDeployConfirmed(draft, action.player);

      if (bothReady) {
        clearDeployReadyMarker(draft);
        draft.phase = 'PLAYING';
        draft.round = 1;
        draft.turnNumber = 1;
        draft.activePlayer = 'p1';

        // Record initial unit counts & Appla Premium Margins Phase 1
        const p1Count = Object.values(draft.units).filter((u) => u.owner === 'p1' && u.alive).length;
        const p2Count = Object.values(draft.units).filter((u) => u.owner === 'p2' && u.alive).length;
        draft.players.p1.initialUnitCount = p1Count;
        draft.players.p2.initialUnitCount = p2Count;
        if (draft.players.p1.faction === 'Appla' && p2Count > p1Count) {
          draft.players.p1.premiumMarginsPhase1Active = true;
          emitEvent(draft, batch, {
            type: 'PASSIVE_TRIGGER',
            player: 'p1',
            actorId: findPlayerGoddess(draft, 'p1')?.instanceId,
            skillId: 'APP-PASSIVE-PREMIUM-MARGINS',
            message: 'Premium Margins Phase 1 active! All Appla units gain permanent +1 ATK / +1 DEF.',
          });
        }
        if (draft.players.p2.faction === 'Appla' && p1Count > p2Count) {
          draft.players.p2.premiumMarginsPhase1Active = true;
          emitEvent(draft, batch, {
            type: 'PASSIVE_TRIGGER',
            player: 'p2',
            actorId: findPlayerGoddess(draft, 'p2')?.instanceId,
            skillId: 'APP-PASSIVE-PREMIUM-MARGINS',
            message: 'Premium Margins Phase 1 active! All Appla units gain permanent +1 ATK / +1 DEF.',
          });
        }

        // Apply Live Market Meta starting Hype bonus (+1 for bull_surge, clamped 12)
        for (const pid of ['p1', 'p2'] as PlayerId[]) {
          const faction = draft.players[pid].faction;
          if (!faction) continue;
          const m = getGoddessMarketModifier(draft.lockedMarketState, faction);
          if (m.startingHype > 0) {
            addHype(draft, batch, pid, m.startingHype, `Market Bull Surge (${m.symbol})`);
          }
        }

        // Seeded random initial Monetized Flank (only active when Alpha is in the match)
        let rng: RngCursor = { state: draft.rngState, seq: draft.rngSeq };
        const mPick = nextInt(rng, 0, 2);
        rng = mPick.cursor;
        if (hasAlphaInMatch(draft)) {
          draft.monetizedFlank = mPick.value as FlankIndex;
          draft.monetizedFlankLastRotatedRound = 1;

          emitEvent(draft, batch, {
            type: 'TURN_START',
            player: 'p1',
            flank: draft.monetizedFlank,
            message: `Turn 1 begins (P1). Monetized Flank: ${draft.monetizedFlank}.`,
          });
        } else {
          draft.monetizedFlank = 1;
          draft.monetizedFlankLastRotatedRound = 1;

          emitEvent(draft, batch, {
            type: 'TURN_START',
            player: 'p1',
            message: 'Turn 1 begins (P1).',
          });
        }

        // Compute Turn 1 P1 CP with -1 CP penalty (min 1 per active flank)
        for (const f of [0, 1, 2] as FlankIndex[]) {
          draft.players.p1.flankCp[f] = computeFlankCpForTurn(draft, 'p1', f);
        }
        draft.rngState = rng.state;
        draft.rngSeq = rng.seq;
      }

      return commit(draft, batch);
    }

    // -----------------------------------------------------------------------
    // PLAYING PHASE ACTIONS
    // -----------------------------------------------------------------------
    case 'RESOLVE_PROPILOT': {
      if (prevState.phase !== 'PLAYING') {
        return failAction(prevState, 'WRONG_PHASE', 'Match is not in PLAYING phase.');
      }
      if (actorPlayer !== prevState.activePlayer) {
        return failAction(prevState, 'WRONG_PLAYER', 'Not your turn.');
      }
      const prompt = prevState.players[actorPlayer].proPilotPromptPending;
      if (!prompt) {
        return failAction(prevState, 'INVALID_ACTION', 'No ProPilot prompt pending.');
      }

      const draft = cloneGameState(prevState);
      const batch: BattleEvent[] = [];
      const pState = draft.players[actorPlayer];
      const oppId = getOpponent(actorPlayer);
      const activePrompt = pState.proPilotPromptPending!;

      if (action.bulkBuyout) {
        if (activePrompt.bulkBuyoutCost === null) {
          return failAction(prevState, 'INVALID_ACTION', 'Bulk buyout not available for this prompt.');
        }
        if (pState.hype < activePrompt.bulkBuyoutCost) {
          return failAction(prevState, 'INSUFFICIENT_HYPE', `Need ${activePrompt.bulkBuyoutCost} Hype for bulk buyout.`);
        }
        spendHype(draft, batch, actorPlayer, activePrompt.bulkBuyoutCost, 'ProPilot 365 Bulk Buyout');
        // Note: ProPilot 365 bulk buyout is drained, NOT siphoned to Micro
        emitEvent(draft, batch, {
          type: 'PROPILOT_RESOLVED',
          player: actorPlayer,
          value: activePrompt.unitInstanceIds.length,
          message: `${actorPlayer.toUpperCase()} paid ${activePrompt.bulkBuyoutCost}H bulk buyout!`,
        });
      } else {
        const paySet = new Set(
          action.payUnitIds.filter((id) => activePrompt.unitInstanceIds.includes(id))
        );
        const totalCost = paySet.size * activePrompt.perUnitCost;
        if (pState.hype < totalCost) {
          return failAction(prevState, 'INSUFFICIENT_HYPE', `Need ${totalCost} Hype to unlock selected units.`);
        }
        if (totalCost > 0) {
          spendHype(draft, batch, actorPlayer, totalCost, 'ProPilot Payment');
          if (activePrompt.siphonToOpponent) {
            const siphoned = addHype(draft, batch, oppId, totalCost, 'ProPilot Hype Siphon');
            emitEvent(draft, batch, {
              type: 'PASSIVE_TRIGGER',
              player: oppId,
              actorId: findPlayerGoddess(draft, oppId)?.instanceId,
              skillId: 'MIC-PASSIVE-PROPILOT-SIPHON',
              value: siphoned,
              message: `ProPilot Siphon! Micro siphoned +${siphoned} Hype.`,
            });
          }
        }
        for (const uid of activePrompt.unitInstanceIds) {
          if (!paySet.has(uid)) {
            const u = draft.units[uid];
            if (u && isUnitActiveOnBoard(u) && !isLockdownImmune(u)) {
              u.effects.push({
                id: `eff_pp_${draft.actionSeq}_${uid}`,
                kind: 'PROPILOT_LOCK',
                sourcePlayer: oppId,
                sourceSkillId: activePrompt.sourceSkillId,
                targetScope: 'unit',
                targetUnitId: uid,
                remainingTurns: 1,
                expiresAt: 'end_of_enemy_turn',
              });
            }
          }
        }
        emitEvent(draft, batch, {
          type: 'PROPILOT_RESOLVED',
          player: actorPlayer,
          value: paySet.size,
          secondaryValue: activePrompt.unitInstanceIds.length - paySet.size,
          message: `ProPilot resolved: ${paySet.size} paid, ${activePrompt.unitInstanceIds.length - paySet.size} locked.`,
        });
      }

      pState.proPilotPromptPending = null;
      lockPendingUndo(draft, 'UNDO_LOCKED_AFTER_ACTION');
      return commit(draft, batch);
    }

    case 'MOVE': {
      if (prevState.phase !== 'PLAYING') {
        return failAction(prevState, 'WRONG_PHASE', 'Match is not in PLAYING phase.');
      }
      if (actorPlayer !== prevState.activePlayer) {
        return failAction(prevState, 'WRONG_PLAYER', 'Not your turn.');
      }
      if (prevState.players[actorPlayer].proPilotPromptPending) {
        return failAction(prevState, 'PROPILOT_PENDING', 'Resolve ProPilot prompt before moving.');
      }

      const unit = prevState.units[action.unitId];
      if (!unit || !isUnitActiveOnBoard(unit) || unit.owner !== actorPlayer) {
        return failAction(prevState, 'INVALID_UNIT', 'Unit not found or not owned by active player.');
      }
      if (unit.hasMovedThisTurn || unit.hasActivatedThisTurn) {
        return failAction(prevState, 'UNIT_ALREADY_MOVED', `${unit.name} has already moved this turn.`);
      }

      const moveCheck = validateMoveAction(prevState, unit, action.toX, action.toY, action.path);
      if (!moveCheck.ok) {
        return failAction(prevState, moveCheck.error ?? 'INVALID_ACTION', moveCheck.message ?? 'Invalid move.');
      }

      const startFlank = getUnitPrimaryFlank(unit, prevState.flankColumns);
      const antitrustActive = isActiveEffectPresent(prevState, 'ANTITRUST_LAWSUIT');

      // Check cost: Antitrust Lawsuit requires 1 Hype instead of 1 CP to move
      if (antitrustActive) {
        if (prevState.players[actorPlayer].hype < 1) {
          return failAction(prevState, 'INSUFFICIENT_HYPE', 'Antitrust Lawsuit requires 1 Hype to move.');
        }
      } else {
        if (prevState.players[actorPlayer].flankCp[startFlank] < 1) {
          return failAction(prevState, 'INSUFFICIENT_CP', `No CP remaining in flank ${startFlank}.`);
        }
      }

      // Snapshot pre-move visibility & XP ownership for Undo-Move lock rule (TC-UNDO-01/02)
      const prevRevealedEnemyIds = prevState.rules.fogOfWarActive
        ? getVisibleEnemyIds(prevState, actorPlayer)
        : [];
      const prevEpOwners: Record<string, PlayerId | null> = {};
      const prevEpCapturedAtTurn: Record<string, number | null> = {};
      const prevEpLastHypeRoundByPlayer: Record<string, Record<PlayerId, number | null>> = {};
      for (const ep of prevState.exchangePoints) {
        prevEpOwners[ep.id] = ep.owner;
        prevEpCapturedAtTurn[ep.id] = ep.capturedAtTurn;
        prevEpLastHypeRoundByPlayer[ep.id] = {
          p1: ep.lastHypeRoundByPlayer?.p1 ?? null,
          p2: ep.lastHypeRoundByPlayer?.p2 ?? null,
        };
      }
      const prevMonopolyTurnsHeld: Record<PlayerId, number> = {
        p1: prevState.players.p1.monopolyTurnsHeld,
        p2: prevState.players.p2.monopolyTurnsHeld,
      };

      const draft = cloneGameState(prevState);
      const batch: BattleEvent[] = [];
      const draftUnit = draft.units[action.unitId];
      const pState = draft.players[actorPlayer];

      const undoSnap = {
        unitInstanceId: unit.instanceId,
        prevX: unit.x,
        prevY: unit.y,
        prevTilesMovedThisTurn: unit.tilesMovedThisTurn,
        prevHasMovedThisTurn: unit.hasMovedThisTurn,
        prevHasActivatedThisTurn: unit.hasActivatedThisTurn,
        prevFlankCp: [...pState.flankCp] as [number, number, number],
        prevExchangePointOwners: prevEpOwners,
        prevExchangePointCapturedAtTurn: prevEpCapturedAtTurn,
        prevExchangePointLastHypeRoundByPlayer: prevEpLastHypeRoundByPlayer,
        exchangeCaptureHypeGranted: 0,
        prevMonopolyTurnsHeld,
        prevRevealedEnemyIds,
        prevPlayerHasActedThisTurn: pState.hasActedThisTurn,
        locked: false,
        lockReason: undefined as string | undefined,
      };

      // Deduct cost
      if (antitrustActive) {
        spendHype(draft, batch, actorPlayer, 1, 'Antitrust Lawsuit Move');
        undoSnap.locked = true;
        undoSnap.lockReason = 'UNDO_LOCKED_AFTER_ACTION';
      } else {
        pState.flankCp[startFlank] -= 1;
      }

      // Apply position & movement tracking
      draftUnit.x = action.toX;
      draftUnit.y = action.toY;
      draftUnit.hasMovedThisTurn = true;
      draftUnit.tilesMovedThisTurn = Math.max(0, moveCheck.path.length - 1);
      pState.hasActedThisTurn = true;

      emitEvent(draft, batch, {
        type: 'MOVE',
        player: actorPlayer,
        actorId: draftUnit.instanceId,
        flank: getUnitPrimaryFlank(draftUnit, draft.flankColumns),
        pos: { x: action.toX, y: action.toY },
        value: moveCheck.cost,
        message: `${draftUnit.name} moved to (${action.toX},${action.toY}) [cost ${moveCheck.cost} MOV].`,
      });

      if (moveCheck.crossesFlank) {
        emitEvent(draft, batch, {
          type: 'FLANK_CROSS',
          player: actorPlayer,
          actorId: draftUnit.instanceId,
          flank: getUnitPrimaryFlank(draftUnit, draft.flankColumns),
          message: `${draftUnit.name} crossed flank boundary.`,
        });
      }

      // Alpha Bot — Web Crawling Monetized Flank entry trigger (TC-WEB-03/04, mirror-safe)
      if (startFlank !== draft.monetizedFlank && moveCheck.flanksEntered.includes(draft.monetizedFlank)) {
        const alphaBots = Object.values(draft.units)
          .filter(
            (u) =>
              u.instanceId !== draftUnit.instanceId &&
              isUnitActiveOnBoard(u) &&
              u.defId === 'ALP-SIG-1' &&
              getUnitPrimaryFlank(u, draft.flankColumns) === draft.monetizedFlank
          )
          .sort((a, b) => a.instanceId.localeCompare(b.instanceId));
        for (const alphaBot of alphaBots) {
          const alphaPlayer = draft.players[alphaBot.owner];
          if (
            !alphaPlayer.webCrawlingEnteredUnitIds.includes(draftUnit.instanceId) &&
            alphaPlayer.webCrawlingHypeGainedThisTurn < 4
          ) {
            alphaPlayer.webCrawlingEnteredUnitIds.push(draftUnit.instanceId);
            alphaPlayer.webCrawlingHypeGainedThisTurn += 1;
            addHype(draft, batch, alphaBot.owner, 1, 'Web Crawling Monetized Flank Entry');
            undoSnap.locked = true;
            undoSnap.lockReason = 'UNDO_LOCKED_AFTER_ACTION';
          }
        }
      }

      // Exchange Point sticky capture check (TC-2X2-04, TC-EP-HYPE-01..06)
      const epCapture = checkExchangePointCaptures(draft, batch, draftUnit, data);
      undoSnap.exchangeCaptureHypeGranted = epCapture.totalHypeGranted;

      // Forecast of War reveal lock check (TC-UNDO-02)
      if (draft.rules.fogOfWarActive) {
        const newRevealedEnemyIds = getVisibleEnemyIds(draft, actorPlayer);
        const prevSet = new Set(prevRevealedEnemyIds);
        const spottedNewEnemy = newRevealedEnemyIds.some((id) => !prevSet.has(id));
        if (spottedNewEnemy || epCapture.anyChanged) {
          undoSnap.locked = true;
          undoSnap.lockReason = 'UNDO_LOCKED_REVEAL_OCCURRED';
        }
      }

      draft.pendingUndo = draft.rules.allowUndoMove === false
        ? { ...undoSnap, locked: true, lockReason: 'UNDO_LOCKED_AFTER_ACTION' }
        : undoSnap;

      return commit(draft, batch);
    }

    case 'UNDO_MOVE': {
      if (prevState.phase !== 'PLAYING') {
        return failAction(prevState, 'WRONG_PHASE', 'Match is not in PLAYING phase.');
      }
      if (actorPlayer !== prevState.activePlayer) {
        return failAction(prevState, 'WRONG_PLAYER', 'Not your turn.');
      }
      const undo = prevState.pendingUndo;
      if (!undo) {
        return failAction(prevState, 'UNDO_LOCKED_NO_MOVE', 'No move available to undo.');
      }
      if (undo.locked) {
        return failAction(
          prevState,
          (undo.lockReason as ActionErrorCode) ?? 'UNDO_LOCKED_AFTER_ACTION',
          'Move cannot be undone.'
        );
      }

      const draft = cloneGameState(prevState);
      const batch: BattleEvent[] = [];
      const u = draft.units[undo.unitInstanceId];
      if (!u) {
        return failAction(prevState, 'INVALID_UNIT', 'Moved unit no longer exists.');
      }
      u.x = undo.prevX;
      u.y = undo.prevY;
      u.tilesMovedThisTurn = undo.prevTilesMovedThisTurn;
      u.hasMovedThisTurn = undo.prevHasMovedThisTurn;
      u.hasActivatedThisTurn = undo.prevHasActivatedThisTurn;
      draft.players[actorPlayer].flankCp = [...undo.prevFlankCp] as [number, number, number];
      draft.players[actorPlayer].hasActedThisTurn = undo.prevPlayerHasActedThisTurn;
      const hypeToRevert = undo.exchangeCaptureHypeGranted ?? 0;
      if (hypeToRevert > 0) {
        draft.players[actorPlayer].hype = Math.max(
          0,
          draft.players[actorPlayer].hype - hypeToRevert
        );
      }
      for (const ep of draft.exchangePoints) {
        if (ep.id in undo.prevExchangePointOwners) {
          ep.owner = undo.prevExchangePointOwners[ep.id];
        }
        if (undo.prevExchangePointCapturedAtTurn && ep.id in undo.prevExchangePointCapturedAtTurn) {
          ep.capturedAtTurn = undo.prevExchangePointCapturedAtTurn[ep.id];
        }
        if (
          undo.prevExchangePointLastHypeRoundByPlayer &&
          ep.id in undo.prevExchangePointLastHypeRoundByPlayer
        ) {
          const prevRounds = undo.prevExchangePointLastHypeRoundByPlayer[ep.id];
          ep.lastHypeRoundByPlayer = {
            p1: prevRounds?.p1 ?? null,
            p2: prevRounds?.p2 ?? null,
          };
        }
      }
      if (undo.prevMonopolyTurnsHeld) {
        draft.players.p1.monopolyTurnsHeld = undo.prevMonopolyTurnsHeld.p1;
        draft.players.p2.monopolyTurnsHeld = undo.prevMonopolyTurnsHeld.p2;
      }
      draft.pendingUndo = null;
      emitEvent(draft, batch, {
        type: 'UNDO_MOVE',
        player: actorPlayer,
        actorId: u.instanceId,
        pos: { x: u.x, y: u.y },
        message: `Undid move for ${u.name} back to (${u.x},${u.y}).`,
      });
      return commit(draft, batch);
    }

    case 'ATTACK': {
      if (prevState.phase !== 'PLAYING') {
        return failAction(prevState, 'WRONG_PHASE', 'Match is not in PLAYING phase.');
      }
      if (actorPlayer !== prevState.activePlayer) {
        return failAction(prevState, 'WRONG_PLAYER', 'Not your turn.');
      }
      if (prevState.players[actorPlayer].proPilotPromptPending) {
        return failAction(prevState, 'PROPILOT_PENDING', 'Resolve ProPilot prompt before attacking.');
      }
      const attacker = prevState.units[action.attackerId];
      if (!attacker || !isUnitActiveOnBoard(attacker) || attacker.owner !== actorPlayer) {
        return failAction(prevState, 'INVALID_UNIT', 'Attacker not valid or not owned by active player.');
      }

      const forecast = forecastCombat(prevState, action.attackerId, action.targetId);
      if (!forecast.canAttack) {
        return failAction(
          prevState,
          forecast.reason ?? 'INVALID_TARGET',
          `Attack illegal: ${forecast.reason}`
        );
      }

      const startFlank = getUnitPrimaryFlank(attacker, prevState.flankColumns);
      const antitrustActive = isActiveEffectPresent(prevState, 'ANTITRUST_LAWSUIT');
      const needsCp = !attacker.hasMovedThisTurn || antitrustActive;
      if (needsCp && prevState.players[actorPlayer].flankCp[startFlank] < 1) {
        return failAction(prevState, 'INSUFFICIENT_CP', `No CP remaining in flank ${startFlank}.`);
      }

      const draft = cloneGameState(prevState);
      const batch: BattleEvent[] = [];
      const draftAttacker = draft.units[action.attackerId];
      const draftTarget = draft.units[action.targetId];
      const pState = draft.players[actorPlayer];

      if (needsCp) {
        pState.flankCp[startFlank] -= 1;
      }
      draftAttacker.hasAttackedThisTurn = true;
      draftAttacker.hasActivatedThisTurn = true;
      pState.hasActedThisTurn = true;
      lockPendingUndo(draft, 'UNDO_LOCKED_AFTER_ACTION');

      const rng: RngCursor = { state: draft.rngState, seq: draft.rngSeq };
      const resolution = resolveCombatRoll(forecast, rng);
      draft.rngState = resolution.cursor.state;
      draft.rngSeq = resolution.cursor.seq;

      if (!resolution.didHit) {
        emitEvent(draft, batch, {
          type: 'ATTACK_MISS',
          player: actorPlayer,
          actorId: draftAttacker.instanceId,
          targetId: draftTarget.instanceId,
          value: resolution.hitRoll,
          secondaryValue: forecast.hitPct,
          message: `${draftAttacker.name} missed ${draftTarget.name} (roll ${resolution.hitRoll} > ${forecast.hitPct}%)!`,
        });
        return commit(draft, batch);
      }

      draftTarget.hp -= resolution.damageDealt;
      pState.totalDamageDealt += resolution.damageDealt;

      // Ceramic Shieldwall consumes first-hit reduction after taking damage
      if (draftTarget.defId === 'APP-TNK-3' && !draftTarget.firstEngagementDamageReduced) {
        draftTarget.firstEngagementDamageReduced = true;
      }

      emitEvent(draft, batch, {
        type: 'ATTACK',
        player: actorPlayer,
        actorId: draftAttacker.instanceId,
        targetId: draftTarget.instanceId,
        value: resolution.damageDealt,
        isCrit: resolution.isCrit,
        message: resolution.isCrit
          ? `CRIT! ${draftAttacker.name} hit ${draftTarget.name} for ${resolution.damageDealt} dmg!`
          : `${draftAttacker.name} hit ${draftTarget.name} for ${resolution.damageDealt} dmg.`,
        payload: {
          hitRoll: resolution.hitRoll,
          hitPct: forecast.hitPct,
          critRoll: resolution.critRoll,
          critPct: forecast.critPct,
        },
      });

      // Nivi Elite Siege — DGX SuperPOD (+1 Hype on hit)
      if (draftAttacker.defId === 'NIV-SGE-3') {
        addHype(draft, batch, actorPlayer, 1, 'DGX SuperPOD');
      }

      if (draftTarget.hp > 0) {
        // Micro Elite Siege — Blue Screen Cannon (-1 MOV next turn)
        if (draftAttacker.defId === 'MIC-SGE-3' && !isLockdownImmune(draftTarget)) {
          draftTarget.effects.push({
            id: `eff_bsod_${draft.actionSeq}`,
            kind: 'SLOW_MOV',
            sourcePlayer: actorPlayer,
            sourceUnitId: draftAttacker.instanceId,
            targetScope: 'unit',
            targetUnitId: draftTarget.instanceId,
            remainingTurns: 1,
            expiresAt: 'end_of_enemy_turn',
            movDelta: -1,
          });
        }

        // Asha — Savior Passive (survives at <=10% Max HP -> instant +50% Max HP heal, once per unit per match; disabled CB)
        if (
          !draft.closingBellActive &&
          !draftTarget.saviorTriggered &&
          draftTarget.hp * 10 <= draftTarget.maxHp
        ) {
          const targetFlank = getUnitPrimaryFlank(draftTarget, draft.flankColumns);
          const ashaUnit = Object.values(draft.units).find(
            (u) =>
              isUnitActiveOnBoard(u) &&
              u.owner === draftTarget.owner &&
              u.defId === 'MIC-EXC-2' &&
              getUnitPrimaryFlank(u, draft.flankColumns) === targetFlank
          );
          if (ashaUnit) {
            const healed = applyHeal(
              draft,
              batch,
              draftTarget,
              Math.round(draftTarget.maxHp * 0.5),
              'Asha Savior'
            );
            if (healed > 0) {
              draftTarget.saviorTriggered = true;
              emitEvent(draft, batch, {
                type: 'PASSIVE_TRIGGER',
                player: draftTarget.owner,
                actorId: ashaUnit.instanceId,
                targetId: draftTarget.instanceId,
                flank: targetFlank,
                pos: { x: draftTarget.x, y: draftTarget.y },
                skillId: 'MIC-PASSIVE-SAVIOR',
                value: healed,
                message: `Asha's Savior rescued ${draftTarget.name} for +${healed} HP (once per unit)!`,
              });
            }
          }
        }
      } else {
        processSimultaneousDeaths(draft, batch, {
          killerId: draftAttacker.instanceId,
          isActiveCombatOrSkill: true,
        });
      }

      return commit(draft, batch);
    }

    case 'DEMOLISH_HIGH_GROUND': {
      if (prevState.phase !== 'PLAYING') {
        return failAction(prevState, 'WRONG_PHASE', 'Match is not in PLAYING phase.');
      }
      if (actorPlayer !== prevState.activePlayer) {
        return failAction(prevState, 'WRONG_PLAYER', 'Not your turn.');
      }
      if (prevState.players[actorPlayer].proPilotPromptPending) {
        return failAction(prevState, 'PROPILOT_PENDING', 'Resolve ProPilot prompt before demolishing.');
      }
      const attacker = prevState.units[action.attackerId];
      if (!attacker || !isUnitActiveOnBoard(attacker) || attacker.owner !== actorPlayer) {
        return failAction(prevState, 'INVALID_UNIT', 'Attacker not valid or not owned by active player.');
      }

      const fc = forecastDemolishStructure(prevState, action.attackerId, action.targetX, action.targetY);
      if (!fc.canDemolish) {
        return failAction(
          prevState,
          fc.reason ?? 'NOT_ACTIVE_HIGH_GROUND',
          `Demolition illegal: ${fc.reason ?? 'NOT_ACTIVE_HIGH_GROUND'}`
        );
      }

      const startFlank = getUnitPrimaryFlank(attacker, prevState.flankColumns);
      const antitrustActive = isActiveEffectPresent(prevState, 'ANTITRUST_LAWSUIT');
      const needsCp = !attacker.hasMovedThisTurn || antitrustActive;
      if (needsCp && prevState.players[actorPlayer].flankCp[startFlank] < 1) {
        return failAction(prevState, 'INSUFFICIENT_CP', `No CP remaining in flank ${startFlank}.`);
      }

      const draft = cloneGameState(prevState);
      const batch: BattleEvent[] = [];
      const draftAttacker = draft.units[action.attackerId];
      const pState = draft.players[actorPlayer];

      if (needsCp) {
        pState.flankCp[startFlank] -= 1;
      }
      draftAttacker.hasAttackedThisTurn = true;
      draftAttacker.hasActivatedThisTurn = true;
      pState.hasActedThisTurn = true;
      lockPendingUndo(draft, 'UNDO_LOCKED_AFTER_ACTION');

      if (!draft.highGroundStructures) {
        draft.highGroundStructures = {};
      }
      const currentStruct = getHighGroundStructureAt(draft, action.targetX, action.targetY)!;
      const unitsOnTile = Object.values(draft.units).filter(
        (u) =>
          isUnitActiveOnBoard(u) &&
          getUnitTiles(u).some((t) => t.x === action.targetX && t.y === action.targetY)
      );
      const result = applyStructureHit({
        tile: currentStruct,
        hits: 1,
        unitsOnTile: unitsOnTile.map(toHighGroundUnitAdapter),
        rules: HIGH_GROUND_RULES,
      });

      const updatedStruct = {
        ...currentStruct,
        structureHp: result.tile.structureHp,
        maxStructureHp: result.tile.maxStructureHp,
        damageState: result.tile.damageState as HighGroundDamageState,
        theme: (result.tile.theme ?? currentStruct.theme) as HighGroundThemeId,
        spriteKey: result.tile.spriteKey,
        type: (result.tile.type === 'rubble' ? 'rubble' : 'high_ground') as 'high_ground' | 'rubble',
        isHighGround: result.tile.isHighGround,
        passableLowCover: result.tile.passableLowCover,
      };
      draft.highGroundStructures[highGroundKey(action.targetX, action.targetY)] = updatedStruct;

      if (!result.collapsed) {
        emitEvent(draft, batch, {
          type: 'STRUCTURE_DAMAGED',
          player: actorPlayer,
          actorId: draftAttacker.instanceId,
          pos: { x: action.targetX, y: action.targetY },
          value: updatedStruct.structureHp,
          secondaryValue: updatedStruct.maxStructureHp,
          message: `${draftAttacker.name} cracked the high-ground building (${updatedStruct.structureHp}/${updatedStruct.maxStructureHp} HP left).`,
        });
      } else {
        draft.tiles[action.targetY][action.targetX] = 'rubble';
        emitEvent(draft, batch, {
          type: 'STRUCTURE_COLLAPSED',
          player: actorPlayer,
          actorId: draftAttacker.instanceId,
          pos: { x: action.targetX, y: action.targetY },
          value: 0,
          secondaryValue: updatedStruct.maxStructureHp,
          message: `${draftAttacker.name} demolished the high-ground building into rubble!`,
        });

        const collapsedDeadIds: string[] = [];
        for (const pen of result.fallPenalties) {
          if (!pen.unitId) continue;
          const u = draft.units[pen.unitId];
          if (!u || !isUnitActiveOnBoard(u)) continue;
          u.hp = Math.max(0, u.hp - pen.damage);
          if (u.owner !== actorPlayer) {
            pState.totalDamageDealt += pen.damage;
          }
          emitEvent(draft, batch, {
            type: 'DAMAGE',
            player: actorPlayer,
            actorId: draftAttacker.instanceId,
            targetId: u.instanceId,
            pos: { x: action.targetX, y: action.targetY },
            value: pen.damage,
            isTrueDamage: true,
            message: `${u.name} took ${pen.damage} fall damage from the collapse!`,
          });
          if (pen.ko || u.hp <= 0) {
            collapsedDeadIds.push(u.instanceId);
          } else if (pen.stunnedTurns > 0) {
            u.effects.push({
              id: `eff_hg_stun_${draft.actionSeq}_${u.instanceId}`,
              kind: 'STUNNED',
              sourcePlayer: actorPlayer,
              sourceUnitId: draftAttacker.instanceId,
              targetScope: 'unit',
              targetUnitId: u.instanceId,
              remainingTurns: pen.stunnedTurns,
              expiresAt: 'end_of_enemy_turn',
              metadata: {
                cannotCounterTurns: pen.cannotCounterTurns,
                source: 'high_ground_collapse',
              },
            });
          }
        }
        if (collapsedDeadIds.length > 0) {
          processSimultaneousDeaths(draft, batch, {
            killerId: draftAttacker.instanceId,
            isActiveCombatOrSkill: true,
            explicitDeadIds: collapsedDeadIds,
          });
        }
      }

      return commit(draft, batch);
    }

    case 'ACTIVATE_HYPERSCALE': {
      if (prevState.phase !== 'PLAYING') {
        return failAction(prevState, 'WRONG_PHASE', 'Match is not in PLAYING phase.');
      }
      if (actorPlayer !== prevState.activePlayer) {
        return failAction(prevState, 'WRONG_PLAYER', 'Not your turn.');
      }
      if (prevState.players[actorPlayer].proPilotPromptPending) {
        return failAction(prevState, 'PROPILOT_PENDING', 'Resolve ProPilot prompt before activating Hyperscale.');
      }
      const goddess = findPlayerGoddess(prevState, actorPlayer);
      if (!goddess || !isUnitActiveOnBoard(goddess)) {
        return failAction(prevState, 'INVALID_UNIT', 'Goddess is not active.');
      }
      if (goddess.isHyperscale) {
        return failAction(prevState, 'INVALID_ACTION', 'Goddess is already in Hyperscale Form.');
      }
      if (isUnitStunned(goddess)) {
        return failAction(prevState, 'STUNNED', `${goddess.name} is stunned and cannot transform.`);
      }
      if (isUnitFrozen(goddess)) {
        return failAction(prevState, 'FROZEN', `${goddess.name} is frozen and cannot transform.`);
      }
      if (prevState.players[actorPlayer].hype < HYPERSCALE_COST) {
        return failAction(prevState, 'INSUFFICIENT_HYPE', `Need ${HYPERSCALE_COST} Hype to transform.`);
      }

      const draft = cloneGameState(prevState);
      const batch: BattleEvent[] = [];
      const draftGoddess = findPlayerGoddess(draft, actorPlayer)!;

      // Activation-turn grace: skip revert check on turn of transformation
      spendHype(draft, batch, actorPlayer, HYPERSCALE_COST, 'Hyperscale Form', true);
      draftGoddess.isHyperscale = true;
      draftGoddess.hyperscaleActivatedTurn = draft.turnNumber;
      draft.players[actorPlayer].hasActedThisTurn = true;
      lockPendingUndo(draft, 'UNDO_LOCKED_AFTER_ACTION');
      addEarningsCallPing(draft, batch, actorPlayer, draftGoddess);

      emitEvent(draft, batch, {
        type: 'HYPERSCALE_TRANSFORM',
        player: actorPlayer,
        actorId: draftGoddess.instanceId,
        message: `${draftGoddess.name} transformed into HYPERSCALE FORM! (+2 ATK / +2 DEF / +1 MOV, -1H skills)`,
      });
      return commit(draft, batch);
    }

    case 'USE_SKILL': {
      if (prevState.phase !== 'PLAYING') {
        return failAction(prevState, 'WRONG_PHASE', 'Match is not in PLAYING phase.');
      }
      if (actorPlayer !== prevState.activePlayer) {
        return failAction(prevState, 'WRONG_PLAYER', 'Not your turn.');
      }
      if (prevState.players[actorPlayer].proPilotPromptPending) {
        return failAction(prevState, 'PROPILOT_PENDING', 'Resolve ProPilot prompt before using a skill.');
      }
      const actor = prevState.units[action.actorId];
      if (!actor || !isUnitActiveOnBoard(actor) || actor.owner !== actorPlayer) {
        return failAction(prevState, 'INVALID_UNIT', 'Skill actor invalid or not owned by active player.');
      }
      if (actor.hijackedBy) {
        return failAction(prevState, 'INVALID_ACTION', 'Hijacked units cannot cast active skills.');
      }

      const draft = cloneGameState(prevState);
      const batch: BattleEvent[] = [];
      const res = executeSkill(draft, batch, {
        actorId: action.actorId,
        skillId: action.skillId,
        targetUnitId: action.targetUnitId,
        targetUnitIds: action.targetUnitIds,
        secondaryUnitId: action.secondaryUnitId,
        targetFlank: action.targetFlank,
        targetPos: action.targetPos,
        data,
      });
      if (!res.ok) {
        return failAction(prevState, res.error ?? 'INVALID_SKILL', res.message ?? 'Skill failed.');
      }
      draft.players[actorPlayer].hasActedThisTurn = true;
      lockPendingUndo(draft, 'UNDO_LOCKED_AFTER_ACTION');
      return commit(draft, batch);
    }

    case 'SUNSET_UNIT': {
      if (prevState.phase !== 'PLAYING') {
        return failAction(prevState, 'WRONG_PHASE', 'Match is not in PLAYING phase.');
      }
      if (actorPlayer !== prevState.activePlayer) {
        return failAction(prevState, 'WRONG_PLAYER', 'Not your turn.');
      }
      if (prevState.players[actorPlayer].proPilotPromptPending) {
        return failAction(prevState, 'PROPILOT_PENDING', 'Resolve ProPilot prompt before using Sunset.');
      }
      if (prevState.players[actorPlayer].faction !== 'Alpha') {
        return failAction(prevState, 'INVALID_ACTION', 'Only Alpha can use Active Sunset.');
      }
      const target = prevState.units[action.unitId];
      if (!target || !isUnitActiveOnBoard(target) || target.owner !== actorPlayer) {
        return failAction(prevState, 'INVALID_UNIT', 'Sunset target invalid.');
      }
      // Squads only (cannot Sunset Goddess, Executive, or Alpha Bot / Signature)
      if (target.roleCategory !== 'base' && target.roleCategory !== 'token') {
        return failAction(prevState, 'SUNSET_INVALID_UNIT', 'Only squads can be Sunset.');
      }
      const flank = getUnitPrimaryFlank(target, prevState.flankColumns);
      if (flank !== prevState.monetizedFlank) {
        return failAction(
          prevState,
          'SUNSET_OUTSIDE_MONETIZED_FLANK',
          'Target must be inside the Monetized Flank.'
        );
      }
      // Strictly < 30% Max HP (TC-SUN-01 / TC-SUN-02)
      if (target.hp * 10 >= target.maxHp * 3) {
        return failAction(prevState, 'HP_NOT_UNDER_30_PCT', 'Squad HP must be strictly under 30% to Sunset.');
      }

      const draft = cloneGameState(prevState);
      const batch: BattleEvent[] = [];
      const draftTarget = draft.units[action.unitId];
      emitEvent(draft, batch, {
        type: 'SUNSET',
        player: actorPlayer,
        targetId: draftTarget.instanceId,
        flank,
        message: `Alpha Sunset ${draftTarget.name} (+1 Hype, 0 CP).`,
      });
      draftTarget.hp = 0;
      addHype(draft, batch, actorPlayer, 1, 'Alpha Graveyard Sunset');
      draft.players[actorPlayer].hasActedThisTurn = true;
      lockPendingUndo(draft, 'UNDO_LOCKED_AFTER_ACTION');
      // Triggers The Algorithm, denies Ad Revenue & Supply Chain
      processSimultaneousDeaths(draft, batch, {
        isSunset: true,
        isActiveCombatOrSkill: true,
        explicitDeadIds: [draftTarget.instanceId],
      });
      return commit(draft, batch);
    }

    case 'REVEAL_TWODRIVE_UNIT': {
      if (prevState.phase !== 'PLAYING') {
        return failAction(prevState, 'WRONG_PHASE', 'Match is not in PLAYING phase.');
      }
      if (actorPlayer !== prevState.activePlayer) {
        return failAction(prevState, 'WRONG_PLAYER', 'Not your turn.');
      }
      if (prevState.players[actorPlayer].proPilotPromptPending) {
        return failAction(prevState, 'PROPILOT_PENDING', 'Resolve ProPilot prompt before revealing a unit.');
      }
      const target = prevState.units[action.unitId];
      if (!target || !isUnitActiveOnBoard(target) || target.owner === actorPlayer) {
        return failAction(prevState, 'INVALID_TARGET', 'Target enemy unit not found.');
      }
      if (!target.hiddenByTwoDrive || target.revealedByPaidHype) {
        return failAction(prevState, 'INVALID_ACTION', 'Target is not hidden by TwoDrive.');
      }
      if (prevState.players[actorPlayer].hype < 1) {
        return failAction(prevState, 'INSUFFICIENT_HYPE', 'Need 1 Hype to reveal TwoDrive unit.');
      }
      const draft = cloneGameState(prevState);
      const batch: BattleEvent[] = [];
      spendHype(draft, batch, actorPlayer, 1, 'Reveal TwoDrive Unit');
      draft.units[action.unitId].revealedByPaidHype = true;
      draft.players[actorPlayer].hasActedThisTurn = true;
      lockPendingUndo(draft, 'UNDO_LOCKED_AFTER_ACTION');
      emitEvent(draft, batch, {
        type: 'FOW_REVEAL',
        player: actorPlayer,
        targetId: action.unitId,
        message: `Paid 1 Hype to reveal TwoDrive unit ${draft.units[action.unitId].name}!`,
      });
      return commit(draft, batch);
    }

    case 'END_TURN': {
      if (prevState.phase !== 'PLAYING') {
        return failAction(prevState, 'WRONG_PHASE', 'Match is not in PLAYING phase.');
      }
      if (actorPlayer !== prevState.activePlayer) {
        return failAction(prevState, 'WRONG_PLAYER', 'Not your turn.');
      }

      const draft = cloneGameState(prevState);
      const batch: BattleEvent[] = [];
      const pState = draft.players[actorPlayer];

      // Auto-decline any unresolved ProPilot prompts (never soft-lock on END_TURN!)
      if (pState.proPilotPromptPending) {
        for (const uid of pState.proPilotPromptPending.unitInstanceIds) {
          const u = draft.units[uid];
          if (u && isUnitActiveOnBoard(u) && !isLockdownImmune(u)) {
            u.effects.push({
              id: `eff_pp_auto_${draft.actionSeq}_${uid}`,
              kind: 'PROPILOT_LOCK',
              sourcePlayer: getOpponent(actorPlayer),
              targetScope: 'unit',
              targetUnitId: uid,
              remainingTurns: 1,
              expiresAt: 'end_of_enemy_turn',
            });
          }
        }
        pState.proPilotPromptPending = null;
      }

      // Return any surviving Hostile Takeover hijacked units to originalOwner BEFORE end-of-turn hazards
      for (const u of Object.values(draft.units)) {
        if (u.alive && u.hijackedBy === actorPlayer) {
          u.owner = u.originalOwner;
          u.hijackedBy = null;
          u.hasActivatedThisTurn = false;
          u.hasMovedThisTurn = false;
          u.hasAttackedThisTurn = false;
          u.tilesMovedThisTurn = 0;
          const origStillHidden = draft.globalEffects.some(
            (e) =>
              e.kind === 'TWODRIVE_HIDE' &&
              e.targetPlayer === u.originalOwner &&
              e.remainingTurns > 0
          );
          u.hiddenByTwoDrive = origStillHidden;
          u.revealedByPaidHype = false;
          emitEvent(draft, batch, {
            type: 'UNIT_HIJACK_RETURN',
            player: u.originalOwner,
            targetId: u.instanceId,
            message: `${u.name} returned to ${u.originalOwner.toUpperCase()} after Hostile Takeover.`,
          });
        }
      }

      // End-of-turn v1.1+ Hazard triggers for active player's units
      const pendingLitigationUnitIds: string[] = [];
      if (draft.rules.enableV11Terrain) {
        const hazardDeadIds: string[] = [];
        for (const u of Object.values(draft.units)) {
          if (u.owner !== actorPlayer || !isUnitActiveOnBoard(u)) continue;
          const tiles = getUnitTiles(u);
          let hitCable = false;
          let hitVent = false;
          let hitLitigation = false;
          let hitRift = false;
          for (const t of tiles) {
            const tt = getEffectiveTileType(draft, t.x, t.y);
            if (tt === 'hazard_cable_pit') hitCable = true;
            if (tt === 'hazard_server_vent') hitVent = true;
            if (tt === 'hazard_litigation') hitLitigation = true;
            if (tt === 'hazard_volatility_rift') hitRift = true;
          }

          if (hitCable) {
            const nextHp =
              draft.rules.isRanked !== false ? Math.max(1, u.hp - 2) : Math.max(0, u.hp - 2);
            const dmg = u.hp - nextHp;
            u.hp = nextHp;
            emitEvent(draft, batch, {
              type: 'HAZARD_TRIGGER',
              player: actorPlayer,
              targetId: u.instanceId,
              value: dmg,
              isTrueDamage: true,
              message: `${u.name} took ${dmg} dmg from Cable Pit.`,
            });
            if (u.hp <= 0) hazardDeadIds.push(u.instanceId);
          }

          if (hitVent && u.hp > 0) {
            u.hp -= 2;
            emitEvent(draft, batch, {
              type: 'HAZARD_TRIGGER',
              player: actorPlayer,
              targetId: u.instanceId,
              value: 2,
              isTrueDamage: true,
              message: `${u.name} took 2 dmg from Server Vent.`,
            });
            if (u.hp <= 0) hazardDeadIds.push(u.instanceId);
          }

          if (hitLitigation && u.hp > 0 && !isLockdownImmune(u)) {
            pendingLitigationUnitIds.push(u.instanceId);
            emitEvent(draft, batch, {
              type: 'HAZARD_TRIGGER',
              player: actorPlayer,
              targetId: u.instanceId,
              value: -1,
              message: `${u.name} slowed (-1 MOV next turn) by Litigation Quagmire.`,
            });
          }

          if (hitRift && u.hp > 0) {
            u.hp -= 2;
            emitEvent(draft, batch, {
              type: 'HAZARD_TRIGGER',
              player: actorPlayer,
              targetId: u.instanceId,
              value: 2,
              isTrueDamage: true,
              message: `${u.name} took 2 dmg from Volatility Rift.`,
            });
            if (!pState.volatilityRiftHypeGainedThisTurn) {
              pState.volatilityRiftHypeGainedThisTurn = true;
              addHype(draft, batch, actorPlayer, 1, 'Volatility Rift');
            }
            if (u.hp <= 0) hazardDeadIds.push(u.instanceId);
          }
        }
        if (hazardDeadIds.length > 0) {
          processSimultaneousDeaths(draft, batch, {
            isActiveCombatOrSkill: false,
            explicitDeadIds: hazardDeadIds,
          });
          if (draft.phase === 'FINISHED') {
            return commit(draft, batch);
          }
        }
      }

      // Decrement Asha HypePass+ counter at END of Micro's turn (TC-ASHA-01)
      if (pState.hypepassActiveTurns > 0) {
        pState.hypepassActiveTurns -= 1;
      }

      // Decrement per-skill cooldowns at END of owner's turn (skipping the cast turn)
      if (pState.skillCooldowns) {
        for (const [sid, rem] of Object.entries(pState.skillCooldowns)) {
          if (pState.skillLastCastTurn?.[sid] === draft.turnNumber) continue;
          if (rem <= 1) {
            delete pState.skillCooldowns[sid];
            if (pState.skillLastCastTurn) delete pState.skillLastCastTurn[sid];
          } else {
            pState.skillCooldowns[sid] = rem - 1;
          }
        }
      }

      // Expire end_of_owner_turn / end_of_enemy_turn global effects
      const nextGlobal: ActiveEffect[] = [];
      const expiredTwoDrivePlayers = new Set<PlayerId>();
      for (const eff of draft.globalEffects) {
        const shouldTick =
          (eff.expiresAt === 'end_of_owner_turn' && eff.sourcePlayer === actorPlayer) ||
          (eff.expiresAt === 'end_of_enemy_turn' &&
            (eff.kind === 'DONT_BE_EVIL' || eff.kind === 'ANTITRUST_LAWSUIT'
              ? true
              : eff.sourcePlayer !== actorPlayer)) ||
          (eff.expiresAt === 'end_of_round' && actorPlayer === 'p2');
        if (shouldTick) {
          eff.remainingTurns -= 1;
          if (eff.remainingTurns <= 0) {
            if (eff.kind === 'TWODRIVE_HIDE' && eff.targetPlayer) {
              expiredTwoDrivePlayers.add(eff.targetPlayer);
            }
            emitEvent(draft, batch, {
              type: 'EFFECT_EXPIRED',
              player: eff.sourcePlayer,
              message: `Effect ${eff.kind} expired.`,
            });
            continue;
          }
        }
        nextGlobal.push(eff);
      }
      draft.globalEffects = nextGlobal;

      // Only clear hiddenByTwoDrive when no active TWODRIVE_HIDE remains for that player
      for (const targetPlayer of expiredTwoDrivePlayers) {
        const stillHidden = draft.globalEffects.some(
          (e) =>
            e.kind === 'TWODRIVE_HIDE' &&
            e.targetPlayer === targetPlayer &&
            e.remainingTurns > 0
        );
        if (!stillHidden) {
          for (const u of Object.values(draft.units)) {
            if (u.owner === targetPlayer) {
              u.hiddenByTwoDrive = false;
              u.revealedByPaidHype = false;
            }
          }
        }
      }

      // Expire unit-scoped effects
      for (const u of Object.values(draft.units)) {
        if (u.effects.length === 0) continue;
        u.effects = u.effects.filter((eff) => {
          const tick =
            (eff.expiresAt === 'end_of_owner_turn' && u.owner === actorPlayer) ||
            (eff.expiresAt === 'end_of_enemy_turn' && u.owner === actorPlayer);
          if (tick) {
            eff.remainingTurns -= 1;
            return eff.remainingTurns > 0;
          }
          return true;
        });
      }

      // Attach newly triggered Litigation slows after expiry so they apply for the entire next turn
      for (const uid of pendingLitigationUnitIds) {
        const u = draft.units[uid];
        if (u && isUnitActiveOnBoard(u)) {
          u.effects.push({
            id: `eff_lit_${draft.actionSeq}_${uid}`,
            kind: 'HAZARD_LITIGATION_SLOW',
            sourcePlayer: actorPlayer,
            targetScope: 'unit',
            targetUnitId: uid,
            remainingTurns: 1,
            expiresAt: 'end_of_enemy_turn',
            movDelta: -1,
          });
        }
      }

      // Clear undo snapshot & emit TURN_END
      draft.pendingUndo = null;
      emitEvent(draft, batch, {
        type: 'TURN_END',
        player: actorPlayer,
        message: `${actorPlayer.toUpperCase()} ended Round ${draft.round} turn.`,
      });

      // Check Market Close tiebreakers after P2 completes final round
      if (actorPlayer === 'p2' && draft.round >= draft.roundCap) {
        draft.winner = evaluateMarketCloseTiebreaker(draft);
        draft.phase = 'FINISHED';
        emitEvent(draft, batch, {
          type: 'MATCH_END',
          player: draft.winner.winner,
          message: draft.winner.detail,
        });
        return commit(draft, batch);
      }

      // Advance to next player's turn
      const nextPlayer = getOpponent(actorPlayer);
      if (nextPlayer === 'p1') {
        draft.round += 1;
      }
      draft.turnNumber += 1;
      draft.activePlayer = nextPlayer;

      let rng: RngCursor = { state: draft.rngState, seq: draft.rngSeq };
      rng = triggerTurnStartSystems(draft, batch, nextPlayer, rng);
      draft.rngState = rng.state;
      draft.rngSeq = rng.seq;

      if (draft.phase !== 'FINISHED') {
        emitEvent(draft, batch, {
          type: 'TURN_START',
          player: nextPlayer,
          message: `Round ${draft.round} — ${nextPlayer.toUpperCase()} turn begins.`,
        });
      }

      return commit(draft, batch);
    }

    default:
      return failAction(prevState, 'INVALID_ACTION', `Unsupported action type.`);
  }
}

/**
 * Convenience helper to replay a full match action list against a fresh initial state
 * and confirm bit-for-bit identical `stateHash`.
 */
export function replayActions(
  initialOptions: CreateMatchOptions,
  actions: readonly Action[]
): GameState {
  let state = createInitialState(initialOptions);
  for (const act of actions) {
    const res = applyAction(state, act, initialOptions.data);
    if (res.ok) {
      state = res.state;
    }
  }
  return state;
}

export { getVisibleEnemyIds };
export type { GridPos };
