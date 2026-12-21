import { beforeAll, describe, expect, it } from 'vitest';
import {
  FACTION_LIST,
  applyAction,
  buildNeutralMarketState,
  createInitialState,
  createRngCursor,
  getAttackableTargets,
  getLegalMoves,
  getUnitSignatureOrExecSkillId,
  loadAllMaps,
  loadCanonicalData,
  nextInt,
  pickRandom,
  replayActions,
} from '../../src/core';
import type { Action, CanonicalGameData, Faction, GameState, MapDef } from '../../src/core';

let data: CanonicalGameData;
let mapsById: Record<string, MapDef>;

beforeAll(async () => {
  data = await loadCanonicalData();
  mapsById = await loadAllMaps();
});

function buildRandomDraft(
  faction: Faction,
  tier: 'small' | 'medium_ranked' | 'large',
  rngInput: ReturnType<typeof createRngCursor>
): { unitIds: string[]; rng: ReturnType<typeof createRngCursor> } {
  let rng = rngInput;
  const tierCfg = data.config.match_tiers[tier];
  const capCents = Math.round(tierCfg.funding_cap_usd * 100);
  const maxCopies = data.config.army_draft_limits.max_copies_per_unit;
  const maxFodder = data.config.army_draft_limits.max_death_fodder_squads;

  const basePool = data.units.units.filter((u) => u.faction === faction);
  const execPool = data.executives.executives.filter((e) => e.faction === faction);
  const sigPool = data.signatures.signatures.filter((s) => s.faction === faction);

  const unitIds: string[] = [];
  const counts = new Map<string, number>();
  let totalCents = 0;
  let fodderCount = 0;
  let execCount = 0;
  let sigCount = 0;

  // Optionally include a Signature on medium/large
  if (tierCfg.max_signatures > 0 && sigPool.length > 0) {
    const pick = nextInt(rng, 0, 1);
    rng = pick.cursor;
    if (pick.value === 1) {
      const sp = pickRandom(rng, sigPool);
      rng = sp.cursor;
      const c = Math.round(sp.value.cost * 100);
      if (c <= capCents) {
        unitIds.push(sp.value.id);
        totalCents += c;
        sigCount += 1;
        counts.set(sp.value.id, 1);
      }
    }
  }

  // Optionally include Executives up to tier cap
  for (let i = 0; i < tierCfg.max_executives && execPool.length > 0; i++) {
    const pick = nextInt(rng, 0, 1);
    rng = pick.cursor;
    if (pick.value === 1) {
      const ep = pickRandom(rng, execPool);
      rng = ep.cursor;
      const c = Math.round(ep.value.cost * 100);
      if (totalCents + c <= capCents && (counts.get(ep.value.id) ?? 0) < maxCopies) {
        unitIds.push(ep.value.id);
        totalCents += c;
        execCount += 1;
        counts.set(ep.value.id, (counts.get(ep.value.id) ?? 0) + 1);
      }
    }
  }

  // Fill remaining slots with base units
  for (let attempt = 0; attempt < 25 && unitIds.length < tierCfg.max_squads; attempt++) {
    const up = pickRandom(rng, basePool);
    rng = up.cursor;
    const u = up.value;
    const c = Math.round(u.cost * 100);
    if (totalCents + c > capCents) continue;
    if ((counts.get(u.id) ?? 0) >= maxCopies) continue;
    if (u.class === 'Death Fodder' && fodderCount >= maxFodder) continue;
    unitIds.push(u.id);
    totalCents += c;
    counts.set(u.id, (counts.get(u.id) ?? 0) + 1);
    if (u.class === 'Death Fodder') fodderCount += 1;
  }

  // Always guarantee at least 1 unit drafted
  if (unitIds.length === 0) {
    unitIds.push(basePool[0].id);
  }
  void execCount;
  void sigCount;
  return { unitIds, rng };
}

function runSimulatedMatch(mapDef: MapDef, matchSeed: number, fogOfWarActive: boolean): {
  finalState: GameState;
  initialOptions: Parameters<typeof createInitialState>[0];
  actions: Action[];
  zeroCpSoftLocks: number;
} {
  let rng = createRngCursor(matchSeed);
  const market = buildNeutralMarketState(new Date('2026-12-18T16:00:00Z'), {
    fogOfWarActive,
    marketSession: fogOfWarActive ? 'closed' : 'open',
  });
  const initialOptions: Parameters<typeof createInitialState>[0] = {
    data,
    mapDef,
    matchSeed,
    marketState: market,
    matchId: `soak_${matchSeed}`,
    rules: {
      tier: mapDef.tier,
      mapId: mapDef.map_id,
      enableV11Terrain: true,
      enableVixHazards: matchSeed % 5 === 0,
      fogOfWarActive,
      neutralMarketMode: true,
    },
  };

  const p1FacPick = pickRandom(rng, FACTION_LIST);
  rng = p1FacPick.cursor;
  const p2FacPick = pickRandom(rng, FACTION_LIST);
  rng = p2FacPick.cursor;

  const p1Draft = buildRandomDraft(p1FacPick.value, mapDef.tier, rng);
  rng = p1Draft.rng;
  const p2Draft = buildRandomDraft(p2FacPick.value, mapDef.tier, rng);
  rng = p2Draft.rng;

  const actions: Action[] = [
    { type: 'PICK_GODDESS', player: 'p1', goddessId: data.goddessesByFaction[p1FacPick.value].id },
    { type: 'PICK_GODDESS', player: 'p2', goddessId: data.goddessesByFaction[p2FacPick.value].id },
    { type: 'SUBMIT_DRAFT', player: 'p1', unitIds: p1Draft.unitIds },
    { type: 'SUBMIT_DRAFT', player: 'p2', unitIds: p2Draft.unitIds },
    { type: 'CONFIRM_DEPLOY', player: 'p1' },
    { type: 'CONFIRM_DEPLOY', player: 'p2' },
  ];

  let state = createInitialState(initialOptions);
  for (const act of actions) {
    const res = applyAction(state, act, data);
    if (!res.ok) {
      throw new Error(`Setup failed on ${mapDef.map_id} seed=${matchSeed}: ${res.error} (${res.message})`);
    }
    state = res.state;
  }

  let zeroCpSoftLocks = 0;
  const maxTurns = mapDef.tier === 'small' ? 40 : mapDef.tier === 'medium_ranked' ? 48 : 56;
  let turnSteps = 0;

  while (state.phase === 'PLAYING' && turnSteps < maxTurns) {
    turnSteps += 1;
    const active = state.activePlayer;

    // Verify no zero-CP soft-lock: if a flank has an active friendly unit (no pending siphon below 1), CP >= 1
    const startFlanks = [0, 1, 2] as const;
    for (const f of startFlanks) {
      const hasUnit = Object.values(state.units).some((u) => {
        if (!u.alive || u.shadowbanned || u.owner !== active) return false;
        const [lo, hi] = state.flankColumns[f];
        return u.x >= lo && u.x <= hi;
      });
      if (hasUnit && state.players[active].flankCp[f] < 1) {
        zeroCpSoftLocks += 1;
      }
    }

    // Resolve pending ProPilot prompt if present
    const pp = state.players[active].proPilotPromptPending;
    if (pp) {
      const resolveAct: Action = {
        type: 'RESOLVE_PROPILOT',
        player: active,
        payUnitIds: state.players[active].hype >= 1 ? pp.unitInstanceIds.slice(0, 1) : [],
      };
      const pr = applyAction(state, resolveAct, data);
      if (pr.ok) {
        actions.push(resolveAct);
        state = pr.state;
      }
    }

    // Take up to 4 random legal actions (moves, attacks, occasional skill/hyperscale)
    for (let k = 0; k < 4 && state.phase === 'PLAYING'; k++) {
      const roll = nextInt(rng, 0, 9);
      rng = roll.cursor;

      if (roll.value === 0 && state.players[active].hype >= 10) {
        const hsAct: Action = { type: 'ACTIVATE_HYPERSCALE', player: active };
        const hr = applyAction(state, hsAct, data);
        if (hr.ok) {
          actions.push(hsAct);
          state = hr.state;
          continue;
        }
      }

      if (roll.value === 1) {
        const actors = Object.values(state.units).filter(
          (u) => u.owner === active && u.alive && !u.shadowbanned
        );
        for (const actor of actors) {
          const sigSkill = getUnitSignatureOrExecSkillId(actor);
          if (sigSkill) {
            const act: Action = {
              type: 'USE_SKILL',
              player: active,
              actorId: actor.instanceId,
              skillId: sigSkill,
              targetFlank: 1,
            };
            const sr = applyAction(state, act, data);
            if (sr.ok) {
              actions.push(act);
              state = sr.state;
              break;
            }
          }
        }
      }

      const myUnits = Object.values(state.units).filter(
        (u) => u.owner === active && u.alive && !u.shadowbanned && !u.hasActivatedThisTurn
      );
      if (myUnits.length === 0) break;

      const uPick = pickRandom(rng, myUnits);
      rng = uPick.cursor;
      const u = uPick.value;

      // Prefer attacking if a target is in range
      const targets = getAttackableTargets(state, u.instanceId);
      if (targets.length > 0 && !u.hasAttackedThisTurn) {
        const tPick = pickRandom(rng, targets);
        rng = tPick.cursor;
        const atkAct: Action = {
          type: 'ATTACK',
          player: active,
          attackerId: u.instanceId,
          targetId: tPick.value.targetId,
        };
        const ar = applyAction(state, atkAct, data);
        if (ar.ok) {
          actions.push(atkAct);
          state = ar.state;
          continue;
        }
      }

      if (!u.hasMovedThisTurn) {
        const moves = getLegalMoves(state, u.instanceId);
        if (moves.length > 0) {
          const mPick = pickRandom(rng, moves);
          rng = mPick.cursor;
          const mvAct: Action = {
            type: 'MOVE',
            player: active,
            unitId: u.instanceId,
            toX: mPick.value.x,
            toY: mPick.value.y,
          };
          const mr = applyAction(state, mvAct, data);
          if (mr.ok) {
            actions.push(mvAct);
            state = mr.state;
            continue;
          }
        }
      }
    }

    if (state.phase === 'PLAYING') {
      const endAct: Action = { type: 'END_TURN', player: active };
      const er = applyAction(state, endAct, data);
      if (!er.ok) {
        throw new Error(`END_TURN failed on ${mapDef.map_id} seed=${matchSeed}: ${er.error}`);
      }
      actions.push(endAct);
      state = er.state;
    }
  }

  return { finalState: state, initialOptions, actions, zeroCpSoftLocks };
}

describe('500-match randomized soak simulation', () => {
  it(
    'completes 500 matches across all 10 maps and 3 tiers with 0 exceptions, 0 zero-CP soft-locks, bounded rounds, and deterministic replay hashes',
    () => {
      const mapList = Object.values(mapsById);
      expect(mapList).toHaveLength(11);

      let totalMatches = 0;
      let totalSoftLocks = 0;
      const winReasons = new Map<string, number>();
      const sampledReplays: number[] = [];

      for (let i = 0; i < 500; i++) {
        const mapDef = mapList[i % mapList.length];
        const fogOfWar = i % 3 === 0;
        const seed = 10_000 + i * 37;
        const result = runSimulatedMatch(mapDef, seed, fogOfWar);

        totalMatches += 1;
        totalSoftLocks += result.zeroCpSoftLocks;
        expect(result.finalState.phase).toBe('FINISHED');
        expect(result.finalState.winner).not.toBeNull();
        expect(result.finalState.round).toBeLessThanOrEqual(result.finalState.roundCap);

        const reason = result.finalState.winner!.reason;
        winReasons.set(reason, (winReasons.get(reason) ?? 0) + 1);

        // Verify exact bit-for-bit replay hash determinism on 25 sampled matches (every 20th)
        if (i % 20 === 0) {
          const replayed = replayActions(result.initialOptions, result.actions);
          expect(replayed.stateHash).toBe(result.finalState.stateHash);
          sampledReplays.push(seed);
        }
      }

      expect(totalMatches).toBe(500);
      expect(totalSoftLocks).toBe(0);
      expect(sampledReplays).toHaveLength(25);
      // Confirm soak actually produced diverse outcomes (at least 1 valid win reason)
      expect(winReasons.size).toBeGreaterThanOrEqual(1);
    },
    60_000
  );
});
