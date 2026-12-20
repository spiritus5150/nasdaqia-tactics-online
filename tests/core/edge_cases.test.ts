import { beforeAll, describe, expect, it } from 'vitest';
import {
  SKILL_IDS,
  applyAction,
  buildNeutralMarketState,
  computeEffectiveStats,
  computeStateHash,
  createGoddessInstance,
  createInitialState,
  evaluateMarketCloseTiebreaker,
  findNearestOpenPassableTile,
  forecastCombat,
  getEffectiveGoddessSkillCost,
  getLegalMoves,
  getSquadModelInfo,
  hasAlphaInMatch,
  instantiateDraftedUnit,
  isFootprintStraddlingFlankBorder,
  loadCanonicalData,
  loadMap,
  replayActions,
  validateMoveAction,
} from '../../src/core';
import type {
  Action,
  CanonicalGameData,
  FlankIndex,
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

function makePlainGrid(cols: number, rows: number, fill: TileType = 'plain'): TileType[][] {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => fill));
}

function makeSandboxState(options?: {
  mapDef?: MapDef;
  p1Faction?: 'Appla' | 'Micro' | 'Alpha' | 'Metty' | 'Nivi';
  p2Faction?: 'Appla' | 'Micro' | 'Alpha' | 'Metty' | 'Nivi';
  fogOfWarActive?: boolean;
  neutralMarketMode?: boolean;
  enableV11Terrain?: boolean;
  enableVixHazards?: boolean;
  plainBoard?: boolean;
  matchSeed?: number;
  monetizedFlank?: FlankIndex;
  p1Hype?: number;
  p2Hype?: number;
}): GameState {
  const mapDef = options?.mapDef ?? mediumMap;
  const market = buildNeutralMarketState(new Date('2026-12-18T16:00:00Z'), {
    fogOfWarActive: options?.fogOfWarActive ?? false,
    marketSession: options?.fogOfWarActive ? 'closed' : 'open',
  });
  const base = createInitialState({
    data,
    mapDef,
    matchSeed: options?.matchSeed ?? 1337,
    marketState: market,
    rules: {
      tier: mapDef.tier,
      mapId: mapDef.map_id,
      fogOfWarActive: options?.fogOfWarActive ?? false,
      neutralMarketMode: options?.neutralMarketMode ?? true,
      enableV11Terrain: options?.enableV11Terrain ?? true,
      enableVixHazards: options?.enableVixHazards ?? false,
    },
  });

  const p1Fac = options?.p1Faction ?? 'Alpha';
  const p2Fac = options?.p2Faction ?? 'Nivi';
  const p1GodDef = data.goddessesByFaction[p1Fac];
  const p2GodDef = data.goddessesByFaction[p2Fac];

  const p1God = createGoddessInstance('p1', p1GodDef, 'p1_goddess', 1, base.rows - 1);
  const p2God = createGoddessInstance('p2', p2GodDef, 'p2_goddess', base.cols - 2, 0);

  const state: GameState = {
    ...base,
    phase: 'PLAYING',
    round: 1,
    turnNumber: 1,
    activePlayer: 'p1',
    monetizedFlank: options?.monetizedFlank ?? 1,
    tiles: options?.plainBoard ? makePlainGrid(base.cols, base.rows) : base.tiles,
    players: {
      p1: {
        ...base.players.p1,
        faction: p1Fac,
        goddessId: p1GodDef.id,
        hype: options?.p1Hype ?? 8,
        flankCp: [6, 6, 6],
        initialUnitCount: 1,
      },
      p2: {
        ...base.players.p2,
        faction: p2Fac,
        goddessId: p2GodDef.id,
        hype: options?.p2Hype ?? 8,
        flankCp: [6, 6, 6],
        initialUnitCount: 1,
      },
    },
    units: {
      p1_goddess: p1God,
      p2_goddess: p2God,
    },
  };
  state.stateHash = computeStateHash(state);
  return state;
}

function addUnit(
  state: GameState,
  owner: PlayerId,
  defId: string,
  instanceId: string,
  x: number,
  y: number,
  overrides?: Partial<UnitInstance>
): UnitInstance {
  const inst = instantiateDraftedUnit(data, owner, defId, instanceId, x, y);
  if (!inst) {
    throw new Error(`Unknown unit defId: ${defId}`);
  }
  const unit: UnitInstance = { ...inst, ...overrides };
  state.units[instanceId] = unit;
  state.players[owner].initialUnitCount += 1;
  state.stateHash = computeStateHash(state);
  return unit;
}

describe('Edge-case rules & TC-* verification matrix', () => {
  // -------------------------------------------------------------------------
  // Section 1: Mutual Cage (Alpha Bot + Bucky)
  // -------------------------------------------------------------------------
  describe('1. Alpha Bot + Bucky Mutual Cage (TC-CAGE-01..04)', () => {
    it('TC-CAGE-01: Bucky CUDA Lock-In blocks Alpha Soldier exiting Center despite Alpha Bot toll waiver', () => {
      const state = makeSandboxState({ p1Faction: 'Alpha', p2Faction: 'Nivi', plainBoard: true });
      // Center on 18x20 medium board is cols 6..11
      addUnit(state, 'p1', 'ALP-SIG-1', 'alpha_bot', 7, 8);
      addUnit(state, 'p2', 'NIV-EXC-2', 'bucky', 10, 8);
      const soldier = addUnit(state, 'p1', 'ALP-SOL-1', 'alp_sol', 6, 10);

      const moveRes = applyAction(state, { type: 'MOVE', unitId: soldier.instanceId, toX: 5, toY: 10 }, data);
      expect(moveRes.ok).toBe(false);
      if (!moveRes.ok) {
        expect(moveRes.error).toBe('BLOCKED_BY_CUDA_LOCK_IN');
      }
      // Legal moves must not contain any tile outside flank 1 (cols 6..11)
      const legal = getLegalMoves(state, soldier.instanceId);
      for (const m of legal) {
        expect(m.x).toBeGreaterThanOrEqual(6);
        expect(m.x).toBeLessThanOrEqual(11);
      }
    });

    it('TC-CAGE-02: Parallel Compute swaps non-Elite units across flanks, bypassing both locks', () => {
      const state = makeSandboxState({ p1Faction: 'Nivi', p2Faction: 'Alpha', plainBoard: true, p1Hype: 6 });
      addUnit(state, 'p2', 'ALP-SIG-1', 'alpha_bot', 7, 8);
      const bucky = addUnit(state, 'p1', 'NIV-EXC-2', 'bucky', 10, 8);
      const niviSol = addUnit(state, 'p1', 'NIV-SOL-1', 'niv_sol', 6, 10);
      const niviTank = addUnit(state, 'p1', 'NIV-TNK-1', 'niv_tank', 3, 10);

      const res = applyAction(
        state,
        {
          type: 'USE_SKILL',
          actorId: bucky.instanceId,
          skillId: SKILL_IDS.PARALLEL_COMPUTE,
          targetUnitId: niviSol.instanceId,
          secondaryUnitId: niviTank.instanceId,
        },
        data
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.state.units.niv_sol.x).toBe(3);
        expect(res.state.units.niv_sol.y).toBe(10);
        expect(res.state.units.niv_tank.x).toBe(6);
        expect(res.state.units.niv_tank.y).toBe(10);
        expect(res.state.players.p1.hype).toBe(0);
      }
    });

    it('TC-CAGE-03: Parallel Compute rejects Alpha Bot (Signature) and enemy Elite targets', () => {
      const state = makeSandboxState({ p1Faction: 'Nivi', p2Faction: 'Alpha', plainBoard: true, p1Hype: 10 });
      const alphaBot = addUnit(state, 'p2', 'ALP-SIG-1', 'alpha_bot', 7, 8);
      const bucky = addUnit(state, 'p1', 'NIV-EXC-2', 'bucky', 10, 8);
      const enemyElite = addUnit(state, 'p2', 'ALP-SOL-3', 'alp_elite', 9, 10);
      const niviTank = addUnit(state, 'p1', 'NIV-TNK-1', 'niv_tank', 3, 10);

      const resSig = applyAction(
        state,
        {
          type: 'USE_SKILL',
          actorId: bucky.instanceId,
          skillId: SKILL_IDS.PARALLEL_COMPUTE,
          targetUnitId: alphaBot.instanceId,
          secondaryUnitId: niviTank.instanceId,
        },
        data
      );
      expect(resSig.ok).toBe(false);
      if (!resSig.ok) expect(resSig.error).toBe('INVALID_TARGET_NON_ELITE_ONLY');

      const resElite = applyAction(
        state,
        {
          type: 'USE_SKILL',
          actorId: bucky.instanceId,
          skillId: SKILL_IDS.PARALLEL_COMPUTE,
          targetUnitId: enemyElite.instanceId,
          secondaryUnitId: niviTank.instanceId,
        },
        data
      );
      expect(resElite.ok).toBe(false);
      if (!resElite.ok) expect(resElite.error).toBe('INVALID_TARGET_NON_ELITE_ONLY');
    });

    it('TC-CAGE-04: Ending turn with unspent CP inside locked flank advances cleanly with zero soft-lock', () => {
      const state = makeSandboxState({ p1Faction: 'Alpha', p2Faction: 'Nivi', plainBoard: true });
      addUnit(state, 'p1', 'ALP-SIG-1', 'alpha_bot', 7, 8);
      addUnit(state, 'p2', 'NIV-EXC-2', 'bucky', 10, 8);
      addUnit(state, 'p1', 'ALP-SOL-1', 'alp_sol', 8, 12);
      state.players.p1.flankCp = [0, 3, 0];

      const endRes = applyAction(state, { type: 'END_TURN' }, data);
      expect(endRes.ok).toBe(true);
      if (endRes.ok) {
        expect(endRes.state.activePlayer).toBe('p2');
        expect(endRes.state.turnNumber).toBe(2);
      }
    });
  });

  // -------------------------------------------------------------------------
  // Section 2: Alpha Bot Web Crawling
  // -------------------------------------------------------------------------
  describe('2. Alpha Bot Web Crawling (TC-WEB-01..04)', () => {
    it('TC-WEB-01: Friendly 4 MOV Soldier in Alpha Bot flank crosses border onto Plain for 1 MOV (3 MOV left)', () => {
      const state = makeSandboxState({ p1Faction: 'Alpha', p2Faction: 'Metty', plainBoard: true });
      addUnit(state, 'p1', 'ALP-SIG-1', 'alpha_bot', 8, 8);
      const soldier = addUnit(state, 'p1', 'ALP-SOL-1', 'alp_sol', 6, 10);

      const check = validateMoveAction(state, soldier, 5, 10);
      expect(check.ok).toBe(true);
      expect(check.cost).toBe(1);

      const legal = getLegalMoves(state, soldier.instanceId);
      const borderTile = legal.find((m) => m.x === 5 && m.y === 10);
      expect(borderTile).toBeDefined();
      expect(borderTile!.cost).toBe(1);

      // Should reach 3 more tiles left into West flank (col 2, row 10) for total 4 MOV
      const farLeft = legal.find((m) => m.x === 2 && m.y === 10);
      expect(farLeft).toBeDefined();
      expect(farLeft!.cost).toBe(4);
    });

    it('TC-WEB-02: Web Crawling does NOT grant +3 MOV on intra-flank moves (max distance = 4, not 7)', () => {
      const state = makeSandboxState({ p1Faction: 'Alpha', p2Faction: 'Metty', plainBoard: true });
      addUnit(state, 'p1', 'ALP-SIG-1', 'alpha_bot', 8, 4);
      const soldier = addUnit(state, 'p1', 'ALP-SOL-1', 'alp_sol', 8, 12);

      const legal = getLegalMoves(state, soldier.instanceId);
      const sameFlankMoves = legal.filter((m) => m.x >= 6 && m.x <= 11);
      const maxDist = Math.max(...sameFlankMoves.map((m) => Math.abs(m.x - 8) + Math.abs(m.y - 12)));
      expect(maxDist).toBe(4);
    });

    it('TC-WEB-03: 5 friendly units crossing into Monetized Flank with Alpha Bot cap Hype gain at +4/turn', () => {
      let state = makeSandboxState({
        p1Faction: 'Alpha',
        p2Faction: 'Metty',
        plainBoard: true,
        monetizedFlank: 1,
        p1Hype: 0,
      });
      addUnit(state, 'p1', 'ALP-SIG-1', 'alpha_bot', 8, 4);
      for (let i = 0; i < 5; i++) {
        addUnit(state, 'p1', 'ALP-SOL-1', `f_${i}`, 5, 8 + i);
      }
      state.players.p1.flankCp = [6, 6, 6];

      const hypeAfter: number[] = [];
      for (let i = 0; i < 5; i++) {
        const res = applyAction(state, { type: 'MOVE', unitId: `f_${i}`, toX: 6, toY: 8 + i }, data);
        expect(res.ok).toBe(true);
        if (res.ok) {
          state = res.state;
          hypeAfter.push(state.players.p1.hype);
        }
      }
      expect(hypeAfter).toEqual([1, 2, 3, 4, 4]);
    });

    it('TC-WEB-04: Enemy unit crossing into Alpha Bot Monetized Flank also grants Alpha +1 Hype', () => {
      const state = makeSandboxState({
        p1Faction: 'Alpha',
        p2Faction: 'Metty',
        plainBoard: true,
        monetizedFlank: 1,
        p1Hype: 2,
      });
      addUnit(state, 'p1', 'ALP-SIG-1', 'alpha_bot', 8, 4);
      const enemy = addUnit(state, 'p2', 'MET-SOL-1', 'e_1', 5, 10);
      state.activePlayer = 'p2';
      state.players.p2.flankCp = [6, 6, 6];

      // Note: enemy is in West flank (5), crosses into Center (6) — allowed because Alpha Bot is in Center
      const res = applyAction(state, { type: 'MOVE', unitId: enemy.instanceId, toX: 6, toY: 10 }, data);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.state.players.p1.hype).toBe(3);
      }
    });
  });

  // -------------------------------------------------------------------------
  // Section 3: Alpha Bot Index Handoff (8H)
  // -------------------------------------------------------------------------
  describe('3. Alpha Bot Index Handoff (TC-IDX-01..03)', () => {
    it('TC-IDX-01: 8H start-of-turn, 4 CP in flank, enemy Lead 2 -> Alpha ends 5H/0 CP, Metty gets 1 CP floor', () => {
      const state = makeSandboxState({
        p1Faction: 'Alpha',
        p2Faction: 'Metty',
        plainBoard: true,
        p1Hype: 8,
      });
      // Put P2 Metty Goddess in Center flank (Lead 2 -> nextTurn base CP = 2)
      state.units.p2_goddess.x = 9;
      state.units.p2_goddess.y = 0;
      const alphaBot = addUnit(state, 'p1', 'ALP-SIG-1', 'alpha_bot', 7, 8);
      state.players.p1.flankCp = [3, 4, 2];

      const res = applyAction(
        state,
        { type: 'USE_SKILL', actorId: alphaBot.instanceId, skillId: SKILL_IDS.INDEX_HANDOFF },
        data
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.state.players.p1.hype).toBe(5);
        expect(res.state.players.p1.flankCp[1]).toBe(0);
        expect(res.state.players.p2.nextTurnSiphonedCp[1]).toBe(1);

        // End P1 turn -> verify Metty receives exactly 1 CP (floor preserved) in Center flank
        const p2Turn = applyAction(res.state, { type: 'END_TURN' }, data);
        expect(p2Turn.ok).toBe(true);
        if (p2Turn.ok) {
          expect(p2Turn.state.players.p2.flankCp[1]).toBe(1);
        }
      }
    });

    it('TC-IDX-02: 8H start-of-turn, 4 CP in flank, enemy Nivi Lead 5 -> siphons 2 CP, Nivi gets 3 CP, Alpha gains +6H', () => {
      const state = makeSandboxState({
        p1Faction: 'Alpha',
        p2Faction: 'Nivi',
        plainBoard: true,
        p1Hype: 8,
      });
      state.units.p2_goddess.x = 9;
      state.units.p2_goddess.y = 0;
      const alphaBot = addUnit(state, 'p1', 'ALP-SIG-1', 'alpha_bot', 7, 8);
      state.players.p1.flankCp = [3, 4, 2];

      const res = applyAction(
        state,
        { type: 'USE_SKILL', actorId: alphaBot.instanceId, skillId: SKILL_IDS.INDEX_HANDOFF },
        data
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.state.players.p1.hype).toBe(6);
        expect(res.state.players.p1.flankCp[1]).toBe(0);
        expect(res.state.players.p2.nextTurnSiphonedCp[1]).toBe(2);

        const p2Turn = applyAction(res.state, { type: 'END_TURN' }, data);
        expect(p2Turn.ok).toBe(true);
        if (p2Turn.ok) {
          expect(p2Turn.state.players.p2.flankCp[1]).toBe(3);
        }
      }
    });

    it('TC-IDX-03: Index Handoff rejected after any unit already moved this turn', () => {
      const state = makeSandboxState({
        p1Faction: 'Alpha',
        p2Faction: 'Nivi',
        plainBoard: true,
        p1Hype: 10,
      });
      const alphaBot = addUnit(state, 'p1', 'ALP-SIG-1', 'alpha_bot', 7, 8);
      const soldier = addUnit(state, 'p1', 'ALP-SOL-1', 'alp_sol', 2, 12);

      const moveRes = applyAction(state, { type: 'MOVE', unitId: soldier.instanceId, toX: 2, toY: 11 }, data);
      expect(moveRes.ok).toBe(true);
      if (moveRes.ok) {
        const res = applyAction(
          moveRes.state,
          { type: 'USE_SKILL', actorId: alphaBot.instanceId, skillId: SKILL_IDS.INDEX_HANDOFF },
          data
        );
        expect(res.ok).toBe(false);
        if (!res.ok) expect(res.error).toBe('START_OF_TURN_ONLY');
      }
    });
  });

  // -------------------------------------------------------------------------
  // Section 4: 2x2 Signature Unit Footprint
  // -------------------------------------------------------------------------
  describe('4. 2x2 Signature Unit Footprint & Mechanics (TC-2X2-01..04)', () => {
    it('TC-2X2-01: Stepping 2x2 unit 1 tile right where 1 of 2 newly entered tiles is Grove costs 2 MOV', () => {
      const state = makeSandboxState({ p1Faction: 'Appla', p2Faction: 'Nivi', plainBoard: true });
      state.tiles[8][9] = 'grove';
      const sig = addUnit(state, 'p1', 'APP-SIG-1', 'rex', 7, 8);

      const check = validateMoveAction(state, sig, 8, 8);
      expect(check.ok).toBe(true);
      expect(check.cost).toBe(2);
    });

    it('TC-2X2-02: Stepping 2x2 unit 1 tile right where 1 of 2 newly entered tiles is River is rejected', () => {
      const state = makeSandboxState({ p1Faction: 'Appla', p2Faction: 'Nivi', plainBoard: true });
      state.tiles[9][9] = 'river';
      const sig = addUnit(state, 'p1', 'APP-SIG-1', 'rex', 7, 8);

      const check = validateMoveAction(state, sig, 8, 8);
      expect(check.ok).toBe(false);
      expect(check.error).toBe('IMPASSABLE_RIVER');
    });

    it('TC-2X2-03: 2x2 occupying (5,5)..(6,6) is valid melee target (dist=1) from enemy at (7,6)', () => {
      const state = makeSandboxState({ p1Faction: 'Appla', p2Faction: 'Nivi', plainBoard: true });
      const sig = addUnit(state, 'p1', 'APP-SIG-1', 'rex', 5, 5);
      const enemy = addUnit(state, 'p2', 'NIV-SOL-1', 'niv_sol', 7, 6);

      const fc = forecastCombat(state, enemy.instanceId, sig.instanceId);
      expect(fc.canAttack).toBe(true);
      expect(fc.distance).toBe(1);
    });

    it('TC-2X2-04: 2x2 unit landing with (8,8) on outer Exchange Point triggers sticky capture', () => {
      const state = makeSandboxState({ p1Faction: 'Appla', p2Faction: 'Nivi', plainBoard: true });
      state.exchangePoints = [
        { id: 'XP_TEST', name: 'Test Pad', flank: 1, tiles: [{ x: 8, y: 8 }], owner: null, capturedAtTurn: null },
      ];
      state.tiles[8][8] = 'exchange_point';
      // Anchor at (6,7) -> occupy (6..7, 7..8); move 1 right -> anchor (7,7) occupies (8,8)
      const sig = addUnit(state, 'p1', 'APP-SIG-1', 'rex', 6, 7);

      const res = applyAction(state, { type: 'MOVE', unitId: sig.instanceId, toX: 7, toY: 7 }, data);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.state.exchangePoints[0].owner).toBe('p1');
      }
    });

    it('TC-2X2-05: 2x2 Signature sitting on West flank edge (4,7) CANNOT stop straddling border at (5,7)', () => {
      const state = makeSandboxState({ p1Faction: 'Metty', p2Faction: 'Nivi', plainBoard: true });
      // Medium flankColumns: [[0,5], [6,11], [12,17]] -> x=5 straddles West(5) and Center(6)
      const daemon = addUnit(state, 'p1', 'MET-SIG-1', 'daemon', 4, 7);

      expect(isFootprintStraddlingFlankBorder(state.flankColumns, 4, '2x2')).toBe(false);
      expect(isFootprintStraddlingFlankBorder(state.flankColumns, 5, '2x2')).toBe(true);
      expect(isFootprintStraddlingFlankBorder(state.flankColumns, 6, '2x2')).toBe(false);

      const check = validateMoveAction(state, daemon, 5, 7);
      expect(check.ok).toBe(false);
      expect(check.error).toBe('FLANK_BORDER_STRADDLE');

      const moves = getLegalMoves(state, daemon.instanceId);
      expect(moves.some((m) => m.x === 5 || m.x === 11)).toBe(false);
    });

    it('TC-2X2-06: Daemon (MOV 4) on West edge (4,7) fully commits across border to (6,7) for 4 MOV, and symmetrically (6,7) -> (4,7)', () => {
      const state = makeSandboxState({ p1Faction: 'Metty', p2Faction: 'Nivi', plainBoard: true });
      const daemon = addUnit(state, 'p1', 'MET-SIG-1', 'daemon', 4, 7);

      const checkRight = validateMoveAction(state, daemon, 6, 7);
      expect(checkRight.ok).toBe(true);
      expect(checkRight.cost).toBe(4);
      expect(checkRight.crossesFlank).toBe(true);
      expect(checkRight.flanksEntered).toEqual([1]);
      expect(checkRight.path).toEqual([
        { x: 4, y: 7 },
        { x: 5, y: 7 },
        { x: 6, y: 7 },
      ]);

      // Symmetric crossing right-to-left from Center edge (6,7) -> West edge (4,7)
      const state2 = makeSandboxState({ p1Faction: 'Metty', p2Faction: 'Nivi', plainBoard: true });
      const daemon2 = addUnit(state2, 'p1', 'MET-SIG-1', 'daemon2', 6, 7);
      const checkLeft = validateMoveAction(state2, daemon2, 4, 7);
      expect(checkLeft.ok).toBe(true);
      expect(checkLeft.cost).toBe(4);
      expect(checkLeft.crossesFlank).toBe(true);
      expect(checkLeft.flanksEntered).toEqual([0]);
      expect(checkLeft.path).toEqual([
        { x: 6, y: 7 },
        { x: 5, y: 7 },
        { x: 4, y: 7 },
      ]);
    });

    it('TC-2X2-07: Alpha Bot (MOV 3, own toll waiver) on edge (4,7) commits across to (6,7) for 2 MOV with 1 MOV to spare', () => {
      const state = makeSandboxState({ p1Faction: 'Alpha', p2Faction: 'Nivi', plainBoard: true });
      const alphaBot = addUnit(state, 'p1', 'ALP-SIG-1', 'ab', 4, 7);

      const cross = validateMoveAction(state, alphaBot, 6, 7);
      expect(cross.ok).toBe(true);
      expect(cross.cost).toBe(2);
      expect(cross.crossesFlank).toBe(true);

      // 1 MOV remaining reaches (7,7), (6,6), (6,8)
      const further = validateMoveAction(state, alphaBot, 7, 7);
      expect(further.ok).toBe(true);
      expect(further.cost).toBe(3);

      // Still never allowed to stop straddling
      const straddle = validateMoveAction(state, alphaBot, 5, 7);
      expect(straddle.ok).toBe(false);
      expect(straddle.error).toBe('FLANK_BORDER_STRADDLE');
    });

    it('TC-2X2-08: Rex Studio (MOV 3) needs Road (+1 MOV) to commit across border, and is blocked by River or Bucky CUDA Lock-In', () => {
      const state = makeSandboxState({ p1Faction: 'Appla', p2Faction: 'Nivi', plainBoard: true });
      const rex = addUnit(state, 'p1', 'APP-SIG-1', 'rex', 4, 7);

      // On plains (MOV 3 < 4), cannot cross to (6,7)
      const noRoad = validateMoveAction(state, rex, 6, 7);
      expect(noRoad.ok).toBe(false);
      expect(noRoad.error).toBe('INSUFFICIENT_MOV');

      // Starting on Road (MOV 3 + 1 = 4) CAN fully commit to (6,7)
      state.tiles[7][4] = 'road';
      const withRoad = validateMoveAction(state, rex, 6, 7);
      expect(withRoad.ok).toBe(true);
      expect(withRoad.cost).toBe(4);

      // River on destination blocks full commit
      state.tiles[7][7] = 'river';
      const riverBlocked = validateMoveAction(state, rex, 6, 7);
      expect(riverBlocked.ok).toBe(false);
      expect(riverBlocked.error).toBe('IMPASSABLE_RIVER');

      // Bucky in West flank strictly blocks crossing even with Road
      state.tiles[7][7] = 'plain';
      addUnit(state, 'p2', 'NIV-EXC-2', 'bucky', 1, 7);
      const buckyBlocked = validateMoveAction(state, rex, 6, 7);
      expect(buckyBlocked.ok).toBe(false);
      expect(buckyBlocked.error).toBe('BLOCKED_BY_CUDA_LOCK_IN');
    });

    it('TC-2X2-09: findNearestOpenPassableTile and PLACE_UNIT deployment never place a 2x2 Signature straddling a flank border', () => {
      const state = makeSandboxState({ p1Faction: 'Appla', p2Faction: 'Nivi', plainBoard: true });
      const nearest = findNearestOpenPassableTile(state, { x: 5, y: 17 }, '2x2');
      expect(nearest).not.toBeNull();
      if (nearest) {
        expect(isFootprintStraddlingFlankBorder(state.flankColumns, nearest.x, '2x2')).toBe(false);
      }

      // DEPLOY phase PLACE_UNIT rejects straddling x=5 with FLANK_BORDER_STRADDLE
      state.phase = 'DEPLOY';
      const rex = addUnit(state, 'p1', 'APP-SIG-1', 'rex_dep', 2, 17);
      const badDeploy = applyAction(
        state,
        { type: 'PLACE_UNIT', player: 'p1', unitId: rex.instanceId, x: 5, y: 17 },
        data
      );
      expect(badDeploy.ok).toBe(false);
      if (!badDeploy.ok) {
        expect(badDeploy.error).toBe('FLANK_BORDER_STRADDLE');
      }
      const edgeDeploy = applyAction(
        state,
        { type: 'PLACE_UNIT', player: 'p1', unitId: rex.instanceId, x: 4, y: 17 },
        data
      );
      expect(edgeDeploy.ok).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // Section 5: Simultaneous Death Triggers & Closing Bell Tie-Breakers
  // -------------------------------------------------------------------------
  describe('5. Simultaneous Deaths & Closing Bell (TC-DEATH-01..03)', () => {
    it('TC-DEATH-01: Metaverse Meltdown killing 3 enemies in Left flank triggers The Algorithm 3x (+3H, +3/-3 min 0, +3 CP)', () => {
      const state = makeSandboxState({
        p1Faction: 'Metty',
        p2Faction: 'Appla',
        plainBoard: true,
        p1Hype: 8,
      });
      // Friendly Metty squad in Left flank with DEF 2 (should clamp to 0 after -3)
      addUnit(state, 'p1', 'MET-SOL-1', 'met_sol', 2, 10);
      // 3 low-HP enemies in Left flank (30% max HP kills all 3 simultaneously)
      addUnit(state, 'p2', 'APP-FOD-1', 'e1', 1, 4, { hp: 1 });
      addUnit(state, 'p2', 'APP-FOD-1', 'e2', 2, 4, { hp: 1 });
      addUnit(state, 'p2', 'APP-FOD-1', 'e3', 3, 4, { hp: 1 });
      // Also put Metty Goddess in Left flank? No, doesn't matter for targeting flank 0
      state.players.p1.nextTurnBonusCp = [0, 0, 0];

      const res = applyAction(
        state,
        {
          type: 'USE_SKILL',
          actorId: 'p1_goddess',
          skillId: SKILL_IDS.METAVERSE_MELTDOWN,
          targetFlank: 0,
        },
        data
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.state.units.e1.alive).toBe(false);
        expect(res.state.units.e2.alive).toBe(false);
        expect(res.state.units.e3.alive).toBe(false);
        // Spent 8H -> 0H, then gained +3H from 3 deaths -> 3H
        expect(res.state.players.p1.hype).toBe(3);
        expect(res.state.players.p1.nextTurnBonusCp[0]).toBe(3);
        expect(res.state.units.met_sol.algorithmAtkStacks).toBe(3);
        expect(res.state.units.met_sol.algorithmDefStacks).toBe(3);

        // Verify effective DEF floors at 0 and ATK boosted by +3
        const effStats = computeEffectiveStats(res.state, res.state.units.met_sol);
        const baseSol = data.unitsById['MET-SOL-1'];
        expect(effStats.def).toBe(0);
        expect(effStats.atk).toBe(baseSol.atk + 3);
      }
    });

    it('TC-DEATH-02: Grace (8H) rejected during Closing Bell with HEALING_DISABLED_CLOSING_BELL and Hype unspent', () => {
      const state = makeSandboxState({
        p1Faction: 'Nivi',
        p2Faction: 'Appla',
        plainBoard: true,
        p1Hype: 10,
      });
      state.round = 17;
      state.closingBellActive = true;
      const b300 = addUnit(state, 'p1', 'NIV-SIG-1', 'b300', 7, 10, { hp: 20 });

      const res = applyAction(
        state,
        { type: 'USE_SKILL', actorId: b300.instanceId, skillId: SKILL_IDS.GRACE },
        data
      );
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toBe('HEALING_DISABLED_CLOSING_BELL');
        expect(res.state.players.p1.hype).toBe(10);
      }
    });

    it('TC-DEATH-03: Equal $14 funding tiebreaker falls back to exact rational Goddess HP% (24/45 > 20/40)', () => {
      const state = makeSandboxState({ p1Faction: 'Appla', p2Faction: 'Micro', plainBoard: true });
      state.round = 20;
      state.units.p1_goddess.hp = 20;
      state.units.p1_goddess.maxHp = 40;
      state.units.p2_goddess.hp = 24;
      state.units.p2_goddess.maxHp = 45;
      addUnit(state, 'p1', 'APP-TNK-3', 'p1_cost14', 2, 12, { cost: 14 });
      addUnit(state, 'p2', 'MIC-TNK-3', 'p2_cost14', 2, 4, { cost: 14 });

      const winner = evaluateMarketCloseTiebreaker(state);
      expect(winner.winner).toBe('p2');
      expect(winner.reason).toBe('CLOSING_BELL_GODDESS_HP_PCT');
    });
  });

  // -------------------------------------------------------------------------
  // Section 6: Daemon +4 Hype/Turn Cap & B300-A1 7% Max HP True Damage
  // -------------------------------------------------------------------------
  describe('6. Daemon & B300-A1 Signature Passives (TC-SIG-01..02)', () => {
    it('TC-SIG-01: Daemon in Center with 6 enemies grants +2 passive + min(4,6)=+4 -> 8 Hype total (not 10)', () => {
      const state = makeSandboxState({
        p1Faction: 'Appla',
        p2Faction: 'Metty',
        plainBoard: true,
        p1Hype: 4,
        p2Hype: 2,
      });
      state.round = 2;
      state.turnNumber = 3;
      state.activePlayer = 'p1';
      addUnit(state, 'p2', 'MET-SIG-1', 'daemon', 7, 4);
      for (let i = 0; i < 6; i++) {
        addUnit(state, 'p1', 'APP-SOL-1', `p1_s${i}`, 6 + i, 12);
      }

      const endRes = applyAction(state, { type: 'END_TURN' }, data);
      expect(endRes.ok).toBe(true);
      if (endRes.ok) {
        expect(endRes.state.activePlayer).toBe('p2');
        expect(endRes.state.players.p2.hype).toBe(8);
      }
    });

    it('TC-SIG-02: B300-A1 Circular Financing deals ceil(7% Max HP) true dmg: 8->1, 30->3, 45->4', () => {
      const state = makeSandboxState({
        p1Faction: 'Micro',
        p2Faction: 'Nivi',
        plainBoard: true,
      });
      state.activePlayer = 'p1';
      addUnit(state, 'p2', 'NIV-SIG-1', 'b300', 1, 2);
      addUnit(state, 'p1', 'MIC-FOD-1', 'fod8', 1, 10, { hp: 8, maxHp: 8 });
      addUnit(state, 'p1', 'MIC-TNK-1', 'sol30', 2, 10, { hp: 30, maxHp: 30 });
      state.units.p1_goddess.x = 3;
      state.units.p1_goddess.y = 10;
      state.units.p1_goddess.hp = 45;
      state.units.p1_goddess.maxHp = 45;

      const endRes = applyAction(state, { type: 'END_TURN' }, data);
      expect(endRes.ok).toBe(true);
      if (endRes.ok) {
        expect(endRes.state.units.fod8.hp).toBe(7); // 8 - ceil(0.56)=1
        expect(endRes.state.units.sol30.hp).toBe(27); // 30 - ceil(2.10)=3
        expect(endRes.state.units.p1_goddess.hp).toBe(41); // 45 - ceil(3.15)=4
      }
    });
  });

  // -------------------------------------------------------------------------
  // Section 7: Asha HypePass+ 2T Discount & Savior
  // -------------------------------------------------------------------------
  describe('7. Asha HypePass+ & Savior (TC-ASHA-01..03)', () => {
    it('TC-ASHA-01: Hyperscale + HypePass+ discounts Micro skills to 1/3/5 on Turns 5 & 6, reverting to 3/5/7 on Turn 7', () => {
      let state = makeSandboxState({
        p1Faction: 'Micro',
        p2Faction: 'Appla',
        plainBoard: true,
        p1Hype: 12,
      });
      state.round = 5;
      state.turnNumber = 9;
      state.units.p1_goddess.isHyperscale = true;
      state.units.p1_goddess.hyperscaleActivatedTurn = 9;
      const asha = addUnit(state, 'p1', 'MIC-EXC-2', 'asha', 8, 12);

      const cast = applyAction(
        state,
        { type: 'USE_SKILL', actorId: asha.instanceId, skillId: SKILL_IDS.HYPEPASS_PLUS },
        data
      );
      expect(cast.ok).toBe(true);
      if (!cast.ok) return;
      state = cast.state;

      // Turn 5 (Micro's 1st turn with HypePass+)
      expect(getEffectiveGoddessSkillCost(state, 'p1', SKILL_IDS.PATCH_TUESDAY)).toBe(1);
      expect(getEffectiveGoddessSkillCost(state, 'p1', SKILL_IDS.ACQUISITION_BINGE)).toBe(3);
      expect(getEffectiveGoddessSkillCost(state, 'p1', SKILL_IDS.HOSTILE_TAKEOVER)).toBe(5);

      // Advance P1 end -> P2 end -> P1 start (Micro's 2nd turn, Round 6)
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      expect(state.activePlayer).toBe('p1');
      expect(state.round).toBe(6);
      expect(getEffectiveGoddessSkillCost(state, 'p1', SKILL_IDS.PATCH_TUESDAY)).toBe(1);
      expect(getEffectiveGoddessSkillCost(state, 'p1', SKILL_IDS.ACQUISITION_BINGE)).toBe(3);
      expect(getEffectiveGoddessSkillCost(state, 'p1', SKILL_IDS.HOSTILE_TAKEOVER)).toBe(5);

      // Advance P1 end -> P2 end -> P1 start (Micro's 3rd turn, Round 7 -> expired!)
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      expect(state.round).toBe(7);
      expect(getEffectiveGoddessSkillCost(state, 'p1', SKILL_IDS.PATCH_TUESDAY)).toBe(3);
      expect(getEffectiveGoddessSkillCost(state, 'p1', SKILL_IDS.ACQUISITION_BINGE)).toBe(5);
      expect(getEffectiveGoddessSkillCost(state, 'p1', SKILL_IDS.HOSTILE_TAKEOVER)).toBe(7);
    });

    it('TC-ASHA-02: Savior triggers when friendly 30 HP unit in Asha flank survives at 3 HP (10%), healing +15 to 18 HP', () => {
      // Find a deterministic seed where attacker hits (no crit) and deals exactly 27 damage
      let found = false;
      for (let seed = 1; seed <= 200; seed++) {
        const state = makeSandboxState({
          p1Faction: 'Appla',
          p2Faction: 'Micro',
          plainBoard: true,
          matchSeed: seed,
        });
        addUnit(state, 'p2', 'MIC-EXC-2', 'asha', 8, 5);
        // Set exact 30 HP, 0 DEF defender; attacker 1 model, 27 ATK, no bonuses
        const target = addUnit(state, 'p2', 'MIC-TNK-1', 'def_u', 8, 8, {
          hp: 30,
          maxHp: 30,
          def: 0,
        });
        const attacker = addUnit(state, 'p1', 'APP-SOL-1', 'atk_u', 8, 9, {
          hp: 100,
          maxHp: 100,
          baseModels: 1,
          atk: 27,
          traits: [],
          hitBonusPct: 20, // 100% hit
        });
        // Ensure goddess is in another flank so Bravery doesn't alter 27 dmg
        state.units.p1_goddess.x = 1;
        const fc = forecastCombat(state, attacker.instanceId, target.instanceId);
        expect(fc.baseDamage).toBe(27);

        const res = applyAction(
          state,
          { type: 'ATTACK', attackerId: attacker.instanceId, targetId: target.instanceId },
          data
        );
        if (res.ok) {
          const atkEv = res.events.find((e) => e.type === 'ATTACK');
          if (atkEv && !atkEv.isCrit && atkEv.value === 27) {
            expect(res.state.units.def_u.hp).toBe(18);
            found = true;
            break;
          }
        }
      }
      expect(found).toBe(true);
    });

    it('TC-ASHA-03: Savior is suppressed during Closing Bell; unit remains at 3 HP', () => {
      let found = false;
      for (let seed = 1; seed <= 200; seed++) {
        const state = makeSandboxState({
          p1Faction: 'Appla',
          p2Faction: 'Micro',
          plainBoard: true,
          matchSeed: seed,
        });
        state.round = 17;
        state.closingBellActive = true;
        addUnit(state, 'p2', 'MIC-EXC-2', 'asha', 8, 5);
        const target = addUnit(state, 'p2', 'MIC-TNK-1', 'def_u', 8, 8, {
          hp: 30,
          maxHp: 30,
          def: 0,
        });
        // Closing bell adds +1 ATK, so set base atk=26 -> effective 27 dmg
        const attacker = addUnit(state, 'p1', 'APP-SOL-1', 'atk_u', 8, 9, {
          hp: 100,
          maxHp: 100,
          baseModels: 1,
          atk: 26,
          traits: [],
          hitBonusPct: 20,
        });
        state.units.p1_goddess.x = 1;
        const fc = forecastCombat(state, attacker.instanceId, target.instanceId);
        expect(fc.baseDamage).toBe(27);

        const res = applyAction(
          state,
          { type: 'ATTACK', attackerId: attacker.instanceId, targetId: target.instanceId },
          data
        );
        if (res.ok) {
          const atkEv = res.events.find((e) => e.type === 'ATTACK');
          if (atkEv && !atkEv.isCrit && atkEv.value === 27) {
            expect(res.state.units.def_u.hp).toBe(3);
            found = true;
            break;
          }
        }
      }
      expect(found).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // Section 8: Coletta Miss Penalty & Mossi Rage Bait / Shadowban
  // -------------------------------------------------------------------------
  describe('8. Coletta & Mossi (TC-COL-01, TC-MOS-01..02)', () => {
    it('TC-COL-01: Round 4 Guidance Miss applies -1 ATK / -1 DEF / -1 MOV / -5% Hit for Rounds 4-5, expiring Round 6', () => {
      // Nivi is p2 so p2's turn on Round 4 starts when p1 ends Round 4 turn
      let state = makeSandboxState({
        p1Faction: 'Appla',
        p2Faction: 'Nivi',
        plainBoard: true,
        p2Hype: 4,
      });
      state.round = 4;
      state.turnNumber = 7;
      state.activePlayer = 'p1';
      // Nivi has 5 live units (goddess + coletta + 3 tanks), Enemy has 7 (goddess + 6 soldiers)
      addUnit(state, 'p2', 'NIV-EXC-1', 'coletta', 2, 2);
      const tank = addUnit(state, 'p2', 'NIV-TNK-1', 'niv_tank', 8, 2, { def: 6, mov: 3 });
      addUnit(state, 'p2', 'NIV-SOL-1', 'n1', 3, 2);
      addUnit(state, 'p2', 'NIV-SOL-1', 'n2', 4, 2);
      for (let i = 0; i < 6; i++) {
        addUnit(state, 'p1', 'APP-SOL-1', `p1_${i}`, i + 1, 15);
      }
      // Put Nivi Goddess in another flank to avoid bravery skew on base atk delta assertion
      state.units.p2_goddess.x = 1;

      const baseAtk = tank.atk;
      const beforeStats = computeEffectiveStats(state, state.units.niv_tank);

      // P1 ends Round 4 -> Nivi starts Round 4 -> Earnings Call resolves MISS
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      expect(state.round).toBe(4);
      expect(state.activePlayer).toBe('p2');
      expect(state.events.some((e) => e.type === 'EARNINGS_CALL' && e.value === -1)).toBe(true);

      const r4Stats = computeEffectiveStats(state, state.units.niv_tank);
      expect(r4Stats.atk).toBe(beforeStats.atk - 1);
      expect(r4Stats.def).toBe(5);
      expect(r4Stats.hitBonusPct).toBe(-5);
      const r4Moves = getLegalMoves(state, 'niv_tank');
      const r4MaxDist = Math.max(...r4Moves.map((m) => Math.abs(m.x - 8) + Math.abs(m.y - 2)));
      expect(r4MaxDist).toBe(2);

      // Advance to Nivi Round 5 -> still active!
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      expect(state.round).toBe(5);
      const r5Stats = computeEffectiveStats(state, state.units.niv_tank);
      expect(r5Stats.atk).toBe(baseAtk - 1);
      expect(r5Stats.def).toBe(5);

      // Advance to Nivi Round 6 -> expired!
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      expect(state.round).toBe(6);
      const r6Stats = computeEffectiveStats(state, state.units.niv_tank);
      expect(r6Stats.atk).toBe(baseAtk);
      expect(r6Stats.def).toBe(6);
      expect(r6Stats.hitBonusPct).toBe(0);
    });

    it('TC-MOS-01: Mossi Rage Bait turns Enemy 10 ATK / 6 DEF / 2 MOV into 12 ATK / 0 DEF / 1 MOV', () => {
      const state = makeSandboxState({ p1Faction: 'Metty', p2Faction: 'Appla', plainBoard: true });
      // Right flank on 18x20 is cols 12..17
      addUnit(state, 'p1', 'MET-EXC-2', 'mossi', 14, 8);
      const enemy = addUnit(state, 'p2', 'APP-TNK-1', 'e_tank', 14, 10, {
        atk: 10,
        def: 6,
        mov: 2,
      });

      const eff = computeEffectiveStats(state, enemy);
      expect(eff.atk).toBe(12);
      expect(eff.def).toBe(0);
      expect(eff.rageBaited).toBe(true);

      state.activePlayer = 'p2';
      const moves = getLegalMoves(state, enemy.instanceId);
      const maxDist = Math.max(...moves.map((m) => Math.abs(m.x - 14) + Math.abs(m.y - 10)));
      expect(maxDist).toBe(1);
    });

    it('TC-MOS-02: Shadowbanned unit whose original tile is occupied returns to nearest open passable tile deterministically', () => {
      let state = makeSandboxState({
        p1Faction: 'Metty',
        p2Faction: 'Appla',
        plainBoard: true,
        p1Hype: 6,
      });
      const mossi = addUnit(state, 'p1', 'MET-EXC-2', 'mossi', 8, 8);
      const target = addUnit(state, 'p2', 'APP-SOL-1', 'e_sol', 8, 5);

      const cast = applyAction(
        state,
        {
          type: 'USE_SKILL',
          actorId: mossi.instanceId,
          skillId: SKILL_IDS.SHADOWBAN,
          targetUnitId: target.instanceId,
        },
        data
      );
      expect(cast.ok).toBe(true);
      if (!cast.ok) return;
      state = cast.state;
      expect(state.units.e_sol.shadowbanned).toBe(true);

      // Occupy the exact original return tile (8, 5)
      addUnit(state, 'p1', 'MET-SOL-1', 'blocker', 8, 5);

      // Advance 2 full turns of Metty (p1 end -> p2 end -> p1 end -> p2 end -> p1 start)
      for (let i = 0; i < 4; i++) {
        state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      }

      const returned = state.units.e_sol;
      expect(returned.shadowbanned).toBe(false);
      // Should be Manhattan distance 1 from (8, 5), tie-broken row ASC, col ASC -> (8, 4)
      expect(Math.abs(returned.x - 8) + Math.abs(returned.y - 5)).toBe(1);
      expect(returned.x).toBe(8);
      expect(returned.y).toBe(4);
    });
  });

  // -------------------------------------------------------------------------
  // Section 9: Sunset, Undo-Move & Determinism
  // -------------------------------------------------------------------------
  describe('9. Sunset, Undo-Move & State Determinism (TC-SUN-01..02, TC-UNDO-01..02, TC-DET-01)', () => {
    it('TC-SUN-01: Active Sunset on 8/30 HP (26.7%) squad in Monetized Flank removes unit, +1H, 0 CP', () => {
      const state = makeSandboxState({
        p1Faction: 'Alpha',
        p2Faction: 'Metty',
        plainBoard: true,
        monetizedFlank: 1,
        p1Hype: 4,
      });
      const squad = addUnit(state, 'p1', 'ALP-SOL-1', 'sq', 8, 10, { hp: 8, maxHp: 30 });
      state.players.p1.flankCp = [3, 3, 3];

      const res = applyAction(state, { type: 'SUNSET_UNIT', unitId: squad.instanceId }, data);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.state.units.sq.alive).toBe(false);
        expect(res.state.players.p1.hype).toBe(5);
        expect(res.state.players.p1.flankCp[1]).toBe(3);
      }
    });

    it('TC-SUN-02: Active Sunset on 9/30 HP (30.0%) squad is rejected with HP_NOT_UNDER_30_PCT', () => {
      const state = makeSandboxState({
        p1Faction: 'Alpha',
        p2Faction: 'Metty',
        plainBoard: true,
        monetizedFlank: 1,
        p1Hype: 4,
      });
      const squad = addUnit(state, 'p1', 'ALP-SOL-1', 'sq', 8, 10, { hp: 9, maxHp: 30 });

      const res = applyAction(state, { type: 'SUNSET_UNIT', unitId: squad.instanceId }, data);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toBe('HP_NOT_UNDER_30_PCT');
      }
    });

    it('TC-UNDO-01: Open Market move of 2 tiles without attacking can be undone, restoring pos & 1 CP', () => {
      const state = makeSandboxState({
        p1Faction: 'Appla',
        p2Faction: 'Nivi',
        plainBoard: true,
        fogOfWarActive: false,
      });
      const sol = addUnit(state, 'p1', 'APP-SOL-1', 'sol', 8, 12);
      state.players.p1.flankCp = [3, 4, 3];

      const moved = applyAction(state, { type: 'MOVE', unitId: sol.instanceId, toX: 8, toY: 10 }, data);
      expect(moved.ok).toBe(true);
      if (!moved.ok) return;
      expect(moved.state.units.sol.y).toBe(10);
      expect(moved.state.players.p1.flankCp[1]).toBe(3);

      const undone = applyAction(moved.state, { type: 'UNDO_MOVE' }, data);
      expect(undone.ok).toBe(true);
      if (undone.ok) {
        expect(undone.state.units.sol.x).toBe(8);
        expect(undone.state.units.sol.y).toBe(12);
        expect(undone.state.players.p1.flankCp[1]).toBe(4);
        expect(undone.state.units.sol.hasMovedThisTurn).toBe(false);
      }
    });

    it('TC-UNDO-02: Forecast of War move spotting hidden enemy in Grove locks Undo Move', () => {
      const state = makeSandboxState({
        p1Faction: 'Appla',
        p2Faction: 'Nivi',
        plainBoard: true,
        fogOfWarActive: true,
      });
      state.tiles[9][8] = 'grove';
      addUnit(state, 'p2', 'NIV-SOL-1', 'hidden_e', 8, 9);
      const sol = addUnit(state, 'p1', 'APP-SOL-1', 'sol', 8, 12);

      // Move 2 tiles north to (8, 10) — adjacent (dist=1) to hidden enemy in Grove at (8, 9)!
      const moved = applyAction(state, { type: 'MOVE', unitId: sol.instanceId, toX: 8, toY: 10 }, data);
      expect(moved.ok).toBe(true);
      if (!moved.ok) return;

      const undone = applyAction(moved.state, { type: 'UNDO_MOVE' }, data);
      expect(undone.ok).toBe(false);
      if (!undone.ok) {
        expect(undone.error).toBe('UNDO_LOCKED_REVEAL_OCCURRED');
      }
    });

    it('TC-DET-01: Full 20-round replay twice with same matchSeed produces bit-for-bit identical stateHash and zero prevState mutation', () => {
      const market = buildNeutralMarketState(new Date('2026-12-18T16:00:00Z'), {
        fogOfWarActive: false,
        marketSession: 'open',
      });
      const initialOptions = {
        data,
        mapDef: mediumMap,
        matchSeed: 987654321,
        marketState: market,
        matchId: 'det_test_01',
        rules: {
          tier: 'medium_ranked' as const,
          mapId: mediumMap.map_id,
          fogOfWarActive: false,
          neutralMarketMode: true,
          enableV11Terrain: true,
          enableVixHazards: false,
        },
      };

      const actions: Action[] = [
        { type: 'PICK_GODDESS', player: 'p1', goddessId: 'APP-GOD-1' },
        { type: 'PICK_GODDESS', player: 'p2', goddessId: 'NIV-GOD-1' },
        {
          type: 'SUBMIT_DRAFT',
          player: 'p1',
          unitIds: ['APP-SOL-1', 'APP-SOL-1', 'APP-RNG-1', 'APP-TNK-1', 'APP-EXC-1'],
        },
        {
          type: 'SUBMIT_DRAFT',
          player: 'p2',
          unitIds: ['NIV-SOL-1', 'NIV-SOL-1', 'NIV-RNG-1', 'NIV-TNK-1', 'NIV-EXC-2'],
        },
        { type: 'CONFIRM_DEPLOY', player: 'p1' },
        { type: 'CONFIRM_DEPLOY', player: 'p2' },
      ];

      // Drive 20 full rounds (40 END_TURN actions) with a few deterministic moves mixed in
      let live = createInitialState(initialOptions);
      for (const a of actions) {
        const snapshot = JSON.stringify(live);
        const res = applyAction(live, a, data);
        expect(JSON.stringify(live)).toBe(snapshot); // strict immutability
        expect(res.ok).toBe(true);
        if (res.ok) live = res.state;
      }

      for (let t = 0; t < 40 && live.phase === 'PLAYING'; t++) {
        const active = live.activePlayer;
        const unit = Object.values(live.units).find(
          (u) => u.owner === active && u.alive && !u.hasMovedThisTurn && u.roleCategory === 'base'
        );
        if (unit) {
          const moves = getLegalMoves(live, unit.instanceId);
          if (moves.length > 0) {
            const dest = moves[0];
            const moveAction: Action = { type: 'MOVE', unitId: unit.instanceId, toX: dest.x, toY: dest.y };
            const snap = JSON.stringify(live);
            const mr = applyAction(live, moveAction, data);
            expect(JSON.stringify(live)).toBe(snap);
            if (mr.ok) {
              actions.push(moveAction);
              live = mr.state;
            }
          }
        }
        const endAction: Action = { type: 'END_TURN' };
        actions.push(endAction);
        const er = applyAction(live, endAction, data);
        expect(er.ok).toBe(true);
        if (er.ok) live = er.state;
      }

      expect(live.phase).toBe('FINISHED');
      const replayA = replayActions(initialOptions, actions);
      const replayB = replayActions(initialOptions, actions);
      expect(replayA.stateHash).toBe(live.stateHash);
      expect(replayB.stateHash).toBe(live.stateHash);
      expect(replayA.stateHash).toBe(replayB.stateHash);
      // Verify rational squad model info helper sanity
      expect(getSquadModelInfo({ hp: 8, maxHp: 12, baseModels: 3 }).models).toBe(2);
    });

    it('TC-MON-01: Monetized Flank is inactive and never rotates in Micro vs Micro, but activates & rotates in Alpha vs Micro', () => {
      const market = buildNeutralMarketState(new Date('2026-12-18T16:00:00Z'), {
        fogOfWarActive: false,
        marketSession: 'open',
      });
      const makeMatch = (p1God: string, p2God: string, p1Units: string[], p2Units: string[]) => {
        let st = createInitialState({
          data,
          mapDef: mediumMap,
          matchSeed: 424242,
          marketState: market,
          matchId: `mon_test_${p1God}_${p2God}`,
          rules: {
            tier: 'medium_ranked',
            mapId: mediumMap.map_id,
            fogOfWarActive: false,
            neutralMarketMode: true,
            enableV11Terrain: true,
            enableVixHazards: false,
          },
        });
        const setup: Action[] = [
          { type: 'PICK_GODDESS', player: 'p1', goddessId: p1God },
          { type: 'PICK_GODDESS', player: 'p2', goddessId: p2God },
          { type: 'SUBMIT_DRAFT', player: 'p1', unitIds: p1Units },
          { type: 'SUBMIT_DRAFT', player: 'p2', unitIds: p2Units },
          { type: 'CONFIRM_DEPLOY', player: 'p1' },
          { type: 'CONFIRM_DEPLOY', player: 'p2' },
        ];
        for (const a of setup) {
          const r = applyAction(st, a, data);
          expect(r.ok).toBe(true);
          if (r.ok) st = r.state;
        }
        return st;
      };

      // 1. Micro vs Micro — no Monetized Flank announcement or rotation
      let microMatch = makeMatch(
        'MIC-GOD-1',
        'MIC-GOD-1',
        ['MIC-SOL-1', 'MIC-SOL-1', 'MIC-RNG-1'],
        ['MIC-SOL-1', 'MIC-SOL-1', 'MIC-RNG-1']
      );
      expect(hasAlphaInMatch(microMatch)).toBe(false);
      const microTurn1 = microMatch.events.find((e) => e.type === 'TURN_START');
      expect(microTurn1?.message).not.toMatch(/Monetized Flank/i);
      for (let t = 0; t < 16 && microMatch.phase === 'PLAYING'; t++) {
        const r = applyAction(microMatch, { type: 'END_TURN' }, data);
        expect(r.ok).toBe(true);
        if (r.ok) microMatch = r.state;
      }
      expect(microMatch.round).toBeGreaterThanOrEqual(8);
      expect(microMatch.events.some((e) => e.type === 'MONETIZED_FLANK_ROTATE')).toBe(false);

      // 2. Alpha vs Micro — Monetized Flank announced on Turn 1 and rotates on Round 7
      let alphaMatch = makeMatch(
        'ALP-GOD-1',
        'MIC-GOD-1',
        ['ALP-SOL-1', 'ALP-SOL-1', 'ALP-RNG-1'],
        ['MIC-SOL-1', 'MIC-SOL-1', 'MIC-RNG-1']
      );
      expect(hasAlphaInMatch(alphaMatch)).toBe(true);
      const alphaTurn1 = alphaMatch.events.find((e) => e.type === 'TURN_START');
      expect(alphaTurn1?.message).toMatch(/Monetized Flank/i);
      for (let t = 0; t < 14 && alphaMatch.phase === 'PLAYING'; t++) {
        const r = applyAction(alphaMatch, { type: 'END_TURN' }, data);
        expect(r.ok).toBe(true);
        if (r.ok) alphaMatch = r.state;
      }
      expect(alphaMatch.round).toBeGreaterThanOrEqual(7);
      expect(alphaMatch.events.some((e) => e.type === 'MONETIZED_FLANK_ROTATE')).toBe(true);
    });
  });
});
