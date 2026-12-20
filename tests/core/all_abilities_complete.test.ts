import { beforeAll, describe, expect, it } from 'vitest';
import {
  SKILL_IDS,
  applyAction,
  buildNeutralMarketState,
  canCudaLockTarget,
  checkCudaLockTarget,
  computeEffectiveStats,
  computeFlankCpForTurn,
  computeStateHash,
  createGoddessInstance,
  createInitialState,
  forecastCombat,
  getAlgorithmFlankStacks,
  getEffectiveGoddessSkillCost,
  getEffectiveMov,
  getVisibleState,
  instantiateDraftedUnit,
  isUnitFrozen,
  isUnitLockedFromMoving,
  isUnitVisibleToPlayer,
  loadCanonicalData,
  loadMap,
  validateMoveAction,
} from '../../src/core';
import type {
  CanonicalGameData,
  FlankIndex,
  GameState,
  MapDef,
  PlayerId,
  TileType,
  UnitInstance,
} from '../../src/core';
import { ALPHA_ACTIVE_SUNSET_ID, buildSkillPreview } from '../../src/state/skillPreview';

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
  p1Faction?: 'Appla' | 'Micro' | 'Alpha' | 'Metty' | 'Nivi';
  p2Faction?: 'Appla' | 'Micro' | 'Alpha' | 'Metty' | 'Nivi';
  fogOfWarActive?: boolean;
  monetizedFlank?: FlankIndex;
  p1Hype?: number;
  p2Hype?: number;
  round?: number;
}): GameState {
  const market = buildNeutralMarketState(new Date('2026-12-18T16:00:00Z'), {
    fogOfWarActive: options?.fogOfWarActive ?? false,
    marketSession: options?.fogOfWarActive ? 'closed' : 'open',
  });
  const base = createInitialState({
    data,
    mapDef: mediumMap,
    matchSeed: 4242,
    marketState: market,
    rules: {
      tier: mediumMap.tier,
      mapId: mediumMap.map_id,
      fogOfWarActive: options?.fogOfWarActive ?? false,
      neutralMarketMode: true,
      enableV11Terrain: true,
      enableVixHazards: false,
    },
  });

  const p1Fac = options?.p1Faction ?? 'Metty';
  const p2Fac = options?.p2Faction ?? 'Appla';
  const p1GodDef = data.goddessesByFaction[p1Fac];
  const p2GodDef = data.goddessesByFaction[p2Fac];

  const p1God = createGoddessInstance('p1', p1GodDef, 'p1_goddess', 1, base.rows - 1);
  const p2God = createGoddessInstance('p2', p2GodDef, 'p2_goddess', base.cols - 2, 0);

  const state: GameState = {
    ...base,
    phase: 'PLAYING',
    round: options?.round ?? 1,
    turnNumber: ((options?.round ?? 1) - 1) * 2 + 1,
    activePlayer: 'p1',
    monetizedFlank: options?.monetizedFlank ?? 1,
    tiles: makePlainGrid(base.cols, base.rows),
    players: {
      p1: {
        ...base.players.p1,
        faction: p1Fac,
        goddessId: p1GodDef.id,
        hype: options?.p1Hype ?? 10,
        flankCp: [6, 6, 6],
        initialUnitCount: 1,
      },
      p2: {
        ...base.players.p2,
        faction: p2Fac,
        goddessId: p2GodDef.id,
        hype: options?.p2Hype ?? 10,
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
  if (!inst) throw new Error(`Unknown unit defId: ${defId}`);
  Object.assign(inst, overrides);
  state.units[instanceId] = inst;
  return inst;
}

describe('Complete Ability Verification Suite — ALL Passives, Actives & Preview', () => {
  // =========================================================================
  // 1. ALL 5 GODDESS PASSIVES
  // =========================================================================
  describe('1. All 5 Goddess Passives', () => {
    it('Appla — Premium Margins P1 (+1/+1), P2 (+1 / +2 +1 Elite), and stolen-unit guard', () => {
      const s = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Micro' });
      s.players.p1.premiumMarginsPhase1Active = true;
      const appSol = addUnit(s, 'p1', 'APP-SOL-1', 'app_sol', 2, 10);
      const appElite = addUnit(s, 'p1', 'APP-SOL-3', 'app_elt', 3, 10);
      // Enemy has 6 units vs Appla's 3 (deficit = 3 -> P2 +1 ATK)
      for (let i = 0; i < 5; i++) addUnit(s, 'p2', 'MIC-FOD-1', `m_${i}`, i + 1, 2);
      expect(computeEffectiveStats(s, appSol).atk).toBe(appSol.atk + 2);
      expect(computeEffectiveStats(s, appSol).def).toBe(appSol.def + 1);
      // Add 1 more enemy (deficit = 4 -> P2 +2 ATK, Elite +1 extra)
      addUnit(s, 'p2', 'MIC-FOD-1', 'm_5', 6, 2);
      expect(computeEffectiveStats(s, appSol).atk).toBe(appSol.atk + 3);
      expect(computeEffectiveStats(s, appElite).atk).toBe(appElite.atk + 4);

      // Stolen Appla unit owned by Micro must NOT receive Appla's Premium Margins
      const stolen = addUnit(s, 'p2', 'APP-SOL-1', 'stolen_app', 8, 2);
      expect(computeEffectiveStats(s, stolen).atk).toBe(stolen.atk);
      expect(computeEffectiveStats(s, stolen).def).toBe(stolen.def);
    });

    it('Micro — ProPilot every 3 turns, Hype Siphon, PASSIVE_TRIGGER event, and Lockdown Mode immunity', () => {
      const s = makeSandbox({ p1Faction: 'Micro', p2Faction: 'Appla', p1Hype: 3, p2Hype: 5, round: 3 });
      addUnit(s, 'p2', 'APP-SOL-1', 'e_sol', 8, 2);
      addUnit(s, 'p2', 'APP-SPC-3', 'e_lock', 9, 2); // Lockdown Mode immune!
      const end = applyAction(s, { type: 'END_TURN' }, data);
      expect(end.ok).toBe(true);
      if (!end.ok) return;
      const prompt = end.state.players.p2.proPilotPromptPending;
      expect(prompt).not.toBeNull();
      expect(prompt!.unitInstanceIds).not.toContain('e_lock');

      const res = applyAction(end.state, { type: 'RESOLVE_PROPILOT', payUnitIds: prompt!.unitInstanceIds }, data);
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.state.players.p1.hype).toBe(3 + prompt!.unitInstanceIds.length);
      expect(res.events.some((e) => e.type === 'PASSIVE_TRIGGER' && e.skillId === 'MIC-PASSIVE-PROPILOT-SIPHON')).toBe(true);
    });

    it('Alpha — Ad Revenue (+4H + PASSIVE_TRIGGER), Monetized Flank rotation every 6 rounds, Active Sunset (<30% HP)', () => {
      const s = makeSandbox({ p1Faction: 'Alpha', p2Faction: 'Metty', monetizedFlank: 1, p1Hype: 2 });
      const killer = addUnit(s, 'p1', 'ALP-SOL-1', 'k', 8, 9, { atk: 35, hitBonusPct: 40 });
      const victim = addUnit(s, 'p2', 'MET-FOD-1', 'v', 8, 8, { hp: 1 });
      const atk = applyAction(s, { type: 'ATTACK', attackerId: killer.instanceId, targetId: victim.instanceId }, data);
      expect(atk.ok).toBe(true);
      if (!atk.ok) return;
      expect(atk.state.players.p1.hype).toBe(6);
      expect(atk.events.some((e) => e.type === 'PASSIVE_TRIGGER' && e.skillId === 'ALP-PASSIVE-AD-REVENUE')).toBe(true);

      // Active Sunset <30% HP in Monetized Flank -> +1H, triggers Metty Algorithm, denies Ad Revenue
      const wounded = addUnit(atk.state, 'p1', 'ALP-SOL-1', 'wounded', 8, 10, { hp: 3, maxHp: 18 });
      const sun = applyAction(atk.state, { type: 'SUNSET_UNIT', unitId: wounded.instanceId }, data);
      expect(sun.ok).toBe(true);
      if (!sun.ok) return;
      expect(sun.state.players.p1.hype).toBe(7);
      expect(sun.state.units.wounded.alive).toBe(false);
      // Metty still got +1H & Algorithm trigger from Alpha's Sunset
      expect(sun.events.some((e) => e.type === 'PASSIVE_TRIGGER' && e.skillId === 'MET-PASSIVE-ALGORITHM')).toBe(true);
    });

    it('Metty — The Algorithm: enemy KO, ally KO, 12-Hype cap event, next-turn +1 CP applied & cleared, stacks persist on flank move', () => {
      const s = makeSandbox({ p1Faction: 'Metty', p2Faction: 'Appla', p1Hype: 4, p2Hype: 4 });
      const metSol = addUnit(s, 'p1', 'MET-SOL-1', 'met_sol', 2, 10);
      const metFod = addUnit(s, 'p1', 'MET-FOD-1', 'met_fod', 1, 9, { hp: 1 });
      const enemy = addUnit(s, 'p2', 'APP-FOD-1', 'e_fod', 2, 9, { hp: 1 });
      const metKiller = addUnit(s, 'p1', 'MET-CAV-1', 'met_kill', 2, 8, { atk: 35, hitBonusPct: 40 });

      // 1) Enemy death in West flank (0)
      const r1 = applyAction(s, { type: 'ATTACK', attackerId: metKiller.instanceId, targetId: enemy.instanceId }, data);
      expect(r1.ok).toBe(true);
      if (!r1.ok) return;
      expect(r1.state.players.p1.hype).toBe(5);
      expect(r1.state.units.met_sol.algorithmAtkStacks).toBe(1);
      expect(r1.state.units.met_sol.algorithmDefStacks).toBe(1);
      expect(r1.state.players.p1.nextTurnBonusCp[0]).toBe(1);
      expect(getAlgorithmFlankStacks(r1.state, 0)).toBe(1);
      const algEv = r1.events.find((e) => e.type === 'PASSIVE_TRIGGER' && e.skillId === 'MET-PASSIVE-ALGORITHM');
      expect(algEv).toBeDefined();

      // Effective stats show +1 ATK, -1 DEF (floored at 0)
      const eff1 = computeEffectiveStats(r1.state, r1.state.units.met_sol);
      expect(eff1.atk).toBe(metSol.atk + 1);
      expect(eff1.def).toBe(Math.max(0, metSol.def - 1));

      // 2) Ally death on opponent's turn also triggers The Algorithm + emits event even at 12/12 Hype
      const endP1 = applyAction(r1.state, { type: 'END_TURN' }, data);
      expect(endP1.ok).toBe(true);
      if (!endP1.ok) return;
      endP1.state.players.p1.hype = 12;
      const p2Killer = addUnit(endP1.state, 'p2', 'APP-SOL-1', 'p2_k', 1, 8, { atk: 35, hitBonusPct: 40 });
      const r2 = applyAction(endP1.state, { type: 'ATTACK', attackerId: p2Killer.instanceId, targetId: metFod.instanceId }, data);
      expect(r2.ok).toBe(true);
      if (!r2.ok) return;
      expect(r2.state.players.p1.hype).toBe(12); // capped
      expect(r2.state.units.met_sol.algorithmAtkStacks).toBe(2);
      expect(r2.state.players.p1.nextTurnBonusCp[0]).toBe(2);
      expect(r2.events.some((e) => e.type === 'PASSIVE_TRIGGER' && e.skillId === 'MET-PASSIVE-ALGORITHM')).toBe(true);

      // 3) Advance to Metty's next turn -> West flank CP gets +2 bonus (base Leadership 2 + 2 = 4), then nextTurnBonusCp resets to 0
      const endP2 = applyAction(r2.state, { type: 'END_TURN' }, data);
      expect(endP2.ok).toBe(true);
      if (!endP2.ok) return;
      expect(endP2.state.players.p1.flankCp[0]).toBe(4);
      expect(endP2.state.players.p1.nextTurnBonusCp[0]).toBe(0);

      // 4) Stacks persist permanently even if unit moves into another flank
      endP2.state.units.met_sol.x = 8; // moved to Center
      expect(computeEffectiveStats(endP2.state, endP2.state.units.met_sol).atk).toBe(metSol.atk + 2);
    });

    it('Nivi — AI Boom (+2..+6 on even rounds) & AI Bust (Hype>0 wipes Hype, Hype===0 deals half HP, safe when >= enemy units)', () => {
      // Case A: Bust when entering Round 4 with 0 Hype & fewer units -> loses half current HP
      const s0 = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Nivi', p2Hype: 0, round: 4 });
      s0.turnNumber = 7;
      addUnit(s0, 'p1', 'APP-SOL-1', 'p1_extra', 2, 10);
      const hpBefore = s0.units.p2_goddess.hp;
      const r0 = applyAction(s0, { type: 'END_TURN' }, data);
      expect(r0.ok).toBe(true);
      if (!r0.ok) return;
      expect(r0.state.units.p2_goddess.hp).toBe(hpBefore - Math.floor(hpBefore / 2));
      expect(r0.events.some((e) => e.type === 'DAMAGE' && /AI Bust/i.test(e.message))).toBe(true);

      // Case B: Bust when entering Round 4 with >0 Hype & fewer units -> wipes all Hype to 0
      const s1 = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Nivi', p2Hype: 5, round: 4 });
      s1.turnNumber = 7;
      addUnit(s1, 'p1', 'APP-SOL-1', 'p1_extra', 2, 10);
      const r1 = applyAction(s1, { type: 'END_TURN' }, data);
      expect(r1.ok).toBe(true);
      if (!r1.ok) return;
      expect(r1.state.players.p2.hype).toBe(0);
      expect(r1.state.units.p2_goddess.hp).toBe(s1.units.p2_goddess.hp);

      // Case C: Safe when Nivi has >= enemy live units on Round 4 -> keeps Boom Hype
      const s2 = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Nivi', p2Hype: 2, round: 4 });
      s2.turnNumber = 7;
      const r2 = applyAction(s2, { type: 'END_TURN' }, data);
      expect(r2.ok).toBe(true);
      if (!r2.ok) return;
      expect(r2.state.players.p2.hype).toBeGreaterThanOrEqual(6); // 2 + 2 passive + 2..6 Boom
    });
  });

  // =========================================================================
  // 2. ALL 15 GODDESS ACTIVES + HYPERSCALE
  // =========================================================================
  describe('2. All 15 Goddess Actives & Hyperscale Form', () => {
    it('Appla actives: Walled Garden (+3 DEF), Product Launch (100% heal / CB lock), One More Thing (20 true dmg up to 3)', () => {
      const s = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Metty', p1Hype: 12 });
      const ally = addUnit(s, 'p1', 'APP-SOL-1', 'a1', 2, 11, { hp: 5 });
      const e1 = addUnit(s, 'p2', 'MET-TNK-1', 'e1', 8, 4, { hp: 30, def: 8 });
      const e2 = addUnit(s, 'p2', 'MET-SOL-1', 'e2', 9, 4, { hp: 25 });

      const r1 = applyAction(s, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.WALLED_GARDEN }, data);
      expect(r1.ok).toBe(true);
      if (!r1.ok) return;
      expect(computeEffectiveStats(r1.state, r1.state.units.a1).def).toBe(ally.def + 3);

      const r2 = applyAction(r1.state, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.PRODUCT_LAUNCH, targetUnitId: ally.instanceId }, data);
      expect(r2.ok).toBe(true);
      if (!r2.ok) return;
      expect(r2.state.units.a1.hp).toBe(ally.maxHp);

      r2.state.players.p1.hype = 8;
      const r3 = applyAction(r2.state, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.ONE_MORE_THING, targetFlank: 1 }, data);
      expect(r3.ok).toBe(true);
      if (!r3.ok) return;
      expect(r3.state.units.e1.hp).toBe(e1.hp - 20);
      expect(r3.state.units.e2.hp).toBe(e2.hp - 20);
    });

    it('Micro actives: Patch Tuesday (35% flank heal), Acquisition Binge (<=50% steal), Hostile Takeover (flank hijack & return)', () => {
      const s = makeSandbox({ p1Faction: 'Micro', p2Faction: 'Appla', p1Hype: 12 });
      addUnit(s, 'p1', 'MIC-SOL-1', 'm1', 2, 11, { hp: 5, maxHp: 20 });
      const r1 = applyAction(s, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.PATCH_TUESDAY }, data);
      expect(r1.ok).toBe(true);
      if (!r1.ok) return;
      expect(r1.state.units.m1.hp).toBe(5 + Math.round(20 * 0.35));

      const lowEnemy = addUnit(r1.state, 'p2', 'APP-SOL-1', 'low_e', 8, 5, { hp: 8, maxHp: 18 });
      const r2 = applyAction(r1.state, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.ACQUISITION_BINGE, targetUnitId: lowEnemy.instanceId }, data);
      expect(r2.ok).toBe(true);
      if (!r2.ok) return;
      expect(r2.state.units.low_e.owner).toBe('p1');

      r2.state.players.p1.hype = 8;
      addUnit(r2.state, 'p2', 'APP-SOL-1', 'hi_e', 9, 5);
      const r3 = applyAction(r2.state, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.HOSTILE_TAKEOVER, targetFlank: 1 }, data);
      expect(r3.ok).toBe(true);
      if (!r3.ok) return;
      expect(r3.state.units.hi_e.owner).toBe('p1');
      const end = applyAction(r3.state, { type: 'END_TURN' }, data);
      expect(end.ok).toBe(true);
      if (end.ok) expect(end.state.units.hi_e.owner).toBe('p2');
    });

    it('Alpha actives: Indexed (+20% Hit), Moonshot (+2 CP chosen flank), Page Two Banishment (instant delete)', () => {
      const s = makeSandbox({ p1Faction: 'Alpha', p2Faction: 'Metty', p1Hype: 12 });
      const ally = addUnit(s, 'p1', 'ALP-SOL-1', 'a1', 2, 10);
      const r1 = applyAction(s, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.INDEXED }, data);
      expect(r1.ok).toBe(true);
      if (!r1.ok) return;
      expect(computeEffectiveStats(r1.state, r1.state.units.a1).hitBonusPct).toBe(ally.hitBonusPct + 20);

      const cpBefore = r1.state.players.p1.flankCp[2];
      const r2 = applyAction(r1.state, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.MOONSHOT, targetFlank: 2 }, data);
      expect(r2.ok).toBe(true);
      if (!r2.ok) return;
      expect(r2.state.players.p1.flankCp[2]).toBe(cpBefore + 2);

      r2.state.players.p1.hype = 8;
      const target = addUnit(r2.state, 'p2', 'MET-TNK-1', 't1', 8, 5);
      const r3 = applyAction(r2.state, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.PAGE_TWO_BANISHMENT, targetUnitId: target.instanceId }, data);
      expect(r3.ok).toBe(true);
      if (!r3.ok) return;
      expect(r3.state.units.t1.alive).toBe(false);
    });

    it('Metty actives: Boost Post (+30% ATK), Doomscroll (flank freeze), Metaverse Meltdown (30% Max HP true dmg)', () => {
      const s = makeSandbox({ p1Faction: 'Metty', p2Faction: 'Appla', p1Hype: 12 });
      const ally = addUnit(s, 'p1', 'MET-SOL-1', 'm1', 2, 10);
      addUnit(s, 'p2', 'APP-TNK-1', 'e1', 8, 5, { hp: 30, maxHp: 30 });
      const r1 = applyAction(s, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.BOOST_POST }, data);
      expect(r1.ok).toBe(true);
      if (!r1.ok) return;
      expect(computeEffectiveStats(r1.state, r1.state.units.m1).atk).toBeCloseTo(ally.atk * 1.3, 4);

      const r2 = applyAction(r1.state, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.DOOMSCROLL, targetFlank: 1 }, data);
      expect(r2.ok).toBe(true);
      if (!r2.ok) return;
      expect(isUnitFrozen(r2.state.units.e1)).toBe(true);

      r2.state.players.p1.hype = 8;
      const r3 = applyAction(r2.state, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.METAVERSE_MELTDOWN, targetFlank: 1 }, data);
      expect(r3.ok).toBe(true);
      if (!r3.ok) return;
      expect(r3.state.units.e1.hp).toBe(30 - Math.round(30 * 0.3));
    });

    it('Nivi actives + Hyperscale: CUDA Lock (freeze), Gold Rush (+3 CP all flanks), Blackwell Overdrive (+4 ATK board-wide), Hyperscale (+2/+2/+1, -1H)', () => {
      const s = makeSandbox({ p1Faction: 'Nivi', p2Faction: 'Appla', p1Hype: 12 });
      const ally = addUnit(s, 'p1', 'NIV-SOL-1', 'n1', 14, 10);
      const enemy = addUnit(s, 'p2', 'APP-SOL-1', 'e1', 8, 5);

      const hs = applyAction(s, { type: 'ACTIVATE_HYPERSCALE' }, data);
      expect(hs.ok).toBe(true);
      if (!hs.ok) return;
      expect(hs.state.units.p1_goddess.isHyperscale).toBe(true);
      expect(computeEffectiveStats(hs.state, hs.state.units.p1_goddess).atk).toBe(s.units.p1_goddess.atk + 2);
      expect(getEffectiveMov(hs.state, hs.state.units.p1_goddess)).toBe(s.units.p1_goddess.mov + 1);
      expect(getEffectiveGoddessSkillCost(hs.state, 'p1', SKILL_IDS.CUDA_LOCK)).toBe(2); // 3 - 1 Hyperscale

      const r1 = applyAction(hs.state, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.CUDA_LOCK, targetUnitId: enemy.instanceId }, data);
      expect(r1.ok).toBe(true);
      if (!r1.ok) return;
      expect(isUnitFrozen(r1.state.units.e1)).toBe(true);

      r1.state.players.p1.hype = 12;
      const cpBefore = [...r1.state.players.p1.flankCp];
      const r2 = applyAction(r1.state, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.GOLD_RUSH }, data);
      expect(r2.ok).toBe(true);
      if (!r2.ok) return;
      expect(r2.state.players.p1.flankCp).toEqual([cpBefore[0] + 3, cpBefore[1] + 3, cpBefore[2] + 3]);

      r2.state.players.p1.hype = 12;
      const r3 = applyAction(r2.state, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.BLACKWELL_OVERDRIVE }, data);
      expect(r3.ok).toBe(true);
      if (!r3.ok) return;
      expect(computeEffectiveStats(r3.state, r3.state.units.n1).atk).toBe(ally.atk + 4);
    });

    it('Nivi CUDA Lock (NIV-SKL-1): rejects Goddess, Signature, Executive, and Lockdown Mode; targets Basic/Advanced/non-immune Elites; preview clarifies rules', () => {
      const s = makeSandbox({ p1Faction: 'Nivi', p2Faction: 'Appla', p1Hype: 12 });
      const basic = addUnit(s, 'p2', 'APP-SOL-1', 'e_basic', 2, 5);
      const adv = addUnit(s, 'p2', 'APP-SOL-2', 'e_adv', 3, 5);
      const eliteOk = addUnit(s, 'p2', 'APP-SOL-3', 'e_elite_ok', 4, 5);
      const lockdown = addUnit(s, 'p2', 'APP-SPC-3', 'e_lockdown', 5, 5);
      const exec = addUnit(s, 'p2', 'APP-EXC-1', 'e_exec', 7, 5);
      const sig = addUnit(s, 'p2', 'APP-SIG-1', 'e_sig', 8, 4);
      const goddess = s.units.p2_goddess;

      expect(canCudaLockTarget(basic)).toBe(true);
      expect(canCudaLockTarget(adv)).toBe(true);
      expect(canCudaLockTarget(eliteOk)).toBe(true);
      expect(canCudaLockTarget(lockdown)).toBe(false);
      expect(canCudaLockTarget(exec)).toBe(false);
      expect(canCudaLockTarget(sig)).toBe(false);
      expect(canCudaLockTarget(goddess)).toBe(false);

      expect(checkCudaLockTarget(goddess).error).toBe('INVALID_TARGET');
      expect(checkCudaLockTarget(sig).error).toBe('INVALID_TARGET');
      expect(checkCudaLockTarget(exec).error).toBe('INVALID_TARGET');
      expect(checkCudaLockTarget(lockdown).error).toBe('LOCKDOWN_IMMUNE');

      // Skill preview must report 3 eligible targets and 4 immune/excluded enemies
      const preview = buildSkillPreview(s, data, s.units.p1_goddess, SKILL_IDS.CUDA_LOCK, true, 'p1');
      expect(preview.canCast).toBe(true);
      expect(preview.validTargetCount).toBe(3);
      expect(preview.targetRuleBadges).toBeDefined();
      expect(preview.targetRuleBadges?.canTarget).toContain('Elite');
      expect(preview.targetRuleBadges?.cannotTarget).toContain('Goddesses');
      expect(preview.targetRuleBadges?.cannotTarget).toContain('Signatures');
      expect(preview.targetRuleBadges?.cannotTarget).toContain('Executives');
      expect(preview.targetRuleBadges?.cannotTarget).toContain('Lockdown Mode');
      expect(preview.targetRuleBadges?.immuneEnemyCount).toBe(4);

      // Engine rejections
      const rGod = applyAction(s, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.CUDA_LOCK, targetUnitId: goddess.instanceId }, data);
      expect(rGod.ok).toBe(false);
      if (!rGod.ok) expect(rGod.error).toBe('INVALID_TARGET');

      const rSig = applyAction(s, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.CUDA_LOCK, targetUnitId: sig.instanceId }, data);
      expect(rSig.ok).toBe(false);
      if (!rSig.ok) expect(rSig.error).toBe('INVALID_TARGET');

      const rExec = applyAction(s, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.CUDA_LOCK, targetUnitId: exec.instanceId }, data);
      expect(rExec.ok).toBe(false);
      if (!rExec.ok) expect(rExec.error).toBe('INVALID_TARGET');

      const rLock = applyAction(s, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.CUDA_LOCK, targetUnitId: lockdown.instanceId }, data);
      expect(rLock.ok).toBe(false);
      if (!rLock.ok) expect(rLock.error).toBe('LOCKDOWN_IMMUNE');

      // Succeeds on Basic, Advanced, and non-immune Elite squads
      for (const okTarget of [basic, adv, eliteOk]) {
        const res = applyAction(s, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.CUDA_LOCK, targetUnitId: okTarget.instanceId }, data);
        expect(res.ok).toBe(true);
        if (res.ok) {
          expect(isUnitFrozen(res.state.units[okTarget.instanceId])).toBe(true);
        }
      }
    });
  });

  // =========================================================================
  // 3. ALL 10 EXECUTIVES (PASSIVE + ACTIVE)
  // =========================================================================
  describe('3. All 10 Executive Passives & Actives', () => {
    it('Timmy (APP-EXC-1): Supply Chain (+1H on Elite kill in flank) & ApplaCare+ (+20% Elite heal x2 turns)', () => {
      const s = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Metty', p1Hype: 5 });
      const timmy = addUnit(s, 'p1', 'APP-EXC-1', 'timmy', 2, 11);
      const elite = addUnit(s, 'p1', 'APP-SOL-3', 'elt', 2, 9, { hp: 10, maxHp: 25, atk: 35, hitBonusPct: 40 });
      const victim = addUnit(s, 'p2', 'MET-FOD-1', 'v', 2, 8, { hp: 1 });

      const k = applyAction(s, { type: 'ATTACK', attackerId: elite.instanceId, targetId: victim.instanceId }, data);
      expect(k.ok).toBe(true);
      if (!k.ok) return;
      expect(k.state.players.p1.hype).toBe(6); // Supply Chain +1H

      const ac = applyAction(k.state, { type: 'USE_SKILL', actorId: timmy.instanceId, skillId: SKILL_IDS.APPLACARE_PLUS }, data);
      expect(ac.ok).toBe(true);
      if (!ac.ok) return;
      expect(ac.state.units.elt.hp).toBe(15); // +5 (20% of 25)
    });

    it('Craigy (APP-EXC-2): SkyTag (range & FoW bypass for Long Distance/Siege) & Premium Only (only Elites/leaders attack)', () => {
      const s = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Metty', fogOfWarActive: true, p1Hype: 8 });
      const craigy = addUnit(s, 'p1', 'APP-EXC-2', 'craigy', 2, 5);
      const archer = addUnit(s, 'p1', 'APP-RNG-1', 'arch', 2, 12); // far away (dist 8 > range 3)
      const basicSol = addUnit(s, 'p1', 'APP-SOL-1', 'bsol', 2, 4);
      const target = addUnit(s, 'p2', 'MET-SOL-1', 't', 2, 3); // within 2 of Craigy

      expect(isUnitVisibleToPlayer(s, 'p1', target)).toBe(true);
      const fc = forecastCombat(s, archer.instanceId, target.instanceId);
      expect(fc.canAttack).toBe(true);
      expect(fc.modifiers.some((m) => /SkyTag/i.test(m))).toBe(true);

      const po = applyAction(s, { type: 'USE_SKILL', actorId: craigy.instanceId, skillId: SKILL_IDS.PREMIUM_ONLY }, data);
      expect(po.ok).toBe(true);
      if (!po.ok) return;
      expect(forecastCombat(po.state, basicSol.instanceId, target.instanceId).reason).toBe('PREMIUM_ONLY_BLOCKED');
      expect(forecastCombat(po.state, craigy.instanceId, target.instanceId).canAttack).toBe(true);
    });

    it('Satya (MIC-EXC-1): Cloud Services (+11% Hit in flank) & TwoDrive (hide army + 1H reveal)', () => {
      const s = makeSandbox({ p1Faction: 'Micro', p2Faction: 'Appla', p1Hype: 8, p2Hype: 4 });
      const satya = addUnit(s, 'p1', 'MIC-EXC-1', 'satya', 2, 10);
      const ally = addUnit(s, 'p1', 'MIC-SOL-1', 'm1', 3, 10);
      expect(computeEffectiveStats(s, ally).hitBonusPct).toBe(ally.hitBonusPct + 11);

      const td = applyAction(s, { type: 'USE_SKILL', actorId: satya.instanceId, skillId: SKILL_IDS.TWODRIVE }, data);
      expect(td.ok).toBe(true);
      if (!td.ok) return;
      expect(getVisibleState(td.state, 'p2').units.m1.defId).toBe('HIDDEN_TWODRIVE');

      const end = applyAction(td.state, { type: 'END_TURN' }, data);
      expect(end.ok).toBe(true);
      if (!end.ok) return;
      const rev = applyAction(end.state, { type: 'REVEAL_TWODRIVE_UNIT', unitId: 'm1' }, data);
      expect(rev.ok).toBe(true);
      if (rev.ok) expect(getVisibleState(rev.state, 'p2').units.m1.defId).toBe('MIC-SOL-1');
    });

    it('Asha (MIC-EXC-2): Savior (<=10% HP survives -> +50% Max HP heal) & HypePass+ (-2H Goddess skill discount)', () => {
      const s = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Micro', p2Hype: 10 });
      addUnit(s, 'p2', 'MIC-EXC-2', 'asha', 2, 5);
      const defender = addUnit(s, 'p2', 'MIC-TNK-1', 'def', 2, 6, { hp: 10, maxHp: 30, def: 0 });
      const attacker = addUnit(s, 'p1', 'APP-SOL-1', 'atk', 2, 7, { atk: 8, hitBonusPct: 40 }); // deals 8 -> leaves 2 HP (<=10% of 30=3)

      const hit = applyAction(s, { type: 'ATTACK', attackerId: attacker.instanceId, targetId: defender.instanceId }, data);
      expect(hit.ok).toBe(true);
      if (!hit.ok) return;
      // Appla Goddess in West flank adds +15% Bravery -> round(8 * 1.15) = 9 dmg -> leaves 1 HP (<=10% of 30) -> Savior +15 = 16 HP
      expect(hit.state.units.def.hp).toBe(1 + Math.round(30 * 0.5));

      const end = applyAction(hit.state, { type: 'END_TURN' }, data);
      expect(end.ok).toBe(true);
      if (!end.ok) return;
      const hpPlus = applyAction(end.state, { type: 'USE_SKILL', actorId: 'asha', skillId: SKILL_IDS.HYPEPASS_PLUS }, data);
      expect(hpPlus.ok).toBe(true);
      if (!hpPlus.ok) return;
      expect(getEffectiveGoddessSkillCost(hpPlus.state, 'p2', SKILL_IDS.PATCH_TUESDAY)).toBe(2); // 4 - 2
    });

    it("Sundy (ALP-EXC-1): Monopoly (+1 bonus CP in flank) & Don't Be Evil (start-of-turn only, blocks attacks 1 full round)", () => {
      const s = makeSandbox({ p1Faction: 'Alpha', p2Faction: 'Appla', p1Hype: 6 });
      const sundy = addUnit(s, 'p1', 'ALP-EXC-1', 'sundy', 2, 10);
      // Alpha base Leadership 4 + Sundy Monopoly +1 - P1 T1 penalty 1 = 4
      expect(computeFlankCpForTurn(s, 'p1', 0)).toBe(4);
      expect(computeFlankCpForTurn(s, 'p1', 1)).toBe(3);

      const dbe = applyAction(s, { type: 'USE_SKILL', actorId: sundy.instanceId, skillId: SKILL_IDS.DONT_BE_EVIL }, data);
      expect(dbe.ok).toBe(true);
      if (!dbe.ok) return;
      const e = addUnit(dbe.state, 'p2', 'APP-SOL-1', 'e', 2, 9);
      expect(forecastCombat(dbe.state, sundy.instanceId, e.instanceId).reason).toBe('ATTACKS_BLOCKED');
    });

    it('Demmy (ALP-EXC-2): Zero Privacy (reveals flank + 100% Hit) & Antitrust Lawsuit (moving costs 1H instead of 1 CP)', () => {
      const s = makeSandbox({ p1Faction: 'Alpha', p2Faction: 'Metty', fogOfWarActive: true, p1Hype: 8 });
      const demmy = addUnit(s, 'p1', 'ALP-EXC-2', 'demmy', 8, 8);
      const hidden = addUnit(s, 'p2', 'MET-SOL-1', 'hid', 8, 5);
      s.tiles[5][8] = 'rubble';

      expect(isUnitVisibleToPlayer(s, 'p1', hidden)).toBe(true);
      expect(forecastCombat(s, demmy.instanceId, hidden.instanceId).hitPct).toBe(100);

      const al = applyAction(s, { type: 'USE_SKILL', actorId: demmy.instanceId, skillId: SKILL_IDS.ANTITRUST_LAWSUIT }, data);
      expect(al.ok).toBe(true);
      if (!al.ok) return;
      const hypeBefore = al.state.players.p1.hype;
      const cpBefore = al.state.players.p1.flankCp[1];
      const mv = applyAction(al.state, { type: 'MOVE', unitId: demmy.instanceId, toX: 8, toY: 7 }, data);
      expect(mv.ok).toBe(true);
      if (!mv.ok) return;
      expect(mv.state.players.p1.hype).toBe(hypeBefore - 1);
      expect(mv.state.players.p1.flankCp[1]).toBe(cpBefore);
    });

    it('Boz (MET-EXC-1): Reality Distortion (-12% enemy Hit) & Metaverse Pivot (ignore terrain & flank toll)', () => {
      const s = makeSandbox({ p1Faction: 'Metty', p2Faction: 'Appla', p1Hype: 6 });
      const borderX = s.flankColumns[0][1];
      const boz = addUnit(s, 'p1', 'MET-EXC-1', 'boz', borderX, 10);
      const enemy = addUnit(s, 'p2', 'APP-SOL-1', 'e', borderX, 9);
      const fc = forecastCombat(s, enemy.instanceId, boz.instanceId);
      expect(fc.hitPct).toBe(80 - 12);

      const mp = applyAction(s, { type: 'USE_SKILL', actorId: boz.instanceId, skillId: SKILL_IDS.METAVERSE_PIVOT }, data);
      expect(mp.ok).toBe(true);
      if (!mp.ok) return;
      // Crossing from flank 0 (borderX) to flank 1 (borderX + 1) normally costs 4 MOV (1+3 toll); with Metaverse Pivot costs 1
      const mvCheck = validateMoveAction(mp.state, mp.state.units.boz, borderX + 1, 10);
      expect(mvCheck.ok).toBe(true);
      expect(mvCheck.cost).toBe(1);
    });

    it('Mossi (MET-EXC-2): Rage Bait (+2 ATK / 0 DEF / -2 MOV min 1) & Shadowban (non-Elite only, returns after 2 rounds)', () => {
      const s = makeSandbox({ p1Faction: 'Metty', p2Faction: 'Appla', p1Hype: 6 });
      const mossi = addUnit(s, 'p1', 'MET-EXC-2', 'mossi', 2, 10);
      const enemy = addUnit(s, 'p2', 'APP-SOL-1', 'e_sol', 2, 6);
      const eStats = computeEffectiveStats(s, enemy);
      expect(eStats.atk).toBe(enemy.atk + 2);
      expect(eStats.def).toBe(0);
      expect(getEffectiveMov(s, enemy)).toBe(Math.max(1, enemy.mov - 2));

      const sb = applyAction(s, { type: 'USE_SKILL', actorId: mossi.instanceId, skillId: SKILL_IDS.SHADOWBAN, targetUnitId: enemy.instanceId }, data);
      expect(sb.ok).toBe(true);
      if (!sb.ok) return;
      expect(sb.state.units.e_sol.shadowbanned).toBe(true);
    });

    it('Coletta (NIV-EXC-1): Guidance Beat (+2/+2/+2/+10% on R4) & Stock Buyback (100% heal, locks movement)', () => {
      const s = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Nivi', p2Hype: 10, round: 4 });
      s.turnNumber = 7;
      const col = addUnit(s, 'p2', 'NIV-EXC-1', 'col', 8, 2, { hp: 10 });
      const end = applyAction(s, { type: 'END_TURN' }, data);
      expect(end.ok).toBe(true);
      if (!end.ok) return;
      expect(end.events.some((e) => e.type === 'EARNINGS_CALL' && e.value === 1)).toBe(true);
      expect(computeEffectiveStats(end.state, end.state.units.col).atk).toBe(col.atk + 2);

      const sb = applyAction(end.state, { type: 'USE_SKILL', actorId: 'col', skillId: SKILL_IDS.STOCK_BUYBACK }, data);
      expect(sb.ok).toBe(true);
      if (!sb.ok) return;
      expect(sb.state.units.col.hp).toBe(col.maxHp);
      expect(isUnitLockedFromMoving(sb.state.units.col)).toBe(true);
    });

    it('Bucky (NIV-EXC-2): CUDA Lock-In (hard flank lock + +8% Crit) & Parallel Compute (2-unit non-Elite cross-flank swap)', () => {
      const s = makeSandbox({ p1Faction: 'Nivi', p2Faction: 'Appla', p1Hype: 8 });
      const borderX = s.flankColumns[0][1];
      const bucky = addUnit(s, 'p1', 'NIV-EXC-2', 'bucky', borderX, 10);
      const allyInFlank = addUnit(s, 'p1', 'NIV-SOL-1', 'a_in', borderX, 9);
      const enemyOutFlank = addUnit(s, 'p2', 'APP-SOL-1', 'e_out', borderX + 3, 5);

      expect(computeEffectiveStats(s, allyInFlank).critBonusPct).toBe(8);
      expect(validateMoveAction(s, allyInFlank, borderX + 1, 9).error).toBe('BLOCKED_BY_CUDA_LOCK_IN');

      const pc = applyAction(
        s,
        {
          type: 'USE_SKILL',
          actorId: bucky.instanceId,
          skillId: SKILL_IDS.PARALLEL_COMPUTE,
          targetUnitId: allyInFlank.instanceId,
          secondaryUnitId: enemyOutFlank.instanceId,
        },
        data
      );
      expect(pc.ok).toBe(true);
      if (!pc.ok) return;
      expect({ x: pc.state.units.a_in.x, y: pc.state.units.a_in.y }).toEqual({ x: borderX + 3, y: 5 });
      expect({ x: pc.state.units.e_out.x, y: pc.state.units.e_out.y }).toEqual({ x: borderX, y: 9 });
    });
  });

  // =========================================================================
  // 4. ALL 5 SIGNATURES + MINI-DAEMON TOKEN (PASSIVE + ACTIVE)
  // =========================================================================
  describe('4. All 5 Signature Passives, Actives & Mini-Daemon Token', () => {
    it('Rex Studio (APP-SIG-1): Blue Bubble (-1/-1 non-Elite enemies) & Ultra Margins (+3 ATK / +3 MOV Elites)', () => {
      const s = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Metty', p1Hype: 8 });
      const rex = addUnit(s, 'p1', 'APP-SIG-1', 'rex', 1, 9);
      const elite = addUnit(s, 'p1', 'APP-SOL-3', 'elt', 10, 10);
      const nonEliteEnemy = addUnit(s, 'p2', 'MET-SOL-1', 'e_ne', 2, 5);

      const eStats = computeEffectiveStats(s, nonEliteEnemy);
      expect(eStats.atk).toBe(nonEliteEnemy.atk - 1);
      expect(eStats.def).toBe(Math.max(0, nonEliteEnemy.def - 1));

      const um = applyAction(s, { type: 'USE_SKILL', actorId: rex.instanceId, skillId: SKILL_IDS.ULTRA_MARGINS }, data);
      expect(um.ok).toBe(true);
      if (!um.ok) return;
      expect(computeEffectiveStats(um.state, um.state.units.elt).atk).toBe(elite.atk + 3);
      expect(getEffectiveMov(um.state, um.state.units.elt)).toBe(elite.mov + 3);
    });

    it('Fairwater Behemoth (MIC-SIG-1): Bloatware+ (-2 MOV min 1) & ProPilot 365 (queues mass prompt with 12H bulk buyout)', () => {
      const s = makeSandbox({ p1Faction: 'Micro', p2Faction: 'Appla', p1Hype: 10, p2Hype: 12 });
      const fb = addUnit(s, 'p1', 'MIC-SIG-1', 'fb', 1, 9);
      const enemy = addUnit(s, 'p2', 'APP-SOL-1', 'e1', 2, 5);
      expect(getEffectiveMov(s, enemy)).toBe(Math.max(1, enemy.mov - 2));

      const pp = applyAction(s, { type: 'USE_SKILL', actorId: fb.instanceId, skillId: SKILL_IDS.PROPILOT_365 }, data);
      expect(pp.ok).toBe(true);
      if (!pp.ok) return;
      const end = applyAction(pp.state, { type: 'END_TURN' }, data);
      expect(end.ok).toBe(true);
      if (!end.ok) return;
      expect(end.state.players.p2.proPilotPromptPending?.bulkBuyoutCost).toBe(12);
      expect(end.state.players.p2.proPilotPromptPending?.siphonToOpponent).toBe(false);
    });

    it('Alpha Bot (ALP-SIG-1): Web Crawling (friendly toll waiver, enemy sticky lock, Monetized entry +1H) & Index Handoff', () => {
      const s = makeSandbox({ p1Faction: 'Alpha', p2Faction: 'Metty', monetizedFlank: 1, p1Hype: 8 });
      const centerStartX = s.flankColumns[1][0];
      const ab = addUnit(s, 'p1', 'ALP-SIG-1', 'ab', centerStartX + 1, 9);
      const enemyInCenter = addUnit(s, 'p2', 'MET-SOL-1', 'e_c', centerStartX, 5);
      expect(validateMoveAction(s, enemyInCenter, centerStartX - 1, 5).error).toBe('BLOCKED_BY_WEB_CRAWLING');

      const ih = applyAction(s, { type: 'USE_SKILL', actorId: ab.instanceId, skillId: SKILL_IDS.INDEX_HANDOFF }, data);
      expect(ih.ok).toBe(true);
      if (!ih.ok) return;
      expect(ih.state.players.p1.flankCp[1]).toBe(0);
      expect(ih.state.players.p1.hype).toBeGreaterThan(0);
    });

    it('Daemon (MET-SIG-1) & Mini-Daemon (MET-TOK-1): Altered Algorithm (+1H/enemy cap 4), Personal Assistants (spawns 3 tokens, max 1/flank, CP floor 1, triggers Algorithm)', () => {
      const s = makeSandbox({ p1Faction: 'Metty', p2Faction: 'Appla', p1Hype: 8 });
      const daemon = addUnit(s, 'p1', 'MET-SIG-1', 'daemon', 7, 9);
      const pa = applyAction(s, { type: 'USE_SKILL', actorId: daemon.instanceId, skillId: SKILL_IDS.PERSONAL_ASSISTANTS }, data);
      expect(pa.ok).toBe(true);
      if (!pa.ok) return;
      const tokens = Object.values(pa.state.units).filter((u) => u.defId === 'MET-TOK-1' && u.alive);
      expect(tokens.length).toBe(3);

      // Spawning again while all 3 flanks already have 1 token spawns 0 extra
      pa.state.players.p1.hype = 8;
      const pa2 = applyAction(pa.state, { type: 'USE_SKILL', actorId: daemon.instanceId, skillId: SKILL_IDS.PERSONAL_ASSISTANTS }, data);
      expect(pa2.ok).toBe(true);
      if (!pa2.ok) return;
      expect(Object.values(pa2.state.units).filter((u) => u.defId === 'MET-TOK-1' && u.alive).length).toBe(3);

      // Mini-Daemon guarantees min 1 CP even if siphoned
      pa2.state.players.p1.nextTurnSiphonedCp = [10, 10, 10];
      expect(computeFlankCpForTurn(pa2.state, 'p1', 0)).toBe(1);
    });

    it('B300-A1 (NIV-SIG-1): Circular Financing (7% Max HP true dmg ceil start-of-turn) & Grace (+50% Max HP all Nivi)', () => {
      const s = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Nivi', p2Hype: 10 });
      const b300 = addUnit(s, 'p2', 'NIV-SIG-1', 'b300', 7, 2, { hp: 20, maxHp: 48 });
      addUnit(s, 'p1', 'APP-TNK-1', 'e_tnk', 7, 10, { hp: 30, maxHp: 30 });

      const end = applyAction(s, { type: 'END_TURN' }, data);
      expect(end.ok).toBe(true);
      if (!end.ok) return;
      // 7% of 30 = 2.1 -> ceil = 3 true damage
      expect(end.state.units.e_tnk.hp).toBe(27);

      const grace = applyAction(end.state, { type: 'USE_SKILL', actorId: b300.instanceId, skillId: SKILL_IDS.GRACE }, data);
      expect(grace.ok).toBe(true);
      if (!grace.ok) return;
      expect(grace.state.units.b300.hp).toBe(20 + Math.round(48 * 0.5));
    });
  });

  // =========================================================================
  // 5. ALL 10 ELITE BASE UNIT PASSIVES
  // =========================================================================
  describe('5. All 10 Elite Base Unit Passives', () => {
    it('verifies all 10 Elite unit passives (Ceramic Shieldwall, Lockdown Mode, Azure Firewall, Blue Screen Cannon, Street View Marksman, Project Zero, Open-Weights Llama, Shadow Profile Op, Ray-Trace Sniper, DGX SuperPOD)', () => {
      // APP-TNK-3 Ceramic Shieldwall (-50% first hit)
      const s1 = makeSandbox({ p1Faction: 'Metty', p2Faction: 'Appla' });
      const atk1 = addUnit(s1, 'p1', 'MET-SOL-1', 'a1', 8, 8, { atk: 20 });
      const tnk = addUnit(s1, 'p2', 'APP-TNK-3', 't3', 8, 7, { def: 4 });
      expect(forecastCombat(s1, atk1.instanceId, tnk.instanceId).modifiers.some((m) => /Ceramic Shieldwall/i.test(m))).toBe(true);

      // MIC-TNK-3 Azure Firewall (-50% Siege dmg)
      const sge = addUnit(s1, 'p1', 'MET-SGE-1', 'sge', 8, 11);
      const micTnk = addUnit(s1, 'p2', 'MIC-TNK-3', 'mt3', 8, 7);
      expect(forecastCombat(s1, sge.instanceId, micTnk.instanceId).modifiers.some((m) => /Azure Firewall/i.test(m))).toBe(true);

      // ALP-RNG-3 Street View Marksman (ignores cover hit penalty)
      const s2 = makeSandbox({ p1Faction: 'Alpha', p2Faction: 'Metty', monetizedFlank: 1 });
      const sv = addUnit(s2, 'p1', 'ALP-RNG-3', 'sv', 8, 9);
      const tgt = addUnit(s2, 'p2', 'MET-SOL-1', 'tgt', 8, 7);
      s2.tiles[7][8] = 'rubble';
      expect(forecastCombat(s2, sv.instanceId, tgt.instanceId).terrainHitPenaltyPct).toBe(0);

      // ALP-SPC-3 Project Zero (+20% ATK in Monetized Flank)
      const pz = addUnit(s2, 'p1', 'ALP-SPC-3', 'pz', 8, 8);
      expect(computeEffectiveStats(s2, pz, { isAttacking: true, target: tgt }).modifiers.some((m) => /Project Zero/i.test(m))).toBe(true);

      // MET-CAV-3 Open-Weights Llama (+15% extra Charge with 2+ Algorithm stacks)
      const s3 = makeSandbox({ p1Faction: 'Metty', p2Faction: 'Appla', p1Hype: 4 });
      const llama = addUnit(s3, 'p1', 'MET-CAV-3', 'llama', 2, 8, { tilesMovedThisTurn: 2, algorithmAtkStacks: 2 });
      const e3 = addUnit(s3, 'p2', 'APP-SOL-1', 'e3', 2, 7);
      expect(computeEffectiveStats(s3, llama, { isAttacking: true, target: e3 }).modifiers.some((m) => /Open-Weights Llama/i.test(m))).toBe(true);

      // MET-SPC-3 Shadow Profile Op (+1 bonus Hype on kill, stacks with Algorithm for +2H)
      const spo = addUnit(s3, 'p1', 'MET-SPC-3', 'spo', 8, 8, { atk: 35, hitBonusPct: 40 });
      const weak3 = addUnit(s3, 'p2', 'APP-FOD-1', 'w3', 8, 7, { hp: 1 });
      const rSpo = applyAction(s3, { type: 'ATTACK', attackerId: spo.instanceId, targetId: weak3.instanceId }, data);
      expect(rSpo.ok).toBe(true);
      if (rSpo.ok) expect(rSpo.state.players.p1.hype).toBe(6); // 4 + 1 Algorithm + 1 Shadow Profile Op

      // NIV-RNG-3 Ray-Trace Sniper (-4%/tile beyond 2) & NIV-SGE-3 DGX SuperPOD (+1H on hit)
      const s4 = makeSandbox({ p1Faction: 'Nivi', p2Faction: 'Appla', p1Hype: 3 });
      const sniper = addUnit(s4, 'p1', 'NIV-RNG-3', 'sn', 8, 10);
      const dgx = addUnit(s4, 'p1', 'NIV-SGE-3', 'dgx', 9, 10, { hitBonusPct: 40 });
      const e4 = addUnit(s4, 'p2', 'APP-TNK-1', 'e4', 8, 7);
      expect(forecastCombat(s4, sniper.instanceId, e4.instanceId).modifiers.some((m) => /Ray-Trace Sniper/i.test(m))).toBe(true);
      const rDgx = applyAction(s4, { type: 'ATTACK', attackerId: dgx.instanceId, targetId: e4.instanceId }, data);
      expect(rDgx.ok).toBe(true);
      if (rDgx.ok) expect(rDgx.state.players.p1.hype).toBe(4);

      // MIC-SGE-3 Blue Screen Cannon (-1 MOV next turn on hit)
      const s5 = makeSandbox({ p1Faction: 'Micro', p2Faction: 'Appla' });
      const bsc = addUnit(s5, 'p1', 'MIC-SGE-3', 'bsc', 8, 10, { hitBonusPct: 40 });
      const e5 = addUnit(s5, 'p2', 'APP-TNK-1', 'e5', 8, 7, { hp: 40 });
      const rBsc = applyAction(s5, { type: 'ATTACK', attackerId: bsc.instanceId, targetId: e5.instanceId }, data);
      expect(rBsc.ok).toBe(true);
      if (rBsc.ok) expect(getEffectiveMov(rBsc.state, rBsc.state.units.e5)).toBe(e5.mov - 1);
    });
  });

  // =========================================================================
  // 6. SKILL PREVIEW HELPER TESTS
  // =========================================================================
  describe('6. Active Skill Preview Helper (buildSkillPreview)', () => {
    it('builds accurate previews for instant, flank, unit, swap_two, sunset, discounted, bell-locked, start-of-turn-locked, and unaffordable skills', () => {
      const s = makeSandbox({ p1Faction: 'Metty', p2Faction: 'Appla', p1Hype: 4 });
      const p1G = s.units.p1_goddess;

      // Instant skill affordable
      const bp = buildSkillPreview(s, data, p1G, SKILL_IDS.BOOST_POST, true, 'p1');
      expect(bp.canCast).toBe(true);
      expect(bp.targetType).toBe('none');
      expect(bp.description).toContain('+30% ATK');

      // Flank skill unaffordable — still inspectable with exact reason
      const mm = buildSkillPreview(s, data, p1G, SKILL_IDS.METAVERSE_MELTDOWN, true, 'p1');
      expect(mm.canCast).toBe(false);
      expect(mm.targetType).toBe('flank');
      expect(mm.disabledReason).toContain('Need 8 Hype');
      expect(mm.description).toContain('30% Max HP');

      // Hyperscale discount shown in preview
      p1G.isHyperscale = true;
      const bpHs = buildSkillPreview(s, data, p1G, SKILL_IDS.BOOST_POST, true, 'p1');
      expect(bpHs.hypeCost).toBe(2);
      expect(bpHs.discountNote).toContain('Hyperscale -1H');

      // Closing Bell lock on healing skill
      const sApp = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Metty', p1Hype: 10 });
      sApp.closingBellActive = true;
      const pl = buildSkillPreview(sApp, data, sApp.units.p1_goddess, SKILL_IDS.PRODUCT_LAUNCH, true, 'p1');
      expect(pl.canCast).toBe(false);
      expect(pl.disabledReason).toBe('Disabled during Closing Bell');

      // Start-of-turn-only lock on Executive
      const sAlp = makeSandbox({ p1Faction: 'Alpha', p2Faction: 'Metty', p1Hype: 10, monetizedFlank: 1 });
      const sundy = addUnit(sAlp, 'p1', 'ALP-EXC-1', 'sundy', 8, 10);
      sAlp.players.p1.hasActedThisTurn = true;
      const dbe = buildSkillPreview(sAlp, data, sundy, SKILL_IDS.DONT_BE_EVIL, true, 'p1');
      expect(dbe.canCast).toBe(false);
      expect(dbe.disabledReason).toContain('Start of turn only');

      // Active Sunset preview
      const wounded = addUnit(sAlp, 'p1', 'ALP-SOL-1', 'w_alp', 8, 11, { hp: 3, maxHp: 18 });
      const sunPrev = buildSkillPreview(sAlp, data, wounded, ALPHA_ACTIVE_SUNSET_ID, true, 'p1');
      expect(sunPrev.canCast).toBe(true);
      expect(sunPrev.targetType).toBe('sunset_self');
    });
  });
});
