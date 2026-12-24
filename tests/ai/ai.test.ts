/**
 * Nasdaqia Tactics Online v1 — AI Engine & Daily Challenge Test Suite
 *
 * Verifies:
 * 1. Market-aware Goddess picking & counter-picking across difficulties.
 * 2. Legal army drafting across all 3 tiers × 5 Goddesses × 3 difficulties.
 * 3. Clean collision-free sequential PLACE_UNIT deployment across all 9 maps (incl. 2×2 Signatures).
 * 4. Forecast of War fairness (no cheat-targeting concealed enemies).
 * 5. Active skill guards (Closing Bell heal ban, start-of-turn-only, Sunset <30% HP, Hyperscale 0H guard).
 * 6. Daily Market Challenge determinism, variety, draft legality, and streak persistence.
 * 7. Multi-difficulty benchmark: Quant-Pro vs Easy (24 matches alternating P1/P2 seats).
 */

import { beforeAll, describe, expect, it } from 'vitest';
import {
  FACTION_LIST,
  FACTION_TO_KEY,
  HYPERSCALE_COST,
  SKILL_IDS,
  applyAction,
  buildNeutralMarketState,
  createInitialState,
  findPlayerGoddess,
  getAttackableTargets,
  getUnitPrimaryFlank,
  loadAllMaps,
  loadCanonicalData,
  validateDraft,
} from '../../src/core';
import type {
  CanonicalGameData,
  Faction,
  GameState,
  MapDef,
  MarketState,
  MatchTierId,
  PlayerId,
  StorageLike,
} from '../../src/core';
import {
  DAILY_CHALLENGE_STORAGE_KEY,
  createDailyChallenge,
  getDailyChallengeStatus,
  nasdaqiaAIController,
  recordDailyChallengeWin,
  registerNasdaqiaAI,
} from '../../src/ai';
import { getAIController, resetToFallbackAI } from '../../src/state/aiBridge';
import type { AIDifficulty } from '../../src/state/aiBridge';

let data: CanonicalGameData;
let maps: Record<string, MapDef>;

const TIER_MAP_IDS: Record<MatchTierId, string> = {
  small: 'small_silicon_strip',
  medium_ranked: 'medium_ipo_trading_floor',
  large: 'large_wall_street_corridor',
};

function makeMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
}

function makeMarketState(overrides?: {
  marketDate?: string;
  fogOfWar?: boolean;
  vixClose?: number;
  vixRegime?: MarketState['vix']['regime'];
  changes?: Partial<Record<Faction, number>>;
}): MarketState {
  const base = buildNeutralMarketState(new Date('2026-12-18T18:00:00Z'), {
    fogOfWarActive: overrides?.fogOfWar ?? false,
    marketSession: overrides?.fogOfWar ? 'closed' : 'open',
  });
  base.market_date = overrides?.marketDate ?? '2026-12-18';
  if (overrides?.vixClose !== undefined) base.vix.close = overrides.vixClose;
  if (overrides?.vixRegime !== undefined) base.vix.regime = overrides.vixRegime;
  if (overrides?.changes) {
    for (const [f, pct] of Object.entries(overrides.changes) as Array<[Faction, number]>) {
      const k = FACTION_TO_KEY[f];
      base.tickers[k].daily_change_pct = pct;
      base.tickers[k].buff_tier =
        pct >= 3 ? 'bull_surge' : pct >= 0.75 ? 'green_day' : pct <= -3 ? 'bear_crash' : pct <= -0.75 ? 'red_day' : 'neutral_day';
    }
  }
  return base;
}

function playMatch(options: {
  tier: MatchTierId;
  mapId: string;
  seed: number;
  p1Difficulty: AIDifficulty;
  p2Difficulty: AIDifficulty;
  p1Faction?: Faction;
  p2Faction?: Faction;
  fogOfWar?: boolean;
  marketState?: MarketState;
  maxActions?: number;
}): { state: GameState; actionsTaken: number; illegalCount: number } {
  const mapDef = maps[options.mapId];
  const ms = options.marketState ?? makeMarketState({ fogOfWar: options.fogOfWar ?? false });
  let state = createInitialState({
    data,
    mapDef,
    matchSeed: options.seed,
    marketState: ms,
    rules: {
      tier: options.tier,
      mapId: options.mapId,
      fogOfWarActive: options.fogOfWar ?? false,
      neutralMarketMode: !options.marketState,
      p1StartingFaction: options.p1Faction,
      p2StartingFaction: options.p2Faction,
    },
  });

  // Goddess pick
  const p1G = nasdaqiaAIController.pickGoddess(state, 'p1', data, options.p1Difficulty);
  let res = applyAction(state, { type: 'PICK_GODDESS', player: 'p1', goddessId: p1G }, data);
  expect(res.ok).toBe(true);
  state = res.state;

  const p2G = nasdaqiaAIController.pickGoddess(state, 'p2', data, options.p2Difficulty);
  res = applyAction(state, { type: 'PICK_GODDESS', player: 'p2', goddessId: p2G }, data);
  expect(res.ok).toBe(true);
  state = res.state;

  // Draft
  const p1Draft = nasdaqiaAIController.draftArmy(state, 'p1', data, options.p1Difficulty);
  res = applyAction(state, { type: 'SUBMIT_DRAFT', player: 'p1', unitIds: p1Draft }, data);
  expect(res.ok).toBe(true);
  state = res.state;

  const p2Draft = nasdaqiaAIController.draftArmy(state, 'p2', data, options.p2Difficulty);
  res = applyAction(state, { type: 'SUBMIT_DRAFT', player: 'p2', unitIds: p2Draft }, data);
  expect(res.ok).toBe(true);
  state = res.state;

  // Deploy
  for (const pid of ['p1', 'p2'] as PlayerId[]) {
    const diff = pid === 'p1' ? options.p1Difficulty : options.p2Difficulty;
    const placements = nasdaqiaAIController.deployUnits(state, pid, data, diff);
    for (const pl of placements) {
      const r = applyAction(state, { type: 'PLACE_UNIT', player: pid, ...pl }, data);
      if (!r.ok) {
        throw new Error(`Deploy failed for ${pid} on ${options.mapId}: ${r.error} ${r.message}`);
      }
      state = r.state;
    }
    const conf = applyAction(state, { type: 'CONFIRM_DEPLOY', player: pid }, data);
    expect(conf.ok).toBe(true);
    state = conf.state;
  }

  let actionsTaken = 0;
  let illegalCount = 0;
  const maxActions = options.maxActions ?? 1200;

  while (state.phase === 'PLAYING' && actionsTaken < maxActions) {
    const actor = state.activePlayer;
    const diff = actor === 'p1' ? options.p1Difficulty : options.p2Difficulty;
    const action = nasdaqiaAIController.chooseNextAction(state, actor, data, diff);
    const r = applyAction(state, action, data);
    actionsTaken += 1;
    if (!r.ok) {
      illegalCount += 1;
      const endRes = applyAction(state, { type: 'END_TURN', player: actor }, data);
      expect(endRes.ok).toBe(true);
      state = endRes.state;
    } else {
      state = r.state;
    }
  }

  return { state, actionsTaken, illegalCount };
}

beforeAll(async () => {
  data = await loadCanonicalData();
  maps = await loadAllMaps();
});

describe('Nasdaqia Tactical AI v1 — Registration & Bridge', () => {
  it('registers cleanly with aiBridge', () => {
    registerNasdaqiaAI();
    expect(getAIController().id).toBe('nasdaqia_tactical_ai_v1');
    resetToFallbackAI();
    expect(getAIController().id).toBe('builtin_fallback_v1');
    registerNasdaqiaAI();
  });
});

describe('DraftAI — Goddess Pick, Legal Drafting & Collision-Free Deployment', () => {
  it('picks high-beta aggro on bull_surge and defensive control on bear_crash', () => {
    const bullMarket = makeMarketState({
      changes: { Nivi: 5.2, Metty: 4.1, Alpha: 0.2, Appla: 0.1, Micro: -0.2 },
    });
    const bullState = createInitialState({
      data,
      mapDef: maps.medium_ranked ? maps.medium_ranked : maps.medium_ipo_trading_floor,
      matchSeed: 101,
      marketState: bullMarket,
    });
    const bullPick = nasdaqiaAIController.pickGoddess(bullState, 'p1', data, 'quant_pro');
    expect(['NIV-GOD-1', 'MET-GOD-1']).toContain(bullPick);

    const bearMarket = makeMarketState({
      vixClose: 34,
      vixRegime: 'panic',
      changes: { Nivi: -4.5, Metty: -5.1, Alpha: -2.0, Appla: 0.1, Micro: 0.2 },
    });
    const bearState = createInitialState({
      data,
      mapDef: maps.medium_ipo_trading_floor,
      matchSeed: 202,
      marketState: bearMarket,
    });
    const bearPick = nasdaqiaAIController.pickGoddess(bearState, 'p1', data, 'quant_pro');
    expect(['APP-GOD-1', 'MIC-GOD-1']).toContain(bearPick);
  });

  it('produces 100% legal drafts across all 3 tiers × 5 Goddesses × 3 difficulties', () => {
    const tiers: MatchTierId[] = ['small', 'medium_ranked', 'large'];
    const difficulties: AIDifficulty[] = ['easy', 'standard', 'quant_pro'];

    for (const tier of tiers) {
      const mapDef = maps[TIER_MAP_IDS[tier]];
      for (const faction of FACTION_LIST) {
        for (const diff of difficulties) {
          let state = createInitialState({
            data,
            mapDef,
            matchSeed: 1234 + faction.charCodeAt(0) + tier.length,
            marketState: makeMarketState(),
            rules: { tier, mapId: mapDef.map_id },
          });
          const gId = data.goddessesByFaction[faction].id;
          state = applyAction(state, { type: 'PICK_GODDESS', player: 'p1', goddessId: gId }, data).state;
          state = applyAction(state, { type: 'PICK_GODDESS', player: 'p2', goddessId: 'MIC-GOD-1' }, data).state;

          const draft = nasdaqiaAIController.draftArmy(state, 'p1', data, diff);
          const check = validateDraft(state, 'p1', draft, data);
          expect(check.ok, `${tier}/${faction}/${diff}: ${check.message}`).toBe(true);
          expect(draft.length).toBeGreaterThanOrEqual(3);

          const tierCfg = data.config.match_tiers[tier];
          expect(check.execCount).toBeLessThanOrEqual(tierCfg.max_executives);
          expect(check.sigCount).toBeLessThanOrEqual(tierCfg.max_signatures);
          expect(check.deathFodderCount).toBeLessThanOrEqual(data.config.army_draft_limits.max_death_fodder_squads);
          expect(check.totalCostUsd).toBeLessThanOrEqual(tierCfg.funding_cap_usd);
        }
      }
    }
  });

  it('deploys with ZERO OCCUPIED errors across ALL 12 maps (incl. 2×2 Signatures & Holiday Boards)', () => {
    const allMapIds = data.mapIndex.maps.map((m) => m.map_id);
    expect(allMapIds).toHaveLength(12);

    for (let i = 0; i < allMapIds.length; i++) {
      const mapId = allMapIds[i];
      const mapDef = maps[mapId];
      const p1Faction = FACTION_LIST[i % FACTION_LIST.length];
      const p2Faction = FACTION_LIST[(i + 2) % FACTION_LIST.length];

      let state = createInitialState({
        data,
        mapDef,
        matchSeed: 7000 + i * 37,
        marketState: makeMarketState(),
        rules: { tier: mapDef.tier, mapId },
      });
      state = applyAction(state, { type: 'PICK_GODDESS', player: 'p1', goddessId: data.goddessesByFaction[p1Faction].id }, data).state;
      state = applyAction(state, { type: 'PICK_GODDESS', player: 'p2', goddessId: data.goddessesByFaction[p2Faction].id }, data).state;

      const d1 = nasdaqiaAIController.draftArmy(state, 'p1', data, 'quant_pro');
      const d2 = nasdaqiaAIController.draftArmy(state, 'p2', data, 'quant_pro');
      state = applyAction(state, { type: 'SUBMIT_DRAFT', player: 'p1', unitIds: d1 }, data).state;
      state = applyAction(state, { type: 'SUBMIT_DRAFT', player: 'p2', unitIds: d2 }, data).state;

      expect(state.phase).toBe('DEPLOY');

      for (const pid of ['p1', 'p2'] as PlayerId[]) {
        const placements = nasdaqiaAIController.deployUnits(state, pid, data, 'quant_pro');
        for (const pl of placements) {
          const r = applyAction(state, { type: 'PLACE_UNIT', player: pid, ...pl }, data);
          expect(r.ok, `${mapId}/${pid}/${pl.unitId}->(${pl.x},${pl.y}): ${r.ok ? '' : `${r.error}: ${r.message}`}`).toBe(true);
          state = r.state;
        }

        // Verify Goddess protected in back row
        const g = findPlayerGoddess(state, pid)!;
        const backRow = pid === 'p2' ? 0 : state.rows - 1;
        expect(g.y, `${mapId}/${pid} Goddess should anchor back row`).toBe(backRow);

        // Verify any 2x2 Signature lies cleanly within a single flank
        for (const u of Object.values(state.units)) {
          if (u.owner === pid && u.footprint === '2x2') {
            const leftFlank = getUnitPrimaryFlank(u, state.flankColumns);
            const rightFlank = getUnitPrimaryFlank({ x: u.x + 1 }, state.flankColumns);
            expect(leftFlank, `${mapId}/${pid} 2x2 Signature split flank`).toBe(rightFlank);
          }
        }
      }
    }
  });
});

describe('TacticalAI — FoW Fairness & Rule Guards', () => {
  it('never cheat-targets concealed enemies under Forecast of War', () => {
    const mapDef = maps.small_silicon_strip;
    let state = createInitialState({
      data,
      mapDef,
      matchSeed: 42,
      marketState: makeMarketState({ fogOfWar: true }),
      rules: { tier: 'small', mapId: mapDef.map_id, fogOfWarActive: true },
    });
    state = applyAction(state, { type: 'PICK_GODDESS', player: 'p1', goddessId: 'ALP-GOD-1' }, data).state;
    state = applyAction(state, { type: 'PICK_GODDESS', player: 'p2', goddessId: 'MET-GOD-1' }, data).state;
    state = applyAction(state, { type: 'SUBMIT_DRAFT', player: 'p1', unitIds: ['ALP-RNG-3', 'ALP-SOL-1'] }, data).state;
    state = applyAction(state, { type: 'SUBMIT_DRAFT', player: 'p2', unitIds: ['MET-SOL-1'] }, data).state;
    state = applyAction(state, { type: 'CONFIRM_DEPLOY', player: 'p1' }, data).state;
    state = applyAction(state, { type: 'CONFIRM_DEPLOY', player: 'p2' }, data).state;

    // Position P2 far out of P1's sightline with plenty of Hype on P1 for Page Two Banishment
    const concealedState: GameState = {
      ...state,
      players: {
        ...state.players,
        p1: { ...state.players.p1, hype: 10 },
      },
      units: {
        ...state.units,
        p1_goddess: { ...state.units.p1_goddess, x: 7, y: 15 },
        p1_u1: { ...state.units.p1_u1, x: 7, y: 14 },
        p2_goddess: { ...state.units.p2_goddess, x: 0, y: 0 },
        p2_u1: { ...state.units.p2_u1, x: 1, y: 0 },
      },
    };

    const action = nasdaqiaAIController.chooseNextAction(concealedState, 'p1', data, 'quant_pro');
    expect(action.type).not.toBe('ATTACK');
    if (action.type === 'USE_SKILL') {
      expect(action.skillId).not.toBe(SKILL_IDS.PAGE_TWO_BANISHMENT);
    }
    expect(getAttackableTargets(concealedState, 'p1_u1')).toHaveLength(0);
  });

  it('respects Closing Bell healing ban and triggers Alpha Active Sunset below 30% HP', () => {
    const mapDef = maps.small_silicon_strip;
    let state = createInitialState({
      data,
      mapDef,
      matchSeed: 99,
      marketState: makeMarketState({ fogOfWar: false }),
      rules: { tier: 'small', mapId: mapDef.map_id, fogOfWarActive: false },
    });
    state = applyAction(state, { type: 'PICK_GODDESS', player: 'p1', goddessId: 'APP-GOD-1' }, data).state;
    state = applyAction(state, { type: 'PICK_GODDESS', player: 'p2', goddessId: 'MET-GOD-1' }, data).state;
    state = applyAction(state, { type: 'SUBMIT_DRAFT', player: 'p1', unitIds: ['APP-SOL-2'] }, data).state;
    state = applyAction(state, { type: 'SUBMIT_DRAFT', player: 'p2', unitIds: ['MET-SOL-2'] }, data).state;
    state = applyAction(state, { type: 'CONFIRM_DEPLOY', player: 'p1' }, data).state;
    state = applyAction(state, { type: 'CONFIRM_DEPLOY', player: 'p2' }, data).state;

    // Closing Bell active with heavily wounded Appla Goddess -> must NOT cast Product Launch
    const cbState: GameState = {
      ...state,
      round: 14,
      closingBellActive: true,
      players: {
        ...state.players,
        p1: { ...state.players.p1, hype: 6 },
      },
      units: {
        ...state.units,
        p1_goddess: { ...state.units.p1_goddess, hp: 5 },
      },
    };
    const cbAct = nasdaqiaAIController.chooseNextAction(cbState, 'p1', data, 'quant_pro');
    if (cbAct.type === 'USE_SKILL') {
      expect(cbAct.skillId).not.toBe(SKILL_IDS.PRODUCT_LAUNCH);
    }

    // Alpha Active Sunset (<30% HP squad in Monetized Flank after acting)
    let alphaSt = createInitialState({
      data,
      mapDef,
      matchSeed: 123,
      marketState: makeMarketState({ fogOfWar: false }),
      rules: { tier: 'small', mapId: mapDef.map_id, fogOfWarActive: false },
    });
    alphaSt = applyAction(alphaSt, { type: 'PICK_GODDESS', player: 'p1', goddessId: 'ALP-GOD-1' }, data).state;
    alphaSt = applyAction(alphaSt, { type: 'PICK_GODDESS', player: 'p2', goddessId: 'MET-GOD-1' }, data).state;
    alphaSt = applyAction(alphaSt, { type: 'SUBMIT_DRAFT', player: 'p1', unitIds: ['ALP-SOL-1'] }, data).state;
    alphaSt = applyAction(alphaSt, { type: 'SUBMIT_DRAFT', player: 'p2', unitIds: ['MET-SOL-1'] }, data).state;
    alphaSt = applyAction(alphaSt, { type: 'CONFIRM_DEPLOY', player: 'p1' }, data).state;
    alphaSt = applyAction(alphaSt, { type: 'CONFIRM_DEPLOY', player: 'p2' }, data).state;

    const mFlank = alphaSt.monetizedFlank;
    const colInMonetized = alphaSt.flankColumns[mFlank][0];
    const sunsetReady: GameState = {
      ...alphaSt,
      players: {
        ...alphaSt.players,
        p1: { ...alphaSt.players.p1, hype: 2, flankCp: [0, 0, 0] },
      },
      units: {
        ...alphaSt.units,
        p1_u1: {
          ...alphaSt.units.p1_u1,
          x: colInMonetized,
          y: 12,
          hp: 3, // 3 / 16 = 18.75% < 30%
          maxHp: 16,
          hasActivatedThisTurn: true,
        },
        p2_u1: { ...alphaSt.units.p2_u1, x: colInMonetized, y: 11 },
      },
    };
    const sunAct = nasdaqiaAIController.chooseNextAction(sunsetReady, 'p1', data, 'quant_pro');
    expect(sunAct).toEqual({ type: 'SUNSET_UNIT', player: 'p1', unitId: 'p1_u1' });
  });

  it('avoids reverting Hyperscale Form down to 0 Hype on non-urgent later turns', () => {
    const mapDef = maps.small_silicon_strip;
    let state = createInitialState({
      data,
      mapDef,
      matchSeed: 55,
      marketState: makeMarketState(),
      rules: { tier: 'small', mapId: mapDef.map_id },
    });
    state = applyAction(state, { type: 'PICK_GODDESS', player: 'p1', goddessId: 'APP-GOD-1' }, data).state;
    state = applyAction(state, { type: 'PICK_GODDESS', player: 'p2', goddessId: 'MET-GOD-1' }, data).state;
    state = applyAction(state, { type: 'SUBMIT_DRAFT', player: 'p1', unitIds: ['APP-SOL-2', 'APP-TNK-2'] }, data).state;
    state = applyAction(state, { type: 'SUBMIT_DRAFT', player: 'p2', unitIds: ['MET-SOL-2'] }, data).state;
    state = applyAction(state, { type: 'CONFIRM_DEPLOY', player: 'p1' }, data).state;
    state = applyAction(state, { type: 'CONFIRM_DEPLOY', player: 'p2' }, data).state;

    // Hyperscale activated on turn 1, now turn 3 with exactly 2H (Walled Garden costs 2H in HS!)
    const hsState: GameState = {
      ...state,
      turnNumber: 3,
      round: 2,
      players: {
        ...state.players,
        p1: { ...state.players.p1, hype: 2 },
      },
      units: {
        ...state.units,
        p1_goddess: {
          ...state.units.p1_goddess,
          isHyperscale: true,
          hyperscaleActivatedTurn: 1,
        },
      },
    };
    const act = nasdaqiaAIController.chooseNextAction(hsState, 'p1', data, 'quant_pro');
    expect(act.type).not.toBe('USE_SKILL');
    expect(HYPERSCALE_COST).toBe(10);
  });
});

describe('Daily Market Challenge — Determinism, Variety & Streak Persistence', () => {
  it('generates identical challenge for same market_date and varies across dates', () => {
    const ms1 = makeMarketState({ marketDate: '2026-12-18', fogOfWar: true, vixRegime: 'elevated' });
    const c1a = createDailyChallenge(ms1, data);
    const c1b = createDailyChallenge(ms1, data);
    expect(c1a).toEqual(c1b);
    expect(c1a.fogOfWarActive).toBe(true);
    expect(c1a.vixRegime).toBe('elevated');

    // Verify generated enemy draft is 100% legal
    const mapDef = maps[c1a.mapId];
    expect(mapDef).toBeDefined();
    let st = createInitialState({
      data,
      mapDef,
      matchSeed: c1a.seed,
      marketState: ms1,
      rules: { tier: c1a.tier, mapId: c1a.mapId },
    });
    st = applyAction(st, { type: 'PICK_GODDESS', player: 'p1', goddessId: 'APP-GOD-1' }, data).state;
    st = applyAction(st, { type: 'PICK_GODDESS', player: 'p2', goddessId: c1a.enemyGoddessId }, data).state;
    expect(validateDraft(st, 'p2', c1a.enemyArmyUnitIds, data).ok).toBe(true);

    // Different dates yield variety across maps/tiers/factions
    const mapSet = new Set<string>();
    const factionSet = new Set<Faction>();
    for (let day = 1; day <= 15; day++) {
      const dateStr = `2026-11-${String(day).padStart(2, '0')}`;
      const ch = createDailyChallenge(makeMarketState({ marketDate: dateStr, fogOfWar: day % 2 === 0 }), data);
      mapSet.add(ch.mapId);
      factionSet.add(ch.enemyFaction);
      expect(ch.fogOfWarActive).toBe(day % 2 === 0);
    }
    expect(mapSet.size).toBeGreaterThanOrEqual(4);
    expect(factionSet.size).toBeGreaterThanOrEqual(3);
  });

  it('persists completions and consecutive streaks under nasdaqia_daily_challenge_v1', () => {
    const storage = makeMemoryStorage();
    expect(getDailyChallengeStatus('2026-12-18', storage).completedToday).toBe(false);

    const w1 = recordDailyChallengeWin('2026-12-18', storage);
    expect(w1.completedToday).toBe(true);
    expect(w1.currentStreak).toBe(1);
    expect(w1.bestStreak).toBe(1);
    expect(w1.totalWins).toBe(1);

    // Idempotent duplicate record on same day
    const w1Dup = recordDailyChallengeWin('2026-12-18', storage);
    expect(w1Dup.currentStreak).toBe(1);
    expect(w1Dup.totalWins).toBe(1);

    // Consecutive day extends streak
    const w2 = recordDailyChallengeWin('2026-12-19', storage);
    expect(w2.currentStreak).toBe(2);
    expect(w2.bestStreak).toBe(2);
    expect(w2.totalWins).toBe(2);

    // Skipped day resets currentStreak while preserving bestStreak
    const w3 = recordDailyChallengeWin('2026-12-22', storage);
    expect(w3.currentStreak).toBe(1);
    expect(w3.bestStreak).toBe(2);
    expect(w3.totalWins).toBe(3);

    expect(storage.store.has(DAILY_CHALLENGE_STORAGE_KEY)).toBe(true);
  });
});

describe('TacticalAI Benchmark — Quant-Pro vs Easy (24 Full Matches)', () => {
  it('Quant-Pro decisively outperforms Easy with zero illegal actions or soft-locks', () => {
    const matchups: Array<{
      tier: MatchTierId;
      mapId: string;
      fA: Faction;
      fB: Faction;
      fow: boolean;
      seed: number;
    }> = [
      { tier: 'small', mapId: 'small_silicon_strip', fA: 'Appla', fB: 'Metty', fow: false, seed: 1001 },
      { tier: 'small', mapId: 'small_data_center_bridges', fA: 'Micro', fB: 'Alpha', fow: false, seed: 1002 },
      { tier: 'small', mapId: 'small_garage_startup', fA: 'Nivi', fB: 'Appla', fow: false, seed: 1003 },
      { tier: 'small', mapId: 'small_silicon_strip', fA: 'Alpha', fB: 'Nivi', fow: true, seed: 1004 },
      { tier: 'small', mapId: 'small_data_center_bridges', fA: 'Metty', fB: 'Micro', fow: true, seed: 1005 },
      { tier: 'small', mapId: 'small_garage_startup', fA: 'Appla', fB: 'Appla', fow: false, seed: 1006 },
      { tier: 'medium_ranked', mapId: 'medium_ipo_trading_floor', fA: 'Appla', fB: 'Micro', fow: false, seed: 2001 },
      { tier: 'medium_ranked', mapId: 'medium_antitrust_canyon', fA: 'Alpha', fB: 'Metty', fow: false, seed: 2002 },
      { tier: 'medium_ranked', mapId: 'medium_cloud_campus', fA: 'Nivi', fB: 'Alpha', fow: true, seed: 2003 },
      { tier: 'medium_ranked', mapId: 'medium_ipo_trading_floor', fA: 'Metty', fB: 'Nivi', fow: true, seed: 2004 },
      { tier: 'large', mapId: 'large_wall_street_corridor', fA: 'Appla', fB: 'Nivi', fow: false, seed: 3001 },
      { tier: 'large', mapId: 'large_fab_foundry', fA: 'Micro', fB: 'Metty', fow: false, seed: 3002 },
    ];

    let quantWins = 0;
    let easyWins = 0;
    let totalIllegal = 0;
    let totalRounds = 0;
    let totalMatches = 0;

    for (const m of matchups) {
      // Alternate P1 / P2 seats to cancel any first-turn advantage
      for (const quantSeat of ['p1', 'p2'] as PlayerId[]) {
        const res = playMatch({
          tier: m.tier,
          mapId: m.mapId,
          seed: m.seed + (quantSeat === 'p1' ? 0 : 500),
          p1Difficulty: quantSeat === 'p1' ? 'quant_pro' : 'easy',
          p2Difficulty: quantSeat === 'p2' ? 'quant_pro' : 'easy',
          p1Faction: quantSeat === 'p1' ? m.fA : m.fB,
          p2Faction: quantSeat === 'p2' ? m.fA : m.fB,
          fogOfWar: m.fow,
        });
        expect(res.state.phase).toBe('FINISHED');
        expect(res.state.winner).not.toBeNull();
        expect(res.illegalCount).toBe(0);
        totalIllegal += res.illegalCount;
        totalRounds += res.state.round;
        totalMatches += 1;

        if (res.state.winner?.winner === quantSeat) {
          quantWins += 1;
        } else {
          easyWins += 1;
        }
      }
    }

    const winRatePct = Math.round((quantWins / totalMatches) * 1000) / 10;
    const avgRounds = Math.round((totalRounds / totalMatches) * 10) / 10;
    // Surface exact benchmark numbers in vitest stdout
    console.log(
      `[AI Benchmark] Quant-Pro vs Easy: ${quantWins}/${totalMatches} (${winRatePct}%) | Easy: ${easyWins} | Illegal: ${totalIllegal} | Avg Rounds: ${avgRounds}`
    );

    expect(totalIllegal).toBe(0);
    expect(quantWins).toBeGreaterThanOrEqual(17); // >= 70.8% win rate across 24 mixed matches
  }, 60000);
});
