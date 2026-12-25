/**
 * Nasdaqia Tactics Online v1 — Goddess, Signature, Executive & Elite Skills Engine
 *
 * Implements:
 * - Hyperscale Form (10H free action, max 12H, +2/+2/+1, -1H discount min 1H,
 *   activation-turn grace, revert at 0H on subsequent turns, re-transform allowed)
 * - ALL 5 Goddess passives (Premium Margins 2-phase, ProPilot every 3 turns +
 *   Hype Siphon, Ad Revenue & Monetized Flank rotation every 6 rounds + Active
 *   Sunset <30% HP, The Algorithm + Viral Momentum, AI Boom & Bust)
 * - ALL 15 Goddess active skills
 * - ALL 5 Signature passives & actives + Mini-Daemon (`MET-TOK-1`, max 1/flank)
 * - ALL 10 Executive passives & actives
 * - Simultaneous death resolution sorted by `(row ASC, col ASC, instanceId ASC)`
 */

import { computeTrueDamage, getLiveUnitCount } from './combat';
import { isUnitVisibleToPlayer } from './fow';
import {
  findNearestOpenPassableTile,
  getFlankForX,
  getOpponent,
  getUnitPrimaryFlank,
  hasAlphaInMatch,
  isEliteOrLeader,
  isLockdownImmune,
  isNonEliteTargetable,
  isUnitActiveOnBoard,
  isUnitFrozen,
  isUnitStunned,
} from './movement';
import { nextInt, sampleWithoutReplacement } from './rng';
import type { RngCursor } from './rng';
import type {
  ActionErrorCode,
  ActiveEffect,
  BattleEvent,
  CanonicalGameData,
  FlankIndex,
  GameState,
  GoddessSkillDef,
  GridPos,
  HighGroundStructureState,
  PlayerId,
  UnitInstance,
} from './types';

export const MAX_HYPE = 12;
const FLANK_LOG_NAMES = ['West', 'Center', 'East'] as const;
export const HYPERSCALE_COST = 10;

export const SKILL_IDS = {
  // Appla Goddess
  WALLED_GARDEN: 'APP-SKL-1',
  PRODUCT_LAUNCH: 'APP-SKL-2',
  ONE_MORE_THING: 'APP-SKL-3',
  // Micro Goddess
  PATCH_TUESDAY: 'MIC-SKL-1',
  ACQUISITION_BINGE: 'MIC-SKL-2',
  HOSTILE_TAKEOVER: 'MIC-SKL-3',
  // Alpha Goddess
  INDEXED: 'ALP-SKL-1',
  MOONSHOT: 'ALP-SKL-2',
  PAGE_TWO_BANISHMENT: 'ALP-SKL-3',
  // Metty Goddess
  BOOST_POST: 'MET-SKL-1',
  DOOMSCROLL: 'MET-SKL-2',
  METAVERSE_MELTDOWN: 'MET-SKL-3',
  // Nivi Goddess
  CUDA_LOCK: 'NIV-SKL-1',
  GOLD_RUSH: 'NIV-SKL-2',
  BLACKWELL_OVERDRIVE: 'NIV-SKL-3',
  // Signatures
  ULTRA_MARGINS: 'APP-SIG-ACT',
  PROPILOT_365: 'MIC-SIG-ACT',
  INDEX_HANDOFF: 'ALP-SIG-ACT',
  PERSONAL_ASSISTANTS: 'MET-SIG-ACT',
  GRACE: 'NIV-SIG-ACT',
  // Executives
  APPLACARE_PLUS: 'APP-EXC-1-ACT',
  PREMIUM_ONLY: 'APP-EXC-2-ACT',
  TWODRIVE: 'MIC-EXC-1-ACT',
  HYPEPASS_PLUS: 'MIC-EXC-2-ACT',
  DONT_BE_EVIL: 'ALP-EXC-1-ACT',
  ANTITRUST_LAWSUIT: 'ALP-EXC-2-ACT',
  METAVERSE_PIVOT: 'MET-EXC-1-ACT',
  SHADOWBAN: 'MET-EXC-2-ACT',
  STOCK_BUYBACK: 'NIV-EXC-1-ACT',
  PARALLEL_COMPUTE: 'NIV-EXC-2-ACT',
} as const;

const GODDESS_BASE_SKILL_COSTS: Readonly<
  Record<string, { cost: number; disabledCB: boolean; name: string; cooldownTurns?: number }>
> = {
  'APP-SKL-1': { cost: 3, disabledCB: false, name: 'Walled Garden' },
  'APP-SKL-2': { cost: 5, disabledCB: true, name: 'Product Launch' },
  'APP-SKL-3': { cost: 8, disabledCB: false, name: 'One More Thing' },
  'MIC-SKL-1': { cost: 4, disabledCB: true, name: 'Patch Tuesday' },
  'MIC-SKL-2': { cost: 6, disabledCB: false, name: 'Acquisition Binge' },
  'MIC-SKL-3': { cost: 8, disabledCB: false, name: 'Hostile Takeover' },
  'ALP-SKL-1': { cost: 3, disabledCB: false, name: 'Indexed' },
  'ALP-SKL-2': { cost: 5, disabledCB: false, name: 'Moonshot' },
  'ALP-SKL-3': { cost: 8, disabledCB: false, name: 'Page Two Banishment' },
  'MET-SKL-1': { cost: 3, disabledCB: false, name: 'Boost Post' },
  'MET-SKL-2': { cost: 6, disabledCB: false, name: 'Doomscroll', cooldownTurns: 1 },
  'MET-SKL-3': { cost: 8, disabledCB: false, name: 'Metaverse Meltdown' },
  'NIV-SKL-1': { cost: 3, disabledCB: false, name: 'CUDA Lock' },
  'NIV-SKL-2': { cost: 6, disabledCB: false, name: 'Gold Rush' },
  'NIV-SKL-3': { cost: 9, disabledCB: false, name: 'Blackwell Overdrive' },
};

const SKILL_NAME_ALIASES: Readonly<Record<string, string>> = {
  walled_garden: SKILL_IDS.WALLED_GARDEN,
  product_launch: SKILL_IDS.PRODUCT_LAUNCH,
  one_more_thing: SKILL_IDS.ONE_MORE_THING,
  patch_tuesday: SKILL_IDS.PATCH_TUESDAY,
  acquisition_binge: SKILL_IDS.ACQUISITION_BINGE,
  hostile_takeover: SKILL_IDS.HOSTILE_TAKEOVER,
  indexed: SKILL_IDS.INDEXED,
  moonshot: SKILL_IDS.MOONSHOT,
  page_two_banishment: SKILL_IDS.PAGE_TWO_BANISHMENT,
  boost_post: SKILL_IDS.BOOST_POST,
  doomscroll: SKILL_IDS.DOOMSCROLL,
  metaverse_meltdown: SKILL_IDS.METAVERSE_MELTDOWN,
  cuda_lock: SKILL_IDS.CUDA_LOCK,
  gold_rush: SKILL_IDS.GOLD_RUSH,
  blackwell_overdrive: SKILL_IDS.BLACKWELL_OVERDRIVE,
  ultra_margins: SKILL_IDS.ULTRA_MARGINS,
  propilot_365: SKILL_IDS.PROPILOT_365,
  index_handoff: SKILL_IDS.INDEX_HANDOFF,
  personal_assistants: SKILL_IDS.PERSONAL_ASSISTANTS,
  grace: SKILL_IDS.GRACE,
  applacare_plus: SKILL_IDS.APPLACARE_PLUS,
  'applacare+': SKILL_IDS.APPLACARE_PLUS,
  premium_only: SKILL_IDS.PREMIUM_ONLY,
  twodrive: SKILL_IDS.TWODRIVE,
  hypepass_plus: SKILL_IDS.HYPEPASS_PLUS,
  'hypepass+': SKILL_IDS.HYPEPASS_PLUS,
  dont_be_evil: SKILL_IDS.DONT_BE_EVIL,
  "don't_be_evil": SKILL_IDS.DONT_BE_EVIL,
  antitrust_lawsuit: SKILL_IDS.ANTITRUST_LAWSUIT,
  metaverse_pivot: SKILL_IDS.METAVERSE_PIVOT,
  shadowban: SKILL_IDS.SHADOWBAN,
  stock_buyback: SKILL_IDS.STOCK_BUYBACK,
  parallel_compute: SKILL_IDS.PARALLEL_COMPUTE,
};

export function normalizeSkillId(raw: string): string {
  const upper = raw.trim().toUpperCase();
  if (GODDESS_BASE_SKILL_COSTS[upper]) return upper;
  const knownValues = Object.values(SKILL_IDS) as string[];
  if (knownValues.includes(upper)) return upper;
  const slug = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return SKILL_NAME_ALIASES[slug] ?? upper;
}

// ---------------------------------------------------------------------------
// State Cloning & Event Helpers
// ---------------------------------------------------------------------------

export function cloneGameState(state: GameState): GameState {
  const units: Record<string, UnitInstance> = {};
  for (const [id, u] of Object.entries(state.units)) {
    units[id] = {
      ...u,
      traits: [...u.traits],
      shadowbanReturnPos: u.shadowbanReturnPos ? { ...u.shadowbanReturnPos } : null,
      effects: u.effects.map((e) => ({
        ...e,
        metadata: e.metadata ? { ...e.metadata } : undefined,
      })),
    };
  }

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
      ? (Object.fromEntries(
          Object.entries(state.highGroundStructures).map(([k, v]) => [k, { ...v }])
        ) as Record<string, HighGroundStructureState>)
      : undefined,
    players: {
      p1: {
        ...state.players.p1,
        flankCp: [...state.players.p1.flankCp] as [number, number, number],
        nextTurnBonusCp: [...state.players.p1.nextTurnBonusCp] as [number, number, number],
        nextTurnSiphonedCp: [...state.players.p1.nextTurnSiphonedCp] as [number, number, number],
        draftUnitIds: [...state.players.p1.draftUnitIds],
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
        draftUnitIds: [...state.players.p2.draftUnitIds],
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
    units,
    exchangePoints: state.exchangePoints.map((ep) => ({
      ...ep,
      tiles: ep.tiles.map((t) => ({ ...t })),
      lastHypeRoundByPlayer: ep.lastHypeRoundByPlayer
        ? { p1: ep.lastHypeRoundByPlayer.p1 ?? null, p2: ep.lastHypeRoundByPlayer.p2 ?? null }
        : { p1: null, p2: null },
    })),
    globalEffects: state.globalEffects.map((e) => ({
      ...e,
      metadata: e.metadata ? { ...e.metadata } : undefined,
    })),
    pendingUndo: state.pendingUndo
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
          prevMonopolyTurnsHeld: state.pendingUndo.prevMonopolyTurnsHeld
            ? { ...state.pendingUndo.prevMonopolyTurnsHeld }
            : undefined,
          prevRevealedEnemyIds: [...state.pendingUndo.prevRevealedEnemyIds],
        }
      : null,
    events: [...state.events],
    winner: state.winner ? { ...state.winner } : null,
  };
}

export function emitEvent(
  draft: GameState,
  batch: BattleEvent[],
  partial: Omit<BattleEvent, 'seq' | 'turn' | 'round'>
): BattleEvent {
  const ev: BattleEvent = {
    seq: draft.events.length + 1,
    turn: draft.turnNumber,
    round: draft.round,
    ...partial,
  };
  draft.events.push(ev);
  batch.push(ev);
  return ev;
}

export function findPlayerGoddess(state: GameState, player: PlayerId): UnitInstance | null {
  for (const u of Object.values(state.units)) {
    if (u.originalOwner === player && u.roleCategory === 'goddess') {
      return u;
    }
  }
  for (const u of Object.values(state.units)) {
    if (u.owner === player && u.roleCategory === 'goddess') {
      return u;
    }
  }
  return null;
}

export interface CudaLockTargetCheck {
  ok: boolean;
  error?: ActionErrorCode;
  reason?: string;
}

/**
 * Canonical targeting eligibility for Nivi's `CUDA Lock` (`NIV-SKL-1`).
 * Cannot target Goddesses, Signatures, Executives, or immune Elites (Lockdown Mode).
 */
export function checkCudaLockTarget(unit: UnitInstance): CudaLockTargetCheck {
  if (unit.roleCategory === 'goddess') {
    return {
      ok: false,
      error: 'INVALID_TARGET',
      reason: `${unit.name} cannot be targeted — CUDA Lock cannot freeze Goddesses.`,
    };
  }
  if (unit.roleCategory === 'signature') {
    return {
      ok: false,
      error: 'INVALID_TARGET',
      reason: `${unit.name} cannot be targeted — CUDA Lock cannot freeze Signatures.`,
    };
  }
  if (unit.roleCategory === 'executive') {
    return {
      ok: false,
      error: 'INVALID_TARGET',
      reason: `${unit.name} cannot be targeted — CUDA Lock cannot freeze Executives.`,
    };
  }
  if (isLockdownImmune(unit)) {
    return {
      ok: false,
      error: 'LOCKDOWN_IMMUNE',
      reason: `${unit.name} is immune to CUDA Lock (Lockdown Mode).`,
    };
  }
  return { ok: true };
}

export function canCudaLockTarget(unit: UnitInstance): boolean {
  return checkCudaLockTarget(unit).ok;
}

export type DoomscrollImmuneReason = 'goddess' | 'signature' | 'executive' | 'lockdown_mode';

/**
 * Canonical targeting eligibility for Metty's `Doomscroll` (`MET-SKL-2`).
 * Only standard enemy squads can be frozen; Goddesses, Signatures, Executives,
 * and Lockdown Mode units are exempt.
 */
export function checkDoomscrollTarget(unit: UnitInstance): {
  ok: boolean;
  reason?: DoomscrollImmuneReason;
} {
  if (unit.roleCategory === 'goddess' || unit.unitClass === 'Goddess') {
    return { ok: false, reason: 'goddess' };
  }
  if (unit.roleCategory === 'signature' || unit.unitClass === 'Signature') {
    return { ok: false, reason: 'signature' };
  }
  if (unit.roleCategory === 'executive' || unit.unitClass === 'Executive') {
    return { ok: false, reason: 'executive' };
  }
  if (isLockdownImmune(unit)) {
    return { ok: false, reason: 'lockdown_mode' };
  }
  return { ok: true };
}

export function canDoomscrollTarget(unit: UnitInstance): boolean {
  return checkDoomscrollTarget(unit).ok;
}

export function getSkillCooldownTurns(skillId: string, goddessSkillDef?: GoddessSkillDef): number {
  const norm = normalizeSkillId(skillId);
  return goddessSkillDef?.cooldown_turns ?? GODDESS_BASE_SKILL_COSTS[norm]?.cooldownTurns ?? 0;
}

export function getSkillCooldownRemaining(
  state: GameState | null | undefined,
  playerId: PlayerId,
  skillId: string
): number {
  if (!state) return 0;
  const norm = normalizeSkillId(skillId);
  const raw = state.players?.[playerId]?.skillCooldowns?.[norm] ?? 0;
  return raw > 0 ? raw : 0;
}

export function isActiveEffectPresent(state: GameState, kind: ActiveEffect['kind']): boolean {
  return state.globalEffects.some((e) => e.kind === kind && e.remainingTurns > 0);
}

// ---------------------------------------------------------------------------
// Hype & Hyperscale Form Helpers
// ---------------------------------------------------------------------------

/**
 * Exact TC-ASHA-01 Goddess skill cost calculator:
 * `max(1, base_cost - (is_hyperscale ? 1 : 0) - (hypepass_active ? 2 : 0))`
 * Never applies to Signature, Executive, or Hyperscale transformation costs.
 */
export function getEffectiveGoddessSkillCost(
  state: GameState,
  playerId: PlayerId,
  skillId: string,
  goddessSkillDef?: GoddessSkillDef
): number {
  const norm = normalizeSkillId(skillId);
  const baseCost =
    goddessSkillDef?.hype_cost ?? GODDESS_BASE_SKILL_COSTS[norm]?.cost ?? 0;
  const goddess = findPlayerGoddess(state, playerId);
  const hsDiscount = goddess?.isHyperscale ? 1 : 0;
  const hpDiscount = state.players[playerId].hypepassActiveTurns > 0 ? 2 : 0;
  return Math.max(1, baseCost - hsDiscount - hpDiscount);
}

export function checkHyperscaleRevert(
  draft: GameState,
  batch: BattleEvent[],
  playerId: PlayerId
): boolean {
  const player = draft.players[playerId];
  if (player.hype > 0) return false;
  const goddess = findPlayerGoddess(draft, playerId);
  if (!goddess || !goddess.isHyperscale) return false;

  // Activation-turn grace: spending 10H on activation turn never reverts
  if (goddess.hyperscaleActivatedTurn === draft.turnNumber) {
    return false;
  }

  goddess.isHyperscale = false;
  goddess.hyperscaleActivatedTurn = null;
  emitEvent(draft, batch, {
    type: 'HYPERSCALE_REVERT',
    player: playerId,
    actorId: goddess.instanceId,
    message: `${goddess.name} reverted to Human Form (0 Hype)!`,
  });
  return true;
}

export function isPlayerHypeFrozen(state: GameState, playerId: PlayerId): boolean {
  for (const eff of state.globalEffects) {
    if (eff.remainingTurns <= 0) continue;
    const isFreeze = eff.kind === 'HYPE_FREEZE' || eff.metadata?.hypeFreeze === true;
    if (!isFreeze) continue;
    if (eff.targetScope === 'global') return true;
    if (eff.targetScope === 'player' && eff.targetPlayer === playerId) return true;
  }
  const goddess = findPlayerGoddess(state, playerId);
  if (goddess && goddess.alive) {
    for (const eff of goddess.effects) {
      if (eff.remainingTurns <= 0) continue;
      if (eff.kind === 'HYPE_FREEZE' || eff.metadata?.hypeFreeze === true) return true;
    }
  }
  return false;
}

export function addHype(
  draft: GameState,
  batch: BattleEvent[],
  playerId: PlayerId,
  amount: number,
  reason: string,
  options?: { maxHype?: number; respectFreeze?: boolean }
): number {
  if (amount <= 0) return 0;
  const respectFreeze = options?.respectFreeze ?? true;
  if (respectFreeze && isPlayerHypeFrozen(draft, playerId)) {
    return 0;
  }
  const player = draft.players[playerId];
  const before = player.hype;
  const cap = options?.maxHype ?? MAX_HYPE;
  const after = before >= cap ? before : Math.min(cap, before + amount);
  const gained = after - before;
  player.hype = after;
  if (gained > 0) {
    emitEvent(draft, batch, {
      type: 'HYPE_CHANGE',
      player: playerId,
      value: gained,
      secondaryValue: after,
      message: `${playerId.toUpperCase()} +${gained} Hype (${reason}) -> ${after}/${MAX_HYPE}`,
    });
  }
  return gained;
}

export function spendHype(
  draft: GameState,
  batch: BattleEvent[],
  playerId: PlayerId,
  amount: number,
  reason: string,
  skipRevertCheck = false
): boolean {
  const player = draft.players[playerId];
  if (amount < 0 || player.hype < amount) return false;
  if (amount === 0) return true;
  player.hype -= amount;
  emitEvent(draft, batch, {
    type: 'HYPE_CHANGE',
    player: playerId,
    value: -amount,
    secondaryValue: player.hype,
    message: `${playerId.toUpperCase()} -${amount} Hype (${reason}) -> ${player.hype}/${MAX_HYPE}`,
  });
  if (!skipRevertCheck) {
    checkHyperscaleRevert(draft, batch, playerId);
  }
  return true;
}

export function addEarningsCallPing(
  draft: GameState,
  batch: BattleEvent[],
  playerId: PlayerId,
  goddess: UnitInstance
): void {
  if (!draft.rules.fogOfWarActive) return;
  draft.globalEffects.push({
    id: `eff_ping_${draft.actionSeq}_${goddess.instanceId}`,
    kind: 'CUSTOM',
    sourcePlayer: playerId,
    sourceUnitId: goddess.instanceId,
    targetScope: 'unit',
    targetUnitId: goddess.instanceId,
    remainingTurns: 1,
    expiresAt: 'end_of_enemy_turn',
    metadata: { earningsCallPingUnitId: goddess.instanceId },
  });
  emitEvent(draft, batch, {
    type: 'FOW_REVEAL',
    player: playerId,
    actorId: goddess.instanceId,
    pos: { x: goddess.x, y: goddess.y },
    message: `Earnings Call Ping revealed ${goddess.name}!`,
  });
}

// ---------------------------------------------------------------------------
// Algorithm Flank Death Counter Helper
// ---------------------------------------------------------------------------

function incrementAlgorithmFlankStacks(draft: GameState, flank: FlankIndex): void {
  const key = `algorithmFlankStacks_${flank}`;
  let record = draft.globalEffects.find(
    (e) => e.kind === 'CUSTOM' && e.metadata?.isAlgorithmCounter === true
  );
  if (!record) {
    record = {
      id: 'eff_algorithm_flank_counters',
      kind: 'CUSTOM',
      sourcePlayer: 'p1',
      targetScope: 'global',
      remainingTurns: 9999,
      expiresAt: 'permanent',
      metadata: {
        isAlgorithmCounter: true,
        algorithmFlankStacks_0: 0,
        algorithmFlankStacks_1: 0,
        algorithmFlankStacks_2: 0,
      },
    };
    draft.globalEffects.push(record);
  }
  const meta = record.metadata ?? {};
  meta[key] = ((meta[key] as number) ?? 0) + 1;
  record.metadata = meta;
}

// ---------------------------------------------------------------------------
// Simultaneous Death Resolution (Spec §5.1)
// ---------------------------------------------------------------------------

export function checkWinConditions(
  draft: GameState,
  batch: BattleEvent[],
  isActiveCombatOrSkill = true
): boolean {
  if (draft.phase === 'FINISHED') return true;

  const p1Goddess = findPlayerGoddess(draft, 'p1');
  const p2Goddess = findPlayerGoddess(draft, 'p2');
  const p1GoddessDead = p1Goddess !== null && !p1Goddess.alive;
  const p2GoddessDead = p2Goddess !== null && !p2Goddess.alive;

  if (p1GoddessDead && p2GoddessDead) {
    if (isActiveCombatOrSkill) {
      draft.winner = {
        winner: draft.activePlayer,
        reason: 'HOSTILE_TAKEOVER_GODDESS',
        detail: 'Simultaneous Goddess KO — active turn player wins.',
      };
    } else {
      draft.winner = evaluateMarketCloseTiebreaker(draft);
    }
    draft.phase = 'FINISHED';
    emitEvent(draft, batch, {
      type: 'MATCH_END',
      player: draft.winner.winner,
      message: draft.winner.detail,
    });
    return true;
  }

  if (p1GoddessDead) {
    draft.winner = {
      winner: 'p2',
      reason: 'HOSTILE_TAKEOVER_GODDESS',
      detail: 'P1 Goddess defeated — Hostile Takeover!',
    };
    draft.phase = 'FINISHED';
    emitEvent(draft, batch, {
      type: 'MATCH_END',
      player: 'p2',
      message: draft.winner.detail,
    });
    return true;
  }

  if (p2GoddessDead) {
    draft.winner = {
      winner: 'p1',
      reason: 'HOSTILE_TAKEOVER_GODDESS',
      detail: 'P2 Goddess defeated — Hostile Takeover!',
    };
    draft.phase = 'FINISHED';
    emitEvent(draft, batch, {
      type: 'MATCH_END',
      player: 'p1',
      message: draft.winner.detail,
    });
    return true;
  }

  // Wipe check (shadowbanned units are still alive, not eliminated)
  const p1Alive = Object.values(draft.units).some((u) => u.owner === 'p1' && u.alive);
  const p2Alive = Object.values(draft.units).some((u) => u.owner === 'p2' && u.alive);
  if (!p1Alive && !p2Alive) {
    draft.winner = isActiveCombatOrSkill
      ? {
          winner: draft.activePlayer,
          reason: 'HOSTILE_TAKEOVER_WIPE',
          detail: 'Mutual army wipe — active turn player wins.',
        }
      : evaluateMarketCloseTiebreaker(draft);
    draft.phase = 'FINISHED';
    emitEvent(draft, batch, {
      type: 'MATCH_END',
      player: draft.winner.winner,
      message: draft.winner.detail,
    });
    return true;
  }
  if (!p1Alive) {
    draft.winner = {
      winner: 'p2',
      reason: 'HOSTILE_TAKEOVER_WIPE',
      detail: 'All P1 units eliminated!',
    };
    draft.phase = 'FINISHED';
    emitEvent(draft, batch, {
      type: 'MATCH_END',
      player: 'p2',
      message: draft.winner.detail,
    });
    return true;
  }
  if (!p2Alive) {
    draft.winner = {
      winner: 'p1',
      reason: 'HOSTILE_TAKEOVER_WIPE',
      detail: 'All P2 units eliminated!',
    };
    draft.phase = 'FINISHED';
    emitEvent(draft, batch, {
      type: 'MATCH_END',
      player: 'p1',
      message: draft.winner.detail,
    });
    return true;
  }

  return false;
}

export function evaluateMarketCloseTiebreaker(draft: GameState): NonNullable<GameState['winner']> {
  // Tiebreaker #1: Highest remaining live army Funding ($) valuation (integer cents)
  const fundingCents = (pid: PlayerId): number => {
    let total = 0;
    for (const u of Object.values(draft.units)) {
      if (!u.alive || u.owner !== pid) continue;
      if (u.roleCategory === 'goddess' || u.roleCategory === 'token') continue;
      total += Math.round(u.cost * 100);
    }
    return total;
  };
  const p1Fund = fundingCents('p1');
  const p2Fund = fundingCents('p2');
  if (p1Fund !== p2Fund) {
    const winner: PlayerId = p1Fund > p2Fund ? 'p1' : 'p2';
    return {
      winner,
      reason: 'CLOSING_BELL_FUNDING',
      detail: `Market Close Funding tiebreaker: P1 $${(p1Fund / 100).toFixed(2)} vs P2 $${(p2Fund / 100).toFixed(2)}`,
    };
  }

  // Tiebreaker #2: Exact rational Goddess remaining HP % (hp1 * max2 vs hp2 * max1)
  const g1 = findPlayerGoddess(draft, 'p1');
  const g2 = findPlayerGoddess(draft, 'p2');
  const h1 = g1 && g1.alive ? g1.hp : 0;
  const m1 = g1 && g1.maxHp > 0 ? g1.maxHp : 1;
  const h2 = g2 && g2.alive ? g2.hp : 0;
  const m2 = g2 && g2.maxHp > 0 ? g2.maxHp : 1;
  const lhs = h1 * m2;
  const rhs = h2 * m1;
  if (lhs !== rhs) {
    const winner: PlayerId = lhs > rhs ? 'p1' : 'p2';
    return {
      winner,
      reason: 'CLOSING_BELL_GODDESS_HP_PCT',
      detail: `Market Close Goddess HP% tiebreaker: P1 ${h1}/${m1} vs P2 ${h2}/${m2}`,
    };
  }

  // Tiebreaker #3: Highest cumulative combat + skill damage dealt
  const d1 = draft.players.p1.totalDamageDealt;
  const d2 = draft.players.p2.totalDamageDealt;
  if (d1 !== d2) {
    const winner: PlayerId = d1 > d2 ? 'p1' : 'p2';
    return {
      winner,
      reason: 'CLOSING_BELL_DAMAGE',
      detail: `Market Close Total Damage tiebreaker: P1 ${d1} vs P2 ${d2}`,
    };
  }

  // Tiebreaker #4: P2 wins (FTA compensation)
  return {
    winner: 'p2',
    reason: 'CLOSING_BELL_P2_DEFAULT',
    detail: 'Market Close full tie — Player 2 wins.',
  };
}

/**
 * Resolves all units whose HP fell to `<= 0` in one atomic event.
 * 1. Collects and sorts deterministically by `(row ASC, col ASC, instanceId ASC)`.
 * 2. Removes all eliminated units from the board first.
 * 3. Fires win checks, The Algorithm, Ad Revenue, Supply Chain, and Shadow Profile Op.
 */
export function processSimultaneousDeaths(
  draft: GameState,
  batch: BattleEvent[],
  options?: {
    killerId?: string;
    isSunset?: boolean;
    isActiveCombatOrSkill?: boolean;
    explicitDeadIds?: string[];
  }
): UnitInstance[] {
  const deadSet = new Set<string>(options?.explicitDeadIds ?? []);
  for (const u of Object.values(draft.units)) {
    if (u.alive && u.hp <= 0) {
      deadSet.add(u.instanceId);
    }
  }
  if (deadSet.size === 0) return [];

  const eliminated = Array.from(deadSet)
    .map((id) => draft.units[id])
    .filter((u): u is UnitInstance => Boolean(u) && u.alive);

  if (eliminated.length === 0) return [];

  // Strict deterministic sort: (row ASC, col ASC, unit_instance_id ASC)
  eliminated.sort(
    (a, b) => a.y - b.y || a.x - b.x || a.instanceId.localeCompare(b.instanceId)
  );

  // Step 1: Remove all eliminated units from board first
  for (const u of eliminated) {
    u.alive = false;
    u.hp = 0;
    u.shadowbanned = false;
    emitEvent(draft, batch, {
      type: 'UNIT_DEFEAT',
      player: u.owner,
      actorId: options?.killerId,
      targetId: u.instanceId,
      flank: getUnitPrimaryFlank(u, draft.flankColumns),
      pos: { x: u.x, y: u.y },
      message: `${u.name} defeated!`,
    });
  }

  const killer = options?.killerId ? draft.units[options.killerId] : undefined;
  if (killer && !options?.isSunset) {
    draft.players[killer.owner].kills += eliminated.filter(
      (dead) => dead.owner !== killer.owner
    ).length;
  }

  // Step 2: Check Hostile Takeover Win Condition
  checkWinConditions(draft, batch, options?.isActiveCombatOrSkill ?? true);

  // Step 3: Process death triggers in deterministic sorted order
  for (const dead of eliminated) {
    const deathFlank = getUnitPrimaryFlank(dead, draft.flankColumns);

    // Track flank rage stacks globally for Metty's Open-Weights Llama
    incrementAlgorithmFlankStacks(draft, deathFlank);

    // Metty — The Algorithm (triggers on ANY unit death, incl. Death Fodder, Mini-Daemon, Sunset)
    const flankNames = ['WEST', 'CENTER', 'EAST'] as const;
    for (const pid of ['p1', 'p2'] as PlayerId[]) {
      if (draft.players[pid].faction !== 'Metty') continue;
      const gained = addHype(draft, batch, pid, 1, 'The Algorithm');
      draft.players[pid].nextTurnBonusCp[deathFlank] += 1;

      let buffedCount = 0;
      for (const u of Object.values(draft.units)) {
        if (
          isUnitActiveOnBoard(u) &&
          u.owner === pid &&
          (u.roleCategory === 'base' || u.roleCategory === 'token') &&
          getUnitPrimaryFlank(u, draft.flankColumns) === deathFlank
        ) {
          u.algorithmAtkStacks += 1;
          u.algorithmDefStacks += 1;
          buffedCount += 1;
        }
      }

      const goddess = findPlayerGoddess(draft, pid);
      emitEvent(draft, batch, {
        type: 'PASSIVE_TRIGGER',
        player: pid,
        actorId: goddess?.instanceId,
        targetId: dead.instanceId,
        flank: deathFlank,
        pos: { x: dead.x, y: dead.y },
        skillId: 'MET-PASSIVE-ALGORITHM',
        value: gained,
        secondaryValue: buffedCount,
        message: `The Algorithm (${flankNames[deathFlank]})! ${gained > 0 ? `+${gained}H` : 'Hype 12/12'}, ${buffedCount} squad${buffedCount === 1 ? '' : 's'} +1 ATK/-1 DEF, +1 CP next turn!`,
        payload: {
          buffedSquads: buffedCount,
          nextTurnBonusCp: draft.players[pid].nextTurnBonusCp[deathFlank],
          flankName: flankNames[deathFlank],
        },
      });
    }

    if (!options?.isSunset) {
      // Alpha — Ad Revenue (+4 Hype per enemy unit defeated in Monetized Flank)
      if (hasAlphaInMatch(draft) && deathFlank === draft.monetizedFlank) {
        const opp = getOpponent(dead.owner);
        if (draft.players[opp].faction === 'Alpha') {
          const gained = addHype(draft, batch, opp, 4, 'Ad Revenue');
          emitEvent(draft, batch, {
            type: 'PASSIVE_TRIGGER',
            player: opp,
            actorId: findPlayerGoddess(draft, opp)?.instanceId,
            targetId: dead.instanceId,
            flank: deathFlank,
            pos: { x: dead.x, y: dead.y },
            skillId: 'ALP-PASSIVE-AD-REVENUE',
            value: gained,
            message: `Ad Revenue! Enemy KO in Monetized Flank granted Alpha +${gained} Hype.`,
          });
        }
      }

      // Timmy — Supply Chain (+1 Hype per friendly Elite kill in Timmy's flank)
      if (killer && dead.owner !== killer.owner && (killer.isElite || killer.tier === 'Elite')) {
        const killerFlank = getUnitPrimaryFlank(killer, draft.flankColumns);
        const timmyAliveInFlank = Object.values(draft.units).some(
          (u) =>
            isUnitActiveOnBoard(u) &&
            u.owner === killer.owner &&
            u.defId === 'APP-EXC-1' &&
            getUnitPrimaryFlank(u, draft.flankColumns) === killerFlank
        );
        if (timmyAliveInFlank && draft.players[killer.owner].faction === 'Appla') {
          addHype(draft, batch, killer.owner, 1, 'Supply Chain');
        }
      }

      // Metty Elite SF: Shadow Profile Op (+1 bonus Hype on kill, stacks w/ Algorithm)
      if (killer && dead.owner !== killer.owner && killer.defId === 'MET-SPC-3') {
        addHype(draft, batch, killer.owner, 1, 'Shadow Profile Op');
      }
    }
  }

  return eliminated;
}

// ---------------------------------------------------------------------------
// Next-Turn Flank CP Calculator
// ---------------------------------------------------------------------------

export function computeFlankCpForTurn(
  state: GameState,
  playerId: PlayerId,
  flank: FlankIndex,
  options?: { isNextTurnProjection?: boolean; roundForProjection?: number }
): number {
  const player = state.players[playerId];
  const goddess = findPlayerGoddess(state, playerId);
  const baseLead = goddess?.leadership ?? 3;

  // Sundy — Monopoly (+1 bonus CP in Sundy's flank each turn)
  const hasSundy = Object.values(state.units).some(
    (u) =>
      isUnitActiveOnBoard(u) &&
      u.owner === playerId &&
      u.defId === 'ALP-EXC-1' &&
      getUnitPrimaryFlank(u, state.flankColumns) === flank
  );

  const hasFriendlyUnit = Object.values(state.units).some(
    (u) =>
      isUnitActiveOnBoard(u) &&
      u.owner === playerId &&
      getUnitPrimaryFlank(u, state.flankColumns) === flank
  );

  const hasMiniDaemon = Object.values(state.units).some(
    (u) =>
      isUnitActiveOnBoard(u) &&
      u.owner === playerId &&
      u.defId === 'MET-TOK-1' &&
      getUnitPrimaryFlank(u, state.flankColumns) === flank
  );

  const targetRound = options?.roundForProjection ?? state.round;
  const p1Turn1Penalty = targetRound === 1 && playerId === 'p1' ? 1 : 0;

  const bonus = player.nextTurnBonusCp[flank];
  const siphoned = player.nextTurnSiphonedCp[flank];
  const raw = baseLead + (hasSundy ? 1 : 0) + bonus - siphoned - p1Turn1Penalty;

  if (hasFriendlyUnit || hasMiniDaemon) {
    return Math.max(1, raw);
  }
  return Math.max(0, raw);
}

// ---------------------------------------------------------------------------
// Healing Helper (Respects Closing Bell!)
// ---------------------------------------------------------------------------

export function applyHeal(
  draft: GameState,
  batch: BattleEvent[],
  unit: UnitInstance,
  amount: number,
  sourceLabel: string
): number {
  if (draft.closingBellActive || amount <= 0 || !isUnitActiveOnBoard(unit)) {
    return 0;
  }
  const before = unit.hp;
  unit.hp = Math.min(unit.maxHp, before + Math.round(amount));
  const healed = unit.hp - before;
  if (healed > 0) {
    emitEvent(draft, batch, {
      type: 'HEAL',
      player: unit.owner,
      targetId: unit.instanceId,
      value: healed,
      secondaryValue: unit.hp,
      message: `${unit.name} healed +${healed} HP (${sourceLabel})`,
    });
  }
  return healed;
}

// ---------------------------------------------------------------------------
// Active Skill Executor (All 15 Goddess + 5 Signature + 10 Executive Actives)
// ---------------------------------------------------------------------------

export interface SkillExecutionContext {
  actorId: string;
  skillId: string;
  targetUnitId?: string;
  targetUnitIds?: string[];
  secondaryUnitId?: string;
  targetFlank?: FlankIndex;
  targetPos?: GridPos;
  data?: CanonicalGameData;
}

export interface SkillExecutionResult {
  ok: boolean;
  error?: ActionErrorCode;
  message?: string;
}

function getAlliedUnitsInFlank(state: GameState, player: PlayerId, flank: FlankIndex): UnitInstance[] {
  return Object.values(state.units).filter(
    (u) =>
      isUnitActiveOnBoard(u) &&
      u.owner === player &&
      getUnitPrimaryFlank(u, state.flankColumns) === flank
  );
}

function getEnemyUnitsInFlank(state: GameState, player: PlayerId, flank: FlankIndex): UnitInstance[] {
  return Object.values(state.units).filter(
    (u) =>
      isUnitActiveOnBoard(u) &&
      u.owner !== player &&
      getUnitPrimaryFlank(u, state.flankColumns) === flank
  );
}

export function executeSkill(
  draft: GameState,
  batch: BattleEvent[],
  ctx: SkillExecutionContext
): SkillExecutionResult {
  const actor = draft.units[ctx.actorId];
  if (!actor || !isUnitActiveOnBoard(actor)) {
    return { ok: false, error: 'INVALID_UNIT', message: 'Skill actor is invalid or defeated.' };
  }
  if (isUnitStunned(actor)) {
    return { ok: false, error: 'STUNNED', message: `${actor.name} is stunned and cannot act.` };
  }
  if (isUnitFrozen(actor)) {
    return { ok: false, error: 'FROZEN', message: `${actor.name} is frozen and cannot act.` };
  }
  const player = draft.players[actor.owner];
  const oppId = getOpponent(actor.owner);
  const skillId = normalizeSkillId(ctx.skillId);
  const actorFlank = getUnitPrimaryFlank(actor, draft.flankColumns);

  // Validate actor owns this skill & compute cost
  const fail = (error: ActionErrorCode, message: string): SkillExecutionResult => ({
    ok: false,
    error,
    message,
  });

  switch (skillId) {
    // -----------------------------------------------------------------------
    // APPLA GODDESS SKILLS
    // -----------------------------------------------------------------------
    case SKILL_IDS.WALLED_GARDEN: {
      if (actor.defId !== 'APP-GOD-1') return fail('INVALID_SKILL', 'Only Appla can cast Walled Garden.');
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'Walled Garden');
      draft.globalEffects.push({
        id: `eff_wg_${draft.actionSeq}`,
        kind: 'WALLED_GARDEN_DEF',
        sourcePlayer: actor.owner,
        sourceUnitId: actor.instanceId,
        sourceSkillId: skillId,
        targetScope: 'flank',
        targetPlayer: actor.owner,
        targetFlank: actorFlank,
        remainingTurns: 1,
        expiresAt: 'start_of_owner_turn',
        defDelta: 3,
      });
      addEarningsCallPing(draft, batch, actor.owner, actor);
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        flank: actorFlank,
        message: 'Appla cast Walled Garden (+3 DEF in flank)!',
      });
      return { ok: true };
    }

    case SKILL_IDS.PRODUCT_LAUNCH: {
      if (actor.defId !== 'APP-GOD-1') return fail('INVALID_SKILL', 'Only Appla can cast Product Launch.');
      if (draft.closingBellActive) {
        return fail('HEALING_DISABLED_CLOSING_BELL', 'Healing is disabled during Closing Bell.');
      }
      const target = ctx.targetUnitId ? draft.units[ctx.targetUnitId] : undefined;
      if (!target || !isUnitActiveOnBoard(target) || target.owner !== actor.owner) {
        return fail('INVALID_TARGET', 'Product Launch requires a valid friendly target.');
      }
      if (target.hp >= target.maxHp) {
        return fail('INVALID_TARGET', 'Target ally is already at full HP.');
      }
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'Product Launch');
      applyHeal(draft, batch, target, target.maxHp - target.hp, 'Product Launch');
      addEarningsCallPing(draft, batch, actor.owner, actor);
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        targetId: target.instanceId,
        skillId,
        message: `Appla cast Product Launch on ${target.name}!`,
      });
      return { ok: true };
    }

    case SKILL_IDS.ONE_MORE_THING: {
      if (actor.defId !== 'APP-GOD-1') return fail('INVALID_SKILL', 'Only Appla can cast One More Thing.');
      const flank = ctx.targetFlank ?? actorFlank;
      const flankEnemies = getEnemyUnitsInFlank(draft, actor.owner, flank).sort(
        (a, b) => a.y - b.y || a.x - b.x || a.instanceId.localeCompare(b.instanceId)
      );
      let targets: UnitInstance[];
      if (ctx.targetUnitIds && ctx.targetUnitIds.length > 0) {
        const uniqueIds = Array.from(new Set(ctx.targetUnitIds)).slice(0, 3);
        const resolved = uniqueIds
          .map((id) => draft.units[id])
          .filter(
            (u): u is UnitInstance =>
              Boolean(u) &&
              isUnitActiveOnBoard(u) &&
              u.owner !== actor.owner &&
              getUnitPrimaryFlank(u, draft.flankColumns) === flank
          );
        if (resolved.length === 0) {
          return fail('INVALID_TARGET', 'No valid enemy targets in selected flank.');
        }
        if (draft.rules.fogOfWarActive) {
          const concealed = resolved.find((u) => !isUnitVisibleToPlayer(draft, actor.owner, u));
          if (concealed) {
            return fail('TARGET_CONCEALED', 'Target is concealed in Forecast of War.');
          }
        }
        targets = resolved;
      } else {
        const eligible = draft.rules.fogOfWarActive
          ? flankEnemies.filter((u) => isUnitVisibleToPlayer(draft, actor.owner, u))
          : flankEnemies;
        if (draft.rules.fogOfWarActive && eligible.length === 0 && flankEnemies.length > 0) {
          return fail('TARGET_CONCEALED', 'No visible enemy targets in selected flank.');
        }
        targets = eligible.slice(0, 3);
      }
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'One More Thing');
      addEarningsCallPing(draft, batch, actor.owner, actor);
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        flank,
        message: `Appla cast One More Thing on ${FLANK_LOG_NAMES[flank]} flank!`,
      });
      for (const t of targets) {
        const dmg = 20;
        t.hp -= dmg;
        player.totalDamageDealt += dmg;
        emitEvent(draft, batch, {
          type: 'DAMAGE',
          player: actor.owner,
          actorId: actor.instanceId,
          targetId: t.instanceId,
          value: dmg,
          isTrueDamage: true,
          skillId,
          message: `One More Thing dealt ${dmg} true dmg to ${t.name}!`,
        });
      }
      processSimultaneousDeaths(draft, batch, {
        killerId: actor.instanceId,
        isActiveCombatOrSkill: true,
      });
      return { ok: true };
    }

    // -----------------------------------------------------------------------
    // MICRO GODDESS SKILLS
    // -----------------------------------------------------------------------
    case SKILL_IDS.PATCH_TUESDAY: {
      if (actor.defId !== 'MIC-GOD-1') return fail('INVALID_SKILL', 'Only Micro can cast Patch Tuesday.');
      if (draft.closingBellActive) {
        return fail('HEALING_DISABLED_CLOSING_BELL', 'Healing is disabled during Closing Bell.');
      }
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'Patch Tuesday');
      for (const ally of getAlliedUnitsInFlank(draft, actor.owner, actorFlank)) {
        applyHeal(draft, batch, ally, Math.round(ally.maxHp * 0.35), 'Patch Tuesday');
      }
      addEarningsCallPing(draft, batch, actor.owner, actor);
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        flank: actorFlank,
        message: 'Micro cast Patch Tuesday (35% heal in flank)!',
      });
      return { ok: true };
    }

    case SKILL_IDS.ACQUISITION_BINGE: {
      if (actor.defId !== 'MIC-GOD-1') return fail('INVALID_SKILL', 'Only Micro can cast Acquisition Binge.');
      const target = ctx.targetUnitId ? draft.units[ctx.targetUnitId] : undefined;
      if (!target || !isUnitActiveOnBoard(target) || target.owner === actor.owner) {
        return fail('INVALID_TARGET', 'Acquisition Binge requires a valid enemy target.');
      }
      if (draft.rules.fogOfWarActive && !isUnitVisibleToPlayer(draft, actor.owner, target)) {
        return fail('TARGET_CONCEALED', 'Target is concealed in Forecast of War.');
      }
      if (
        target.isUnstealable ||
        target.roleCategory === 'goddess' ||
        target.roleCategory === 'executive' ||
        target.roleCategory === 'signature'
      ) {
        return fail('UNSTEALABLE', `${target.name} is Unstealable.`);
      }
      if (isLockdownImmune(target)) {
        return fail('LOCKDOWN_IMMUNE', `${target.name} is immune via Lockdown Mode.`);
      }
      if (target.hp * 2 > target.maxHp) {
        return fail('INVALID_TARGET', 'Acquisition Binge target must be at <= 50% Max HP.');
      }
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'Acquisition Binge');
      target.owner = actor.owner;
      target.originalOwner = actor.owner;
      target.hijackedBy = null;
      target.hasActivatedThisTurn = false;
      target.hasMovedThisTurn = false;
      target.hasAttackedThisTurn = false;
      target.tilesMovedThisTurn = 0;
      target.canMoveThisTurn = true;
      target.hiddenByTwoDrive = false;
      target.revealedByPaidHype = false;
      addEarningsCallPing(draft, batch, actor.owner, actor);
      emitEvent(draft, batch, {
        type: 'UNIT_STOLEN',
        player: actor.owner,
        actorId: actor.instanceId,
        targetId: target.instanceId,
        skillId,
        message: `Micro permanently acquired ${target.name}!`,
      });
      return { ok: true };
    }

    case SKILL_IDS.HOSTILE_TAKEOVER: {
      if (actor.defId !== 'MIC-GOD-1') return fail('INVALID_SKILL', 'Only Micro can cast Hostile Takeover.');
      const flank = ctx.targetFlank ?? actorFlank;
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'Hostile Takeover');
      const candidates = getEnemyUnitsInFlank(draft, actor.owner, flank);
      let count = 0;
      for (const u of candidates) {
        if (u.roleCategory === 'goddess' || u.roleCategory === 'signature') continue;
        if (isLockdownImmune(u)) continue;
        u.hijackedBy = actor.owner;
        u.owner = actor.owner;
        u.hasActivatedThisTurn = false;
        u.hasMovedThisTurn = false;
        u.hasAttackedThisTurn = false;
        u.tilesMovedThisTurn = 0;
        u.canMoveThisTurn = true;
        u.hiddenByTwoDrive = false;
        u.revealedByPaidHype = false;
        count += 1;
        emitEvent(draft, batch, {
          type: 'UNIT_HIJACKED',
          player: actor.owner,
          actorId: actor.instanceId,
          targetId: u.instanceId,
          flank,
          skillId,
          message: `${u.name} hijacked by Hostile Takeover!`,
        });
      }
      addEarningsCallPing(draft, batch, actor.owner, actor);
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        flank,
        value: count,
        message: `Micro cast Hostile Takeover (${count} units hijacked)!`,
      });
      return { ok: true };
    }

    // -----------------------------------------------------------------------
    // ALPHA GODDESS SKILLS
    // -----------------------------------------------------------------------
    case SKILL_IDS.INDEXED: {
      if (actor.defId !== 'ALP-GOD-1') return fail('INVALID_SKILL', 'Only Alpha can cast Indexed.');
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'Indexed');
      draft.globalEffects.push({
        id: `eff_idx_${draft.actionSeq}`,
        kind: 'INDEXED_HIT',
        sourcePlayer: actor.owner,
        sourceUnitId: actor.instanceId,
        sourceSkillId: skillId,
        targetScope: 'flank',
        targetPlayer: actor.owner,
        targetFlank: actorFlank,
        remainingTurns: 1,
        expiresAt: 'end_of_owner_turn',
        hitPctDelta: 20,
      });
      addEarningsCallPing(draft, batch, actor.owner, actor);
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        flank: actorFlank,
        message: 'Alpha cast Indexed (+20% Hit in flank)!',
      });
      return { ok: true };
    }

    case SKILL_IDS.MOONSHOT: {
      if (actor.defId !== 'ALP-GOD-1') return fail('INVALID_SKILL', 'Only Alpha can cast Moonshot.');
      const flank = ctx.targetFlank ?? actorFlank;
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'Moonshot');
      player.flankCp[flank] += 2;
      addEarningsCallPing(draft, batch, actor.owner, actor);
      emitEvent(draft, batch, {
        type: 'CP_CHANGE',
        player: actor.owner,
        flank,
        value: 2,
        secondaryValue: player.flankCp[flank],
        skillId,
        message: `Alpha cast Moonshot (+2 CP in ${FLANK_LOG_NAMES[flank]} flank)!`,
      });
      return { ok: true };
    }

    case SKILL_IDS.PAGE_TWO_BANISHMENT: {
      if (actor.defId !== 'ALP-GOD-1') return fail('INVALID_SKILL', 'Only Alpha can cast Page Two Banishment.');
      const target = ctx.targetUnitId ? draft.units[ctx.targetUnitId] : undefined;
      if (!target || !isUnitActiveOnBoard(target) || target.owner === actor.owner) {
        return fail('INVALID_TARGET', 'Page Two Banishment requires a valid enemy squad.');
      }
      if (draft.rules.fogOfWarActive && !isUnitVisibleToPlayer(draft, actor.owner, target)) {
        return fail('TARGET_CONCEALED', 'Target is concealed in Forecast of War.');
      }
      if (
        target.isUnstealable ||
        target.roleCategory === 'goddess' ||
        target.roleCategory === 'executive' ||
        target.roleCategory === 'signature'
      ) {
        return fail('UNSTEALABLE', `${target.name} cannot be banished.`);
      }
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'Page Two Banishment');
      addEarningsCallPing(draft, batch, actor.owner, actor);
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        targetId: target.instanceId,
        skillId,
        message: `Alpha banished ${target.name} to Page Two!`,
      });
      target.hp = 0;
      processSimultaneousDeaths(draft, batch, {
        killerId: actor.instanceId,
        isActiveCombatOrSkill: true,
        explicitDeadIds: [target.instanceId],
      });
      return { ok: true };
    }

    // -----------------------------------------------------------------------
    // METTY GODDESS SKILLS
    // -----------------------------------------------------------------------
    case SKILL_IDS.BOOST_POST: {
      if (actor.defId !== 'MET-GOD-1') return fail('INVALID_SKILL', 'Only Metty can cast Boost Post.');
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'Boost Post');
      draft.globalEffects.push({
        id: `eff_bp_${draft.actionSeq}`,
        kind: 'BOOST_POST_ATK',
        sourcePlayer: actor.owner,
        sourceUnitId: actor.instanceId,
        sourceSkillId: skillId,
        targetScope: 'flank',
        targetPlayer: actor.owner,
        targetFlank: actorFlank,
        remainingTurns: 1,
        expiresAt: 'end_of_owner_turn',
        atkPctDelta: 30,
      });
      addEarningsCallPing(draft, batch, actor.owner, actor);
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        flank: actorFlank,
        message: 'Metty cast Boost Post (+30% ATK in flank)!',
      });
      return { ok: true };
    }

    case SKILL_IDS.DOOMSCROLL: {
      if (actor.defId !== 'MET-GOD-1') return fail('INVALID_SKILL', 'Only Metty can cast Doomscroll.');
      const cdRemaining = getSkillCooldownRemaining(draft, actor.owner, skillId);
      if (cdRemaining > 0) {
        return fail(
          'SKILL_ON_COOLDOWN',
          `Doomscroll is on cooldown (${cdRemaining} turn${cdRemaining === 1 ? '' : 's'} remaining).`
        );
      }
      const flank = ctx.targetFlank ?? actorFlank;
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'Doomscroll');
      const cdTurns = getSkillCooldownTurns(skillId);
      if (cdTurns > 0) {
        if (!player.skillCooldowns) player.skillCooldowns = {};
        if (!player.skillLastCastTurn) player.skillLastCastTurn = {};
        player.skillCooldowns[skillId] = cdTurns;
        player.skillLastCastTurn[skillId] = draft.turnNumber;
      }
      let frozenCount = 0;
      let immuneCount = 0;
      for (const enemy of getEnemyUnitsInFlank(draft, actor.owner, flank)) {
        if (!canDoomscrollTarget(enemy)) {
          immuneCount += 1;
          continue;
        }
        enemy.effects.push({
          id: `eff_ds_${draft.actionSeq}_${enemy.instanceId}`,
          kind: 'FROZEN',
          sourcePlayer: actor.owner,
          sourceUnitId: actor.instanceId,
          sourceSkillId: skillId,
          targetScope: 'unit',
          targetUnitId: enemy.instanceId,
          remainingTurns: 1,
          expiresAt: 'end_of_enemy_turn',
        });
        frozenCount += 1;
      }
      addEarningsCallPing(draft, batch, actor.owner, actor);
      const squadLabel = frozenCount === 1 ? 'squad' : 'squads';
      const immuneSuffix = immuneCount > 0 ? `, ${immuneCount} immune` : '';
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        flank,
        value: frozenCount,
        message: `Metty cast Doomscroll on ${FLANK_LOG_NAMES[flank]} flank (${frozenCount} ${squadLabel} frozen${immuneSuffix})!`,
      });
      return { ok: true };
    }

    case SKILL_IDS.METAVERSE_MELTDOWN: {
      if (actor.defId !== 'MET-GOD-1') return fail('INVALID_SKILL', 'Only Metty can cast Metaverse Meltdown.');
      const flank = ctx.targetFlank ?? actorFlank;
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'Metaverse Meltdown');
      addEarningsCallPing(draft, batch, actor.owner, actor);
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        flank,
        message: `Metty cast Metaverse Meltdown on ${FLANK_LOG_NAMES[flank]} flank!`,
      });
      for (const enemy of getEnemyUnitsInFlank(draft, actor.owner, flank)) {
        const dmg = Math.max(1, Math.round(enemy.maxHp * 0.3));
        enemy.hp -= dmg;
        player.totalDamageDealt += dmg;
        emitEvent(draft, batch, {
          type: 'DAMAGE',
          player: actor.owner,
          actorId: actor.instanceId,
          targetId: enemy.instanceId,
          value: dmg,
          isTrueDamage: true,
          skillId,
          message: `Metaverse Meltdown dealt ${dmg} true dmg to ${enemy.name}!`,
        });
      }
      processSimultaneousDeaths(draft, batch, {
        killerId: actor.instanceId,
        isActiveCombatOrSkill: true,
      });
      return { ok: true };
    }

    // -----------------------------------------------------------------------
    // NIVI GODDESS SKILLS
    // -----------------------------------------------------------------------
    case SKILL_IDS.CUDA_LOCK: {
      if (actor.defId !== 'NIV-GOD-1') return fail('INVALID_SKILL', 'Only Nivi can cast CUDA Lock.');
      const target = ctx.targetUnitId ? draft.units[ctx.targetUnitId] : undefined;
      if (!target || !isUnitActiveOnBoard(target) || target.owner === actor.owner) {
        return fail('INVALID_TARGET', 'CUDA Lock requires a valid enemy unit.');
      }
      if (draft.rules.fogOfWarActive && !isUnitVisibleToPlayer(draft, actor.owner, target)) {
        return fail('TARGET_CONCEALED', 'Target is concealed in Forecast of War.');
      }
      const targetCheck = checkCudaLockTarget(target);
      if (!targetCheck.ok) {
        return fail(targetCheck.error ?? 'INVALID_TARGET', targetCheck.reason ?? 'Invalid CUDA Lock target.');
      }
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'CUDA Lock');
      target.effects.push({
        id: `eff_cl_${draft.actionSeq}`,
        kind: 'FROZEN',
        sourcePlayer: actor.owner,
        sourceUnitId: actor.instanceId,
        sourceSkillId: skillId,
        targetScope: 'unit',
        targetUnitId: target.instanceId,
        remainingTurns: 1,
        expiresAt: 'end_of_enemy_turn',
      });
      addEarningsCallPing(draft, batch, actor.owner, actor);
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        targetId: target.instanceId,
        skillId,
        message: `Nivi cast CUDA Lock on ${target.name}!`,
      });
      return { ok: true };
    }

    case SKILL_IDS.GOLD_RUSH: {
      if (actor.defId !== 'NIV-GOD-1') return fail('INVALID_SKILL', 'Only Nivi can cast Gold Rush.');
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'Gold Rush');
      player.flankCp[0] += 3;
      player.flankCp[1] += 3;
      player.flankCp[2] += 3;
      addEarningsCallPing(draft, batch, actor.owner, actor);
      emitEvent(draft, batch, {
        type: 'CP_CHANGE',
        player: actor.owner,
        value: 9,
        skillId,
        message: 'Nivi cast Gold Rush (+3 CP to all 3 flanks)!',
      });
      return { ok: true };
    }

    case SKILL_IDS.BLACKWELL_OVERDRIVE: {
      if (actor.defId !== 'NIV-GOD-1') return fail('INVALID_SKILL', 'Only Nivi can cast Blackwell Overdrive.');
      const cost = getEffectiveGoddessSkillCost(draft, actor.owner, skillId);
      if (player.hype < cost) return fail('INSUFFICIENT_HYPE', `Need ${cost} Hype.`);
      spendHype(draft, batch, actor.owner, cost, 'Blackwell Overdrive');
      draft.globalEffects.push({
        id: `eff_bo_${draft.actionSeq}`,
        kind: 'BLACKWELL_ATK',
        sourcePlayer: actor.owner,
        sourceUnitId: actor.instanceId,
        sourceSkillId: skillId,
        targetScope: 'player',
        targetPlayer: actor.owner,
        remainingTurns: 1,
        expiresAt: 'end_of_owner_turn',
        atkDelta: 4,
      });
      addEarningsCallPing(draft, batch, actor.owner, actor);
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        message: 'Nivi cast Blackwell Overdrive (+4 ATK board-wide)!',
      });
      return { ok: true };
    }

    // -----------------------------------------------------------------------
    // 5 SIGNATURE UNIT ACTIVES
    // -----------------------------------------------------------------------
    case SKILL_IDS.ULTRA_MARGINS: {
      if (actor.defId !== 'APP-SIG-1') return fail('INVALID_SKILL', 'Only Rex Studio can cast Ultra Margins.');
      if (player.hype < 6) return fail('INSUFFICIENT_HYPE', 'Need 6 Hype.');
      spendHype(draft, batch, actor.owner, 6, 'Ultra Margins');
      draft.globalEffects.push({
        id: `eff_um_${draft.actionSeq}`,
        kind: 'ULTRA_MARGINS',
        sourcePlayer: actor.owner,
        sourceUnitId: actor.instanceId,
        sourceSkillId: skillId,
        targetScope: 'player',
        targetPlayer: actor.owner,
        remainingTurns: 1,
        expiresAt: 'end_of_owner_turn',
        atkDelta: 3,
        movDelta: 3,
      });
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        message: 'Rex Studio activated Ultra Margins (+3 ATK / +3 MOV to Elites)!',
      });
      return { ok: true };
    }

    case SKILL_IDS.PROPILOT_365: {
      if (actor.defId !== 'MIC-SIG-1') return fail('INVALID_SKILL', 'Only Fairwater Behemoth can cast ProPilot 365.');
      if (player.hype < 8) return fail('INSUFFICIENT_HYPE', 'Need 8 Hype.');
      spendHype(draft, batch, actor.owner, 8, 'ProPilot 365');
      draft.globalEffects.push({
        id: `eff_pp365_${draft.actionSeq}`,
        kind: 'PROPILOT_365_LOCK',
        sourcePlayer: actor.owner,
        sourceUnitId: actor.instanceId,
        sourceSkillId: skillId,
        targetScope: 'player',
        targetPlayer: oppId,
        remainingTurns: 1,
        expiresAt: 'start_of_owner_turn',
      });
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        message: 'Fairwater Behemoth queued ProPilot 365 for opponent next turn!',
      });
      return { ok: true };
    }

    case SKILL_IDS.INDEX_HANDOFF: {
      if (actor.defId !== 'ALP-SIG-1') return fail('INVALID_SKILL', 'Only Alpha Bot can cast Index Handoff.');
      // Start of turn ONLY (TC-IDX-03)
      if (player.hasActedThisTurn) {
        return fail('START_OF_TURN_ONLY', 'Index Handoff can only be cast at the start of turn.');
      }
      if (player.hype < 8) return fail('INSUFFICIENT_HYPE', 'Need 8 Hype.');
      spendHype(draft, batch, actor.owner, 8, 'Index Handoff', true);

      const convertedCp = player.flankCp[actorFlank];
      player.flankCp[actorFlank] = 0;

      // Project enemy's scheduled next-turn CP in that flank (with >=1 floor)
      const enemyNextCp = computeFlankCpForTurn(draft, oppId, actorFlank, {
        isNextTurnProjection: true,
        roundForProjection: actor.owner === 'p2' ? draft.round + 1 : draft.round,
      });
      const siphonable = Math.max(0, Math.min(2, enemyNextCp - 1));
      draft.players[oppId].nextTurnSiphonedCp[actorFlank] += siphonable;

      addHype(draft, batch, actor.owner, convertedCp + siphonable, 'Index Handoff');
      checkHyperscaleRevert(draft, batch, actor.owner);
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        flank: actorFlank,
        value: convertedCp,
        secondaryValue: siphonable,
        message: `Alpha Bot cast Index Handoff (converted ${convertedCp} CP, siphoned ${siphonable} CP)!`,
      });
      return { ok: true };
    }

    case SKILL_IDS.PERSONAL_ASSISTANTS: {
      if (actor.defId !== 'MET-SIG-1') return fail('INVALID_SKILL', 'Only Daemon can cast Personal Assistants.');
      if (player.hype < 8) return fail('INSUFFICIENT_HYPE', 'Need 8 Hype.');
      spendHype(draft, batch, actor.owner, 8, 'Personal Assistants');

      let spawned = 0;
      const anchorRow = actor.owner === 'p1' ? draft.rows - 2 : 1;
      for (const flank of [0, 1, 2] as FlankIndex[]) {
        // Hard cap: max 1 active Mini-Daemon (`MET-TOK-1`) per flank
        const alreadyHasToken = Object.values(draft.units).some(
          (u) =>
            isUnitActiveOnBoard(u) &&
            u.owner === actor.owner &&
            u.defId === 'MET-TOK-1' &&
            getUnitPrimaryFlank(u, draft.flankColumns) === flank
        );
        if (alreadyHasToken) continue;

        const centerCol = Math.floor(
          (draft.flankColumns[flank][0] + draft.flankColumns[flank][1]) / 2
        );
        const pos = findNearestOpenPassableTile(
          draft,
          { x: centerCol, y: anchorRow },
          '1x1',
          flank
        );
        if (!pos) continue;

        const tokId = `${actor.owner}_tok_${draft.actionSeq}_${flank}`;
        draft.units[tokId] = {
          instanceId: tokId,
          defId: 'MET-TOK-1',
          name: 'Mini-Daemon',
          owner: actor.owner,
          originalOwner: actor.owner,
          faction: 'Metty',
          unitClass: 'Death Fodder Token',
          roleCategory: 'token',
          tier: 'Token',
          footprint: '1x1',
          x: pos.x,
          y: pos.y,
          hp: 8,
          maxHp: 8,
          atk: 5,
          def: 0,
          mov: 5,
          baseModels: 1,
          cost: 0,
          rangeMin: 1,
          rangeMax: 1,
          hitBonusPct: 0,
          traits: ['Token', 'Expendable', 'Triggers The Algorithm'],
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
        spawned += 1;
        emitEvent(draft, batch, {
          type: 'TOKEN_SPAWNED',
          player: actor.owner,
          actorId: actor.instanceId,
          targetId: tokId,
          flank,
          pos,
          message: `Daemon spawned Mini-Daemon in ${FLANK_LOG_NAMES[flank]} flank!`,
        });
      }
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        value: spawned,
        message: `Daemon cast Personal Assistants (${spawned} Mini-Daemons spawned)!`,
      });
      return { ok: true };
    }

    case SKILL_IDS.GRACE: {
      if (actor.defId !== 'NIV-SIG-1') return fail('INVALID_SKILL', 'Only B300-A1 can cast Grace.');
      if (draft.closingBellActive) {
        return fail('HEALING_DISABLED_CLOSING_BELL', 'Healing is disabled during Closing Bell.');
      }
      if (player.hype < 8) return fail('INSUFFICIENT_HYPE', 'Need 8 Hype.');
      spendHype(draft, batch, actor.owner, 8, 'Grace');
      for (const ally of Object.values(draft.units)) {
        if (ally.owner === actor.owner && isUnitActiveOnBoard(ally)) {
          applyHeal(draft, batch, ally, Math.round(ally.maxHp * 0.5), 'Grace');
        }
      }
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        message: 'B300-A1 cast Grace (+50% Max HP to all Nivi units)!',
      });
      return { ok: true };
    }

    // -----------------------------------------------------------------------
    // 10 EXECUTIVE ACTIVES
    // -----------------------------------------------------------------------
    case SKILL_IDS.APPLACARE_PLUS: {
      if (actor.defId !== 'APP-EXC-1') return fail('INVALID_SKILL', 'Only Timmy can cast ApplaCare+.');
      if (draft.closingBellActive) {
        return fail('HEALING_DISABLED_CLOSING_BELL', 'Healing is disabled during Closing Bell.');
      }
      if (player.hype < 4) return fail('INSUFFICIENT_HYPE', 'Need 4 Hype.');
      spendHype(draft, batch, actor.owner, 4, 'ApplaCare+');
      // Immediate tick 1 + regen effect for tick 2 at start of next owner turn
      for (const ally of getAlliedUnitsInFlank(draft, actor.owner, actorFlank)) {
        if (ally.isElite || ally.tier === 'Elite') {
          applyHeal(draft, batch, ally, Math.round(ally.maxHp * 0.2), 'ApplaCare+');
        }
      }
      draft.globalEffects.push({
        id: `eff_ac_${draft.actionSeq}`,
        kind: 'APPLACARE_REGEN',
        sourcePlayer: actor.owner,
        sourceUnitId: actor.instanceId,
        sourceSkillId: skillId,
        targetScope: 'flank',
        targetPlayer: actor.owner,
        targetFlank: actorFlank,
        remainingTurns: 1,
        expiresAt: 'start_of_owner_turn',
      });
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        flank: actorFlank,
        message: 'Timmy activated ApplaCare+ (+20% Max HP/turn for 2 turns)!',
      });
      return { ok: true };
    }

    case SKILL_IDS.PREMIUM_ONLY: {
      if (actor.defId !== 'APP-EXC-2') return fail('INVALID_SKILL', 'Only Craigy can cast Premium Only.');
      if (player.hype < 7) return fail('INSUFFICIENT_HYPE', 'Need 7 Hype.');
      spendHype(draft, batch, actor.owner, 7, 'Premium Only');
      draft.globalEffects.push({
        id: `eff_po_${draft.actionSeq}`,
        kind: 'PREMIUM_ONLY',
        sourcePlayer: actor.owner,
        sourceUnitId: actor.instanceId,
        sourceSkillId: skillId,
        targetScope: 'global',
        remainingTurns: 2,
        expiresAt: 'end_of_owner_turn',
      });
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        message: 'Craigy activated Premium Only (only Elite/leaders can attack for 2 turns)!',
      });
      return { ok: true };
    }

    case SKILL_IDS.TWODRIVE: {
      if (actor.defId !== 'MIC-EXC-1') return fail('INVALID_SKILL', 'Only Satya can cast TwoDrive.');
      if (player.hype < 7) return fail('INSUFFICIENT_HYPE', 'Need 7 Hype.');
      spendHype(draft, batch, actor.owner, 7, 'TwoDrive');
      // Hides Satya's friendly units on opponent's screen behind circling sync arrows
      for (const ally of Object.values(draft.units)) {
        if (ally.owner === actor.owner && ally.alive && !ally.hijackedBy) {
          ally.hiddenByTwoDrive = true;
          ally.revealedByPaidHype = false;
        }
      }
      draft.globalEffects.push({
        id: `eff_td_${draft.actionSeq}`,
        kind: 'TWODRIVE_HIDE',
        sourcePlayer: actor.owner,
        sourceUnitId: actor.instanceId,
        sourceSkillId: skillId,
        targetScope: 'player',
        targetPlayer: actor.owner,
        remainingTurns: 2,
        expiresAt: 'end_of_owner_turn',
      });
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        message: 'Satya activated TwoDrive (army hidden behind sync arrows for 2 turns)!',
      });
      return { ok: true };
    }

    case SKILL_IDS.HYPEPASS_PLUS: {
      if (actor.defId !== 'MIC-EXC-2') return fail('INVALID_SKILL', 'Only Asha can cast HypePass+.');
      if (player.hype < 6) return fail('INSUFFICIENT_HYPE', 'Need 6 Hype.');
      spendHype(draft, batch, actor.owner, 6, 'HypePass+');
      // Lasts cast turn + next owner turn (expires at end of 2nd owner turn — TC-ASHA-01)
      player.hypepassActiveTurns = 2;
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        message: 'Asha activated HypePass+ (-2H Goddess skill discount for 2 turns)!',
      });
      return { ok: true };
    }

    case SKILL_IDS.DONT_BE_EVIL: {
      if (actor.defId !== 'ALP-EXC-1') return fail('INVALID_SKILL', "Only Sundy can cast Don't Be Evil.");
      if (player.hasActedThisTurn) {
        return fail('START_OF_TURN_ONLY', "Don't Be Evil can only be cast at start of turn.");
      }
      if (player.hype < 4) return fail('INSUFFICIENT_HYPE', 'Need 4 Hype.');
      spendHype(draft, batch, actor.owner, 4, "Don't Be Evil");
      draft.globalEffects.push({
        id: `eff_dbe_${draft.actionSeq}`,
        kind: 'DONT_BE_EVIL',
        sourcePlayer: actor.owner,
        sourceUnitId: actor.instanceId,
        sourceSkillId: skillId,
        targetScope: 'global',
        remainingTurns: 2, // Decrements at end of each player turn (current + opponent next)
        expiresAt: 'end_of_enemy_turn',
      });
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        message: "Sundy cast Don't Be Evil (all attacks disabled for 1 full round)!",
      });
      return { ok: true };
    }

    case SKILL_IDS.ANTITRUST_LAWSUIT: {
      if (actor.defId !== 'ALP-EXC-2') return fail('INVALID_SKILL', 'Only Demmy can cast Antitrust Lawsuit.');
      if (player.hasActedThisTurn) {
        return fail('START_OF_TURN_ONLY', 'Antitrust Lawsuit can only be cast at start of turn.');
      }
      if (player.hype < 5) return fail('INSUFFICIENT_HYPE', 'Need 5 Hype.');
      spendHype(draft, batch, actor.owner, 5, 'Antitrust Lawsuit');
      draft.globalEffects.push({
        id: `eff_al_${draft.actionSeq}`,
        kind: 'ANTITRUST_LAWSUIT',
        sourcePlayer: actor.owner,
        sourceUnitId: actor.instanceId,
        sourceSkillId: skillId,
        targetScope: 'global',
        remainingTurns: 2, // Alpha current turn + opponent next turn
        expiresAt: 'end_of_enemy_turn',
      });
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        message: 'Demmy cast Antitrust Lawsuit (moving costs 1 Hype instead of 1 CP for 1 round)!',
      });
      return { ok: true };
    }

    case SKILL_IDS.METAVERSE_PIVOT: {
      if (actor.defId !== 'MET-EXC-1') return fail('INVALID_SKILL', 'Only Boz can cast Metaverse Pivot.');
      if (player.hype < 5) return fail('INSUFFICIENT_HYPE', 'Need 5 Hype.');
      spendHype(draft, batch, actor.owner, 5, 'Metaverse Pivot');
      draft.globalEffects.push({
        id: `eff_mp_${draft.actionSeq}`,
        kind: 'METAVERSE_PIVOT',
        sourcePlayer: actor.owner,
        sourceUnitId: actor.instanceId,
        sourceSkillId: skillId,
        targetScope: 'flank',
        targetPlayer: actor.owner,
        targetFlank: actorFlank,
        remainingTurns: 2,
        expiresAt: 'end_of_owner_turn',
      });
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        flank: actorFlank,
        message: 'Boz activated Metaverse Pivot (ignore terrain & flank toll for 2 turns)!',
      });
      return { ok: true };
    }

    case SKILL_IDS.SHADOWBAN: {
      if (actor.defId !== 'MET-EXC-2') return fail('INVALID_SKILL', 'Only Mossi can cast Shadowban.');
      const target = ctx.targetUnitId ? draft.units[ctx.targetUnitId] : undefined;
      if (!target || !isUnitActiveOnBoard(target) || target.owner === actor.owner) {
        return fail('INVALID_TARGET', 'Shadowban requires an enemy target.');
      }
      if (draft.rules.fogOfWarActive && !isUnitVisibleToPlayer(draft, actor.owner, target)) {
        return fail('TARGET_CONCEALED', 'Target is concealed in Forecast of War.');
      }
      if (!isNonEliteTargetable(target)) {
        return fail(
          'INVALID_TARGET_NON_ELITE_ONLY',
          'Shadowban can only target non-Elite units.'
        );
      }
      if (isLockdownImmune(target)) {
        return fail('LOCKDOWN_IMMUNE', `${target.name} is immune via Lockdown Mode.`);
      }
      if (player.hype < 4) return fail('INSUFFICIENT_HYPE', 'Need 4 Hype.');
      spendHype(draft, batch, actor.owner, 4, 'Shadowban');
      target.shadowbanned = true;
      target.shadowbanReturnPos = { x: target.x, y: target.y };
      target.shadowbanRemainingRounds = 2;
      emitEvent(draft, batch, {
        type: 'UNIT_SHADOWBANNED',
        player: actor.owner,
        actorId: actor.instanceId,
        targetId: target.instanceId,
        pos: { x: target.x, y: target.y },
        skillId,
        message: `Mossi shadowbanned ${target.name} for 2 rounds!`,
      });
      return { ok: true };
    }

    case SKILL_IDS.STOCK_BUYBACK: {
      if (actor.defId !== 'NIV-EXC-1') return fail('INVALID_SKILL', 'Only Coletta can cast Stock Buyback.');
      if (player.hasActedThisTurn) {
        return fail('START_OF_TURN_ONLY', 'Stock Buyback can only be cast at start of turn.');
      }
      if (draft.closingBellActive) {
        return fail('HEALING_DISABLED_CLOSING_BELL', 'Healing is disabled during Closing Bell.');
      }
      if (player.hype < 8) return fail('INSUFFICIENT_HYPE', 'Need 8 Hype.');
      spendHype(draft, batch, actor.owner, 8, 'Stock Buyback');
      for (const ally of Object.values(draft.units)) {
        if (ally.owner === actor.owner && isUnitActiveOnBoard(ally)) {
          applyHeal(draft, batch, ally, ally.maxHp - ally.hp, 'Stock Buyback');
          ally.canMoveThisTurn = false;
        }
      }
      emitEvent(draft, batch, {
        type: 'SKILL_CAST',
        player: actor.owner,
        actorId: actor.instanceId,
        skillId,
        message: 'Coletta cast Stock Buyback (all Nivi units healed to 100%, cannot move this turn)!',
      });
      return { ok: true };
    }

    case SKILL_IDS.PARALLEL_COMPUTE: {
      if (actor.defId !== 'NIV-EXC-2') return fail('INVALID_SKILL', 'Only Bucky can cast Parallel Compute.');
      const unitA = ctx.targetUnitId ? draft.units[ctx.targetUnitId] : undefined;
      const unitB = ctx.secondaryUnitId ? draft.units[ctx.secondaryUnitId] : undefined;
      if (!unitA || !unitB || !isUnitActiveOnBoard(unitA) || !isUnitActiveOnBoard(unitB)) {
        return fail('INVALID_TARGET', 'Parallel Compute requires two active units to swap.');
      }
      if (
        draft.rules.fogOfWarActive &&
        (!isUnitVisibleToPlayer(draft, actor.owner, unitA) ||
          !isUnitVisibleToPlayer(draft, actor.owner, unitB))
      ) {
        return fail('TARGET_CONCEALED', 'Target is concealed in Forecast of War.');
      }
      if (unitA.instanceId === unitB.instanceId) {
        return fail('INVALID_TARGET', 'Cannot swap a unit with itself.');
      }
      if (!isNonEliteTargetable(unitA) || !isNonEliteTargetable(unitB)) {
        return fail(
          'INVALID_TARGET_NON_ELITE_ONLY',
          'Parallel Compute can only swap non-Elite units.'
        );
      }
      const flankA = getUnitPrimaryFlank(unitA, draft.flankColumns);
      const flankB = getUnitPrimaryFlank(unitB, draft.flankColumns);
      const inBuckyFlankA = flankA === actorFlank;
      const inBuckyFlankB = flankB === actorFlank;
      if (inBuckyFlankA === inBuckyFlankB || flankA === flankB) {
        return fail(
          'INVALID_TARGET',
          'One target must be inside Bucky flank and the other in another flank.'
        );
      }
      if (player.hype < 6) return fail('INSUFFICIENT_HYPE', 'Need 6 Hype.');
      spendHype(draft, batch, actor.owner, 6, 'Parallel Compute');

      // Forced relocation bypasses CUDA Lock-In AND Web Crawling (TC-CAGE-02)
      const tmpX = unitA.x;
      const tmpY = unitA.y;
      unitA.x = unitB.x;
      unitA.y = unitB.y;
      unitB.x = tmpX;
      unitB.y = tmpY;

      emitEvent(draft, batch, {
        type: 'UNITS_SWAPPED',
        player: actor.owner,
        actorId: actor.instanceId,
        targetId: unitA.instanceId,
        skillId,
        message: `Bucky swapped ${unitA.name} and ${unitB.name} via Parallel Compute!`,
        payload: { secondaryUnitId: unitB.instanceId },
      });
      return { ok: true };
    }

    default:
      return fail('INVALID_SKILL', `Unknown skill ID: ${ctx.skillId}`);
  }
}

// ---------------------------------------------------------------------------
// Turn-Start Passives & Timers
// ---------------------------------------------------------------------------

export function triggerTurnStartSystems(
  draft: GameState,
  batch: BattleEvent[],
  playerId: PlayerId,
  cursor: RngCursor
): RngCursor {
  let rng = cursor;
  const player = draft.players[playerId];
  const oppId = getOpponent(playerId);

  // Reset per-turn flags for the active player
  player.hasActedThisTurn = false;
  player.volatilityRiftHypeGainedThisTurn = false;

  // Reset Web Crawling entry cap once per round (shared across both players' turns)
  if (playerId === 'p1') {
    draft.players.p1.webCrawlingEnteredUnitIds = [];
    draft.players.p1.webCrawlingHypeGainedThisTurn = 0;
    draft.players.p2.webCrawlingEnteredUnitIds = [];
    draft.players.p2.webCrawlingHypeGainedThisTurn = 0;
  }

  // Closing Bell activation
  if (!draft.closingBellActive && draft.round >= draft.closingBellStartRound) {
    draft.closingBellActive = true;
    emitEvent(draft, batch, {
      type: 'CLOSING_BELL_START',
      message: `CLOSING BELL! Round ${draft.round}: +1 ATK, +4% Crit, healing disabled!`,
    });
  }

  // Alpha — Monetized Flank rotation every 6 rounds (Round 7, 13, 19...) — only when Alpha is in match
  if (
    hasAlphaInMatch(draft) &&
    playerId === 'p1' &&
    draft.round > 1 &&
    draft.round - draft.monetizedFlankLastRotatedRound >= 6
  ) {
    const choices = ([0, 1, 2] as FlankIndex[]).filter((f) => f !== draft.monetizedFlank);
    const pick = nextInt(rng, 0, choices.length - 1);
    rng = pick.cursor;
    draft.monetizedFlank = choices[pick.value];
    draft.monetizedFlankLastRotatedRound = draft.round;
    emitEvent(draft, batch, {
      type: 'MONETIZED_FLANK_ROTATE',
      flank: draft.monetizedFlank,
      message: `Monetized Flank rotated to ${FLANK_LOG_NAMES[draft.monetizedFlank]} flank!`,
    });
  }

  // Shadowban returns (decrement on caster's turn start — 2 full rounds elapsed)
  for (const u of Object.values(draft.units)) {
    if (!u.alive || !u.shadowbanned) continue;
    // Shadowban always placed by opponent of u.owner
    if (u.owner !== playerId) {
      u.shadowbanRemainingRounds -= 1;
      if (u.shadowbanRemainingRounds <= 0) {
        const origin = u.shadowbanReturnPos ?? { x: u.x, y: u.y };
        const dest =
          findNearestOpenPassableTile(draft, origin, u.footprint, undefined, u.instanceId) ??
          origin;
        u.x = dest.x;
        u.y = dest.y;
        u.shadowbanned = false;
        u.shadowbanReturnPos = null;
        u.shadowbanRemainingRounds = 0;
        emitEvent(draft, batch, {
          type: 'UNIT_SHADOWBAN_RETURN',
          player: u.owner,
          targetId: u.instanceId,
          pos: dest,
          message: `${u.name} returned from Shadowban to (${dest.x},${dest.y})!`,
        });
      }
    }
  }

  // Reset active player's units for the new turn (incl. Ceramic Shieldwall)
  for (const u of Object.values(draft.units)) {
    if (u.owner !== playerId || !u.alive) continue;
    u.hasActivatedThisTurn = false;
    u.hasMovedThisTurn = false;
    u.hasAttackedThisTurn = false;
    u.tilesMovedThisTurn = 0;
    u.canMoveThisTurn = true;
    u.firstEngagementDamageReduced = false;
  }

  // Tick start-of-owner-turn global effects
  const remainingGlobal: ActiveEffect[] = [];
  for (const eff of draft.globalEffects) {
    if (eff.expiresAt === 'start_of_owner_turn' && eff.sourcePlayer === playerId) {
      // ApplaCare+ regen tick before expiring
      if (eff.kind === 'APPLACARE_REGEN' && !draft.closingBellActive && eff.targetFlank !== undefined) {
        for (const ally of getAlliedUnitsInFlank(draft, playerId, eff.targetFlank)) {
          if (ally.isElite || ally.tier === 'Elite') {
            applyHeal(draft, batch, ally, Math.round(ally.maxHp * 0.2), 'ApplaCare+');
          }
        }
      }
      eff.remainingTurns -= 1;
      if (eff.remainingTurns <= 0) {
        if (eff.kind === 'PROPILOT_365_LOCK') {
          // Wait — handled below when opp starts turn!
        }
        continue;
      }
    }
    remainingGlobal.push(eff);
  }
  draft.globalEffects = remainingGlobal;

  // Check if opponent queued Fairwater Behemoth ProPilot 365
  const hasProPilot365 = draft.globalEffects.some(
    (e) => e.kind === 'PROPILOT_365_LOCK' && e.targetPlayer === playerId
  );
  if (hasProPilot365) {
    draft.globalEffects = draft.globalEffects.filter(
      (e) => !(e.kind === 'PROPILOT_365_LOCK' && e.targetPlayer === playerId)
    );
    const allMyUnits = Object.values(draft.units)
      .filter((u) => u.owner === playerId && isUnitActiveOnBoard(u) && !isLockdownImmune(u))
      .map((u) => u.instanceId)
      .sort();
    if (allMyUnits.length > 0) {
      player.proPilotPromptPending = {
        unitInstanceIds: allMyUnits,
        sourceSkillId: SKILL_IDS.PROPILOT_365,
        perUnitCost: 1,
        bulkBuyoutCost: 12,
        siphonToOpponent: false,
      };
      emitEvent(draft, batch, {
        type: 'PROPILOT_PROMPT',
        player: playerId,
        skillId: SKILL_IDS.PROPILOT_365,
        value: allMyUnits.length,
        message: `ProPilot 365 prompt! Pay 1H/unit or 12H bulk buyout.`,
      });
    }
  }

  // Capture Hype before Passive Income / AI Boom for Nivi's 0-Hype Bust check
  const hypeAtTurnStart = player.hype;

  // Standard passive +2 Hype/turn (skip on Round 1 P1/P2? Wait: both start at 4 Hype on T1!)
  if (draft.round > 1) {
    addHype(draft, batch, playerId, 2, 'Passive Income');
  }

  // Check Hyperscale revert safety AFTER passive Hype income so 10H transforms do not revert on next turn
  checkHyperscaleRevert(draft, batch, playerId);

  // Appla — Premium Margins Phase 2 start-of-turn announcement
  if (player.faction === 'Appla') {
    const diff = getLiveUnitCount(draft, oppId) - getLiveUnitCount(draft, playerId);
    if (diff >= 2) {
      emitEvent(draft, batch, {
        type: 'PASSIVE_TRIGGER',
        player: playerId,
        actorId: findPlayerGoddess(draft, playerId)?.instanceId,
        skillId: 'APP-PASSIVE-PREMIUM-MARGINS-P2',
        value: diff,
        message:
          diff >= 4
            ? 'Premium Margins Phase 2 active (4+ deficit): +2 ATK (+3 ATK Elites)!'
            : 'Premium Margins Phase 2 active (2-3 deficit): +1 ATK!',
      });
    }
  }

  // Metty Signature — Daemon: Altered Algorithm (+1 Hype per enemy in Daemon's flank, max +4)
  if (player.faction === 'Metty') {
    const daemon = Object.values(draft.units).find(
      (u) => u.owner === playerId && isUnitActiveOnBoard(u) && u.defId === 'MET-SIG-1'
    );
    if (daemon) {
      const df = getUnitPrimaryFlank(daemon, draft.flankColumns);
      const enemiesInFlank = getEnemyUnitsInFlank(draft, playerId, df).length;
      const bonus = Math.min(4, enemiesInFlank);
      if (bonus > 0) {
        addHype(draft, batch, playerId, bonus, 'Altered Algorithm');
      }
    }
  }

  // Nivi Goddess — AI Boom (Rounds 2, 4, 6...) & Bust (Rounds 4, 8, 12...)
  if (player.faction === 'Nivi' && draft.round >= 2) {
    if (draft.round % 2 === 0) {
      const roll = nextInt(rng, 2, 6);
      rng = roll.cursor;
      const boomGained = addHype(draft, batch, playerId, roll.value, 'AI Boom');
      if (boomGained === 0) {
        emitEvent(draft, batch, {
          type: 'PASSIVE_TRIGGER',
          player: playerId,
          actorId: findPlayerGoddess(draft, playerId)?.instanceId,
          skillId: 'NIV-PASSIVE-AI-BOOM',
          value: roll.value,
          message: `AI Boom rolled +${roll.value} Hype (capped at ${MAX_HYPE}/${MAX_HYPE})!`,
        });
      }
    }
    if (draft.round % 4 === 0) {
      const myLive = getLiveUnitCount(draft, playerId);
      const oppLive = getLiveUnitCount(draft, oppId);
      if (myLive < oppLive) {
        if (hypeAtTurnStart === 0) {
          const niviGoddess = findPlayerGoddess(draft, playerId);
          if (niviGoddess && niviGoddess.alive) {
            const loss = Math.floor(niviGoddess.hp / 2);
            if (loss > 0) {
              niviGoddess.hp = Math.max(1, niviGoddess.hp - loss);
              emitEvent(draft, batch, {
                type: 'DAMAGE',
                player: playerId,
                targetId: niviGoddess.instanceId,
                value: loss,
                isTrueDamage: true,
                message: `AI Bust! Nivi entered at 0 Hype and lost ${loss} HP.`,
              });
            }
          }
        } else if (player.hype > 0) {
          spendHype(draft, batch, playerId, player.hype, 'AI Bust');
        }
      }
    }
  }

  // Nivi Executive — Coletta: Guidance Beat/Miss on Rounds 4, 8, 12, 16
  if (
    player.faction === 'Nivi' &&
    [4, 8, 12, 16].includes(draft.round) &&
    Object.values(draft.units).some(
      (u) => u.owner === playerId && isUnitActiveOnBoard(u) && u.defId === 'NIV-EXC-1'
    )
  ) {
    const myLive = getLiveUnitCount(draft, playerId);
    const oppLive = getLiveUnitCount(draft, oppId);
    const isBeat = myLive >= oppLive;
    draft.globalEffects.push({
      id: `eff_col_${draft.round}_${playerId}`,
      kind: isBeat ? 'GUIDANCE_BEAT' : 'GUIDANCE_MISS',
      sourcePlayer: playerId,
      targetScope: 'player',
      targetPlayer: playerId,
      remainingTurns: 2,
      expiresAt: 'end_of_owner_turn',
      atkDelta: isBeat ? 2 : -1,
      defDelta: isBeat ? 2 : -1,
      movDelta: isBeat ? 2 : -1,
      hitPctDelta: isBeat ? 10 : -5,
    });
    emitEvent(draft, batch, {
      type: 'EARNINGS_CALL',
      player: playerId,
      value: isBeat ? 1 : -1,
      message: isBeat
        ? `Earnings Call BEAT (Round ${draft.round})! Nivi +2/+2/+2/+10% Hit for 2 turns.`
        : `Earnings Call MISS (Round ${draft.round})! Nivi -1/-1/-1/-5% Hit for 2 turns.`,
    });
  }

  // Micro Goddess — ProPilot passive (every 3 turns: Rounds 3, 6, 9...)
  if (
    draft.players[oppId].faction === 'Micro' &&
    draft.round % 3 === 0 &&
    !player.proPilotPromptPending
  ) {
    const candidates = Object.values(draft.units)
      .filter((u) => u.owner === playerId && isUnitActiveOnBoard(u) && !isLockdownImmune(u))
      .sort((a, b) => a.instanceId.localeCompare(b.instanceId));
    if (candidates.length > 0) {
      const pick = sampleWithoutReplacement(rng, candidates, 2);
      rng = pick.cursor;
      const ids = pick.values.map((u) => u.instanceId);
      player.proPilotPromptPending = {
        unitInstanceIds: ids,
        sourceSkillId: 'MIC-PASSIVE-PROPILOT',
        perUnitCost: 1,
        bulkBuyoutCost: null,
        siphonToOpponent: true,
      };
      emitEvent(draft, batch, {
        type: 'PROPILOT_PROMPT',
        player: playerId,
        value: ids.length,
        message: `Micro ProPilot prompt on ${ids.length} units (pay 1H/unit or lock move)!`,
      });
    }
  }

  // Nivi Signature — B300-A1: Circular Financing (7% Max HP true dmg, ceil, start of Nivi's turn)
  if (player.faction === 'Nivi') {
    const b300 = Object.values(draft.units).find(
      (u) => u.owner === playerId && isUnitActiveOnBoard(u) && u.defId === 'NIV-SIG-1'
    );
    if (b300) {
      const flank = getUnitPrimaryFlank(b300, draft.flankColumns);
      const victims = getEnemyUnitsInFlank(draft, playerId, flank);
      if (victims.length > 0) {
        for (const v of victims) {
          const dmg = computeTrueDamage(v.maxHp, 7);
          v.hp -= dmg;
          player.totalDamageDealt += dmg;
          emitEvent(draft, batch, {
            type: 'DAMAGE',
            player: playerId,
            actorId: b300.instanceId,
            targetId: v.instanceId,
            flank,
            value: dmg,
            isTrueDamage: true,
            message: `Circular Financing dealt ${dmg} true dmg to ${v.name}!`,
          });
        }
        processSimultaneousDeaths(draft, batch, {
          killerId: b300.instanceId,
          isActiveCombatOrSkill: false,
        });
        if (draft.phase === 'FINISHED') {
          return rng;
        }
      }
    }
  }

  // Compute fresh per-flank CP pools (applying bonus & siphoned CP, then clearing)
  for (const flank of [0, 1, 2] as FlankIndex[]) {
    player.flankCp[flank] = computeFlankCpForTurn(draft, playerId, flank);
    player.nextTurnBonusCp[flank] = 0;
    player.nextTurnSiphonedCp[flank] = 0;
  }

  // Market Monopoly check (holding all Exchange Points for 3 consecutive turns)
  const totalEps = draft.exchangePoints.length;
  const ownsAll =
    totalEps > 0 &&
    draft.exchangePoints.every((ep) => ep.owner === playerId);
  if (ownsAll) {
    player.monopolyTurnsHeld += 1;
    emitEvent(draft, batch, {
      type: 'MONOPOLY_TICK',
      player: playerId,
      value: player.monopolyTurnsHeld,
      message: `${playerId.toUpperCase()} controls all ${totalEps} Exchange Points (${player.monopolyTurnsHeld}/3)!`,
    });
    if (player.monopolyTurnsHeld >= 3 && draft.phase !== 'FINISHED') {
      draft.winner = {
        winner: playerId,
        reason: 'MARKET_MONOPOLY',
        detail: `${playerId.toUpperCase()} held all ${totalEps} Exchange Points for 3 consecutive turns!`,
      };
      draft.phase = 'FINISHED';
      emitEvent(draft, batch, {
        type: 'MATCH_END',
        player: playerId,
        message: draft.winner.detail,
      });
    }
  } else if (player.monopolyTurnsHeld > 0) {
    player.monopolyTurnsHeld = 0;
    emitEvent(draft, batch, {
      type: 'MONOPOLY_RESET',
      player: playerId,
      message: `${playerId.toUpperCase()} Market Monopoly counter reset.`,
    });
  }

  return rng;
}

export function getSkillDefLookupInfo(skillId: string): {
  id: string;
  cost: number;
  disabledCB: boolean;
  name: string;
} | null {
  const norm = normalizeSkillId(skillId);
  const g = GODDESS_BASE_SKILL_COSTS[norm];
  if (g) return { id: norm, ...g };
  const extras: Record<string, { cost: number; disabledCB: boolean; name: string }> = {
    [SKILL_IDS.ULTRA_MARGINS]: { cost: 6, disabledCB: false, name: 'Ultra Margins' },
    [SKILL_IDS.PROPILOT_365]: { cost: 8, disabledCB: false, name: 'ProPilot 365' },
    [SKILL_IDS.INDEX_HANDOFF]: { cost: 8, disabledCB: false, name: 'Index Handoff' },
    [SKILL_IDS.PERSONAL_ASSISTANTS]: { cost: 8, disabledCB: false, name: 'Personal Assistants' },
    [SKILL_IDS.GRACE]: { cost: 8, disabledCB: true, name: 'Grace' },
    [SKILL_IDS.APPLACARE_PLUS]: { cost: 4, disabledCB: true, name: 'ApplaCare+' },
    [SKILL_IDS.PREMIUM_ONLY]: { cost: 7, disabledCB: false, name: 'Premium Only' },
    [SKILL_IDS.TWODRIVE]: { cost: 7, disabledCB: false, name: 'TwoDrive' },
    [SKILL_IDS.HYPEPASS_PLUS]: { cost: 6, disabledCB: false, name: 'HypePass+' },
    [SKILL_IDS.DONT_BE_EVIL]: { cost: 4, disabledCB: false, name: "Don't Be Evil" },
    [SKILL_IDS.ANTITRUST_LAWSUIT]: { cost: 5, disabledCB: false, name: 'Antitrust Lawsuit' },
    [SKILL_IDS.METAVERSE_PIVOT]: { cost: 5, disabledCB: false, name: 'Metaverse Pivot' },
    [SKILL_IDS.SHADOWBAN]: { cost: 4, disabledCB: false, name: 'Shadowban' },
    [SKILL_IDS.STOCK_BUYBACK]: { cost: 8, disabledCB: true, name: 'Stock Buyback' },
    [SKILL_IDS.PARALLEL_COMPUTE]: { cost: 6, disabledCB: false, name: 'Parallel Compute' },
  };
  const e = extras[norm];
  return e ? { id: norm, ...e } : null;
}

export function getUnitSignatureOrExecSkillId(unit: UnitInstance): string | null {
  switch (unit.defId) {
    case 'APP-SIG-1':
      return SKILL_IDS.ULTRA_MARGINS;
    case 'MIC-SIG-1':
      return SKILL_IDS.PROPILOT_365;
    case 'ALP-SIG-1':
      return SKILL_IDS.INDEX_HANDOFF;
    case 'MET-SIG-1':
      return SKILL_IDS.PERSONAL_ASSISTANTS;
    case 'NIV-SIG-1':
      return SKILL_IDS.GRACE;
    case 'APP-EXC-1':
      return SKILL_IDS.APPLACARE_PLUS;
    case 'APP-EXC-2':
      return SKILL_IDS.PREMIUM_ONLY;
    case 'MIC-EXC-1':
      return SKILL_IDS.TWODRIVE;
    case 'MIC-EXC-2':
      return SKILL_IDS.HYPEPASS_PLUS;
    case 'ALP-EXC-1':
      return SKILL_IDS.DONT_BE_EVIL;
    case 'ALP-EXC-2':
      return SKILL_IDS.ANTITRUST_LAWSUIT;
    case 'MET-EXC-1':
      return SKILL_IDS.METAVERSE_PIVOT;
    case 'MET-EXC-2':
      return SKILL_IDS.SHADOWBAN;
    case 'NIV-EXC-1':
      return SKILL_IDS.STOCK_BUYBACK;
    case 'NIV-EXC-2':
      return SKILL_IDS.PARALLEL_COMPUTE;
    default:
      return null;
  }
}

export function isNonEliteCheck(unit: UnitInstance): boolean {
  return !isEliteOrLeader(unit);
}

export function getFlankForUnitPos(state: GameState, pos: GridPos): FlankIndex {
  return getFlankForX(pos.x, state.flankColumns);
}
