import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  applyAction,
  buildNeutralMarketState,
  computeStateHash,
  createGoddessInstance,
  createInitialState,
  getFootprintTiles,
  instantiateDraftedUnit,
  loadCanonicalData,
  loadMap,
} from '../../src/core';
import type {
  CanonicalGameData,
  GameState,
  MapDef,
  PlayerId,
  TileType,
  UnitInstance,
} from '../../src/core';

let data: CanonicalGameData;
let mediumMap: MapDef;

beforeAll(async () => {
  data = await loadCanonicalData();
  mediumMap = await loadMap('medium_ipo_trading_floor');
});

function makePlainGrid(cols: number, rows: number): TileType[][] {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => 'plain' as TileType));
}

function makeEpSandbox(options?: { round?: number; fogOfWarActive?: boolean }): GameState {
  const state = createInitialState({
    data,
    mapDef: mediumMap,
    matchSeed: 7070,
    marketState: buildNeutralMarketState(),
    rules: {
      tier: mediumMap.tier,
      enableV11Terrain: true,
      enableVixHazards: false,
      fogOfWarActive: options?.fogOfWarActive ?? false,
      neutralMarketMode: true,
    },
  });
  state.phase = 'PLAYING';
  state.activePlayer = 'p1';
  state.round = options?.round ?? 1;
  state.turnNumber = state.round * 2 - 1;
  state.tiles = makePlainGrid(state.cols, state.rows);
  state.highGroundStructures = {};
  for (const ep of state.exchangePoints) {
    ep.owner = null;
    ep.capturedAtTurn = null;
    ep.lastHypeRoundByPlayer = { p1: null, p2: null };
    for (const t of ep.tiles) {
      state.tiles[t.y][t.x] = 'exchange_point';
    }
  }
  state.players.p1.faction = 'Appla';
  state.players.p2.faction = 'Micro';
  state.players.p1.goddessId = 'APP-GOD-1';
  state.players.p2.goddessId = 'MIC-GOD-1';
  state.players.p1.hype = 4;
  state.players.p2.hype = 4;
  state.players.p1.flankCp = [6, 6, 6];
  state.players.p2.flankCp = [6, 6, 6];

  const p1G = createGoddessInstance('p1', data.goddessesById['APP-GOD-1'], 'p1_god', 1, state.rows - 1);
  const p2G = createGoddessInstance('p2', data.goddessesById['MIC-GOD-1'], 'p2_god', state.cols - 2, 0);
  state.units[p1G.instanceId] = p1G;
  state.units[p2G.instanceId] = p2G;
  state.stateHash = computeStateHash(state);
  return state;
}

function spawnUnit(
  state: GameState,
  owner: PlayerId,
  defId: string,
  id: string,
  x: number,
  y: number
): UnitInstance {
  const u = instantiateDraftedUnit(data, owner, defId, id, x, y);
  if (!u) throw new Error(`Failed to spawn ${defId}`);
  state.units[u.instanceId] = u;
  state.stateHash = computeStateHash(state);
  return u;
}

describe('Exchange Point Capture Hype (+1 Hype, Anti-Farming Guardrail & Undo Atomicity)', () => {
  it('preserves existing exchange_point fields and adds Hype guardrail flags in game_config.json', () => {
    const cfg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'public/data/game_config.json'), 'utf8')
    ) as { terrain: { exchange_point: Record<string, unknown> } };
    expect(cfg.terrain.exchange_point).toMatchObject({
      mov_cost: 1,
      def_bonus: 0,
      ranged_hit_penalty_pct: 0,
      sticky_capture: true,
      passable: true,
      capture_hype_bonus: 1,
      capture_hype_once_per_player_per_round: true,
      respects_hype_cap: true,
      respects_hype_freeze: true,
    });
  });

  it('TC-EP-HYPE-01: neutral Exchange Point capture flips ownership and grants +1 Hype', () => {
    const state = makeEpSandbox({ round: 1 });
    const ep = state.exchangePoints.find((e) => e.id !== 'XP_CENTER')!;
    const target = ep.tiles[0];
    const sol = spawnUnit(state, 'p1', 'APP-SOL-1', 'p1_sol', target.x, target.y + 1);
    const beforeHype = state.players.p1.hype;

    const res = applyAction(
      state,
      { type: 'MOVE', player: 'p1', unitId: sol.instanceId, toX: target.x, toY: target.y },
      data
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const updatedEp = res.state.exchangePoints.find((e) => e.id === ep.id)!;
    expect(updatedEp.owner).toBe('p1');
    expect(updatedEp.lastHypeRoundByPlayer?.p1).toBe(1);
    expect(res.state.players.p1.hype).toBe(beforeHype + 1);

    const capEvt = res.events.find((e) => e.type === 'EXCHANGE_CAPTURE');
    expect(capEvt).toBeDefined();
    expect(capEvt?.value).toBe(1);
    expect(capEvt?.pos).toEqual({ x: target.x, y: target.y });
    expect(capEvt?.message).toBe(`${sol.name} captured ${ep.name} (+1 Hype)`);
  });

  it('TC-EP-HYPE-02: capturing an enemy-owned Exchange Point flips ownership and grants +1 Hype', () => {
    const state = makeEpSandbox({ round: 2 });
    const ep = state.exchangePoints.find((e) => e.id !== 'XP_CENTER')!;
    ep.owner = 'p2';
    ep.lastHypeRoundByPlayer = { p1: null, p2: 1 };
    const target = ep.tiles[0];
    const sol = spawnUnit(state, 'p1', 'APP-SOL-1', 'p1_sol', target.x, target.y + 1);
    state.players.p1.hype = 5;
    state.stateHash = computeStateHash(state);

    const res = applyAction(
      state,
      { type: 'MOVE', player: 'p1', unitId: sol.instanceId, toX: target.x, toY: target.y },
      data
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.state.exchangePoints.find((e) => e.id === ep.id)?.owner).toBe('p1');
    expect(res.state.players.p1.hype).toBe(6);
    const capEvt = res.events.find((e) => e.type === 'EXCHANGE_CAPTURE');
    expect(capEvt?.value).toBe(1);
    expect(capEvt?.message).toBe(`${sol.name} captured ${ep.name} (+1 Hype)`);
  });

  it('TC-EP-HYPE-03: moving onto an already-owned Exchange Point grants 0 Hype', () => {
    const state = makeEpSandbox({ round: 2 });
    const ep = state.exchangePoints.find((e) => e.id !== 'XP_CENTER')!;
    ep.owner = 'p1';
    ep.lastHypeRoundByPlayer = { p1: null, p2: null };
    const target = ep.tiles[0];
    const sol = spawnUnit(state, 'p1', 'APP-SOL-1', 'p1_sol', target.x, target.y + 1);
    state.players.p1.hype = 5;
    state.stateHash = computeStateHash(state);

    const res = applyAction(
      state,
      { type: 'MOVE', player: 'p1', unitId: sol.instanceId, toX: target.x, toY: target.y },
      data
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.state.players.p1.hype).toBe(5);
    expect(res.events.some((e) => e.type === 'EXCHANGE_CAPTURE')).toBe(false);
    expect(res.state.exchangePoints.find((e) => e.id === ep.id)?.lastHypeRoundByPlayer?.p1).toBeNull();
  });

  it('TC-EP-HYPE-04: anti-farming guardrail allows +1 Hype once per EP per player per full round, resets next round', () => {
    const state = makeEpSandbox({ round: 2 });
    const outerEps = state.exchangePoints.filter((e) => e.id !== 'XP_CENTER');
    const ep1 = outerEps[0];
    const ep2 = outerEps[1];
    const t1 = ep1.tiles[0];
    const t2 = ep2.tiles[0];

    const p1A = spawnUnit(state, 'p1', 'APP-SOL-1', 'p1_a', t1.x, t1.y + 1);
    const p1B = spawnUnit(state, 'p1', 'APP-SOL-1', 'p1_b', t1.x, t1.y + 2);
    const p1C = spawnUnit(state, 'p1', 'APP-SOL-1', 'p1_c', t2.x, t2.y + 1);
    const p2A = spawnUnit(state, 'p2', 'MIC-SOL-1', 'p2_a', t1.x + 1, t1.y);
    state.players.p1.hype = 3;
    state.players.p2.hype = 3;
    state.stateHash = computeStateHash(state);

    // 1. P1 captures EP-1 in Round 2 -> +1 Hype (3 -> 4)
    const r1 = applyAction(
      state,
      { type: 'MOVE', player: 'p1', unitId: p1A.instanceId, toX: t1.x, toY: t1.y },
      data
    );
    if (!r1.ok) throw new Error(`r1 failed: ${r1.error} ${r1.message}`);
    expect(r1.state.players.p1.hype).toBe(4);
    expect(r1.state.exchangePoints.find((e) => e.id === ep1.id)?.lastHypeRoundByPlayer?.p1).toBe(2);

    // Move p1A off EP-1 so p2A can step onto it during a simulated same-round flip (round still 2)
    let st = r1.state;
    st.units[p1A.instanceId].x = t1.x;
    st.units[p1A.instanceId].y = t1.y + 3;
    st.activePlayer = 'p2';
    st.turnNumber = 4; // still Round 2!
    st.pendingUndo = null;
    st.stateHash = computeStateHash(st);

    // 2. P2 flips EP-1 in Round 2 -> +1 Hype (3 -> 4)
    const r2 = applyAction(
      st,
      { type: 'MOVE', player: 'p2', unitId: p2A.instanceId, toX: t1.x, toY: t1.y },
      data
    );
    if (!r2.ok) throw new Error(`r2 failed: ${r2.error} ${r2.message}`);
    expect(r2.state.players.p2.hype).toBe(4);
    expect(r2.state.exchangePoints.find((e) => e.id === ep1.id)?.owner).toBe('p2');

    // Move p2A off EP-1 and simulate P1 recapturing EP-1 in the SAME Round 2 -> ownership flips, +0 Hype!
    st = r2.state;
    st.units[p2A.instanceId].x = t1.x + 2;
    st.units[p2A.instanceId].y = t1.y;
    st.activePlayer = 'p1';
    st.pendingUndo = null;
    st.stateHash = computeStateHash(st);

    const r3 = applyAction(
      st,
      { type: 'MOVE', player: 'p1', unitId: p1B.instanceId, toX: t1.x, toY: t1.y },
      data
    );
    if (!r3.ok) throw new Error(`r3 failed: ${r3.error} ${r3.message}`);
    expect(r3.state.exchangePoints.find((e) => e.id === ep1.id)?.owner).toBe('p1');
    expect(r3.state.players.p1.hype).toBe(4); // suppressed by guardrail!
    const pingPongEvt = r3.events.find((e) => e.type === 'EXCHANGE_CAPTURE');
    expect(pingPongEvt?.value).toBe(0);
    expect(pingPongEvt?.message).toBe(`${p1B.name} captured ${ep1.name}`);
    expect(pingPongEvt?.message).not.toContain('Hype');

    // Capturing a DIFFERENT EP (EP-2) in the same Round 2 STILL grants +1 Hype (4 -> 5)
    const r4 = applyAction(
      r3.state,
      { type: 'MOVE', player: 'p1', unitId: p1C.instanceId, toX: t2.x, toY: t2.y },
      data
    );
    if (!r4.ok) throw new Error(`r4 failed: ${r4.error} ${r4.message}`);
    expect(r4.state.players.p1.hype).toBe(5);

    // Advance to Round 3 via END_TURN (flip EP-1 back to p2 first)
    st = r4.state;
    const ep1Mut = st.exchangePoints.find((e) => e.id === ep1.id)!;
    ep1Mut.owner = 'p2';
    st.units[p1B.instanceId].y = t1.y + 4;
    st.round = 2;
    st.activePlayer = 'p2';
    st.pendingUndo = null;
    st.stateHash = computeStateHash(st);

    // Ending P2's turn advances draft.round from 2 -> 3 and grants P1 passive +2 Hype (5 -> 7)
    const nextRound = applyAction(st, { type: 'END_TURN', player: 'p2' }, data);
    if (!nextRound.ok) throw new Error(`nextRound failed: ${nextRound.error} ${nextRound.message}`);
    expect(nextRound.state.round).toBe(3);
    const hypeAtRound3Start = nextRound.state.players.p1.hype;
    const r3Ready = nextRound.state;
    r3Ready.players.p1.proPilotPromptPending = null;
    r3Ready.stateHash = computeStateHash(r3Ready);
    const r5 = applyAction(
      r3Ready,
      { type: 'MOVE', player: 'p1', unitId: p1A.instanceId, toX: t1.x, toY: t1.y },
      data
    );
    if (!r5.ok) throw new Error(`r5 failed: ${r5.error} ${r5.message}`);
    expect(r5.state.players.p1.hype).toBe(hypeAtRound3Start + 1);
    expect(r5.state.exchangePoints.find((e) => e.id === ep1.id)?.lastHypeRoundByPlayer?.p1).toBe(3);
  });

  it('TC-EP-HYPE-05: 2x2 Signature and 3x3 footprint landing on 2+ tiles of 2x2 Center EP grant exactly +1 Hype total', () => {
    const state = makeEpSandbox({ round: 1 });
    const centerEp = state.exchangePoints.find((e) => e.id === 'XP_CENTER')!;
    const minX = Math.min(...centerEp.tiles.map((t) => t.x));
    const minY = Math.min(...centerEp.tiles.map((t) => t.y));
    const sig = spawnUnit(state, 'p1', 'APP-SIG-1', 'p1_sig', minX, minY + 1);
    state.players.p1.hype = 2;
    state.stateHash = computeStateHash(state);

    // Moving 2x2 signature onto (minX, minY) covers all 4 tiles of XP_CENTER simultaneously
    const res = applyAction(
      state,
      { type: 'MOVE', player: 'p1', unitId: sig.instanceId, toX: minX, toY: minY },
      data
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.state.exchangePoints.find((e) => e.id === 'XP_CENTER')?.owner).toBe('p1');
    expect(res.state.players.p1.hype).toBe(3); // +1 total, NEVER +4
    expect(res.events.filter((e) => e.type === 'EXCHANGE_CAPTURE')).toHaveLength(1);

    // Verify getFootprintTiles supports 3x3 (9 tiles) and capturing XP_CENTER with a 3x3 unit still grants +1 once
    expect(getFootprintTiles(minX, minY, '3x3')).toHaveLength(9);
    const state3x3 = makeEpSandbox({ round: 1 });
    const u3 = spawnUnit(state3x3, 'p1', 'APP-SOL-1', 'p1_3x3', minX, minY + 1);
    (u3 as unknown as { footprint: string }).footprint = '3x3';
    state3x3.players.p1.hype = 2;
    state3x3.stateHash = computeStateHash(state3x3);
    const res3 = applyAction(
      state3x3,
      { type: 'MOVE', player: 'p1', unitId: u3.instanceId, toX: minX, toY: minY },
      data
    );
    expect(res3.ok).toBe(true);
    if (res3.ok) {
      expect(res3.state.players.p1.hype).toBe(3);
      expect(res3.events.filter((e) => e.type === 'EXCHANGE_CAPTURE')).toHaveLength(1);
    }
  });

  it('TC-EP-HYPE-06: Undo Move atomically reverts ownership, lastHypeRoundByPlayer, and exact hypeGranted (normal, 12/12 cap, and Hype freeze)', () => {
    // Subcase A: Normal capture at 5/12 -> 6/12 -> Undo restores 5/12, owner=null, lastHypeRoundByPlayer=null
    const base = makeEpSandbox({ round: 2, fogOfWarActive: false });
    const ep = base.exchangePoints.find((e) => e.id !== 'XP_CENTER')!;
    const t = ep.tiles[0];
    const sol = spawnUnit(base, 'p1', 'APP-SOL-1', 'sol', t.x, t.y + 1);
    base.players.p1.hype = 5;
    base.stateHash = computeStateHash(base);

    const m1 = applyAction(base, { type: 'MOVE', player: 'p1', unitId: sol.instanceId, toX: t.x, toY: t.y }, data);
    expect(m1.ok).toBe(true);
    expect(m1.state.players.p1.hype).toBe(6);
    expect(m1.state.exchangePoints.find((e) => e.id === ep.id)?.lastHypeRoundByPlayer?.p1).toBe(2);

    const u1 = applyAction(m1.state, { type: 'UNDO_MOVE', player: 'p1' }, data);
    expect(u1.ok).toBe(true);
    expect(u1.state.players.p1.hype).toBe(5);
    expect(u1.state.exchangePoints.find((e) => e.id === ep.id)?.owner).toBeNull();
    expect(u1.state.exchangePoints.find((e) => e.id === ep.id)?.lastHypeRoundByPlayer?.p1).toBeNull();

    // Re-capturing after Undo earns +1 Hype again!
    const m1Again = applyAction(u1.state, { type: 'MOVE', player: 'p1', unitId: sol.instanceId, toX: t.x, toY: t.y }, data);
    expect(m1Again.ok).toBe(true);
    expect(m1Again.state.players.p1.hype).toBe(6);

    // Subcase B: Capture at max_hype (12/12) -> +0 Hype -> Undo keeps 12/12 (NEVER 11/12!)
    const capped = makeEpSandbox({ round: 2, fogOfWarActive: false });
    const epCap = capped.exchangePoints.find((e) => e.id === ep.id)!;
    const solCap = spawnUnit(capped, 'p1', 'APP-SOL-1', 'sol_cap', t.x, t.y + 1);
    capped.players.p1.hype = 12;
    capped.stateHash = computeStateHash(capped);

    const mCap = applyAction(capped, { type: 'MOVE', player: 'p1', unitId: solCap.instanceId, toX: t.x, toY: t.y }, data);
    if (!mCap.ok) throw new Error(`mCap failed: ${mCap.error} ${mCap.message}`);
    expect(mCap.state.players.p1.hype).toBe(12);
    expect(mCap.state.exchangePoints.find((e) => e.id === epCap.id)?.owner).toBe('p1');
    expect(mCap.state.pendingUndo?.exchangeCaptureHypeGranted).toBe(0);
    expect(mCap.events.find((e) => e.type === 'EXCHANGE_CAPTURE')?.message).toBe(`${solCap.name} captured ${epCap.name}`);

    const uCap = applyAction(mCap.state, { type: 'UNDO_MOVE', player: 'p1' }, data);
    expect(uCap.ok).toBe(true);
    expect(uCap.state.players.p1.hype).toBe(12);
    expect(uCap.state.exchangePoints.find((e) => e.id === epCap.id)?.owner).toBeNull();
    expect(uCap.state.exchangePoints.find((e) => e.id === epCap.id)?.lastHypeRoundByPlayer?.p1).toBeNull();

    // Subcase C: Capture under active Hype Freeze (e.g., Robin's Halting All Trade) at 6/12 & 12/12
    for (const startHype of [6, 12]) {
      const frozen = makeEpSandbox({ round: 2, fogOfWarActive: false });
      const solF = spawnUnit(frozen, 'p1', 'APP-SOL-1', 'sol_f', t.x, t.y + 1);
      frozen.players.p1.hype = startHype;
      frozen.globalEffects.push({
        id: 'halting_all_trade_test',
        kind: 'HYPE_FREEZE',
        sourcePlayer: 'p2',
        targetScope: 'player',
        targetPlayer: 'p1',
        remainingTurns: 2,
        expiresAt: 'end_of_round',
      });
      frozen.stateHash = computeStateHash(frozen);

      const mF = applyAction(frozen, { type: 'MOVE', player: 'p1', unitId: solF.instanceId, toX: t.x, toY: t.y }, data);
      if (!mF.ok) throw new Error(`mF failed: ${mF.error} ${mF.message}`);
      expect(mF.state.exchangePoints.find((e) => e.id === ep.id)?.owner).toBe('p1');
      expect(mF.state.players.p1.hype).toBe(startHype);
      expect(mF.state.pendingUndo?.exchangeCaptureHypeGranted).toBe(0);
      expect(mF.events.find((e) => e.type === 'EXCHANGE_CAPTURE')?.message).toBe(`${solF.name} captured ${ep.name}`);
      expect(mF.events.find((e) => e.type === 'EXCHANGE_CAPTURE')?.payload?.suppressedByFreeze).toBe(true);

      const uF = applyAction(mF.state, { type: 'UNDO_MOVE', player: 'p1' }, data);
      expect(uF.ok).toBe(true);
      expect(uF.state.players.p1.hype).toBe(startHype);
      expect(uF.state.exchangePoints.find((e) => e.id === ep.id)?.owner).toBeNull();
    }
  });
});
