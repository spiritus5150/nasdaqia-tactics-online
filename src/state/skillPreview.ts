/**
 * Nasdaqia Tactics Online v1.3.0 — Active Skill Preview & Validation Helper
 *
 * Builds a complete, inspectable preview model for ANY active skill (all 15 Goddess
 * actives, 10 Executive actives, 5 Signature actives, and Alpha Active Sunset) so
 * players can inspect description, Hype cost, discounts, timing constraints, and
 * valid targets BEFORE triggering or spending Hype.
 */

import {
  canCudaLockTarget,
  canDoomscrollTarget,
  getEffectiveGoddessSkillCost,
  getFlankForUnitPos,
  getSkillCooldownRemaining,
  getSkillCooldownTurns,
  getSkillDefLookupInfo,
  isLockdownImmune,
  isNonEliteCheck,
  isUnitActiveOnBoard,
  isUnitFrozen,
  isUnitStunned,
  isUnitVisibleToPlayer,
} from '../core';
import type { CanonicalGameData, Faction, GameState, PlayerId, UnitInstance } from '../core';

export const ALPHA_ACTIVE_SUNSET_ID = 'ALP-ACTIVE-SUNSET';

export type SkillTargetType =
  | 'none'
  | 'unit_ally'
  | 'unit_enemy'
  | 'unit_any'
  | 'flank'
  | 'tile'
  | 'swap_two'
  | 'sunset_self';

export interface SkillTargetRuleBadges {
  canTarget: string;
  cannotTarget: string;
  immuneEnemyCount?: number;
}

export interface TargetingSkillState {
  actorId: string;
  actorName: string;
  actorFaction: Faction;
  skillId: string;
  skillName: string;
  categoryLabel: string;
  description: string;
  targetType: SkillTargetType;
  targetHint: string;
  targetRuleBadges?: SkillTargetRuleBadges;
  timingNote: string | null;
  baseHypeCost: number;
  hypeCost: number;
  discountNote: string | null;
  canCast: boolean;
  disabledReason: string | null;
  validTargetCount?: number;
  selectedTargets?: string[];
}

const FLANK_NAMES = ['WEST', 'CENTER', 'EAST'] as const;

export function inferSkillTargetType(skillId: string): SkillTargetType {
  switch (skillId) {
    case ALPHA_ACTIVE_SUNSET_ID:
      return 'sunset_self';
    case 'APP-SKL-2': // Product Launch (1 ally)
      return 'unit_ally';
    case 'MIC-SKL-2': // Acquisition Binge (<=50% enemy squad)
    case 'ALP-SKL-3': // Page Two Banishment (1 enemy squad)
    case 'NIV-SKL-1': // CUDA Lock (1 enemy squad)
    case 'MET-EXC-2-ACT': // Shadowban (1 non-Elite enemy)
      return 'unit_enemy';
    case 'APP-SKL-3': // One More Thing (target flank)
    case 'MIC-SKL-3': // Hostile Takeover (target flank)
    case 'ALP-SKL-2': // Moonshot (+2 CP target flank)
    case 'MET-SKL-2': // Doomscroll (target flank)
    case 'MET-SKL-3': // Metaverse Meltdown (target flank)
      return 'flank';
    case 'NIV-EXC-2-ACT': // Parallel Compute (2-step swap across flanks)
      return 'swap_two';
    default:
      return 'none';
  }
}

function getTargetHint(skillId: string, targetType: SkillTargetType, actorFlankName: string): string {
  switch (targetType) {
    case 'sunset_self':
      return 'Sacrifices this wounded squad (<30% HP) in the Monetized Flank for +1 Hype.';
    case 'unit_ally':
      return 'Click any friendly unit on the board to heal to 100% HP.';
    case 'unit_enemy':
      if (skillId === 'MIC-SKL-2') {
        return 'Click a highlighted enemy squad at <=50% HP to permanently steal it.';
      }
      if (skillId === 'ALP-SKL-3') {
        return 'Click any highlighted enemy squad on the board to permanently banish it.';
      }
      if (skillId === 'MET-EXC-2-ACT') {
        return 'Click a highlighted non-Elite enemy unit to Shadowban for 2 rounds.';
      }
      if (skillId === 'NIV-SKL-1') {
        return 'Click any highlighted enemy squad on the board to freeze it for 1 turn.';
      }
      return 'Click any highlighted enemy unit on the board to cast.';
    case 'flank':
      return 'Choose West, Center, or East below (or click any tile in that flank).';
    case 'swap_two':
      return `Step 1/2: Click a non-Elite unit in ${actorFlankName} flank, then one in another flank.`;
    case 'tile':
      return 'Click a highlighted tile on the board.';
    case 'none':
    default:
      return `Affects ${actorFlankName} flank or entire board immediately on confirmation.`;
  }
}

function buildTargetRuleBadges(
  state: GameState,
  actor: UnitInstance,
  skillId: string,
  viewerPlayer: PlayerId
): SkillTargetRuleBadges | undefined {
  const isVisibleEnemy = (u: UnitInstance): boolean =>
    isUnitActiveOnBoard(u) &&
    u.owner !== actor.owner &&
    !(u.owner !== viewerPlayer && u.hiddenByTwoDrive && !u.revealedByPaidHype) &&
    (u.owner === viewerPlayer ||
      !state.rules.fogOfWarActive ||
      isUnitVisibleToPlayer(state, viewerPlayer, u));

  const visibleEnemies = Object.values(state.units).filter(isVisibleEnemy);

  if (skillId === 'NIV-SKL-1') {
    const immuneEnemyCount = visibleEnemies.filter((u) => !canCudaLockTarget(u)).length;
    return {
      canTarget: 'Basic, Advanced & non-immune Elite enemy squads',
      cannotTarget: 'Goddesses, Signatures, Executives & immune Elites (Lockdown Mode)',
      immuneEnemyCount,
    };
  }
  if (skillId === 'MET-SKL-2') {
    const immuneEnemyCount = visibleEnemies.filter((u) => !canDoomscrollTarget(u)).length;
    return {
      canTarget: 'Basic, Advanced & non-immune Elite enemy squads in target flank',
      cannotTarget: 'Goddesses, Signatures, Executives & immune Elites (Lockdown Mode)',
      immuneEnemyCount,
    };
  }
  if (skillId === 'MIC-SKL-2') {
    const immuneEnemyCount = visibleEnemies.filter(
      (u) =>
        u.isUnstealable ||
        u.roleCategory === 'goddess' ||
        u.roleCategory === 'executive' ||
        u.roleCategory === 'signature' ||
        isLockdownImmune(u) ||
        u.hp * 2 > u.maxHp
    ).length;
    return {
      canTarget: 'Enemy squads at <=50% HP',
      cannotTarget: 'Goddesses, Signatures, Executives, Lockdown Mode & >50% HP units',
      immuneEnemyCount,
    };
  }
  if (skillId === 'ALP-SKL-3') {
    const immuneEnemyCount = visibleEnemies.filter(
      (u) =>
        u.isUnstealable ||
        u.roleCategory === 'goddess' ||
        u.roleCategory === 'executive' ||
        u.roleCategory === 'signature'
    ).length;
    return {
      canTarget: 'Enemy Basic, Advanced & Elite squads',
      cannotTarget: 'Goddesses, Signatures & Executives (Unstealable)',
      immuneEnemyCount,
    };
  }
  if (skillId === 'MET-EXC-2-ACT') {
    const immuneEnemyCount = visibleEnemies.filter(
      (u) => !isNonEliteCheck(u) || isLockdownImmune(u)
    ).length;
    return {
      canTarget: 'Non-Elite enemy squads (Basic & Advanced)',
      cannotTarget: 'Goddesses, Signatures, Executives & all Elite units',
      immuneEnemyCount,
    };
  }
  return undefined;
}

function countValidTargets(
  state: GameState,
  actor: UnitInstance,
  skillId: string,
  targetType: SkillTargetType,
  viewerPlayer: PlayerId
): number | undefined {
  if (targetType === 'none' || targetType === 'flank' || targetType === 'sunset_self' || targetType === 'tile') {
    return undefined;
  }

  const isVisible = (u: UnitInstance): boolean =>
    u.owner === viewerPlayer ||
    !state.rules.fogOfWarActive ||
    isUnitVisibleToPlayer(state, viewerPlayer, u);

  if (targetType === 'unit_ally') {
    return Object.values(state.units).filter(
      (u) =>
        isUnitActiveOnBoard(u) &&
        u.owner === actor.owner &&
        (skillId !== 'APP-SKL-2' || u.hp < u.maxHp)
    ).length;
  }

  if (targetType === 'unit_enemy') {
    let count = 0;
    for (const u of Object.values(state.units)) {
      if (!isUnitActiveOnBoard(u) || !isVisible(u) || u.owner === actor.owner) continue;
      if (skillId === 'MIC-SKL-2') {
        if (
          u.isUnstealable ||
          u.roleCategory === 'goddess' ||
          u.roleCategory === 'executive' ||
          u.roleCategory === 'signature' ||
          isLockdownImmune(u) ||
          u.hp * 2 > u.maxHp
        ) {
          continue;
        }
      } else if (skillId === 'ALP-SKL-3') {
        if (
          u.isUnstealable ||
          u.roleCategory === 'goddess' ||
          u.roleCategory === 'executive' ||
          u.roleCategory === 'signature'
        ) {
          continue;
        }
      } else if (skillId === 'NIV-SKL-1') {
        if (!canCudaLockTarget(u)) continue;
      } else if (skillId === 'MET-EXC-2-ACT') {
        if (!isNonEliteCheck(u) || isLockdownImmune(u)) continue;
      }
      count += 1;
    }
    return count;
  }

  if (targetType === 'swap_two') {
    const actorFlank = getFlankForUnitPos(state, { x: actor.x, y: actor.y });
    let inActorFlank = 0;
    let outsideActorFlank = 0;
    for (const u of Object.values(state.units)) {
      if (!isUnitActiveOnBoard(u) || !isVisible(u) || !isNonEliteCheck(u)) continue;
      const uFlank = getFlankForUnitPos(state, { x: u.x, y: u.y });
      if (uFlank === actorFlank) inActorFlank += 1;
      else outsideActorFlank += 1;
    }
    return inActorFlank > 0 && outsideActorFlank > 0 ? Math.min(inActorFlank, outsideActorFlank) : 0;
  }

  return undefined;
}

export function buildSkillPreview(
  state: GameState,
  data: CanonicalGameData,
  actor: UnitInstance,
  skillId: string,
  isMyTurn: boolean,
  viewerPlayer: PlayerId = state.activePlayer
): TargetingSkillState {
  const player = state.players[actor.owner];
  const actorFlank = getFlankForUnitPos(state, { x: actor.x, y: actor.y });
  const actorFlankName = FLANK_NAMES[actorFlank] ?? 'CENTER';
  const targetType = inferSkillTargetType(skillId);

  let skillName = skillId;
  let categoryLabel = 'Active Skill';
  let description = '';
  let baseHypeCost = 0;
  let hypeCost = 0;
  let discountNote: string | null = null;
  let disabledDuringClosingBell = false;
  let startOfTurnOnly = false;
  let timingNote: string | null = null;

  if (skillId === ALPHA_ACTIVE_SUNSET_ID) {
    skillName = 'Active Sunset';
    categoryLabel = 'Alpha Graveyard (0 CP)';
    description =
      "Sacrifice this wounded squad (<30% HP) inside Alpha's Monetized Flank to immediately generate +1 Hype (0 CP). Triggers Metty's The Algorithm; denies Ad Revenue & Supply Chain.";
    baseHypeCost = 0;
    hypeCost = 0;
    timingNote = 'Monetized Flank · <30% HP only';
  } else if (actor.roleCategory === 'goddess') {
    const gDef = data.goddessesById[actor.defId];
    const skDef = gDef?.active_skills.find((s) => s.id === skillId);
    const fallback = getSkillDefLookupInfo(skillId);
    skillName = skDef?.name ?? fallback?.name ?? skillId;
    const tierLabel = skDef?.tier
      ? skDef.tier.charAt(0).toUpperCase() + skDef.tier.slice(1)
      : 'Active';
    categoryLabel = `Goddess ${tierLabel}`;
    description = skDef?.description ?? '';
    baseHypeCost = skDef?.hype_cost ?? fallback?.cost ?? 0;
    hypeCost = getEffectiveGoddessSkillCost(state, actor.owner, skillId, skDef);
    disabledDuringClosingBell = Boolean(skDef?.disabled_during_closing_bell ?? fallback?.disabledCB);

    const discounts: string[] = [];
    if (actor.isHyperscale) discounts.push('Hyperscale -1H');
    if (player.hypepassActiveTurns > 0) discounts.push('HypePass+ -2H');
    if (discounts.length > 0 && hypeCost < baseHypeCost) {
      discountNote = `${discounts.join(' · ')} (Base ${baseHypeCost}H)`;
    }
    const notes: string[] = [];
    const cooldownTurns = getSkillCooldownTurns(skillId, skDef);
    if (cooldownTurns > 0) {
      notes.push(`${cooldownTurns}-turn cooldown`);
    }
    if (disabledDuringClosingBell) {
      notes.push('Disabled during Closing Bell');
    }
    timingNote = notes.length > 0 ? notes.join(' · ') : null;
  } else if (actor.roleCategory === 'executive') {
    const exDef = data.executivesById[actor.defId];
    const fallback = getSkillDefLookupInfo(skillId);
    skillName = (exDef?.active?.name ?? fallback?.name ?? skillId).replace(/\s*\([^)]*\)\s*$/, '');
    categoryLabel = 'Executive Active';
    description = exDef?.active?.description ?? '';
    baseHypeCost = exDef?.active?.hype_cost ?? exDef?.active_hype_cost ?? fallback?.cost ?? 0;
    hypeCost = baseHypeCost;
    disabledDuringClosingBell = Boolean(
      exDef?.active?.disabled_during_closing_bell ?? fallback?.disabledCB
    );
    startOfTurnOnly = exDef?.active?.timing === 'start_of_turn_only';
    const notes: string[] = [];
    if (startOfTurnOnly) notes.push('Start of turn only');
    if (disabledDuringClosingBell) notes.push('Disabled during Closing Bell');
    timingNote = notes.length > 0 ? notes.join(' · ') : null;
  } else if (actor.roleCategory === 'signature') {
    const sigDef = data.signaturesById[actor.defId];
    const fallback = getSkillDefLookupInfo(skillId);
    skillName = (sigDef?.active?.name ?? fallback?.name ?? skillId).replace(/\s*\([^)]*\)\s*$/, '');
    categoryLabel = 'Signature Active';
    description = sigDef?.active?.description ?? '';
    baseHypeCost = sigDef?.active?.hype_cost ?? fallback?.cost ?? 0;
    hypeCost = baseHypeCost;
    disabledDuringClosingBell = Boolean(
      sigDef?.active?.disabled_during_closing_bell ?? fallback?.disabledCB
    );
    startOfTurnOnly = sigDef?.active?.timing === 'start_of_turn_only';
    const notes: string[] = [];
    if (startOfTurnOnly) notes.push('Start of turn only');
    if (sigDef?.active?.timing === 'triggers_next_enemy_turn') notes.push('Triggers next enemy turn');
    if (disabledDuringClosingBell) notes.push('Disabled during Closing Bell');
    timingNote = notes.length > 0 ? notes.join(' · ') : null;
  }

  const validTargetCount = countValidTargets(state, actor, skillId, targetType, viewerPlayer);
  const targetRuleBadges = buildTargetRuleBadges(state, actor, skillId, viewerPlayer);
  const cooldownRemaining = getSkillCooldownRemaining(state, actor.owner, skillId);

  let disabledReason: string | null = null;
  if (state.phase !== 'PLAYING') {
    disabledReason = 'Available during battle';
  } else if (!isMyTurn) {
    disabledReason = 'Wait for your turn';
  } else if (player.proPilotPromptPending) {
    disabledReason = 'Resolve ProPilot prompt first';
  } else if (actor.hijackedBy) {
    disabledReason = 'Hijacked units cannot cast active skills';
  } else if (isUnitStunned(actor)) {
    disabledReason = `${actor.name} is stunned and cannot cast skills`;
  } else if (isUnitFrozen(actor)) {
    disabledReason = `${actor.name} is frozen and cannot cast skills`;
  } else if (skillId === ALPHA_ACTIVE_SUNSET_ID) {
    if (player.faction !== 'Alpha') {
      disabledReason = 'Only Alpha can use Active Sunset';
    } else if (actorFlank !== state.monetizedFlank) {
      disabledReason = 'Squad must be inside the Monetized Flank';
    } else if (actor.hp * 10 >= actor.maxHp * 3) {
      disabledReason = 'Squad HP must be strictly under 30%';
    }
  } else if (disabledDuringClosingBell && state.closingBellActive) {
    disabledReason = 'Disabled during Closing Bell';
  } else if (startOfTurnOnly && player.hasActedThisTurn) {
    disabledReason = 'Start of turn only (already acted this turn)';
  } else if (cooldownRemaining > 0) {
    disabledReason = `${skillName} is on cooldown (${cooldownRemaining} turn${cooldownRemaining === 1 ? '' : 's'} remaining)`;
  } else if (player.hype < hypeCost) {
    disabledReason = `Need ${hypeCost} Hype (have ${player.hype})`;
  } else if (validTargetCount !== undefined && validTargetCount === 0) {
    disabledReason = 'No valid targets currently on board';
  }

  return {
    actorId: actor.instanceId,
    actorName: actor.name,
    actorFaction: actor.faction,
    skillId,
    skillName,
    categoryLabel,
    description,
    targetType,
    targetHint: getTargetHint(skillId, targetType, actorFlankName),
    targetRuleBadges,
    timingNote,
    baseHypeCost,
    hypeCost,
    discountNote,
    canCast: disabledReason === null,
    disabledReason,
    validTargetCount,
    selectedTargets: targetType === 'swap_two' ? [] : undefined,
  };
}
