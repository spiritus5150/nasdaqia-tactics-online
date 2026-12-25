/**
 * Nasdaqia Tactics Online v1 — Multi-Difficulty Tactical Combat & Skill AI
 *
 * Implements 3 genuinely distinct difficulty tiers:
 * - `easy`: Casual skirmish bot (captures nearby EPs, occasional suboptimal trades,
 *   skips complex skills/ProPilot/kiting).
 * - `standard`: Solid combined-arms (Road +1 MOV, cover/high ground, Hyperscale,
 *   straightforward active skills, selective ProPilot, move-then-attack).
 * - `quant_pro`: Competitive optimizer (FoW-fair scouting, joint move->attack
 *   lookahead with Charge + model-threshold + Shieldwall + Asha Savior + Ad Revenue
 *   awareness, Market Monopoly defense/race, flank CP triage, Alpha Bot Web Crawling
 *   & Bucky CUDA Lock-In awareness, Mossi Rage Bait avoidance, hazard avoidance,
 *   Closing Bell Funding-tiebreaker aggression, Hyperscale 0H-revert guard, and ALL
 *   15 Goddess + 5 Signature + 10 Executive active skills + Active Sunset).
 */

import {
  HYPERSCALE_COST,
  MAX_HYPE,
  SKILL_IDS,
  applyAction,
  canUnitAttackCheck,
  computeEffectiveStats,
  findPlayerGoddess,
  forecastCombat,
  getAlphaBotInFlank,
  getAttackableTargets,
  getBuckyInFlank,
  getDemolishableHighGroundTargets,
  getEffectiveAttackRange,
  getEffectiveGoddessSkillCost,
  getSkillCooldownRemaining,
  getEffectiveTileType,
  getFlankForX,
  getFootprintTiles,
  getLegalMoves,
  getLiveUnitCount,
  getOpponent,
  getSquadModelInfo,
  getUnitPrimaryFlank,
  getUnitSignatureOrExecSkillId,
  getUnitTiles,
  getVisibleState,
  hasTrait,
  hasUnitOnTile,
  canCudaLockTarget,
  canDoomscrollTarget,
  isActiveEffectPresent,
  isEliteOrLeader,
  isLockdownImmune,
  isNonEliteTargetable,
  isPlayerHypeFrozen,
  isRangedQualifier,
  isUnitActiveOnBoard,
  isUnitFrozen,
  isUnitLockedFromMoving,
  isUnitStunned,
  manhattanDistance,
  minPosToUnitDistance,
  minUnitDistance,
  toHighGroundUnitAdapter,
} from '../core';
import type {
  Action,
  CanonicalGameData,
  CombatForecast,
  DemolishStructureForecast,
  FlankIndex,
  GameState,
  GridPos,
  PlayerId,
  TileType,
  UnitInstance,
} from '../core';
import type { AIDifficulty } from '../state/aiBridge';

function isEliteDifficulty(d: AIDifficulty): boolean {
  return d === 'quant_pro' || d === 'grandmaster';
}

// ---------------------------------------------------------------------------
// Utility & Safety Helpers
// ---------------------------------------------------------------------------

function hashNum(seed: number): number {
  let x = (seed >>> 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

function isHazard(tt: TileType | null): boolean {
  return (
    tt === 'hazard_cable_pit' ||
    tt === 'hazard_server_vent' ||
    tt === 'hazard_litigation' ||
    tt === 'hazard_construction' ||
    tt === 'hazard_volatility_rift'
  );
}

function hasCastSkillThisTurn(state: GameState, player: PlayerId, skillId: string): boolean {
  for (let i = state.events.length - 1; i >= 0; i--) {
    const ev = state.events[i];
    if (ev.turn < state.turnNumber) break;
    if (ev.turn === state.turnNumber && ev.player === player && ev.skillId === skillId) {
      return true;
    }
  }
  return false;
}

function hasEffectInFlank(
  state: GameState,
  kind: GameState['globalEffects'][number]['kind'],
  player: PlayerId,
  flank: FlankIndex
): boolean {
  return state.globalEffects.some(
    (e) =>
      e.kind === kind &&
      e.remainingTurns > 0 &&
      e.targetPlayer === player &&
      e.targetFlank === flank
  );
}

function getUnitValue(unit: UnitInstance): number {
  if (unit.roleCategory === 'goddess') return 50;
  if (unit.roleCategory === 'signature') return unit.cost + 14;
  if (unit.roleCategory === 'executive') return unit.cost + 10;
  if (unit.roleCategory === 'token') return 3;
  return Math.max(2, unit.cost * 1.5 + (unit.isElite ? 3 : 0));
}

function getRemainingFundingCents(state: GameState, player: PlayerId): number {
  let total = 0;
  for (const u of Object.values(state.units)) {
    if (!u.alive || u.owner !== player) continue;
    if (u.roleCategory === 'goddess' || u.roleCategory === 'token') continue;
    total += Math.round(u.cost * 100);
  }
  return total;
}

function canSpendHypeSafely(
  state: GameState,
  player: PlayerId,
  cost: number,
  isUrgentOrWinning: boolean
): boolean {
  const ps = state.players[player];
  if (ps.hype < cost) return false;
  const goddess = findPlayerGoddess(state, player);
  if (
    goddess &&
    goddess.isHyperscale &&
    goddess.hyperscaleActivatedTurn !== state.turnNumber &&
    ps.hype - cost <= 0 &&
    !isUrgentOrWinning &&
    !state.closingBellActive
  ) {
    // Preserve Hyperscale Form (+2/+2/+1 & -1H discount) instead of reverting at 0H
    return false;
  }
  return true;
}

function getVisibleEnemies(viewState: GameState, player: PlayerId): UnitInstance[] {
  const enemy = getOpponent(player);
  return Object.values(viewState.units).filter(
    (u) => u.owner === enemy && isUnitActiveOnBoard(u)
  );
}

function getMyUnits(state: GameState, player: PlayerId): UnitInstance[] {
  return Object.values(state.units).filter(
    (u) => u.owner === player && isUnitActiveOnBoard(u)
  );
}

function hasEnemyDefInFlank(
  viewState: GameState,
  player: PlayerId,
  defId: string,
  flank: FlankIndex
): boolean {
  const enemy = getOpponent(player);
  return Object.values(viewState.units).some(
    (u) =>
      u.owner === enemy &&
      isUnitActiveOnBoard(u) &&
      u.defId === defId &&
      getUnitPrimaryFlank(u, viewState.flankColumns) === flank
  );
}

function hasFriendlyDefInFlank(
  state: GameState,
  player: PlayerId,
  defId: string,
  flank: FlankIndex
): boolean {
  return Object.values(state.units).some(
    (u) =>
      u.owner === player &&
      isUnitActiveOnBoard(u) &&
      u.defId === defId &&
      getUnitPrimaryFlank(u, state.flankColumns) === flank
  );
}

function checkUnitMoveCostOk(state: GameState, player: PlayerId, unit: UnitInstance): boolean {
  const antitrust = isActiveEffectPresent(state, 'ANTITRUST_LAWSUIT');
  if (antitrust) {
    return state.players[player].hype >= 1;
  }
  const flank = getUnitPrimaryFlank(unit, state.flankColumns);
  return state.players[player].flankCp[flank] >= 1;
}

function checkUnitAttackCostOk(state: GameState, player: PlayerId, unit: UnitInstance): boolean {
  const antitrust = isActiveEffectPresent(state, 'ANTITRUST_LAWSUIT');
  const needsCp = !unit.hasMovedThisTurn || antitrust;
  if (!needsCp) return true;
  const flank = getUnitPrimaryFlank(unit, state.flankColumns);
  return state.players[player].flankCp[flank] >= 1;
}

function isMoveTileBlockedOnRealState(
  realState: GameState,
  unit: UnitInstance,
  x: number,
  y: number
): boolean {
  for (const t of getFootprintTiles(x, y, unit.footprint)) {
    if (hasUnitOnTile(realState, t.x, t.y, unit.instanceId)) {
      return true;
    }
  }
  return false;
}

function makeVirtualUnitState(
  baseState: GameState,
  unit: UnitInstance,
  toX: number,
  toY: number,
  tilesMoved: number
): GameState {
  const virtualUnit: UnitInstance = {
    ...unit,
    x: toX,
    y: toY,
    hasMovedThisTurn: true,
    tilesMovedThisTurn: tilesMoved,
  };
  return {
    ...baseState,
    units: {
      ...baseState.units,
      [unit.instanceId]: virtualUnit,
    },
  };
}

function getForecastFromTile(
  viewState: GameState,
  unit: UnitInstance,
  toX: number,
  toY: number,
  tilesMoved: number,
  enemies: readonly UnitInstance[]
): { best: CombatForecast | null; bestScore: number; totalLethalGoddess: boolean } {
  const isLongOrSiege = unit.unitClass === 'Long Distance' || unit.unitClass === 'Siege';
  const vFlank = getFlankForX(toX, viewState.flankColumns);
  const hasCraigy =
    isLongOrSiege && hasFriendlyDefInFlank(viewState, unit.owner, 'APP-EXC-2', vFlank);

  // Fast Manhattan bounding-box pre-filter before shallow-cloning viewState.units
  if (!hasCraigy) {
    const uPad = unit.footprint === '2x2' ? 1 : 0;
    const effMax = getEffectiveAttackRange(viewState, unit).max + (viewState.rules.enableV11Terrain ? 1 : 0);
    let anyInRange = false;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      const ePad = e.footprint === '2x2' ? 1 : 0;
      const dx = Math.max(0, Math.max(e.x - (toX + uPad), toX - (e.x + ePad)));
      const dy = Math.max(0, Math.max(e.y - (toY + uPad), toY - (e.y + ePad)));
      const d = dx + dy;
      if (d >= unit.rangeMin && d <= effMax) {
        anyInRange = true;
        break;
      }
    }
    if (!anyInRange) {
      return { best: null, bestScore: Number.NEGATIVE_INFINITY, totalLethalGoddess: false };
    }
  }

  const vState = makeVirtualUnitState(viewState, unit, toX, toY, tilesMoved);
  const vUnit = vState.units[unit.instanceId];
  const vEffRange = getEffectiveAttackRange(vState, vUnit);

  let best: CombatForecast | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  let totalLethalGoddess = false;

  for (const e of enemies) {
    const d = minUnitDistance(vUnit, e);
    const inRange = d >= vEffRange.min && d <= vEffRange.max;
    if (!inRange) {
      if (!hasCraigy) continue;
      // Fast check against friendly Craigy range 2
      const craigyNear = Object.values(viewState.units).some(
        (c) =>
          isUnitActiveOnBoard(c) &&
          c.owner === unit.owner &&
          c.defId === 'APP-EXC-2' &&
          getUnitPrimaryFlank(c, viewState.flankColumns) === vFlank &&
          minUnitDistance(c, e) <= 2
      );
      if (!craigyNear) continue;
    }
    const fc = forecastCombat(vState, unit.instanceId, e.instanceId);
    if (!fc.canAttack) continue;
    const sc = scoreAttackForecast(viewState, unit.owner, vUnit, e, fc, 'quant_pro');
    if (e.roleCategory === 'goddess' && fc.isLethal) totalLethalGoddess = true;
    if (sc > bestScore) {
      bestScore = sc;
      best = fc;
    }
  }
  return { best, bestScore, totalLethalGoddess };
}

function estimateIncomingThreat(
  viewState: GameState,
  player: PlayerId,
  pos: GridPos,
  footprint: '1x1' | '2x2',
  enemies: readonly UnitInstance[]
): number {
  let threat = 0;
  const tiles = getFootprintTiles(pos.x, pos.y, footprint);
  for (const e of enemies) {
    if (isUnitFrozen(e) || isUnitStunned(e)) continue;
    let minDist = 999;
    for (const pt of tiles) {
      const d = minPosToUnitDistance(pt, e);
      if (d < minDist) minDist = d;
    }
    const eMaxRange = getEffectiveAttackRange(viewState, e).max;
    const effRange = eMaxRange + (e.roleCategory === 'goddess' ? e.mov : Math.min(e.mov, 5));
    const defenderOnHighGround =
      viewState.rules.enableV11Terrain &&
      tiles.some((t) => getEffectiveTileType(viewState, t.x, t.y) === 'high_ground');
    const enemyBlockedByHighGround =
      defenderOnHighGround &&
      e.roleCategory !== 'signature' &&
      !isRangedQualifier(toHighGroundUnitAdapter(e));
    if (minDist <= eMaxRange) {
      // Immediate range threat (melee non-Signatures must demolish High Ground first)
      const info = getSquadModelInfo(e);
      const baseImmediate = Math.max(3, e.atk * info.atkMultiplier * 0.9);
      threat += enemyBlockedByHighGround ? baseImmediate * 0.45 : baseImmediate;
    } else if (minDist <= effRange) {
      // Threat after enemy moves
      const info = getSquadModelInfo(e);
      const baseAfterMove = Math.max(1.5, e.atk * info.atkMultiplier * 0.45);
      threat += enemyBlockedByHighGround ? baseAfterMove * 0.6 : baseAfterMove;
    }
  }
  // Adjust slightly for tile cover protection
  if (tiles.some((t) => {
    const tt = getEffectiveTileType(viewState, t.x, t.y);
    return tt === 'rubble' || tt === 'grove' || tt === 'high_ground';
  })) {
    threat *= 0.82;
  }
  // Avoid enemy Mossi Rage Bait flank (drops our DEF to 0!)
  const f = getFlankForX(pos.x, viewState.flankColumns);
  if (hasEnemyDefInFlank(viewState, player, 'MET-EXC-2', f)) {
    threat *= 1.4;
  }
  return threat;
}

function getTilePositionBonus(
  state: GameState,
  player: PlayerId,
  unit: UnitInstance,
  x: number,
  y: number,
  enemies: readonly UnitInstance[],
  difficulty: AIDifficulty
): number {
  if (difficulty === 'easy') return 0;
  const tiles = getFootprintTiles(x, y, unit.footprint);
  let bonus = 0;

  for (const t of tiles) {
    const tt = getEffectiveTileType(state, t.x, t.y);
    if (tt === 'road') {
      bonus += unit.unitClass === 'Fast Mover' ? 2.2 : 1.0;
    } else if (tt === 'rubble') {
      bonus += unit.roleCategory === 'goddess' ? 4.5 : 2.8;
    } else if (tt === 'grove') {
      bonus += unit.roleCategory === 'goddess' ? 3.5 : 2.0;
    } else if (tt === 'high_ground') {
      if (isRangedQualifier(toHighGroundUnitAdapter(unit))) {
        bonus += 4.2;
      } else {
        bonus += 2.0;
      }
      if (state.rules.fogOfWarActive) {
        bonus += 1.8; // +1 vision radius!
      }
    } else if (isHazard(tt)) {
      if (tt === 'hazard_construction') {
        bonus += 2.2; // +1 DEF / -5% ranged hit, zero HP drain
      } else if (tt === 'hazard_litigation') {
        bonus -= isEliteDifficulty(difficulty) ? 3.5 : 1.5; // -1 MOV next turn, zero HP drain
      } else if (tt === 'hazard_volatility_rift') {
        bonus -= isEliteDifficulty(difficulty) ? 2.5 : 4.0; // +10% crit + +1H tradeoff, -2 HP
      } else {
        bonus -= isEliteDifficulty(difficulty) ? 9.5 : 4.5; // cable pit / server vent (-2 HP)
      }
    }
  }

  // Exchange Point sticky capture evaluation
  const enemy = getOpponent(player);
  const enemyMonopoly = state.players[enemy].monopolyTurnsHeld;
  const myOwnedCount = state.exchangePoints.filter((ep) => ep.owner === player).length;
  const hypeEligibleBase =
    !isPlayerHypeFrozen(state, player) && state.players[player].hype < MAX_HYPE;

  for (const ep of state.exchangePoints) {
    if (ep.owner === player) continue;
    const landsOn = tiles.some((lt) => ep.tiles.some((et) => et.x === lt.x && et.y === lt.y));
    if (landsOn) {
      if (enemyMonopoly >= 1) {
        bonus += 120; // Break enemy Market Monopoly immediately!
      } else if (myOwnedCount >= 4) {
        bonus += 65; // Lock 5/5 for Market Monopoly countdown!
      } else {
        bonus += isEliteDifficulty(difficulty) ? 26 : 16;
      }
      if (hypeEligibleBase && ep.lastHypeRoundByPlayer?.[player] !== state.round) {
        bonus += isEliteDifficulty(difficulty) ? 5.5 : 3.5; // +1 Hype sticky capture bonus
      }
      if (state.rules.fogOfWarActive) {
        bonus += 5; // Permanent reveal zone!
      }
    }
  }

  if (isEliteDifficulty(difficulty)) {
    const startFlank = getUnitPrimaryFlank(unit, state.flankColumns);
    const destFlank = getFlankForX(x, state.flankColumns);

    // Alpha Bot Web Crawling Monetized Flank entry exploitation (+1H/unit)
    const alphaBot = getAlphaBotInFlank(state, state.monetizedFlank);
    if (alphaBot && startFlank !== state.monetizedFlank && destFlank === state.monetizedFlank) {
      const alphaPlayer = state.players[alphaBot.owner];
      if (
        !alphaPlayer.webCrawlingEnteredUnitIds.includes(unit.instanceId) &&
        alphaPlayer.webCrawlingHypeGainedThisTurn < 4
      ) {
        if (alphaBot.owner === player) {
          bonus += 7.5; // Free +1 Hype farm for our own Alpha Bot!
        } else {
          bonus -= 10; // Don't feed enemy Alpha Bot +1 Hype & trap yourself!
        }
      }
    }

    // Avoid entering enemy Bucky CUDA Lock-In flank or Mossi Rage Bait flank casually
    if (destFlank !== startFlank) {
      const enemyBucky = getBuckyInFlank(state, destFlank);
      if (enemyBucky && enemyBucky.owner !== player) bonus -= 4.5;
      if (hasEnemyDefInFlank(state, player, 'MET-EXC-2', destFlank)) bonus -= 5.0;
    }

    // Safe threat management for Goddess & squishy ranged/siege
    if (unit.roleCategory === 'goddess') {
      const threat = estimateIncomingThreat(state, player, { x, y }, unit.footprint, enemies);
      const hpRatio = unit.hp / Math.max(1, unit.maxHp);
      bonus -= threat * (hpRatio < 0.65 ? 1.8 : 0.75);
    } else if (unit.unitClass === 'Siege' || unit.unitClass === 'Long Distance') {
      const threat = estimateIncomingThreat(state, player, { x, y }, unit.footprint, enemies);
      bonus -= threat * 0.4;
    }
  }

  return bonus;
}

// ---------------------------------------------------------------------------
// Attack Forecast Scoring
// ---------------------------------------------------------------------------

function scoreAttackForecast(
  viewState: GameState,
  player: PlayerId,
  attacker: UnitInstance,
  target: UnitInstance,
  fc: CombatForecast,
  difficulty: AIDifficulty
): number {
  const hitProb = fc.hitPct / 100;
  let score = fc.expectedDamage;

  if (difficulty === 'easy') {
    // Simple naive attack value with mild bias
    if (fc.isLethal) score += 8;
    if (target.roleCategory === 'goddess') score += 5;
    return score;
  }

  const targetVal = getUnitValue(target);
  const dmgRatio = Math.min(1, fc.expectedDamage / Math.max(1, target.hp));

  // Match-winning lethal on enemy Goddess!
  if (target.roleCategory === 'goddess' && fc.isLethal) {
    return 10000 + fc.hitPct * 10;
  }

  // Standard & Quant-Pro lethal priority
  if (fc.isLethal) {
    score += 35 + targetVal * 1.8 + hitProb * 12;
  } else if (fc.critIsLethal && fc.critPct >= 12) {
    score += 10 + (fc.critPct / 100) * targetVal;
  }

  // High-value target pressure
  if (target.roleCategory === 'goddess') {
    score += 18 + dmgRatio * 20;
    if (viewState.closingBellActive) score += 20; // Tiebreaker #2 Goddess HP%
  } else if (target.roleCategory === 'signature') {
    score += 14 + dmgRatio * 12;
  } else if (target.roleCategory === 'executive') {
    score += 12 + dmgRatio * 10;
  } else if (target.isElite || target.unitClass === 'Siege') {
    score += 7 + dmgRatio * 8;
  }

  if (isEliteDifficulty(difficulty)) {
    const targetFlank = getUnitPrimaryFlank(target, viewState.flankColumns);
    const attackerFlank = getUnitPrimaryFlank(attacker, viewState.flankColumns);

    // 1. Model-threshold breakpoints! Reducing enemy from 3->2 or 2->1 drops their ATK 33-50%
    if (target.baseModels >= 2 && !fc.isLethal) {
      const before = getSquadModelInfo(target);
      const after = getSquadModelInfo({
        hp: Math.max(0, target.hp - Math.round(fc.baseDamage)),
        maxHp: target.maxHp,
        baseModels: target.baseModels,
      });
      if (after.models < before.models) {
        score += 14 * (before.models - after.models);
      }
    }

    // 2. Focus-fire bonus on already-damaged non-fodder targets
    const hpPct = target.hp / Math.max(1, target.maxHp);
    if (hpPct < 0.7 && target.roleCategory !== 'token') {
      score += (1 - hpPct) * 14;
    }

    // 2b. Goddess-defender priority: eliminate enemies closing in on our Goddess!
    const myGoddess = findPlayerGoddess(viewState, player);
    if (
      myGoddess &&
      isUnitActiveOnBoard(myGoddess) &&
      minUnitDistance(target, myGoddess) <= target.rangeMax + 3
    ) {
      score += fc.isLethal ? 22 : 14;
    }

    // 3. Faction passive kill synergies
    const myFaction = viewState.players[player].faction;
    if (fc.isLethal) {
      if (myFaction === 'Alpha' && targetFlank === viewState.monetizedFlank) {
        score += 22; // Ad Revenue (+4 Hype!)
      }
      if (myFaction === 'Metty') {
        score += 12; // The Algorithm (+1H, +1 next CP, +1 ATK stack!)
      }
      if (
        myFaction === 'Appla' &&
        (attacker.isElite || attacker.tier === 'Elite') &&
        hasFriendlyDefInFlank(viewState, player, 'APP-EXC-1', attackerFlank)
      ) {
        score += 9; // Timmy Supply Chain (+1 Hype!)
      }
      if (attacker.defId === 'MET-SPC-3') {
        score += 8; // Shadow Profile Op (+1 Hype!)
      }
      if (viewState.closingBellActive && target.roleCategory !== 'token') {
        score += target.cost * 3.2; // Tiebreaker #1 remaining live Funding $!
      }
    }

    // 4. Asha Savior trap: if enemy has Asha in flank & !closingBellActive, don't leave <=10% HP!
    if (
      !viewState.closingBellActive &&
      !target.saviorTriggered &&
      !fc.isLethal &&
      hasEnemyDefInFlank(viewState, player, 'MIC-EXC-2', targetFlank)
    ) {
      const remHp = target.hp - Math.round(fc.baseDamage);
      if (remHp > 0 && remHp * 10 <= target.maxHp) {
        score -= 18; // Would trigger +50% heal!
      }
    }

    // 5. Ceramic Shieldwall poke efficiency: save big AP hitters for after shield breaks!
    if (
      target.defId === 'APP-TNK-3' &&
      !target.firstEngagementDamageReduced &&
      (hasTrait(attacker, 'AP') || hasTrait(attacker, 'Armor-Piercing')) &&
      attacker.cost >= 6 &&
      !fc.isLethal
    ) {
      score -= 8;
    }

    // 6. Reward killing/poking enemy units standing on an Exchange Point
    const onEp = getUnitTiles(target).some((ut) =>
      viewState.exchangePoints.some((ep) => ep.tiles.some((et) => et.x === ut.x && et.y === ut.y))
    );
    if (onEp) score += fc.isLethal ? 12 : 4;

    // 7. Reward DGX SuperPOD Hype farming on hit
    if (attacker.defId === 'NIV-SGE-3') score += hitProb * 4;

    // 8. Reward Blue Screen Cannon slow on high-value mobile threats
    if (attacker.defId === 'MIC-SGE-3' && !fc.isLethal && target.mov >= 4) score += 4;

    // 9. Slight caution when exposing low-HP Goddess to attack unless strong kill/win
    if (attacker.roleCategory === 'goddess' && !fc.isLethal) {
      const hpRatio = attacker.hp / Math.max(1, attacker.maxHp);
      if (hpRatio < 0.5) score -= 12;
      else score -= 3;
    }

    // 10. Strongly prefer high hit reliability when damage is similar
    score += (fc.hitPct - 70) * 0.12;
  } else {
    // Standard: gentle caution on Goddess attacking non-lethally
    if (attacker.roleCategory === 'goddess' && !fc.isLethal) score -= 4;
  }

  return score;
}

// ---------------------------------------------------------------------------
// ProPilot Prompt Resolution
// ---------------------------------------------------------------------------

function chooseProPilotAction(
  state: GameState,
  viewState: GameState,
  player: PlayerId,
  difficulty: AIDifficulty
): Action {
  const ps = state.players[player];
  const prompt = ps.proPilotPromptPending!;
  const enemies = getVisibleEnemies(viewState, player);

  if (difficulty === 'easy') {
    if (ps.hype >= 6 && prompt.unitInstanceIds.length > 0 && hashNum(state.matchSeed + state.turnNumber) % 3 === 0) {
      return {
        type: 'RESOLVE_PROPILOT',
        player,
        payUnitIds: [prompt.unitInstanceIds[0]],
      };
    }
    return { type: 'RESOLVE_PROPILOT', player, payUnitIds: [] };
  }

  // Score each prompted unit by how much unlocking its movement actually matters
  const scoredUnits = prompt.unitInstanceIds
    .map((uid) => {
      const u = state.units[uid];
      if (!u || !isUnitActiveOnBoard(u) || isLockdownImmune(u)) return { uid, urgency: 0 };
      const flank = getUnitPrimaryFlank(u, state.flankColumns);
      let urgency = getUnitValue(u) * 0.5;
      if (ps.flankCp[flank] < 1) urgency -= 20; // No CP to move anyway!
      if (u.roleCategory === 'goddess') urgency += 12;
      if (u.roleCategory === 'signature' || u.roleCategory === 'executive') urgency += 8;
      // Check if already able to attack in place (don't pay if Siege/Ranged can shoot!)
      if (getAttackableTargets(viewState, u.instanceId).length > 0 && (u.unitClass === 'Siege' || u.unitClass === 'Long Distance')) {
        urgency -= 12;
      }
      // Bonus if near an unowned Exchange Point or enemy
      const nearEp = state.exchangePoints.some(
        (ep) => ep.owner !== player && ep.tiles.some((t) => minPosToUnitDistance(t, u) <= u.mov + 1)
      );
      if (nearEp) urgency += 10;
      const nearEnemy = enemies.some((e) => minUnitDistance(u, e) <= u.mov + u.rangeMax);
      if (nearEnemy) urgency += 8;
      return { uid, urgency };
    })
    .sort((a, b) => b.urgency - a.urgency);

  const goddess = findPlayerGoddess(state, player);
  const reserve =
    isEliteDifficulty(difficulty) &&
    goddess?.isHyperscale &&
    goddess.hyperscaleActivatedTurn !== state.turnNumber
      ? 1
      : 0;
  const maxSpend = Math.max(0, ps.hype - reserve);

  // Consider bulk buyout for ProPilot 365 (12H drained, not siphoned)
  if (
    isEliteDifficulty(difficulty) &&
    prompt.bulkBuyoutCost !== null &&
    maxSpend >= prompt.bulkBuyoutCost
  ) {
    const worthwhileCount = scoredUnits.filter((x) => x.urgency >= 10).length;
    if (worthwhileCount >= 5 && worthwhileCount * prompt.perUnitCost >= prompt.bulkBuyoutCost) {
      return { type: 'RESOLVE_PROPILOT', player, payUnitIds: [], bulkBuyout: true };
    }
  }

  const payIds: string[] = [];
  let spent = 0;
  const minUrgency = isEliteDifficulty(difficulty) ? (prompt.siphonToOpponent ? 14 : 9) : 6;
  const maxBudget = difficulty === 'standard' ? Math.max(0, ps.hype - 2) : maxSpend;

  for (const item of scoredUnits) {
    if (item.urgency < minUrgency) continue;
    if (spent + prompt.perUnitCost > maxBudget) break;
    payIds.push(item.uid);
    spent += prompt.perUnitCost;
  }

  return { type: 'RESOLVE_PROPILOT', player, payUnitIds: payIds };
}

// ---------------------------------------------------------------------------
// Active Skills, Hyperscale Form, Sunset & TwoDrive Reveal Planner
// ---------------------------------------------------------------------------

function getBestFlankByEnemyValue(
  viewState: GameState,
  player: PlayerId,
  filter?: (u: UnitInstance) => boolean
): { flank: FlankIndex; count: number; totalValue: number; units: UnitInstance[] } {
  const enemies = getVisibleEnemies(viewState, player);
  let best = { flank: 1 as FlankIndex, count: 0, totalValue: 0, units: [] as UnitInstance[] };
  for (const f of [0, 1, 2] as FlankIndex[]) {
    const inFlank = enemies.filter(
      (u) => getUnitPrimaryFlank(u, viewState.flankColumns) === f && (!filter || filter(u))
    );
    const val = inFlank.reduce((acc, u) => acc + getUnitValue(u), 0);
    if (
      val > best.totalValue ||
      (val === best.totalValue && inFlank.length > best.count)
    ) {
      best = { flank: f, count: inFlank.length, totalValue: val, units: inFlank };
    }
  }
  return best;
}

function chooseSkillOrTransformAction(
  state: GameState,
  viewState: GameState,
  player: PlayerId,
  data: CanonicalGameData,
  difficulty: AIDifficulty
): Action | null {
  const ps = state.players[player];
  const myUnits = getMyUnits(state, player);
  const enemies = getVisibleEnemies(viewState, player);
  const goddess = findPlayerGoddess(state, player);
  const enemyCount = enemies.length;

  // --- EASY: Very light skill usage ---
  if (difficulty === 'easy') {
    if (
      goddess &&
      isUnitActiveOnBoard(goddess) &&
      !goddess.isHyperscale &&
      !isUnitStunned(goddess) &&
      !isUnitFrozen(goddess) &&
      ps.hype >= 12
    ) {
      return { type: 'ACTIVATE_HYPERSCALE', player };
    }
    if (
      goddess &&
      isUnitActiveOnBoard(goddess) &&
      !isUnitStunned(goddess) &&
      !isUnitFrozen(goddess) &&
      ps.hype >= 8 &&
      hashNum(state.matchSeed + state.turnNumber) % 4 === 0
    ) {
      const gFlank = getUnitPrimaryFlank(goddess, state.flankColumns);
      const gDef = data.goddessesById[goddess.defId];
      const basicSkill = gDef?.active_skills.find((s) => s.tier === 'basic' && !s.disabled_during_closing_bell);
      if (
        basicSkill &&
        !hasCastSkillThisTurn(state, player, basicSkill.id) &&
        (basicSkill.id === SKILL_IDS.WALLED_GARDEN ||
          basicSkill.id === SKILL_IDS.INDEXED ||
          basicSkill.id === SKILL_IDS.BOOST_POST) &&
        myUnits.filter((u) => getUnitPrimaryFlank(u, state.flankColumns) === gFlank).length >= 2
      ) {
        const cost = getEffectiveGoddessSkillCost(state, player, basicSkill.id, basicSkill);
        if (ps.hype >= cost) {
          return { type: 'USE_SKILL', player, actorId: goddess.instanceId, skillId: basicSkill.id };
        }
      }
    }
    return null;
  }

  // --- 1. HYPERSCALE FORM (0 CP Free Action) ---
  // Quant-Pro defers transforming at 10-11 Hype when an immediate lethal Goddess
  // skill (e.g., One More Thing / Metaverse Meltdown) wins the game or steals key units.
  const deferHyperscaleForBigSkill =
    isEliteDifficulty(difficulty) &&
    goddess !== null &&
    !goddess.isHyperscale &&
    ps.hype >= HYPERSCALE_COST &&
    ps.hype < 12 &&
    (state.closingBellActive ||
      enemies.some((e) => e.roleCategory === 'goddess' && e.hp <= 20) ||
      (ps.faction === 'Micro' &&
        enemies.some(
          (e) =>
            !e.isUnstealable &&
            e.roleCategory !== 'goddess' &&
            e.roleCategory !== 'executive' &&
            e.roleCategory !== 'signature' &&
            e.roleCategory !== 'token' &&
            !isLockdownImmune(e) &&
            e.hp * 2 <= e.maxHp &&
            getUnitValue(e) >= 10
        )));

  if (
    goddess &&
    isUnitActiveOnBoard(goddess) &&
    !goddess.isHyperscale &&
    !isUnitStunned(goddess) &&
    !isUnitFrozen(goddess) &&
    ps.hype >= HYPERSCALE_COST &&
    !deferHyperscaleForBigSkill
  ) {
    const isNiviBustSoon =
      ps.faction === 'Nivi' &&
      (state.round + 1) % 4 === 0 &&
      getLiveUnitCount(state, player) < getLiveUnitCount(state, getOpponent(player));
    const shouldTransform =
      difficulty === 'standard' ||
      ps.hype >= 11 ||
      state.closingBellActive ||
      isNiviBustSoon ||
      goddess.hp / Math.max(1, goddess.maxHp) < 0.7;
    if (shouldTransform) {
      return { type: 'ACTIVATE_HYPERSCALE', player };
    }
  }

  // Helper to check if a start-of-turn skill can legally fire right now
  const canStartOfTurn = !ps.hasActedThisTurn;
  const isNiviBustDump =
    ps.faction === 'Nivi' &&
    (state.round + 1) % 4 === 0 &&
    getLiveUnitCount(state, player) < getLiveUnitCount(state, getOpponent(player));

  // --- 2. QUANT-PRO START-OF-TURN ONLY SKILLS (must check BEFORE any move/attack!) ---
  if (canStartOfTurn) {
    for (const unit of myUnits) {
      if (isUnitStunned(unit) || isUnitFrozen(unit) || unit.hijackedBy) continue;
      const skillId = getUnitSignatureOrExecSkillId(unit);
      if (!skillId || hasCastSkillThisTurn(state, player, skillId)) continue;
      const flank = getUnitPrimaryFlank(unit, state.flankColumns);

      // Sundy — Don't Be Evil (4H, disables all attacks for 1 round)
      if (skillId === SKILL_IDS.DONT_BE_EVIL && isEliteDifficulty(difficulty)) {
        const myMonopoly = ps.monopolyTurnsHeld >= 1 || state.exchangePoints.every((e) => e.owner === player);
        const goddessLow = goddess && goddess.hp / Math.max(1, goddess.maxHp) < 0.45 && estimateIncomingThreat(viewState, player, { x: goddess.x, y: goddess.y }, '1x1', enemies) >= 12;
        const myReadyAttacks = myUnits.filter((u) => getAttackableTargets(viewState, u.instanceId).length > 0).length;
        const hasLethalOnEnemyGoddess = myUnits.some((u) =>
          getAttackableTargets(viewState, u.instanceId).some((fc) => viewState.units[fc.targetId]?.roleCategory === 'goddess' && fc.isLethal)
        );
        if (
          !hasLethalOnEnemyGoddess &&
          (myMonopoly || (goddessLow && myReadyAttacks === 0)) &&
          canSpendHypeSafely(state, player, 4, Boolean(myMonopoly || goddessLow))
        ) {
          return { type: 'USE_SKILL', player, actorId: unit.instanceId, skillId };
        }
      }

      // Demmy — Antitrust Lawsuit (5H, moving costs 1H instead of 1CP for 1 round)
      if (skillId === SKILL_IDS.ANTITRUST_LAWSUIT && isEliteDifficulty(difficulty)) {
        const oppHype = state.players[getOpponent(player)].hype;
        if (
          ps.hype >= 7 &&
          ps.hype >= oppHype + 3 &&
          oppHype <= 2 &&
          !isActiveEffectPresent(state, 'ANTITRUST_LAWSUIT') &&
          canSpendHypeSafely(state, player, 5, false)
        ) {
          return { type: 'USE_SKILL', player, actorId: unit.instanceId, skillId };
        }
      }

      // Coletta — Stock Buyback (8H, full heal all Nivi, no move this turn, disabled CB)
      if (skillId === SKILL_IDS.STOCK_BUYBACK && !state.closingBellActive) {
        const totalMissing = myUnits.reduce((acc, u) => acc + (u.maxHp - u.hp), 0);
        const goddessHurt = goddess && goddess.hp / Math.max(1, goddess.maxHp) < 0.48;
        if (
          (totalMissing >= 42 || goddessHurt || (isNiviBustDump && totalMissing >= 20)) &&
          canSpendHypeSafely(state, player, 8, Boolean(goddessHurt || isNiviBustDump))
        ) {
          return { type: 'USE_SKILL', player, actorId: unit.instanceId, skillId };
        }
      }

      // Alpha Bot — Index Handoff (8H, convert flank CP + siphon up to 2 enemy next CP -> Hype)
      if (skillId === SKILL_IDS.INDEX_HANDOFF && isEliteDifficulty(difficulty)) {
        const myFlankCp = ps.flankCp[flank];
        const enemyInFlank = enemies.some((e) => getUnitPrimaryFlank(e, viewState.flankColumns) === flank);
        if (
          !state.closingBellActive &&
          myFlankCp >= 2 &&
          ps.hype <= 8 &&
          !enemyInFlank &&
          canSpendHypeSafely(state, player, 8, false)
        ) {
          return { type: 'USE_SKILL', player, actorId: unit.instanceId, skillId };
        }
      }
    }
  }

  // --- 3. HIGH-PRIORITY EXECUTIVES & SIGNATURES ---
  for (const unit of myUnits) {
    if (isUnitStunned(unit) || isUnitFrozen(unit) || unit.hijackedBy) continue;
    const skillId = getUnitSignatureOrExecSkillId(unit);
    if (!skillId || hasCastSkillThisTurn(state, player, skillId)) continue;
    const flank = getUnitPrimaryFlank(unit, state.flankColumns);

    // Asha — HypePass+ (6H, -2H Goddess skill discount for 2 turns)
    if (skillId === SKILL_IDS.HYPEPASS_PLUS && ps.hypepassActiveTurns === 0 && ps.hype >= 8) {
      if (canSpendHypeSafely(state, player, 6, false)) {
        return { type: 'USE_SKILL', player, actorId: unit.instanceId, skillId };
      }
    }

    // Rex Studio — Ultra Margins (6H, +3 ATK / +3 MOV to Elites)
    if (skillId === SKILL_IDS.ULTRA_MARGINS) {
      const readyElites = myUnits.filter(
        (u) => (u.isElite || u.tier === 'Elite') && !u.hasActivatedThisTurn
      ).length;
      if (readyElites >= 2 && canSpendHypeSafely(state, player, 6, state.closingBellActive)) {
        return { type: 'USE_SKILL', player, actorId: unit.instanceId, skillId };
      }
    }

    // Boz — Metaverse Pivot (5H, ignore terrain & flank toll for 2 turns in Boz flank)
    if (
      skillId === SKILL_IDS.METAVERSE_PIVOT &&
      !hasEffectInFlank(state, 'METAVERSE_PIVOT', player, flank)
    ) {
      const alliesHere = myUnits.filter(
        (u) => !u.hasMovedThisTurn && getUnitPrimaryFlank(u, state.flankColumns) === flank
      ).length;
      if (alliesHere >= 2 && ps.hype >= 6 && canSpendHypeSafely(state, player, 5, false)) {
        return { type: 'USE_SKILL', player, actorId: unit.instanceId, skillId };
      }
    }

    // Mossi — Shadowban (4H, remove 1 non-Elite enemy for 2 rounds)
    if (skillId === SKILL_IDS.SHADOWBAN) {
      const candidates = enemies
        .filter((e) => e.defId !== 'HIDDEN_TWODRIVE' && isNonEliteTargetable(e) && !isLockdownImmune(e) && e.roleCategory !== 'token')
        .sort((a, b) => getUnitValue(b) - getUnitValue(a));
      if (
        candidates.length > 0 &&
        getUnitValue(candidates[0]) >= (isEliteDifficulty(difficulty) ? 6 : 8) &&
        canSpendHypeSafely(state, player, 4, state.closingBellActive)
      ) {
        return {
          type: 'USE_SKILL',
          player,
          actorId: unit.instanceId,
          skillId,
          targetUnitId: candidates[0].instanceId,
        };
      }
    }

    // Timmy — ApplaCare+ (4H, +20% HP/turn for 2 turns to Elites in flank, disabled CB)
    if (skillId === SKILL_IDS.APPLACARE_PLUS && !state.closingBellActive) {
      const hurtElites = myUnits.filter(
        (u) =>
          (u.isElite || u.tier === 'Elite') &&
          getUnitPrimaryFlank(u, state.flankColumns) === flank &&
          u.hp <= u.maxHp * 0.85
      );
      if (hurtElites.length >= (isEliteDifficulty(difficulty) ? 1 : 2) && canSpendHypeSafely(state, player, 4, false)) {
        return { type: 'USE_SKILL', player, actorId: unit.instanceId, skillId };
      }
    }

    // Craigy — Premium Only (7H, only Elite/leaders can attack for 2 turns)
    if (
      skillId === SKILL_IDS.PREMIUM_ONLY &&
      isEliteDifficulty(difficulty) &&
      !isActiveEffectPresent(state, 'PREMIUM_ONLY')
    ) {
      const enemyNonElites = enemies.filter((e) => !isEliteOrLeader(e)).length;
      const myNonElites = myUnits.filter((u) => !isEliteOrLeader(u)).length;
      if (enemyNonElites >= myNonElites + 2 && canSpendHypeSafely(state, player, 7, false)) {
        return { type: 'USE_SKILL', player, actorId: unit.instanceId, skillId };
      }
    }

    // Fairwater Behemoth — ProPilot 365 (8H, next turn mass lock prompt)
    if (
      skillId === SKILL_IDS.PROPILOT_365 &&
      !state.globalEffects.some((e) => e.kind === 'PROPILOT_365_LOCK' && e.targetPlayer === getOpponent(player))
    ) {
      if (enemyCount >= 4 && canSpendHypeSafely(state, player, 8, state.closingBellActive)) {
        return { type: 'USE_SKILL', player, actorId: unit.instanceId, skillId };
      }
    }

    // Daemon — Personal Assistants (8H, spawns up to 3 Mini-Daemons, max 1/flank)
    if (skillId === SKILL_IDS.PERSONAL_ASSISTANTS) {
      const missingFlanks = ([0, 1, 2] as FlankIndex[]).filter(
        (f) =>
          !myUnits.some(
            (u) => u.defId === 'MET-TOK-1' && getUnitPrimaryFlank(u, state.flankColumns) === f
          )
      ).length;
      if (missingFlanks >= 2 && canSpendHypeSafely(state, player, 8, false)) {
        return { type: 'USE_SKILL', player, actorId: unit.instanceId, skillId };
      }
    }

    // B300-A1 — Grace (8H, +50% Max HP to all Nivi units, disabled CB)
    if (skillId === SKILL_IDS.GRACE && !state.closingBellActive) {
      const totalHeal = myUnits.reduce(
        (acc, u) => acc + Math.min(u.maxHp - u.hp, Math.round(u.maxHp * 0.5)),
        0
      );
      const urgentSave =
        (goddess && goddess.hp / Math.max(1, goddess.maxHp) < 0.55) ||
        unit.hp / Math.max(1, unit.maxHp) < 0.55;
      if (
        (totalHeal >= 32 || urgentSave || (isNiviBustDump && totalHeal >= 16)) &&
        canSpendHypeSafely(state, player, 8, Boolean(urgentSave || isNiviBustDump))
      ) {
        return { type: 'USE_SKILL', player, actorId: unit.instanceId, skillId };
      }
    }

    // Bucky — Parallel Compute (6H, swap non-Elite in Bucky flank with non-Elite outside)
    if (skillId === SKILL_IDS.PARALLEL_COMPUTE && isEliteDifficulty(difficulty)) {
      const enemyInside = enemies
        .filter(
          (e) =>
            e.defId !== 'HIDDEN_TWODRIVE' &&
            isNonEliteTargetable(e) &&
            getUnitPrimaryFlank(e, state.flankColumns) === flank &&
            (e.unitClass === 'Tank' || e.unitClass === 'Soldier')
        )
        .sort((a, b) => b.def - a.def)[0];
      const enemyOutside = enemies
        .filter(
          (e) =>
            e.defId !== 'HIDDEN_TWODRIVE' &&
            isNonEliteTargetable(e) &&
            getUnitPrimaryFlank(e, state.flankColumns) !== flank &&
            (e.unitClass === 'Long Distance' || e.unitClass === 'Siege' || e.unitClass === 'Damage Dealer')
        )
        .sort((a, b) => getUnitValue(b) - getUnitValue(a))[0];
      if (enemyInside && enemyOutside && canSpendHypeSafely(state, player, 6, false)) {
        return {
          type: 'USE_SKILL',
          player,
          actorId: unit.instanceId,
          skillId,
          targetUnitId: enemyInside.instanceId,
          secondaryUnitId: enemyOutside.instanceId,
        };
      }
    }

    // Satya — TwoDrive (7H, hide army behind sync arrows for 2 turns)
    if (
      skillId === SKILL_IDS.TWODRIVE &&
      isEliteDifficulty(difficulty) &&
      !state.globalEffects.some((e) => e.kind === 'TWODRIVE_HIDE' && e.targetPlayer === player) &&
      ps.hype >= 10 &&
      canSpendHypeSafely(state, player, 7, false)
    ) {
      return { type: 'USE_SKILL', player, actorId: unit.instanceId, skillId };
    }
  }

  // --- 4. ALL 15 GODDESS ACTIVE SKILLS ---
  if (goddess && isUnitActiveOnBoard(goddess) && !isUnitStunned(goddess) && !isUnitFrozen(goddess)) {
    const gDef = data.goddessesById[goddess.defId];
    const gFlank = getUnitPrimaryFlank(goddess, state.flankColumns);
    const alliesInGFlank = myUnits.filter(
      (u) => getUnitPrimaryFlank(u, state.flankColumns) === gFlank
    );
    const readyAlliesInGFlank = alliesInGFlank.filter((u) => !u.hasActivatedThisTurn);

    if (gDef) {
      for (const skill of gDef.active_skills) {
        if (skill.disabled_during_closing_bell && state.closingBellActive) continue;
        if (hasCastSkillThisTurn(state, player, skill.id)) continue;
        if (getSkillCooldownRemaining(state, player, skill.id) > 0) continue;
        const cost = getEffectiveGoddessSkillCost(state, player, skill.id, skill);
        if (ps.hype < cost) continue;

        switch (skill.id) {
          // --- APPLA ---
          case SKILL_IDS.ONE_MORE_THING: {
            const best = getBestFlankByEnemyValue(viewState, player);
            if (best.units.length > 0) {
              // Pick top 3 targets by lethal priority (hp <= 20) + value!
              const picked = [...best.units]
                .sort((a, b) => {
                  const aKill = a.hp <= 20 ? (a.roleCategory === 'goddess' ? 1000 : 80 + getUnitValue(a)) : getUnitValue(a);
                  const bKill = b.hp <= 20 ? (b.roleCategory === 'goddess' ? 1000 : 80 + getUnitValue(b)) : getUnitValue(b);
                  return bKill - aKill;
                })
                .slice(0, 3);
              const kills = picked.filter((u) => u.hp <= 20).length;
              const goddessKill = picked.some((u) => u.roleCategory === 'goddess' && u.hp <= 20);
              const urgent = goddessKill || kills >= 1 || picked.length >= 2 || state.closingBellActive;
              if (
                picked.length >= 2 ||
                goddessKill ||
                kills >= 1
              ) {
                if (canSpendHypeSafely(state, player, cost, urgent)) {
                  return {
                    type: 'USE_SKILL',
                    player,
                    actorId: goddess.instanceId,
                    skillId: skill.id,
                    targetFlank: best.flank,
                    targetUnitIds: picked.map((u) => u.instanceId),
                  };
                }
              }
            }
            break;
          }
          case SKILL_IDS.PRODUCT_LAUNCH: {
            const wounded = myUnits
              .filter((u) => u.hp < u.maxHp)
              .sort((a, b) => {
                const aScore = (a.maxHp - a.hp) * (a.roleCategory === 'goddess' ? 2.5 : a.roleCategory === 'signature' ? 1.8 : 1.0);
                const bScore = (b.maxHp - b.hp) * (b.roleCategory === 'goddess' ? 2.5 : b.roleCategory === 'signature' ? 1.8 : 1.0);
                return bScore - aScore;
              })[0];
            if (wounded) {
              const missing = wounded.maxHp - wounded.hp;
              const urgent = wounded.roleCategory === 'goddess' && wounded.hp / wounded.maxHp < 0.55;
              if ((missing >= 14 || urgent) && canSpendHypeSafely(state, player, cost, urgent)) {
                return {
                  type: 'USE_SKILL',
                  player,
                  actorId: goddess.instanceId,
                  skillId: skill.id,
                  targetUnitId: wounded.instanceId,
                };
              }
            }
            break;
          }
          case SKILL_IDS.WALLED_GARDEN: {
            if (!hasEffectInFlank(state, 'WALLED_GARDEN_DEF', player, gFlank)) {
              const threatened = enemies.some((e) =>
                alliesInGFlank.some((a) => minUnitDistance(a, e) <= 5)
              );
              if (
                alliesInGFlank.length >= 2 &&
                threatened &&
                ps.hype >= cost + (isEliteDifficulty(difficulty) ? 1 : 2) &&
                canSpendHypeSafely(state, player, cost, false)
              ) {
                return {
                  type: 'USE_SKILL',
                  player,
                  actorId: goddess.instanceId,
                  skillId: skill.id,
                };
              }
            }
            break;
          }

          // --- MICRO ---
          case SKILL_IDS.HOSTILE_TAKEOVER: {
            const best = getBestFlankByEnemyValue(
              viewState,
              player,
              (u) => u.roleCategory !== 'goddess' && u.roleCategory !== 'signature' && !isLockdownImmune(u)
            );
            const haveCp = ps.flankCp[best.flank] >= 1;
            if (
              haveCp &&
              best.count >= 2 &&
              canSpendHypeSafely(state, player, cost, true)
            ) {
              return {
                type: 'USE_SKILL',
                player,
                actorId: goddess.instanceId,
                skillId: skill.id,
                targetFlank: best.flank,
              };
            }
            break;
          }
          case SKILL_IDS.ACQUISITION_BINGE: {
            const stealable = enemies
              .filter(
                (e) =>
                  e.defId !== 'HIDDEN_TWODRIVE' &&
                  !e.isUnstealable &&
                  e.roleCategory !== 'goddess' &&
                  e.roleCategory !== 'executive' &&
                  e.roleCategory !== 'signature' &&
                  !isLockdownImmune(e) &&
                  e.hp * 2 <= e.maxHp &&
                  e.roleCategory !== 'token'
              )
              .sort((a, b) => getUnitValue(b) - getUnitValue(a))[0];
            if (stealable && canSpendHypeSafely(state, player, cost, true)) {
              return {
                type: 'USE_SKILL',
                player,
                actorId: goddess.instanceId,
                skillId: skill.id,
                targetUnitId: stealable.instanceId,
              };
            }
            break;
          }
          case SKILL_IDS.PATCH_TUESDAY: {
            const totalHeal = alliesInGFlank.reduce(
              (acc, a) => acc + Math.min(a.maxHp - a.hp, Math.round(a.maxHp * 0.35)),
              0
            );
            if (totalHeal >= 18 && canSpendHypeSafely(state, player, cost, false)) {
              return {
                type: 'USE_SKILL',
                player,
                actorId: goddess.instanceId,
                skillId: skill.id,
              };
            }
            break;
          }

          // --- ALPHA ---
          case SKILL_IDS.PAGE_TWO_BANISHMENT: {
            const targets = enemies
              .filter(
                (e) =>
                  e.defId !== 'HIDDEN_TWODRIVE' &&
                  !e.isUnstealable &&
                  e.roleCategory !== 'goddess' &&
                  e.roleCategory !== 'executive' &&
                  e.roleCategory !== 'signature' &&
                  e.roleCategory !== 'token'
              )
              .sort((a, b) => {
                // Monetized Flank kills refund +4 Hype via Ad Revenue!
                const aBonus =
                  isEliteDifficulty(difficulty) &&
                  getUnitPrimaryFlank(a, viewState.flankColumns) === state.monetizedFlank
                    ? 10
                    : 0;
                const bBonus =
                  isEliteDifficulty(difficulty) &&
                  getUnitPrimaryFlank(b, viewState.flankColumns) === state.monetizedFlank
                    ? 10
                    : 0;
                return getUnitValue(b) + bBonus - (getUnitValue(a) + aBonus);
              });
            if (
              targets.length > 0 &&
              getUnitValue(targets[0]) >= (isEliteDifficulty(difficulty) ? 6 : 8) &&
              canSpendHypeSafely(state, player, cost, true)
            ) {
              return {
                type: 'USE_SKILL',
                player,
                actorId: goddess.instanceId,
                skillId: skill.id,
                targetUnitId: targets[0].instanceId,
              };
            }
            break;
          }
          case SKILL_IDS.MOONSHOT: {
            const starvedFlanks = ([0, 1, 2] as FlankIndex[])
              .map((f) => ({
                flank: f,
                cp: ps.flankCp[f],
                ready: myUnits.filter(
                  (u) => !u.hasActivatedThisTurn && getUnitPrimaryFlank(u, state.flankColumns) === f
                ).length,
              }))
              .filter((x) => x.cp === 0 && x.ready >= 2)
              .sort((a, b) => b.ready - a.ready);
            if (starvedFlanks.length > 0 && canSpendHypeSafely(state, player, cost, state.closingBellActive)) {
              return {
                type: 'USE_SKILL',
                player,
                actorId: goddess.instanceId,
                skillId: skill.id,
                targetFlank: starvedFlanks[0].flank,
              };
            }
            break;
          }
          case SKILL_IDS.INDEXED: {
            if (!hasEffectInFlank(state, 'INDEXED_HIT', player, gFlank)) {
              const readyWithTargets = readyAlliesInGFlank.filter((u) =>
                getAttackableTargets(viewState, u.instanceId).some((fc) => fc.hitPct < 95)
              ).length;
              if (readyWithTargets >= 2 && canSpendHypeSafely(state, player, cost, false)) {
                return {
                  type: 'USE_SKILL',
                  player,
                  actorId: goddess.instanceId,
                  skillId: skill.id,
                };
              }
            }
            break;
          }

          // --- METTY ---
          case SKILL_IDS.METAVERSE_MELTDOWN: {
            const best = getBestFlankByEnemyValue(viewState, player);
            const kills = best.units.filter((u) => u.hp <= Math.max(1, Math.round(u.maxHp * 0.3))).length;
            const totalDmg = best.units.reduce((acc, u) => acc + Math.max(1, Math.round(u.maxHp * 0.3)), 0);
            if (
              (best.count >= 2 && totalDmg >= 18) ||
              kills >= 1 ||
              (best.count >= 1 && state.closingBellActive && totalDmg >= 10)
            ) {
              if (canSpendHypeSafely(state, player, cost, kills >= 1 || best.count >= 3 || state.closingBellActive)) {
                return {
                  type: 'USE_SKILL',
                  player,
                  actorId: goddess.instanceId,
                  skillId: skill.id,
                  targetFlank: best.flank,
                };
              }
            }
            break;
          }
          case SKILL_IDS.DOOMSCROLL: {
            const best = getBestFlankByEnemyValue(
              viewState,
              player,
              (u) => canDoomscrollTarget(u) && !isUnitFrozen(u)
            );
            if (best.count >= 2 && canSpendHypeSafely(state, player, cost, false)) {
              return {
                type: 'USE_SKILL',
                player,
                actorId: goddess.instanceId,
                skillId: skill.id,
                targetFlank: best.flank,
              };
            }
            break;
          }
          case SKILL_IDS.BOOST_POST: {
            if (!hasEffectInFlank(state, 'BOOST_POST_ATK', player, gFlank)) {
              const readyWithTargets = readyAlliesInGFlank.filter(
                (u) => getAttackableTargets(viewState, u.instanceId).length > 0
              ).length;
              if (readyWithTargets >= 2 && canSpendHypeSafely(state, player, cost, state.closingBellActive)) {
                return {
                  type: 'USE_SKILL',
                  player,
                  actorId: goddess.instanceId,
                  skillId: skill.id,
                };
              }
            }
            break;
          }

          // --- NIVI ---
          case SKILL_IDS.BLACKWELL_OVERDRIVE: {
            const alreadyActive = state.globalEffects.some(
              (e) => e.kind === 'BLACKWELL_ATK' && e.targetPlayer === player && e.remainingTurns > 0
            );
            if (!alreadyActive) {
              const readyAttackers = myUnits.filter(
                (u) => !u.hasActivatedThisTurn && getAttackableTargets(viewState, u.instanceId).length > 0
              ).length;
              if (
                (readyAttackers >= 2 || (isNiviBustDump && readyAttackers >= 1) || (state.closingBellActive && readyAttackers >= 1)) &&
                canSpendHypeSafely(state, player, cost, true)
              ) {
                return {
                  type: 'USE_SKILL',
                  player,
                  actorId: goddess.instanceId,
                  skillId: skill.id,
                };
              }
            }
            break;
          }
          case SKILL_IDS.GOLD_RUSH: {
            const starvedUnits = myUnits.filter(
              (u) => !u.hasActivatedThisTurn && ps.flankCp[getUnitPrimaryFlank(u, state.flankColumns)] === 0
            ).length;
            if (
              (starvedUnits >= 2 || isNiviBustDump) &&
              canSpendHypeSafely(state, player, cost, isNiviBustDump || state.closingBellActive)
            ) {
              return {
                type: 'USE_SKILL',
                player,
                actorId: goddess.instanceId,
                skillId: skill.id,
              };
            }
            break;
          }
          case SKILL_IDS.CUDA_LOCK: {
            const target = enemies
              .filter((e) => e.defId !== 'HIDDEN_TWODRIVE' && canCudaLockTarget(e) && !isUnitFrozen(e))
              .sort((a, b) => getUnitValue(b) - getUnitValue(a))[0];
            if (
              target &&
              (getUnitValue(target) >= 7 || isNiviBustDump) &&
              ps.hype >= cost + (isEliteDifficulty(difficulty) ? 1 : 0) &&
              canSpendHypeSafely(state, player, cost, isNiviBustDump)
            ) {
              return {
                type: 'USE_SKILL',
                player,
                actorId: goddess.instanceId,
                skillId: skill.id,
                targetUnitId: target.instanceId,
              };
            }
            break;
          }
        }
      }
    }
  }

  // --- 5. QUANT-PRO: TWODRIVE PAID REVEAL (optional, only with spare Hype) ---
  if (isEliteDifficulty(difficulty) && ps.hype >= 9) {
    const hiddenUnit = enemies.find(
      (e) => e.hiddenByTwoDrive && !e.revealedByPaidHype
    );
    if (hiddenUnit && canSpendHypeSafely(state, player, 1, false)) {
      return {
        type: 'REVEAL_TWODRIVE_UNIT',
        player,
        unitId: hiddenUnit.instanceId,
      };
    }
  }

  // --- 6. ALPHA ACTIVE SUNSET (0 CP, +1 Hype on <30% HP squads in Monetized Flank) ---
  if (ps.faction === 'Alpha') {
    const sunsetCandidates = myUnits
      .filter(
        (u) =>
          (u.roleCategory === 'base' || u.roleCategory === 'token') &&
          getUnitPrimaryFlank(u, state.flankColumns) === state.monetizedFlank &&
          u.hp * 10 < u.maxHp * 3
      )
      .sort((a, b) => (a.hasActivatedThisTurn ? -1 : 1) - (b.hasActivatedThisTurn ? -1 : 1) || a.hp - b.hp);

    for (const c of sunsetCandidates) {
      // Squeeze out its final attack/move first before sunsetting, unless it already moved with 0 attack targets!
      const canStillActInFlank =
        !c.hasActivatedThisTurn &&
        ps.flankCp[state.monetizedFlank] >= 1 &&
        (!c.hasMovedThisTurn || getAttackableTargets(viewState, c.instanceId).length > 0);
      if (canStillActInFlank) {
        continue;
      }
      // Don't sacrifice the lone occupier of an uncontested Exchange Point on a non-threatened flank
      const soleOnEp =
        getUnitTiles(c).some((t) =>
          state.exchangePoints.some((ep) => ep.owner === player && ep.tiles.some((et) => et.x === t.x && et.y === t.y))
        ) && enemies.every((e) => minUnitDistance(e, c) > 5);
      if (!soleOnEp && (isEliteDifficulty(difficulty) || c.hp * 4 < c.maxHp)) {
        return { type: 'SUNSET_UNIT', player, unitId: c.instanceId };
      }
    }
  }

  return null;
}

function scoreDemolishForecast(
  _viewState: GameState,
  player: PlayerId,
  fc: DemolishStructureForecast,
  difficulty: AIDifficulty
): number {
  if (!fc.canDemolish || !fc.structure) return Number.NEGATIVE_INFINITY;
  const enemyOccupants = fc.unitsOnTile.filter((u) => u.owner !== player);
  if (enemyOccupants.length === 0) return Number.NEGATIVE_INFINITY;
  const friendlyGoddess = fc.unitsOnTile.some(
    (u) => u.owner === player && u.roleCategory === 'goddess'
  );
  if (friendlyGoddess) return Number.NEGATIVE_INFINITY;

  const enemyValueSum = enemyOccupants.reduce((acc, u) => acc + getUnitValue(u), 0);
  if (fc.willCollapse) {
    let score = 45 + enemyValueSum * 0.65;
    for (const pen of fc.fallPreview) {
      const target = fc.unitsOnTile.find((u) => u.instanceId === pen.unitId);
      if (!target) continue;
      if (target.owner !== player) {
        if (pen.ko && target.roleCategory === 'goddess') score += 120;
        else if (pen.ko) score += 35;
        else score += 10;
      } else {
        score -= pen.ko ? 40 : 12;
      }
    }
    return difficulty === 'easy' ? score * 0.6 : score;
  }

  let score = 24 + enemyValueSum * 0.4;
  if (fc.unitsOnTile.some((u) => u.owner === player)) {
    score -= 10;
  }
  return difficulty === 'easy' ? score * 0.55 : score;
}

// ---------------------------------------------------------------------------
// Core Turn Decision Engine
// ---------------------------------------------------------------------------

function pickBestActionUnsafe(
  realState: GameState,
  player: PlayerId,
  data: CanonicalGameData,
  difficulty: AIDifficulty
): Action[] {
  const candidates: Array<{ action: Action; score: number }> = [];
  const viewState = realState.rules.fogOfWarActive
    ? getVisibleState(realState, player)
    : realState;
  const ps = realState.players[player];
  const myUnits = getMyUnits(realState, player);
  const enemies = getVisibleEnemies(viewState, player);
  const goddess = findPlayerGoddess(realState, player);

  // 1. ProPilot prompt is strictly mandatory before moving/attacking
  if (ps.proPilotPromptPending) {
    return [
      chooseProPilotAction(realState, viewState, player, difficulty),
      { type: 'RESOLVE_PROPILOT', player, payUnitIds: [] },
    ];
  }

  // 2. Priority 0: Any unit that ALREADY moved and hasn't attacked yet!
  // Attacking after moving costs 0 CP (unless Antitrust Lawsuit is active).
  const movedUnattacked = myUnits.filter(
    (u) => u.hasMovedThisTurn && !u.hasAttackedThisTurn && !u.hasActivatedThisTurn
  );
  if (movedUnattacked.length > 0) {
    const freeAttacks: Array<{ action: Action; score: number }> = [];
    for (const unit of movedUnattacked) {
      if (!checkUnitAttackCostOk(realState, player, unit)) continue;
      if (canUnitAttackCheck(viewState, unit) !== null) continue;
      const targets = getAttackableTargets(viewState, unit.instanceId);
      for (const fc of targets) {
        const target = viewState.units[fc.targetId];
        if (!target) continue;
        const sc = scoreAttackForecast(viewState, player, unit, target, fc, difficulty);
        freeAttacks.push({
          action: { type: 'ATTACK', player, attackerId: unit.instanceId, targetId: target.instanceId },
          score: sc + 200,
        });
      }
      for (const dfc of getDemolishableHighGroundTargets(viewState, unit.instanceId)) {
        const sc = scoreDemolishForecast(viewState, player, dfc, difficulty);
        if (sc > 0) {
          freeAttacks.push({
            action: {
              type: 'DEMOLISH_HIGH_GROUND',
              player,
              attackerId: unit.instanceId,
              targetX: dfc.x,
              targetY: dfc.y,
            },
            score: sc + 200,
          });
        }
      }
    }
    if (freeAttacks.length > 0) {
      freeAttacks.sort((a, b) => b.score - a.score);
      if (difficulty === 'easy' && freeAttacks.length >= 2) {
        const idx = hashNum(realState.matchSeed + realState.actionSeq) % Math.min(2, freeAttacks.length);
        return [freeAttacks[idx].action, ...freeAttacks.map((x) => x.action)];
      }
      return freeAttacks.map((x) => x.action);
    }
  }

  // 3. Immediate match-winning check before casting expensive skills
  for (const unit of myUnits) {
    if (unit.hasActivatedThisTurn || unit.hasAttackedThisTurn) continue;
    if (!checkUnitAttackCostOk(realState, player, unit)) continue;
    if (canUnitAttackCheck(viewState, unit) !== null) continue;
    for (const fc of getAttackableTargets(viewState, unit.instanceId)) {
      const target = viewState.units[fc.targetId];
      if (target && target.roleCategory === 'goddess' && fc.isLethal) {
        candidates.push({
          action: { type: 'ATTACK', player, attackerId: unit.instanceId, targetId: target.instanceId },
          score: 50000 + fc.hitPct,
        });
      }
    }
    if (viewState.rules.enableV11Terrain) {
      for (const dfc of getDemolishableHighGroundTargets(viewState, unit.instanceId)) {
        if (
          dfc.willCollapse &&
          dfc.fallPreview.some((fp) => {
            const u = viewState.units[fp.unitId ?? ''];
            return Boolean(u && u.owner !== player && u.roleCategory === 'goddess' && fp.ko);
          })
        ) {
          candidates.push({
            action: {
              type: 'DEMOLISH_HIGH_GROUND',
              player,
              attackerId: unit.instanceId,
              targetX: dfc.x,
              targetY: dfc.y,
            },
            score: 50000,
          });
        }
      }
    }
  }
  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    return candidates.map((x) => x.action);
  }

  // 4. Skills, Hyperscale Transformation, Sunset, TwoDrive Reveal
  const skillAction = chooseSkillOrTransformAction(realState, viewState, player, data, difficulty);
  if (skillAction) {
    candidates.push({ action: skillAction, score: 5000 });
  }

  // 5. Evaluate stationary ATTACKS for unactivated units
  const attackCandidates: Array<{ action: Action; score: number }> = [];
  for (const unit of myUnits) {
    if (unit.hasActivatedThisTurn || unit.hasAttackedThisTurn) continue;
    if (!checkUnitAttackCostOk(realState, player, unit)) continue;
    if (canUnitAttackCheck(viewState, unit) !== null) continue;
    const targets = getAttackableTargets(viewState, unit.instanceId);
    const directTargetIds = new Set(targets.map((fc) => fc.targetId));
    for (const fc of targets) {
      const target = viewState.units[fc.targetId];
      if (!target) continue;
      let sc = scoreAttackForecast(viewState, player, unit, target, fc, difficulty);
      // Slight bonus for units already sitting on good cover/high ground holding the line
      if (isEliteDifficulty(difficulty)) {
        const cover = getTilePositionBonus(viewState, player, unit, unit.x, unit.y, enemies, difficulty);
        sc += Math.min(6, Math.max(-4, cover * 0.35));
      }
      attackCandidates.push({
        action: { type: 'ATTACK', player, attackerId: unit.instanceId, targetId: target.instanceId },
        score: sc,
      });
    }
    for (const dfc of getDemolishableHighGroundTargets(viewState, unit.instanceId)) {
      let sc = scoreDemolishForecast(viewState, player, dfc, difficulty);
      if (sc <= 0) continue;
      const blockedEnemy = dfc.unitsOnTile.some(
        (u) => u.owner !== player && !directTargetIds.has(u.instanceId)
      );
      if (blockedEnemy) sc += 10;
      attackCandidates.push({
        action: {
          type: 'DEMOLISH_HIGH_GROUND',
          player,
          attackerId: unit.instanceId,
          targetX: dfc.x,
          targetY: dfc.y,
        },
        score: sc,
      });
    }
  }

  // 6. Evaluate MOVES (including Joint Move -> Attack lookahead for Standard & Quant-Pro!)
  const moveCandidates: Array<{ action: Action; score: number }> = [];
  const enemyIdList = enemies.map((e) => e.instanceId);
  const unownedEps = realState.exchangePoints.filter((ep) => ep.owner !== player);
  const myFunding = getRemainingFundingCents(realState, player);
  const enemyFunding = getRemainingFundingCents(viewState, getOpponent(player));
  const behindInClosingBell = realState.closingBellActive && myFunding < enemyFunding;
  const antitrustActive = isActiveEffectPresent(realState, 'ANTITRUST_LAWSUIT');

  for (const unit of myUnits) {
    if (unit.hasActivatedThisTurn || unit.hasMovedThisTurn || isUnitLockedFromMoving(unit)) continue;
    if (!checkUnitMoveCostOk(realState, player, unit)) continue;

    // Current stationary best attack value (so we only move if moving is BETTER or unlocks a new target!)
    let stationaryBestAttack = 0;
    if (canUnitAttackCheck(viewState, unit) === null) {
      for (const fc of getAttackableTargets(viewState, unit.instanceId)) {
        const t = viewState.units[fc.targetId];
        if (!t) continue;
        const asc = scoreAttackForecast(viewState, player, unit, t, fc, difficulty);
        if (asc > stationaryBestAttack) stationaryBestAttack = asc;
      }
      for (const dfc of getDemolishableHighGroundTargets(viewState, unit.instanceId)) {
        const dsc = scoreDemolishForecast(viewState, player, dfc, difficulty);
        if (dsc > stationaryBestAttack) stationaryBestAttack = dsc;
      }
    }

    // Determine primary tactical goal for advancing when no immediate attack is available
    const goalCandidates: Array<{ pos: GridPos; weight: number }> = [];
    for (const ep of unownedEps) {
      for (const t of ep.tiles) {
        const urgentMult =
          realState.players[getOpponent(player)].monopolyTurnsHeld >= 1 ? 2.4 : 1.35;
        goalCandidates.push({
          pos: t,
          weight: (unit.roleCategory === 'goddess' ? 0.5 : urgentMult),
        });
      }
    }
    for (const e of enemies) {
      let w = 1.0;
      if (e.roleCategory === 'goddess') w = behindInClosingBell ? 1.8 : 1.35;
      else if (e.roleCategory === 'signature' || e.roleCategory === 'executive') w = 1.15;
      if (unit.unitClass === 'Siege' || unit.unitClass === 'Long Distance') {
        // Ranged/Siege prefer staying at comfortable firing distance, not rushing face
        w *= 0.85;
      }
      goalCandidates.push({ pos: { x: e.x, y: e.y }, weight: w });
    }

    // FoW scouting goal: if no enemies are spotted yet, advance scouts toward midline / enemy side!
    if (goalCandidates.length === 0 || (realState.rules.fogOfWarActive && enemies.length === 0)) {
      const midY = Math.floor(realState.rows / 2);
      const flank = getUnitPrimaryFlank(unit, realState.flankColumns);
      const [cStart, cEnd] = realState.flankColumns[flank];
      const targetY =
        unit.roleCategory === 'goddess'
          ? player === 'p2'
            ? 2
            : realState.rows - 3
          : midY;
      goalCandidates.push({
        pos: { x: Math.floor((cStart + cEnd) / 2), y: targetY },
        weight: unit.unitClass === 'Fast Mover' || unit.unitClass === 'Special Forces' ? 1.4 : 0.8,
      });
    }

    // Find closest weighted goal
    let bestGoal: GridPos | null = null;
    let bestGoalMetric = Number.POSITIVE_INFINITY;
    for (const g of goalCandidates) {
      const d = manhattanDistance({ x: unit.x, y: unit.y }, g.pos);
      const metric = d / Math.max(0.25, g.weight);
      if (metric < bestGoalMetric) {
        bestGoalMetric = metric;
        bestGoal = g.pos;
      }
    }

    const curDist = bestGoal ? manhattanDistance({ x: unit.x, y: unit.y }, bestGoal) : 0;
    const moves = getLegalMoves(viewState, unit.instanceId);
    const currentPosBonus = getTilePositionBonus(viewState, player, unit, unit.x, unit.y, enemies, difficulty);
    const canUnitAttackNow = enemyIdList.length > 0 && canUnitAttackCheck(viewState, unit) === null;

    // Pass 1: score cheap positional & objective heuristics for all legal moves
    const scoredMoves: Array<{
      x: number;
      y: number;
      tilesMoved: number;
      score: number;
      destFlank: FlankIndex;
    }> = [];

    for (const m of moves) {
      if (m.x === unit.x && m.y === unit.y) continue;
      // FoW-safe collision guard against concealed enemy blocking the exact landing tile
      if (realState.rules.fogOfWarActive && isMoveTileBlockedOnRealState(realState, unit, m.x, m.y)) {
        continue;
      }

      const tilesMoved = Math.max(0, m.path.length - 1);
      const nextDist = bestGoal ? manhattanDistance({ x: m.x, y: m.y }, bestGoal) : 0;
      const posBonus = getTilePositionBonus(viewState, player, unit, m.x, m.y, enemies, difficulty);
      const deltaPosBonus = posBonus - currentPosBonus;

      if (difficulty === 'easy') {
        // Relaxed movement toward nearest EP or enemy, ignoring cover/hazards/combos
        let easyScore = (curDist - nextDist) * 2.0;
        const landsOnEp = unownedEps.some((ep) =>
          getFootprintTiles(m.x, m.y, unit.footprint).some((lt) =>
            ep.tiles.some((et) => et.x === lt.x && et.y === lt.y)
          )
        );
        if (landsOnEp) easyScore += 8;
        if (unit.roleCategory === 'goddess') easyScore -= 3;
        if (easyScore > 0) {
          moveCandidates.push({
            action: { type: 'MOVE', player, unitId: unit.instanceId, toX: m.x, toY: m.y },
            score: easyScore,
          });
        }
        continue;
      }

      let score = 0;

      // Movement progress toward objective
      if (unit.unitClass === 'Siege') {
        // Keep Siege safe at range 3-6+
        const nearestEnemy = enemies.reduce(
          (best, e) => Math.min(best, minPosToUnitDistance({ x: m.x, y: m.y }, e)),
          999
        );
        if (nearestEnemy >= 3 && nearestEnemy <= unit.rangeMax) {
          score += 5;
        } else if (nearestEnemy < 3) {
          score -= 10;
        } else {
          score += (curDist - nextDist) * 2.4;
        }
      } else if (unit.unitClass === 'Long Distance') {
        const nearestEnemy = enemies.reduce(
          (best, e) => Math.min(best, minPosToUnitDistance({ x: m.x, y: m.y }, e)),
          999
        );
        if (nearestEnemy === 1) score -= 5;
        else if (nearestEnemy >= 2 && nearestEnemy <= unit.rangeMax) score += 3.5;
        else score += (curDist - nextDist) * 2.4;
      } else {
        score += (curDist - nextDist) * (isEliteDifficulty(difficulty) ? 3.1 : 2.5);
      }

      // Terrain, Cover, High Ground, Hazards, Exchange Points, Alpha Bot & Mossi awareness
      if (isEliteDifficulty(difficulty) && nextDist < curDist && posBonus >= 0) {
        score += Math.max(-1.0, deltaPosBonus);
      } else {
        score += deltaPosBonus;
      }

      // Penalize paying the +3 MOV flank-crossing toll unnecessarily
      if (m.crossesFlank && !hasFriendlyDefInFlank(realState, player, 'ALP-SIG-1', getUnitPrimaryFlank(unit, realState.flankColumns))) {
        score -= isEliteDifficulty(difficulty) ? 2.0 : 0.8;
      }

      // Forecast of War: don't blindly walk Goddess into unexplored fog ahead of scouts!
      if (realState.rules.fogOfWarActive && unit.roleCategory === 'goddess') {
        const advancesNorth = player === 'p1' ? m.y < unit.y : m.y > unit.y;
        const alliesAhead = myUnits.some(
          (a) =>
            a.instanceId !== unit.instanceId &&
            (player === 'p1' ? a.y < m.y : a.y > m.y)
        );
        if (advancesNorth && !alliesAhead && enemies.length === 0) {
          score -= isEliteDifficulty(difficulty) ? 18 : 6;
        }
      } else if (realState.rules.fogOfWarActive && (unit.unitClass === 'Fast Mover' || unit.unitClass === 'Special Forces')) {
        // Reward scouting forward in Forecast of War!
        const advances = player === 'p1' ? unit.y - m.y : m.y - unit.y;
        if (advances > 0 && enemies.length < 2) {
          score += advances * 1.4;
        }
      }

      const destFlank = getFlankForX(m.x, realState.flankColumns);

      // Keep Goddess near active frontline attackers for Bravery aura bonus!
      if (isEliteDifficulty(difficulty) && unit.roleCategory === 'goddess' && goddess) {
        const alliesInDest = myUnits.filter(
          (a) =>
            a.instanceId !== unit.instanceId &&
            getUnitPrimaryFlank(a, realState.flankColumns) === destFlank
        ).length;
        if (alliesInDest >= 2) score += 2.5;
      }

      scoredMoves.push({ x: m.x, y: m.y, tilesMoved, score, destFlank });
    }

    // Pass 2: Joint Move -> Attack Lookahead (capped to top 32 heuristic moves on large boards!)
    if (scoredMoves.length > 32) {
      scoredMoves.sort((a, b) => b.score - a.score);
    }
    const lookaheadLimit = Math.min(scoredMoves.length, 32);

    for (let idx = 0; idx < scoredMoves.length; idx++) {
      const sm = scoredMoves[idx];
      let score = sm.score;

      if (
        idx < lookaheadLimit &&
        canUnitAttackNow &&
        (!antitrustActive || ps.flankCp[sm.destFlank] >= 1)
      ) {
        const attackEval = getForecastFromTile(
          viewState,
          unit,
          sm.x,
          sm.y,
          sm.tilesMoved,
          enemies
        );
        if (attackEval.best) {
          if (attackEval.totalLethalGoddess) {
            score += 9000;
          } else if (stationaryBestAttack <= 0) {
            // Unlocks a brand-new attack this turn! (remember: move 1 CP -> attack 0 CP!)
            score += 18 + attackEval.bestScore * (isEliteDifficulty(difficulty) ? 1.1 : 0.75);
          } else if (attackEval.bestScore > stationaryBestAttack + (isEliteDifficulty(difficulty) ? 4 : 8)) {
            // Strictly superior attack position (e.g. Charge +15%, High Ground +10%, Lethal break!)
            score += attackEval.bestScore - stationaryBestAttack + 3;
          } else {
            // Not strictly better than attacking right now without moving!
            score -= 6;
          }

          // Quant-Pro safe kiting bonus for ranged qualifiers & Goddesses
          if (
            isEliteDifficulty(difficulty) &&
            (isRangedQualifier(toHighGroundUnitAdapter(unit)) || unit.roleCategory === 'goddess')
          ) {
            const distToTarget = attackEval.best.distance;
            if (distToTarget >= Math.max(2, unit.rangeMax - 1)) {
              score += 2.8;
            }
          }
        } else if (stationaryBestAttack <= 0 && viewState.rules.enableV11Terrain) {
          const vState = makeVirtualUnitState(viewState, unit, sm.x, sm.y, sm.tilesMoved);
          let bestDemo = 0;
          for (const dfc of getDemolishableHighGroundTargets(vState, unit.instanceId)) {
            const dsc = scoreDemolishForecast(vState, player, dfc, difficulty);
            if (dsc > bestDemo) bestDemo = dsc;
          }
          if (bestDemo > 0) {
            score += 18 + bestDemo * (isEliteDifficulty(difficulty) ? 1.0 : 0.75);
          }
        }
      }

      // Keep positive meaningful moves (avoid useless shuffling in place)
      if (score > 0.8) {
        moveCandidates.push({
          action: { type: 'MOVE', player, unitId: unit.instanceId, toX: sm.x, toY: sm.y },
          score,
        });
      }
    }
  }

  // Merge candidates and order properly per difficulty
  attackCandidates.sort((a, b) => b.score - a.score);
  moveCandidates.sort((a, b) => b.score - a.score);

  if (difficulty === 'easy') {
    // Easy: often attacks immediately (with mild randomness among top 3), else moves
    if (attackCandidates.length > 0) {
      const top = attackCandidates.slice(0, Math.min(3, attackCandidates.length));
      const pickIdx = hashNum(realState.matchSeed + realState.turnNumber * 31 + realState.actionSeq) % top.length;
      candidates.push({ action: top[pickIdx].action, score: 100 });
      for (const c of attackCandidates) candidates.push({ action: c.action, score: c.score });
    }
    for (const m of moveCandidates.slice(0, 6)) {
      candidates.push({ action: m.action, score: m.score * 0.5 });
    }
  } else {
    // Standard & Quant-Pro: directly compete Skills, Attacks, and Move->Attack combos!
    for (const a of attackCandidates.slice(0, 12)) {
      candidates.push(a);
    }
    for (const m of moveCandidates.slice(0, 12)) {
      candidates.push(m);
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.map((c) => c.action);
}

// ---------------------------------------------------------------------------
// Public Entry Point with Validation Guard (Guaranteed Zero Soft-Locks)
// ---------------------------------------------------------------------------

export function chooseTacticalAction(
  state: GameState,
  player: PlayerId,
  data: CanonicalGameData,
  difficulty: AIDifficulty
): Action {
  if (state.phase !== 'PLAYING' || state.activePlayer !== player) {
    return { type: 'END_TURN', player };
  }

  const ordered = pickBestActionUnsafe(state, player, data, difficulty);
  for (const act of ordered) {
    // Validate against real engine reducer so we NEVER return an illegal action
    const check = applyAction(state, act, data);
    if (check.ok) {
      return act;
    }
  }

  return { type: 'END_TURN', player };
}

// Exported helper for unit testing / telemetry if needed
export function computeUnitEffectiveSummary(
  state: GameState,
  unit: UnitInstance
): { atk: number; def: number } {
  const s = computeEffectiveStats(state, unit);
  return { atk: s.atk, def: s.def };
}
