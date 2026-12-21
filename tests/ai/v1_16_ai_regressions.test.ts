import { beforeAll, describe, expect, it } from 'vitest';
import {
  SKILL_IDS,
  applyAction,
  buildNeutralMarketState,
  createGoddessInstance,
  createInitialState,
  instantiateDraftedUnit,
  loadCanonicalData,
  loadMap,
} from '../../src/core';
import type { CanonicalGameData, Faction, GameState, MapDef, TileType, UnitInstance } from '../../src/core';
import { chooseTacticalAction } from '../../src/ai/TacticalAI';
import { recordDailyChallengeWin } from '../../src/ai/DailyChallenge';

let data: CanonicalGameData;
let mediumMap: MapDef;
let largeMap: MapDef;

beforeAll(async () => {
  data = await loadCanonicalData();
  mediumMap = await loadMap('medium_ipo_trading_floor');
  largeMap = await loadMap('large_fab_foundry');
});

function makePlainGrid(cols: number, rows: number, fill: TileType = 'plain'): TileType[][] {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => fill));
}

function makeSandbox(options?: {
  mapDef?: MapDef;
  p1Faction?: Faction;
  p2Faction?: Faction;
  p1Hype?: number;
  p2Hype?: number;
  round?: number;
  turnNumber?: number;
  fogOfWarActive?: boolean;
  extraUnits?: UnitInstance[];
}): GameState {
  const mapDef = options?.mapDef ?? mediumMap;
  const fow = options?.fogOfWarActive ?? false;
  const market = buildNeutralMarketState(new Date('2026-12-18T16:00:00Z'), {
    fogOfWarActive: fow,
    marketSession: 'open',
  });
  const base = createInitialState({
    data,
    mapDef,
    matchSeed: 11600,
    marketState: market,
    rules: {
      tier: mapDef.tier,
      mapId: mapDef.map_id,
      fogOfWarActive: fow,
      neutralMarketMode: true,
      enableV11Terrain: true,
      enableVixHazards: false,
      isRanked: true,
    },
  });

  const p1Fac = options?.p1Faction ?? 'Nivi';
  const p2Fac = options?.p2Faction ?? 'Micro';
  const p1God = createGoddessInstance('p1', data.goddessesByFaction[p1Fac], 'p1_goddess', 1, base.rows - 1);
  const p2God = createGoddessInstance('p2', data.goddessesByFaction[p2Fac], 'p2_goddess', base.cols - 2, 0);

  const units: Record<string, UnitInstance> = {
    [p1God.instanceId]: p1God,
    [p2God.instanceId]: p2God,
  };
  for (const u of options?.extraUnits ?? []) {
    units[u.instanceId] = u;
  }

  return {
    ...base,
    phase: 'PLAYING',
    activePlayer: 'p1',
    round: options?.round ?? 3,
    turnNumber: options?.turnNumber ?? 5,
    closingBellStartRound: 10,
    closingBellActive: false,
    tiles: makePlainGrid(base.cols, base.rows),
    players: {
      p1: {
        ...base.players.p1,
        faction: p1Fac,
        goddessId: p1God.defId,
        hype: options?.p1Hype ?? 10,
        flankCp: [2, 2, 2],
      },
      p2: {
        ...base.players.p2,
        faction: p2Fac,
        goddessId: p2God.defId,
        hype: options?.p2Hype ?? 10,
        flankCp: [2, 2, 2],
      },
    },
    units,
    exchangePoints: base.exchangePoints.map((ep) => ({ ...ep, owner: null, capturedAtTurn: null })),
  };
}

function mustUnit(owner: 'p1' | 'p2', defId: string, instanceId: string, x: number, y: number): UnitInstance {
  const u = instantiateDraftedUnit(data, owner, defId, instanceId, x, y);
  if (!u) throw new Error(`Unknown defId: ${defId}`);
  return u;
}

describe('v1.16.0 AI Regressions (CA-06, CA-09, CA-15, CA-16, CA-20)', () => {
  it('CA-09: TacticalAI does not double-cast GOLD_RUSH (CP_CHANGE event) in the same turn', () => {
    // Round 3 -> Round 4 is Nivi Bust; p1 has fewer units -> isNiviBustDump = true
    const e1 = mustUnit('p2', 'MIC-SOL-1', 'p2_s1', 8, 2);
    const e2 = mustUnit('p2', 'MIC-SOL-1', 'p2_s2', 9, 2);
    const state = makeSandbox({
      p1Faction: 'Nivi',
      p2Faction: 'Micro',
      p1Hype: 12,
      round: 3,
      turnNumber: 5,
      extraUnits: [e1, e2],
    });
    // Cast GOLD_RUSH once (emits CP_CHANGE with skillId: GOLD_RUSH, not SKILL_CAST)
    const cast1 = applyAction(
      state,
      { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.GOLD_RUSH },
      data
    );
    expect(cast1.ok).toBe(true);
    if (!cast1.ok) return;
    // Replenish hype so GOLD_RUSH would otherwise be affordable again
    cast1.state.players.p1.hype = 12;

    const nextAct = chooseTacticalAction(cast1.state, 'p1', data, 'quant_pro');
    expect(
      nextAct.type === 'USE_SKILL' && nextAct.skillId === SKILL_IDS.GOLD_RUSH
    ).toBe(false);
  });

  it('CA-06 (AI): quant_pro does not blindly transform at exactly 10H when non-urgent', () => {
    const state = makeSandbox({
      p1Faction: 'Appla',
      p2Faction: 'Micro',
      p1Hype: 10,
      round: 2,
      turnNumber: 3,
    });
    const act = chooseTacticalAction(state, 'p1', data, 'quant_pro');
    expect(act.type).not.toBe('ACTIVATE_HYPERSCALE');
  });

  it('CA-15: Alpha AI Sunsets a <30% HP squad that already moved with 0 attack targets', () => {
    const lowSol = mustUnit('p1', 'ALP-SOL-1', 'p1_low', 8, 12);
    lowSol.hp = 1;
    lowSol.hasMovedThisTurn = true;
    lowSol.hasActivatedThisTurn = false;

    const state = makeSandbox({
      p1Faction: 'Alpha',
      p2Faction: 'Micro',
      p1Hype: 2,
      extraUnits: [lowSol],
    });
    state.monetizedFlank = 1;
    state.players.p1.flankCp = [0, 2, 0];
    // Mark goddess as already activated so Sunset is the top remaining action
    state.units.p1_goddess.hasActivatedThisTurn = true;

    const act = chooseTacticalAction(state, 'p1', data, 'quant_pro');
    expect(act.type).toBe('SUNSET_UNIT');
    if (act.type === 'SUNSET_UNIT') {
      expect(act.unitId).toBe('p1_low');
    }
  });

  it('CA-16: DailyChallenge streak continues across Friday -> Monday weekend market closure', () => {
    const mem: Record<string, string> = {};
    const storage = {
      getItem: (k: string) => mem[k] ?? null,
      setItem: (k: string, v: string) => {
        mem[k] = v;
      },
    };
    // 2026-12-18 is a Friday; 2026-12-21 is the following Monday
    const fri = recordDailyChallengeWin('2026-12-18', storage);
    expect(fri.currentStreak).toBe(1);
    const mon = recordDailyChallengeWin('2026-12-21', storage);
    expect(mon.currentStreak).toBe(2);
    expect(mon.bestStreak).toBe(2);
  });

  it('CA-20: Large 24x24 board AI decision executes quickly with Manhattan pre-filter and top-K cap', () => {
    const extras: UnitInstance[] = [];
    for (let i = 0; i < 6; i++) {
      const u = mustUnit('p1', 'APP-SOL-1', `p1_f_${i}`, 2 + i * 3, 18);
      u.mov = 6;
      extras.push(u);
      extras.push(mustUnit('p2', 'MIC-SOL-1', `p2_s_${i}`, 2 + i * 3, 4));
    }
    const state = makeSandbox({
      mapDef: largeMap,
      p1Faction: 'Appla',
      p2Faction: 'Micro',
      p1Hype: 4,
      extraUnits: extras,
    });
    const t0 = performance.now();
    const act = chooseTacticalAction(state, 'p1', data, 'quant_pro');
    const elapsedMs = performance.now() - t0;
    expect(act).toBeDefined();
    expect(elapsedMs).toBeLessThan(1500);
  });
});
