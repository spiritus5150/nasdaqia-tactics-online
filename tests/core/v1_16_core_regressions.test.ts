import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  SKILL_IDS,
  applyAction,
  buildNeutralMarketState,
  computeVisibilityView,
  createEmptyCareerStats,
  createGoddessInstance,
  createInitialState,
  createPlayerRankState,
  ensureCurrentQuarterSeason,
  getLegalMoves,
  getVisibleState,
  instantiateDraftedUnit,
  isNewYearsSeason,
  isNewYearsUtcSafeWindow,
  isTileVisibleToPlayer,
  isUnitFrozen,
  isUnitLockedFromMoving,
  loadCanonicalData,
  loadMap,
  mergeCareerStats,
  mergeRankStates,
  validateMoveAction,
} from '../../src/core';
import type {
  CanonicalGameData,
  Faction,
  GameState,
  MapDef,
  TileType,
  UnitInstance,
} from '../../src/core';

let data: CanonicalGameData;
let mediumMap: MapDef;

beforeAll(async () => {
  data = await loadCanonicalData();
  mediumMap = await loadMap('medium_ipo_trading_floor');
});

function makePlainGrid(cols: number, rows: number, fill: TileType = 'plain'): TileType[][] {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => fill));
}

function makeSandbox(options?: {
  p1Faction?: Faction;
  p2Faction?: Faction;
  p1Hype?: number;
  p2Hype?: number;
  round?: number;
  turnNumber?: number;
  fogOfWarActive?: boolean;
  extraUnits?: UnitInstance[];
  tileOverrides?: Array<{ x: number; y: number; type: TileType }>;
}): GameState {
  const fow = options?.fogOfWarActive ?? false;
  const market = buildNeutralMarketState(new Date('2026-12-18T16:00:00Z'), {
    fogOfWarActive: fow,
    marketSession: 'open',
  });
  const base = createInitialState({
    data,
    mapDef: mediumMap,
    matchSeed: 1160,
    marketState: market,
    rules: {
      tier: mediumMap.tier,
      mapId: mediumMap.map_id,
      fogOfWarActive: fow,
      neutralMarketMode: true,
      enableV11Terrain: true,
      enableVixHazards: false,
      isRanked: true,
    },
  });

  const p1Fac = options?.p1Faction ?? 'Appla';
  const p2Fac = options?.p2Faction ?? 'Micro';
  const p1God = createGoddessInstance('p1', data.goddessesByFaction[p1Fac], 'p1_goddess', 1, base.rows - 1);
  const p2God = createGoddessInstance('p2', data.goddessesByFaction[p2Fac], 'p2_goddess', base.cols - 2, 0);

  const tiles = makePlainGrid(base.cols, base.rows);
  for (const ov of options?.tileOverrides ?? []) {
    tiles[ov.y][ov.x] = ov.type;
  }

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
    round: options?.round ?? 2,
    turnNumber: options?.turnNumber ?? 3,
    closingBellStartRound: 10,
    closingBellActive: false,
    tiles,
    players: {
      p1: {
        ...base.players.p1,
        faction: p1Fac,
        goddessId: p1God.defId,
        hype: options?.p1Hype ?? 10,
        flankCp: [4, 4, 4],
      },
      p2: {
        ...base.players.p2,
        faction: p2Fac,
        goddessId: p2God.defId,
        hype: options?.p2Hype ?? 10,
        flankCp: [4, 4, 4],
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

describe('v1.16.0 Core Regressions (CA-01..CA-19, SN-07, DI-02/03)', () => {
  it('CA-01: One More Thing deduplicates targetUnitIds to prevent 60 true damage one-shot', () => {
    const state = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Micro', p1Hype: 10 });
    const p2God = state.units.p2_goddess;
    const startHp = p2God.hp;
    const targetFlank = 2; // p2_goddess is at cols - 2 (Right flank)

    const res = applyAction(
      state,
      {
        type: 'USE_SKILL',
        actorId: 'p1_goddess',
        skillId: SKILL_IDS.ONE_MORE_THING,
        targetFlank,
        targetUnitIds: ['p2_goddess', 'p2_goddess', 'p2_goddess'],
      },
      data
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.units.p2_goddess.hp).toBe(startHp - 20);
    expect(res.events.filter((e) => e.type === 'DAMAGE' && e.targetId === 'p2_goddess')).toHaveLength(1);
  });

  it('CA-02: proPilotPromptPending blocks ATTACK, USE_SKILL, ACTIVATE_HYPERSCALE, SUNSET_UNIT, and REVEAL_TWODRIVE_UNIT', () => {
    const sol1 = mustUnit('p1', 'ALP-SOL-1', 'p1_sol', 7, 8);
    sol1.hp = 1; // < 30% HP for Sunset
    const sol2 = mustUnit('p2', 'MIC-SOL-1', 'p2_sol', 7, 7);
    sol2.hiddenByTwoDrive = true;

    const state = makeSandbox({
      p1Faction: 'Alpha',
      p2Faction: 'Micro',
      p1Hype: 12,
      extraUnits: [sol1, sol2],
    });
    state.monetizedFlank = 1;
    state.players.p1.proPilotPromptPending = {
      unitInstanceIds: ['p1_sol'],
      sourceSkillId: 'MIC-PASSIVE-PROPILOT',
      perUnitCost: 1,
      bulkBuyoutCost: null,
      siphonToOpponent: true,
    };

    const atk = applyAction(state, { type: 'ATTACK', attackerId: 'p1_sol', targetId: 'p2_sol' }, data);
    expect(atk.ok).toBe(false);
    if (!atk.ok) expect(atk.error).toBe('PROPILOT_PENDING');

    const skill = applyAction(
      state,
      { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.MOONSHOT, targetFlank: 1 },
      data
    );
    expect(skill.ok).toBe(false);
    if (!skill.ok) expect(skill.error).toBe('PROPILOT_PENDING');

    const hs = applyAction(state, { type: 'ACTIVATE_HYPERSCALE' }, data);
    expect(hs.ok).toBe(false);
    if (!hs.ok) expect(hs.error).toBe('PROPILOT_PENDING');

    const sunset = applyAction(state, { type: 'SUNSET_UNIT', unitId: 'p1_sol' }, data);
    expect(sunset.ok).toBe(false);
    if (!sunset.ok) expect(sunset.error).toBe('PROPILOT_PENDING');

    const reveal = applyAction(state, { type: 'REVEAL_TWODRIVE_UNIT', unitId: 'p2_sol' }, data);
    expect(reveal.ok).toBe(false);
    if (!reveal.ok) expect(reveal.error).toBe('PROPILOT_PENDING');
  });

  it('CA-03: UNDO_MOVE in Open Market restores opponent monopolyTurnsHeld and ep.capturedAtTurn', () => {
    const state = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Nivi', fogOfWarActive: false });
    // Give P2 all 5 exchange points and 2/3 monopoly turns held
    for (const ep of state.exchangePoints) {
      ep.owner = 'p2';
      ep.capturedAtTurn = 1;
    }
    state.players.p2.monopolyTurnsHeld = 2;

    const epCenter = state.exchangePoints.find((e) => e.id === 'XP_CENTER')!;
    const targetTile = epCenter.tiles[0];
    const sol = mustUnit('p1', 'APP-SOL-1', 'p1_sol', targetTile.x, targetTile.y + 2);
    state.units[sol.instanceId] = sol;

    const moved = applyAction(
      state,
      { type: 'MOVE', unitId: sol.instanceId, toX: targetTile.x, toY: targetTile.y },
      data
    );
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.state.players.p2.monopolyTurnsHeld).toBe(0);

    const undone = applyAction(moved.state, { type: 'UNDO_MOVE' }, data);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.state.players.p2.monopolyTurnsHeld).toBe(2);
    const restoredEp = undone.state.exchangePoints.find((e) => e.id === 'XP_CENTER')!;
    expect(restoredEp.owner).toBe('p2');
    expect(restoredEp.capturedAtTurn).toBe(1);
  });

  it('CA-04: Targeted enemy skills reject concealed enemies under Forecast of War with TARGET_CONCEALED', () => {
    // Place enemy unit far away in FoW (out of vision)
    const enemySol = mustUnit('p2', 'MIC-SOL-1', 'p2_hidden', 15, 2);
    enemySol.hp = 1; // <= 50% HP for Acquisition Binge

    // 1. Appla ONE_MORE_THING
    const sApp = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Micro', p1Hype: 10, fogOfWarActive: true, extraUnits: [enemySol] });
    const r1 = applyAction(
      sApp,
      { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.ONE_MORE_THING, targetFlank: 2, targetUnitIds: ['p2_hidden'] },
      data
    );
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.error).toBe('TARGET_CONCEALED');

    // 2. Micro ACQUISITION_BINGE
    const sMic = makeSandbox({ p1Faction: 'Micro', p2Faction: 'Appla', p1Hype: 10, fogOfWarActive: true, extraUnits: [enemySol] });
    const r2 = applyAction(
      sMic,
      { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.ACQUISITION_BINGE, targetUnitId: 'p2_hidden' },
      data
    );
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error).toBe('TARGET_CONCEALED');

    // 3. Alpha PAGE_TWO_BANISHMENT
    const sAlp = makeSandbox({ p1Faction: 'Alpha', p2Faction: 'Micro', p1Hype: 10, fogOfWarActive: true, extraUnits: [enemySol] });
    const r3 = applyAction(
      sAlp,
      { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.PAGE_TWO_BANISHMENT, targetUnitId: 'p2_hidden' },
      data
    );
    expect(r3.ok).toBe(false);
    if (!r3.ok) expect(r3.error).toBe('TARGET_CONCEALED');

    // 4. Nivi CUDA_LOCK
    const sNiv = makeSandbox({ p1Faction: 'Nivi', p2Faction: 'Micro', p1Hype: 10, fogOfWarActive: true, extraUnits: [enemySol] });
    const r4 = applyAction(
      sNiv,
      { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.CUDA_LOCK, targetUnitId: 'p2_hidden' },
      data
    );
    expect(r4.ok).toBe(false);
    if (!r4.ok) expect(r4.error).toBe('TARGET_CONCEALED');

    // 5. Mossi SHADOWBAN
    const mossi = mustUnit('p1', 'MET-EXC-2', 'p1_mossi', 2, 14);
    const sMet = makeSandbox({ p1Faction: 'Metty', p2Faction: 'Micro', p1Hype: 10, fogOfWarActive: true, extraUnits: [mossi, enemySol] });
    const r5 = applyAction(
      sMet,
      { type: 'USE_SKILL', actorId: 'p1_mossi', skillId: SKILL_IDS.SHADOWBAN, targetUnitId: 'p2_hidden' },
      data
    );
    expect(r5.ok).toBe(false);
    if (!r5.ok) expect(r5.error).toBe('TARGET_CONCEALED');

    // 6. Bucky PARALLEL_COMPUTE
    const bucky = mustUnit('p1', 'NIV-EXC-2', 'p1_bucky', 2, 14);
    const allySol = mustUnit('p1', 'NIV-SOL-1', 'p1_ally', 3, 14);
    const sBucky = makeSandbox({
      p1Faction: 'Nivi',
      p2Faction: 'Micro',
      p1Hype: 10,
      fogOfWarActive: true,
      extraUnits: [bucky, allySol, enemySol],
    });
    const r6 = applyAction(
      sBucky,
      { type: 'USE_SKILL', actorId: 'p1_bucky', skillId: SKILL_IDS.PARALLEL_COMPUTE, targetUnitId: 'p1_ally', secondaryUnitId: 'p2_hidden' },
      data
    );
    expect(r6.ok).toBe(false);
    if (!r6.ok) expect(r6.error).toBe('TARGET_CONCEALED');
  });

  it('CA-05: Alpha mirror match enforces per-owner Alpha Bot Web Crawling lock and Monetized Flank Hype', () => {
    const p1Bot = mustUnit('p1', 'ALP-SIG-1', 'p1_bot', 7, 10);
    const p2Bot = mustUnit('p2', 'ALP-SIG-1', 'p2_bot', 7, 3);
    const p1Runner = mustUnit('p1', 'ALP-SOL-1', 'p1_runner', 6, 8);
    p1Runner.mov = 6;
    const state = makeSandbox({
      p1Faction: 'Alpha',
      p2Faction: 'Alpha',
      p1Hype: 2,
      p2Hype: 2,
      extraUnits: [p1Bot, p2Bot, p1Runner],
    });
    // Both Alpha Bots are in Center flank (cols 6..11). P1 runner at x=6 tries to exit into Left flank (x=5).
    const moves = getLegalMoves(state, 'p1_runner');
    expect(moves.some((m) => m.x <= 5)).toBe(false);
    const check = validateMoveAction(state, p1Runner, 5, 8);
    expect(check.ok).toBe(false);
    expect(check.error).toBe('BLOCKED_BY_WEB_CRAWLING');

    // Now move P1's bot to Left flank (0) while P2's bot stays in Center flank (monetizedFlank = 1).
    // Moving a unit from Left (x=5) into Center (x=6) must trigger P2's Alpha Bot +1 Hype!
    state.units.p1_bot.x = 1;
    state.units.p1_runner.x = 5;
    state.monetizedFlank = 1;
    const moved = applyAction(state, { type: 'MOVE', unitId: 'p1_runner', toX: 6, toY: 8 }, data);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.state.players.p2.hype).toBe(3);
  });

  it('CA-06: Hyperscale transformed at 10H stays active on next turn after +2 passive Hype', () => {
    const state = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Micro', p1Hype: 10, round: 2 });
    const hs = applyAction(state, { type: 'ACTIVATE_HYPERSCALE' }, data);
    expect(hs.ok).toBe(true);
    if (!hs.ok) return;
    expect(hs.state.players.p1.hype).toBe(0);
    expect(hs.state.units.p1_goddess.isHyperscale).toBe(true);

    const t1 = applyAction(hs.state, { type: 'END_TURN' }, data);
    expect(t1.ok).toBe(true);
    if (!t1.ok) return;
    const t2 = applyAction(t1.state, { type: 'END_TURN' }, data);
    expect(t2.ok).toBe(true);
    if (!t2.ok) return;
    expect(t2.state.players.p1.hype).toBe(2);
    expect(t2.state.units.p1_goddess.isHyperscale).toBe(true);
  });

  it('CA-07: getVisibleState masks TwoDrive stats and filters unspotted enemy FoW events', () => {
    const p1Scout = mustUnit('p1', 'APP-SOL-1', 'p1_scout', 6, 8);
    const p2TwoDrive = mustUnit('p2', 'MIC-TNK-3', 'p2_tank', 6, 7);
    p2TwoDrive.hiddenByTwoDrive = true;
    const p2Hidden = mustUnit('p2', 'MET-EXC-2', 'p2_hidden_exec', 16, 1);

    const state = makeSandbox({
      p1Faction: 'Appla',
      p2Faction: 'Micro',
      fogOfWarActive: true,
      extraUnits: [p1Scout, p2TwoDrive, p2Hidden],
    });
    state.events.push(
      { seq: 901, turn: 3, round: 2, type: 'FLANK_CROSS', player: 'p2', actorId: 'p2_hidden_exec', flank: 2, message: 'crossed' },
      { seq: 902, turn: 3, round: 2, type: 'HAZARD_TRIGGER', player: 'p2', targetId: 'p2_hidden_exec', message: 'hazard' },
      { seq: 903, turn: 3, round: 2, type: 'TOKEN_SPAWNED', player: 'p2', actorId: 'p2_hidden_exec', message: 'token' },
      { seq: 904, turn: 3, round: 2, type: 'SKILL_CAST', player: 'p2', actorId: 'p2_hidden_exec', skillId: 'MET-EXC-SKL-2', message: 'skill' }
    );

    const vis = getVisibleState(state, 'p1');
    const masked = vis.units.p2_tank;
    expect(masked).toBeDefined();
    expect(masked.defId).toBe('HIDDEN_TWODRIVE');
    expect(masked.unitClass).toBe('Soldier');
    expect(masked.tier).toBe('Basic');
    expect(masked.hp).toBe(1);
    expect(masked.maxHp).toBe(1);
    expect(masked.atk).toBe(0);
    expect(masked.def).toBe(0);
    expect(masked.mov).toBe(0);
    expect(masked.cost).toBe(0);
    expect(masked.isElite).toBe(false);

    expect(vis.events.some((e) => e.seq >= 901 && e.seq <= 904)).toBe(false);
  });

  it('CA-08: mergeRankStates uses newer seasonId trading exclusively and archives older season', () => {
    const local = createPlayerRankState('2026-Q4');
    local.trading.shares = 1800;
    local.trading.peakShares = 1850;
    local.trading.gamesPlayed = 20;
    local.trading.wins = 15;

    const cloud = createPlayerRankState('2027-Q1');
    cloud.trading.shares = 1400;
    cloud.trading.peakShares = 1420;
    cloud.trading.gamesPlayed = 2;
    cloud.trading.wins = 2;

    const merged = mergeRankStates(local, cloud);
    expect(merged.seasonId).toBe('2027-Q1');
    expect(merged.trading.shares).toBe(1400);
    expect(merged.trading.peakShares).toBe(1420);
    expect(merged.trading.gamesPlayed).toBe(2);
    expect(merged.seasonHistory.some((h) => h.seasonId === '2026-Q4' && h.peakShares === 1850)).toBe(true);
  });

  it('CA-10: overlapping TWODRIVE_HIDE effects keep hiddenByTwoDrive true while second remains active', () => {
    const p1Unit = mustUnit('p1', 'MIC-SOL-1', 'p1_u', 4, 12);
    p1Unit.hiddenByTwoDrive = true;
    const state = makeSandbox({ p1Faction: 'Micro', p2Faction: 'Appla', extraUnits: [p1Unit] });
    state.globalEffects.push(
      {
        id: 'td_old',
        kind: 'TWODRIVE_HIDE',
        sourcePlayer: 'p1',
        sourceUnitId: 'p1_satya',
        targetScope: 'player',
        targetPlayer: 'p1',
        remainingTurns: 1,
        expiresAt: 'end_of_owner_turn',
      },
      {
        id: 'td_new',
        kind: 'TWODRIVE_HIDE',
        sourcePlayer: 'p1',
        sourceUnitId: 'p1_satya',
        targetScope: 'player',
        targetPlayer: 'p1',
        remainingTurns: 2,
        expiresAt: 'end_of_owner_turn',
      }
    );

    const ended = applyAction(state, { type: 'END_TURN' }, data);
    expect(ended.ok).toBe(true);
    if (!ended.ok) return;
    expect(ended.state.units.p1_u.hiddenByTwoDrive).toBe(true);
  });

  it('CA-11: lethal turn-start Circular Financing ends match without emitting TURN_START after MATCH_END', () => {
    const b300 = mustUnit('p2', 'NIV-SIG-1', 'p2_b300', 1, 14);
    const state = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Nivi', extraUnits: [b300] });
    // Put P1 goddess at 1 HP in same flank (0) as P2's B300-A1; when P1 ends turn, P2's turn starts and Circular Financing triggers
    state.units.p1_goddess.hp = 1;
    const res = applyAction(state, { type: 'END_TURN' }, data);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.phase).toBe('FINISHED');
    expect(res.events.some((e) => e.type === 'MATCH_END')).toBe(true);
    expect(res.events.some((e) => e.type === 'TURN_START')).toBe(false);
  });

  it('CA-13 & CA-14: ensureCurrentQuarterSeason rolls forward only and mergeCareerStats keeps matches >= wins + losses', () => {
    const futureSeason = createPlayerRankState('2027-Q2');
    futureSeason.trading.shares = 1600;
    const check = ensureCurrentQuarterSeason(futureSeason, new Date('2026-12-21T12:00:00Z'));
    expect(check.rolledOver).toBe(false);
    expect(check.state.seasonId).toBe('2027-Q2');
    expect(check.state.trading.shares).toBe(1600);

    const a = createEmptyCareerStats();
    a.totalMatches = 2;
    a.wins = 2;
    a.goddessStats.Appla = { matches: 2, wins: 2, losses: 0, damageDealt: 100, hyperscales: 1 };
    const b = createEmptyCareerStats();
    b.totalMatches = 2;
    b.losses = 2;
    b.goddessStats.Appla = { matches: 2, wins: 0, losses: 2, damageDealt: 80, hyperscales: 0 };

    const merged = mergeCareerStats(a, b);
    expect(merged.goddessStats.Appla.matches).toBeGreaterThanOrEqual(
      merged.goddessStats.Appla.wins + merged.goddessStats.Appla.losses
    );
    expect(merged.totalMatches).toBeGreaterThanOrEqual(merged.wins + merged.losses);
  });

  it('CA-17: expired unit effects (remainingTurns <= 0) do not freeze/lock movement and 2-tile explicit Signature hops expand midpoint', () => {
    const sig = mustUnit('p1', 'APP-SIG-1', 'p1_sig', 4, 8);
    sig.mov = 5; // Ensure sufficient MOV to pay the +3 flank crossing toll
    sig.effects.push({
      id: 'expired_freeze',
      kind: 'FROZEN',
      sourcePlayer: 'p2',
      sourceUnitId: 'p2_god',
      targetScope: 'unit',
      targetUnitId: sig.instanceId,
      remainingTurns: 0,
      expiresAt: 'end_of_enemy_turn',
    });
    expect(isUnitFrozen(sig)).toBe(false);
    expect(isUnitLockedFromMoving(sig)).toBe(false);

    const state = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Micro', extraUnits: [sig] });
    // Flank 0 ends at x=5, Flank 1 starts at x=6. A 2x2 unit at x=4 straddles at x=5 and lands at x=6.
    const explicit = validateMoveAction(state, sig, 6, 8, [
      { x: 4, y: 8 },
      { x: 6, y: 8 },
    ]);
    expect(explicit.ok).toBe(true);
    expect(explicit.path).toEqual([
      { x: 4, y: 8 },
      { x: 5, y: 8 },
      { x: 6, y: 8 },
    ]);
  });

  it('CA-19: precomputed computeVisibilityView matches isTileVisibleToPlayer for every tile', () => {
    const craigy = mustUnit('p1', 'APP-EXC-2', 'p1_craigy', 8, 8);
    const demmy = mustUnit('p2', 'ALP-EXC-2', 'p2_demmy', 2, 4);
    const state = makeSandbox({
      p1Faction: 'Appla',
      p2Faction: 'Alpha',
      fogOfWarActive: true,
      extraUnits: [craigy, demmy],
      tileOverrides: [
        { x: 8, y: 6, type: 'wall' },
        { x: 9, y: 8, type: 'high_ground' },
      ],
    });
    state.exchangePoints[0].owner = 'p1';

    const view = computeVisibilityView(state, 'p1');
    for (let y = 0; y < state.rows; y++) {
      for (let x = 0; x < state.cols; x++) {
        expect(view.visibleTiles[y][x]).toBe(isTileVisibleToPlayer(state, 'p1', { x, y }));
      }
    }
  });

  it('SN-07 & DI-02/03: seasonal UTC-safe window aligns and manifests/palettes are valid', () => {
    expect(isNewYearsSeason(new Date(2026, 11, 31, 12, 0))).toBe(true);
    expect(isNewYearsUtcSafeWindow(new Date('2026-12-30T00:00:00Z'))).toBe(true);
    expect(isNewYearsUtcSafeWindow(new Date('2027-01-02T23:59:59Z'))).toBe(true);
    expect(isNewYearsUtcSafeWindow(new Date('2027-01-03T00:00:00Z'))).toBe(false);

    const root = process.cwd();
    const nyeManifest = JSON.parse(
      fs.readFileSync(path.join(root, 'public/assets/tiles/newyears/newyears_manifest.json'), 'utf8')
    ) as { asset_count: number; assets: Record<string, { iso_25d: string; topdown: string }> };
    expect(nyeManifest.asset_count).toBe(4);
    expect(Object.keys(nyeManifest.assets)).toHaveLength(4);
    for (const a of Object.values(nyeManifest.assets)) {
      expect(fs.existsSync(path.join(root, 'public/assets/tiles/newyears', a.iso_25d))).toBe(true);
      expect(fs.existsSync(path.join(root, 'public/assets/tiles/newyears', a.topdown))).toBe(true);
    }

    const perimManifest = JSON.parse(
      fs.readFileSync(path.join(root, 'public/assets/perimeter/perimeter_manifest.json'), 'utf8')
    ) as { asset_count: number; assets: Record<string, { iso_25d: string; topdown: string }> };
    expect(perimManifest.asset_count).toBe(21);
    expect(Object.keys(perimManifest.assets)).toHaveLength(21);
    for (const a of Object.values(perimManifest.assets)) {
      expect(fs.existsSync(path.join(root, 'public/assets/perimeter', a.iso_25d))).toBe(true);
      expect(fs.existsSync(path.join(root, 'public/assets/perimeter', a.topdown))).toBe(true);
    }

    for (const mapFile of [
      'small_christmas_village.json',
      'medium_polar_express_depot.json',
      'medium_new_years_2027.json',
    ]) {
      const m = JSON.parse(
        fs.readFileSync(path.join(root, 'public/data/maps', mapFile), 'utf8')
      ) as MapDef;
      expect(m.art_theme.day_palette.ambient).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(m.art_theme.night_palette.ambient).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });
});
