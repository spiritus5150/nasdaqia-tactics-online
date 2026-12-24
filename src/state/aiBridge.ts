/**
 * Nasdaqia Tactics Online v1 — AI Controller Bridge (Milestone 4 Hook)
 *
 * Exposes `AIController`, `registerAIController(ctrl)`, and a clean built-in
 * tactical fallback AI so Milestone 3 skirmishes are 100% playable end-to-end
 * immediately across Small / Medium / Large tiers and all 9 maps.
 */

import {
  FACTION_LIST,
  HYPERSCALE_COST,
  findPlayerGoddess,
  getAttackableTargets,
  getEffectiveGoddessSkillCost,
  getFootprintTiles,
  getLegalMoves,
  getOpponent,
  getUnitPrimaryFlank,
  getUnitSignatureOrExecSkillId,
  isUnitActiveOnBoard,
  isUnitFrozen,
  isUnitLockedFromMoving,
  isUnitStunned,
  isUnitVisibleToPlayer,
  manhattanDistance,
  validateDraft,
} from '../core';
import type {
  Action,
  CanonicalGameData,
  Faction,
  FlankIndex,
  GameState,
  GridPos,
  MatchTierId,
  PlayerId,
  UnitInstance,
} from '../core';
import { getPresetFor } from './presets';

export type AIDifficulty = 'easy' | 'standard' | 'quant_pro' | 'grandmaster';

export interface AIController {
  readonly id: string;
  readonly name: string;
  pickGoddess(
    state: GameState,
    player: PlayerId,
    data: CanonicalGameData,
    difficulty: AIDifficulty
  ): string;
  draftArmy(
    state: GameState,
    player: PlayerId,
    data: CanonicalGameData,
    difficulty: AIDifficulty
  ): string[];
  deployUnits(
    state: GameState,
    player: PlayerId,
    data: CanonicalGameData,
    difficulty: AIDifficulty
  ): Array<{ unitId: string; x: number; y: number }>;
  chooseNextAction(
    state: GameState,
    player: PlayerId,
    data: CanonicalGameData,
    difficulty: AIDifficulty
  ): Action;
}

function deterministicPick<T>(items: readonly T[], seed: number): T {
  const idx = Math.abs(seed) % items.length;
  return items[idx];
}

function getDeployRows(state: GameState, player: PlayerId): number[] {
  if (player === 'p2') return [0, 1, 2];
  return [state.rows - 3, state.rows - 2, state.rows - 1];
}

function isPassableDeployTile(state: GameState, x: number, y: number): boolean {
  if (y < 0 || y >= state.rows || x < 0 || x >= state.cols) return false;
  const t = state.tiles[y][x];
  return t !== 'river' && t !== 'wall';
}

function findBestExchangeOrEnemyTarget(
  state: GameState,
  unit: UnitInstance,
  player: PlayerId
): GridPos | null {
  const neutralOrEnemyExchanges = state.exchangePoints.filter(
    (ep) => ep.owner !== player
  );
  let bestPos: GridPos | null = null;
  let bestDist = Infinity;

  for (const ep of neutralOrEnemyExchanges) {
    for (const tile of ep.tiles) {
      const d = manhattanDistance({ x: unit.x, y: unit.y }, tile);
      if (d < bestDist) {
        bestDist = d;
        bestPos = tile;
      }
    }
  }

  const enemy = getOpponent(player);
  const enemies = Object.values(state.units).filter(
    (u) =>
      u.owner === enemy &&
      isUnitActiveOnBoard(u) &&
      (!state.rules.fogOfWarActive || isUnitVisibleToPlayer(state, player, u))
  );
  for (const target of enemies) {
    const d = manhattanDistance({ x: unit.x, y: unit.y }, { x: target.x, y: target.y });
    if (d < bestDist) {
      bestDist = d;
      bestPos = { x: target.x, y: target.y };
    }
  }

  return bestPos;
}

function buildBasicFallbackAI(): AIController {
  return {
    id: 'builtin_fallback_v1',
    name: 'Built-in Market Bot',

    pickGoddess(state, player, data, difficulty) {
      const enemy = getOpponent(player);
      const enemyFaction = state.players[enemy].faction;
      const availableFactions: Faction[] =
        difficulty === 'easy'
          ? [...FACTION_LIST]
          : FACTION_LIST.filter((f) => f !== enemyFaction);
      const pool = availableFactions.length > 0 ? availableFactions : [...FACTION_LIST];
      const chosenFaction = deterministicPick(
        pool,
        state.matchSeed + (player === 'p1' ? 17 : 53)
      );
      return data.goddessesByFaction[chosenFaction].id;
    },

    draftArmy(state, player, data) {
      const faction = state.players[player].faction ?? 'Appla';
      const tier: MatchTierId = state.rules.tier;
      const preset = getPresetFor(faction, tier);
      const check = validateDraft(state, player, preset.unitIds, data);
      if (check.ok) return [...preset.unitIds];

      // Safe greedy fallback if custom constraints change
      const cap = data.config.match_tiers[tier].funding_cap_usd;
      const maxSquads = data.config.match_tiers[tier].max_squads;
      const result: string[] = [];
      let spent = 0;
      const candidates = data.units.units
        .filter((u) => u.faction === faction && u.class !== 'Death Fodder')
        .sort((a, b) => b.cost - a.cost);
      for (const u of candidates) {
        if (result.length >= maxSquads) break;
        if (spent + u.cost <= cap) {
          result.push(u.id);
          spent += u.cost;
        }
      }
      return result;
    },

    deployUnits(state, player) {
      const rows = getDeployRows(state, player);
      const units = Object.values(state.units)
        .filter((u) => u.owner === player && u.alive)
        .sort((a, b) => {
          // Place 2x2 Signature first so it never gets crowded out
          if (a.footprint !== b.footprint) return a.footprint === '2x2' ? -1 : 1;
          if (a.roleCategory === 'goddess') return 1;
          if (b.roleCategory === 'goddess') return -1;
          return b.cost - a.cost;
        });

      const placements: Array<{ unitId: string; x: number; y: number }> = [];
      const occupied = new Set<string>();
      for (const existing of Object.values(state.units)) {
        if (!existing.alive) continue;
        for (const t of getFootprintTiles(existing.x, existing.y, existing.footprint)) {
          occupied.add(`${t.x},${t.y}`);
        }
      }

      const removeUnitFootprint = (u: UnitInstance) => {
        for (const t of getFootprintTiles(u.x, u.y, u.footprint)) {
          occupied.delete(`${t.x},${t.y}`);
        }
      };

      const isOpen = (x: number, y: number, fp: '1x1' | '2x2') => {
        for (const t of getFootprintTiles(x, y, fp)) {
          if (!rows.includes(t.y)) return false;
          if (!isPassableDeployTile(state, t.x, t.y)) return false;
          if (occupied.has(`${t.x},${t.y}`)) return false;
        }
        return true;
      };

      const markOccupied = (x: number, y: number, fp: '1x1' | '2x2') => {
        for (const t of getFootprintTiles(x, y, fp)) {
          occupied.add(`${t.x},${t.y}`);
        }
      };

      // Spread units evenly across West / Center / East flanks
      const flankOrder: FlankIndex[] = [1, 0, 2];
      units.forEach((u, idx) => {
        removeUnitFootprint(u);
        const targetFlank = u.roleCategory === 'goddess' ? 1 : flankOrder[idx % 3];
        const rowPrefs =
          u.unitClass === 'Tank' || u.unitClass === 'Soldier' || u.unitClass === 'Signature'
            ? player === 'p2'
              ? [2, 1, 0]
              : [state.rows - 3, state.rows - 2, state.rows - 1]
            : u.unitClass === 'Long Distance' || u.unitClass === 'Siege' || u.roleCategory === 'goddess'
              ? player === 'p2'
                ? [0, 1, 2]
                : [state.rows - 1, state.rows - 2, state.rows - 3]
              : player === 'p2'
                ? [1, 2, 0]
                : [state.rows - 2, state.rows - 3, state.rows - 1];

        const [cStart, cEnd] = state.flankColumns[targetFlank];
        const colsPreferred: number[] = [];
        const mid = Math.floor((cStart + cEnd) / 2);
        for (let offset = 0; offset <= state.cols; offset++) {
          if (mid + offset <= cEnd) colsPreferred.push(mid + offset);
          if (offset > 0 && mid - offset >= cStart) colsPreferred.push(mid - offset);
        }
        for (let x = 0; x < state.cols; x++) {
          if (!colsPreferred.includes(x)) colsPreferred.push(x);
        }

        let placed = false;
        for (const y of rowPrefs) {
          for (const x of colsPreferred) {
            if (isOpen(x, y, u.footprint)) {
              if (x !== u.x || y !== u.y) {
                placements.push({ unitId: u.instanceId, x, y });
              }
              markOccupied(x, y, u.footprint);
              placed = true;
              break;
            }
          }
          if (placed) break;
        }
        if (!placed) {
          markOccupied(u.x, u.y, u.footprint);
        }
      });

      return placements;
    },

    chooseNextAction(state, player, data, difficulty) {
      const ps = state.players[player];

      // 1. Handle ProPilot mandatory prompt
      if (ps.proPilotPromptPending) {
        const prompt = ps.proPilotPromptPending;
        if (difficulty !== 'easy' && ps.hype >= prompt.perUnitCost) {
          return {
            type: 'RESOLVE_PROPILOT',
            player,
            payUnitIds:
              ps.hype >= prompt.unitInstanceIds.length * prompt.perUnitCost
                ? prompt.unitInstanceIds
                : [prompt.unitInstanceIds[0]],
          };
        }
        return { type: 'RESOLVE_PROPILOT', player, payUnitIds: [] };
      }

      // 2. Activate Hyperscale Form when affordable (free action, 0 CP)
      const goddess = findPlayerGoddess(state, player);
      if (
        goddess &&
        !goddess.isHyperscale &&
        !isUnitStunned(goddess) &&
        !isUnitFrozen(goddess) &&
        ps.hype >= HYPERSCALE_COST
      ) {
        return { type: 'ACTIVATE_HYPERSCALE', player };
      }

      // 3. Cast a simple high-value Goddess active if affordable (standard / quant_pro)
      if (goddess && difficulty !== 'easy' && !isUnitStunned(goddess) && !isUnitFrozen(goddess)) {
        const gDef = data.goddessesById[goddess.defId];
        if (gDef) {
          const gFlank = getUnitPrimaryFlank(goddess, state.flankColumns);
          for (const skill of gDef.active_skills) {
            const alreadyCast = state.events.some(
              (e) => e.turn === state.turnNumber && e.player === player && e.skillId === skill.id
            );
            if (alreadyCast) continue;
            const cost = getEffectiveGoddessSkillCost(state, player, skill.id, skill);
            if (skill.disabled_during_closing_bell && state.closingBellActive) continue;
            if (ps.hype < cost) continue;
            if (skill.id === 'APP-SKL-1' || skill.id === 'ALP-SKL-1' || skill.id === 'MET-SKL-1') {
              const alliesInFlank = Object.values(state.units).filter(
                (u) =>
                  u.owner === player &&
                  isUnitActiveOnBoard(u) &&
                  getUnitPrimaryFlank(u, state.flankColumns) === gFlank
              ).length;
              if (alliesInFlank >= 2 && ps.hype >= cost + 1) {
                return {
                  type: 'USE_SKILL',
                  player,
                  actorId: goddess.instanceId,
                  skillId: skill.id,
                };
              }
            }
            if (skill.id === 'APP-SKL-3' || skill.id === 'MET-SKL-3') {
              const enemy = getOpponent(player);
              const flankCounts: [number, number, number] = [0, 0, 0];
              for (const u of Object.values(state.units)) {
                if (u.owner === enemy && isUnitActiveOnBoard(u)) {
                  flankCounts[getUnitPrimaryFlank(u, state.flankColumns)]++;
                }
              }
              const bestFlank = ([0, 1, 2] as FlankIndex[]).sort(
                (a, b) => flankCounts[b] - flankCounts[a]
              )[0];
              if (flankCounts[bestFlank] >= 2) {
                return {
                  type: 'USE_SKILL',
                  player,
                  actorId: goddess.instanceId,
                  skillId: skill.id,
                  targetFlank: bestFlank,
                };
              }
            }
          }
        }
      }

      // 4. Gather active units that can spend CP in their flank
      const myUnits = Object.values(state.units).filter(
        (u) => u.owner === player && isUnitActiveOnBoard(u) && !u.hasActivatedThisTurn
      );

      // 4a. Check immediate attacks with best expected damage / lethal priority
      let bestAttack: { unit: UnitInstance; targetId: string; score: number } | null = null;
      for (const unit of myUnits) {
        const flank = getUnitPrimaryFlank(unit, state.flankColumns);
        if (ps.flankCp[flank] < 1) continue;
        if (unit.hasAttackedThisTurn) continue;
        const targets = getAttackableTargets(state, unit.instanceId);
        for (const fc of targets) {
          if (!fc.canAttack) continue;
          const t = state.units[fc.targetId];
          if (!t) continue;
          const lethalBonus = fc.isLethal ? 40 : 0;
          const goddessBonus = t.roleCategory === 'goddess' ? 25 : 0;
          const score =
            fc.expectedDamage * (fc.hitPct / 100) + lethalBonus + goddessBonus + (unit.roleCategory === 'goddess' ? -4 : 0);
          if (!bestAttack || score > bestAttack.score) {
            bestAttack = { unit, targetId: t.instanceId, score };
          }
        }
      }

      if (bestAttack) {
        return {
          type: 'ATTACK',
          player,
          attackerId: bestAttack.unit.instanceId,
          targetId: bestAttack.targetId,
        };
      }

      // 4b. Optional signature/daemon spawn skill if affordable
      for (const unit of myUnits) {
        if (isUnitStunned(unit) || isUnitFrozen(unit) || unit.hijackedBy) continue;
        const sigSkill = getUnitSignatureOrExecSkillId(unit);
        if (sigSkill === 'MET-SIG-ACT' && ps.hype >= 8 && difficulty !== 'easy') {
          const alreadyCast = state.events.some(
            (e) => e.turn === state.turnNumber && e.player === player && e.skillId === sigSkill
          );
          if (alreadyCast) continue;
          const missingFlanks = ([0, 1, 2] as FlankIndex[]).filter(
            (f) =>
              !Object.values(state.units).some(
                (u) =>
                  u.owner === player &&
                  isUnitActiveOnBoard(u) &&
                  u.defId === 'MET-TOK-1' &&
                  getUnitPrimaryFlank(u, state.flankColumns) === f
              )
          ).length;
          if (missingFlanks > 0) {
            return {
              type: 'USE_SKILL',
              player,
              actorId: unit.instanceId,
              skillId: sigSkill,
            };
          }
        }
      }

      // 4c. Move an unmoved unit toward nearest unowned Exchange Point or visible enemy
      let bestMove: { unit: UnitInstance; toX: number; toY: number; gain: number } | null = null;
      for (const unit of myUnits) {
        const flank = getUnitPrimaryFlank(unit, state.flankColumns);
        if (ps.flankCp[flank] < 1) continue;
        if (unit.hasMovedThisTurn || isUnitLockedFromMoving(unit)) continue;
        const goal = findBestExchangeOrEnemyTarget(state, unit, player);
        if (!goal) continue;

        const currentDist = manhattanDistance({ x: unit.x, y: unit.y }, goal);
        const moves = getLegalMoves(state, unit.instanceId);
        for (const m of moves) {
          if (m.x === unit.x && m.y === unit.y) continue;
          const nextDist = manhattanDistance({ x: m.x, y: m.y }, goal);
          let score = currentDist - nextDist;
          // Reward stepping onto an unowned exchange point
          const landingTiles = getFootprintTiles(m.x, m.y, unit.footprint);
          for (const lt of landingTiles) {
            const ep = state.exchangePoints.find(
              (e) => e.owner !== player && e.tiles.some((t) => t.x === lt.x && t.y === lt.y)
            );
            if (ep) score += 6;
          }
          // Prefer staying out of flank crossing toll unless worthwhile
          if (m.crossesFlank) score -= 0.5;
          if (score > 0 && (!bestMove || score > bestMove.gain)) {
            bestMove = { unit, toX: m.x, toY: m.y, gain: score };
          }
        }
      }

      if (bestMove) {
        return {
          type: 'MOVE',
          player,
          unitId: bestMove.unit.instanceId,
          toX: bestMove.toX,
          toY: bestMove.toY,
        };
      }

      return { type: 'END_TURN', player };
    },
  };
}

let activeAIController: AIController = buildBasicFallbackAI();
let customAIRegistered = false;
let aiLoadPromise: Promise<AIController> | null = null;

export function registerAIController(ctrl: AIController): void {
  activeAIController = ctrl;
  customAIRegistered = true;
}

export function getAIController(): AIController {
  return activeAIController;
}

export function ensureAIControllerLoaded(): Promise<AIController> {
  if (customAIRegistered) {
    return Promise.resolve(activeAIController);
  }
  if (!aiLoadPromise) {
    aiLoadPromise = import('../ai')
      .then((mod) => {
        if (!customAIRegistered && typeof mod.registerNasdaqiaAI === 'function') {
          mod.registerNasdaqiaAI();
        }
        return activeAIController;
      })
      .catch(() => activeAIController);
  }
  return aiLoadPromise;
}

export function resetToFallbackAI(): void {
  activeAIController = buildBasicFallbackAI();
  customAIRegistered = false;
  aiLoadPromise = null;
}
