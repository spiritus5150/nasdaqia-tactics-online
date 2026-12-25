import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { chooseTacticalAction } from '../../src/ai/TacticalAI';
import {
  SKILL_IDS,
  applyAction,
  buildNeutralMarketState,
  canDoomscrollTarget,
  checkDoomscrollTarget,
  computeStateHash,
  createGoddessInstance,
  createHighGroundStructureState,
  createInitialState,
  getEffectiveGoddessSkillCost,
  getHighGroundThemeForMap,
  getSkillCooldownRemaining,
  getSkillCooldownTurns,
  getVisibleState,
  instantiateDraftedUnit,
  isUnitFrozen,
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
import { buildSkillPreview } from '../../src/state/skillPreview';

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
  p1Hype?: number;
  p2Hype?: number;
  activePlayer?: PlayerId;
  highGroundAt?: { x: number; y: number };
}): GameState {
  const market = buildNeutralMarketState(new Date('2026-12-25T16:00:00Z'), {
    fogOfWarActive: false,
    marketSession: 'open',
  });
  const base = createInitialState({
    data,
    mapDef: mediumMap,
    matchSeed: 9091,
    marketState: market,
    rules: {
      tier: mediumMap.tier,
      mapId: mediumMap.map_id,
      fogOfWarActive: false,
      neutralMarketMode: true,
      enableV11Terrain: true,
      enableVixHazards: false,
    },
  });

  const p1Fac = options?.p1Faction ?? 'Metty';
  const p2Fac = options?.p2Faction ?? 'Appla';
  const p1God = createGoddessInstance('p1', data.goddessesByFaction[p1Fac], 'p1_goddess', 2, base.rows - 2);
  const p2God = createGoddessInstance('p2', data.goddessesByFaction[p2Fac], 'p2_goddess', 8, 4);

  const tiles = makePlainGrid(base.cols, base.rows);
  if (options?.highGroundAt) {
    tiles[options.highGroundAt.y][options.highGroundAt.x] = 'high_ground';
  }

  const state: GameState = {
    ...base,
    phase: 'PLAYING',
    activePlayer: options?.activePlayer ?? 'p1',
    round: 1,
    turnNumber: options?.activePlayer === 'p2' ? 2 : 1,
    tiles,
    highGroundStructures: options?.highGroundAt
      ? {
          [`${options.highGroundAt.x},${options.highGroundAt.y}`]: createHighGroundStructureState(
            options.highGroundAt.x,
            options.highGroundAt.y,
            getHighGroundThemeForMap(mediumMap.map_id)
          ),
        }
      : {},
    players: {
      ...base.players,
      p1: {
        ...base.players.p1,
        faction: p1Fac,
        goddessId: p1God.defId,
        hype: options?.p1Hype ?? 12,
        flankCp: [4, 4, 4],
        initialUnitCount: 5,
      },
      p2: {
        ...base.players.p2,
        faction: p2Fac,
        goddessId: p2God.defId,
        hype: options?.p2Hype ?? 12,
        flankCp: [4, 4, 4],
        initialUnitCount: 5,
      },
    },
    units: {
      [p1God.instanceId]: p1God,
      [p2God.instanceId]: p2God,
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
  const unit = instantiateDraftedUnit(data, owner, defId, instanceId, x, y);
  if (!unit) throw new Error(`Unknown defId: ${defId}`);
  Object.assign(unit, overrides);
  state.units[instanceId] = unit;
  return unit;
}

describe('v1.20.3 Metty Doomscroll rebalance (MET-SKL-2)', () => {
  it('updates goddesses.json with exact tooltip copy, 6H/5H cost, and 1-turn cooldown', () => {
    const raw = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'public/data/goddesses.json'), 'utf8')
    ) as {
      goddesses: Array<{
        id: string;
        active_skills: Array<{
          id: string;
          name: string;
          hype_cost: number;
          hyperscale_hype_cost: number;
          cooldown_turns?: number;
          description: string;
        }>;
      }>;
    };
    const metty = raw.goddesses.find((g) => g.id === 'MET-GOD-1');
    const ds = metty?.active_skills.find((s) => s.id === 'MET-SKL-2');
    expect(ds).toBeDefined();
    expect(ds?.hype_cost).toBe(6);
    expect(ds?.hyperscale_hype_cost).toBe(5);
    expect(ds?.cooldown_turns).toBe(1);
    expect(ds?.description).toBe(
      'Freezes all enemy non-Goddess, non-Executive, non-Signature squads in a target flank for 1 turn (Lockdown Mode immune). 1-turn cooldown.'
    );
    expect(getSkillCooldownTurns(SKILL_IDS.DOOMSCROLL, ds as never)).toBe(1);
  });

  it('freezes only standard enemy squads and exempts Goddesses, Executives, 2x2 Signatures, APP-SPC-3, and Lockdown Mode trait units', () => {
    const s = makeSandbox({ p1Faction: 'Metty', p2Faction: 'Appla', p1Hype: 12 });
    // Center flank on medium_ipo_trading_floor is columns 6..11
    const p2Exec = addUnit(s, 'p2', 'APP-EXC-1', 'p2_exec', 7, 5);
    const p2Sig = addUnit(s, 'p2', 'APP-SIG-1', 'p2_sig', 9, 5); // 2x2 in (9..10, 5..6)
    const p2Lock = addUnit(s, 'p2', 'APP-SPC-3', 'p2_lock', 6, 6);
    const p2TraitLock = addUnit(s, 'p2', 'APP-SOL-1', 'p2_trait_lock', 7, 6, {
      traits: ['Lockdown Mode'],
    });
    const p2Sol = addUnit(s, 'p2', 'APP-SOL-1', 'p2_sol', 8, 6);
    const p2Tnk = addUnit(s, 'p2', 'APP-TNK-1', 'p2_tnk', 11, 6);
    // Adjacent P1 target so exempt units can also attack after moving
    addUnit(s, 'p1', 'MET-SOL-1', 'p1_bait', 8, 5);

    expect(checkDoomscrollTarget(s.units.p2_goddess)).toEqual({ ok: false, reason: 'goddess' });
    expect(checkDoomscrollTarget(p2Exec)).toEqual({ ok: false, reason: 'executive' });
    expect(checkDoomscrollTarget(p2Sig)).toEqual({ ok: false, reason: 'signature' });
    expect(checkDoomscrollTarget(p2Lock)).toEqual({ ok: false, reason: 'lockdown_mode' });
    expect(checkDoomscrollTarget(p2TraitLock)).toEqual({ ok: false, reason: 'lockdown_mode' });
    expect(canDoomscrollTarget(p2Sol)).toBe(true);
    expect(canDoomscrollTarget(p2Tnk)).toBe(true);

    const res = applyAction(
      s,
      { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: 'doomscroll', targetFlank: 1 },
      data
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.state.players.p1.hype).toBe(6); // 12 - 6H base cost, 0 CP
    expect(res.state.players.p1.flankCp).toEqual([4, 4, 4]);

    // Only standard squads frozen
    expect(isUnitFrozen(res.state.units.p2_sol)).toBe(true);
    expect(isUnitFrozen(res.state.units.p2_tnk)).toBe(true);
    expect(isUnitFrozen(res.state.units.p2_goddess)).toBe(false);
    expect(isUnitFrozen(res.state.units.p2_exec)).toBe(false);
    expect(isUnitFrozen(res.state.units.p2_sig)).toBe(false);
    expect(isUnitFrozen(res.state.units.p2_lock)).toBe(false);
    expect(isUnitFrozen(res.state.units.p2_trait_lock)).toBe(false);

    const castEvt = res.events.find((e) => e.type === 'SKILL_CAST' && e.skillId === 'MET-SKL-2');
    expect(castEvt?.message).toBe(
      'Metty cast Doomscroll on Center flank (2 squads frozen, 5 immune)!'
    );

    // End P1 turn -> P2 can move and attack with Goddess, Executive, Signature, and Lockdown Mode
    const p2Start = applyAction(res.state, { type: 'END_TURN' }, data);
    expect(p2Start.ok).toBe(true);
    if (!p2Start.ok) return;

    expect(
      applyAction(p2Start.state, { type: 'MOVE', unitId: 'p2_goddess', toX: 8, toY: 3 }, data).ok
    ).toBe(true);
    expect(
      applyAction(p2Start.state, { type: 'MOVE', unitId: 'p2_exec', toX: 7, toY: 4 }, data).ok
    ).toBe(true);
    expect(
      applyAction(p2Start.state, { type: 'MOVE', unitId: 'p2_sig', toX: 9, toY: 4 }, data).ok
    ).toBe(true);
    expect(
      applyAction(p2Start.state, { type: 'MOVE', unitId: 'p2_lock', toX: 6, toY: 7 }, data).ok
    ).toBe(true);
    expect(
      applyAction(p2Start.state, { type: 'ATTACK', attackerId: 'p2_goddess', targetId: 'p1_bait' }, data).ok
    ).toBe(true);
    expect(
      applyAction(p2Start.state, { type: 'ATTACK', attackerId: 'p2_exec', targetId: 'p1_bait' }, data).ok
    ).toBe(true);
    expect(
      applyAction(p2Start.state, { type: 'ATTACK', attackerId: 'p2_sig', targetId: 'p1_bait' }, data).ok
    ).toBe(true);
  });

  it('formats singular squad count cleanly and omits immune suffix when none are immune', () => {
    const s = makeSandbox({ p1Faction: 'Metty', p2Faction: 'Appla', p1Hype: 10 });
    // Move P2 Goddess out of West flank (0..5) -> already in Center (8,4)
    addUnit(s, 'p2', 'APP-SOL-1', 'west_sol', 2, 6);
    const res = applyAction(
      s,
      { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.DOOMSCROLL, targetFlank: 0 },
      data
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const castEvt = res.events.find((e) => e.type === 'SKILL_CAST' && e.skillId === 'MET-SKL-2');
    expect(castEvt?.message).toBe('Metty cast Doomscroll on West flank (1 squad frozen)!');
  });

  it('costs 5 Hype (0 CP) in Hyperscale Form', () => {
    const s = makeSandbox({ p1Faction: 'Metty', p2Faction: 'Appla', p1Hype: 12 });
    s.units.p1_goddess.isHyperscale = true;
    s.units.p1_goddess.hyperscaleActivatedTurn = 1;
    addUnit(s, 'p2', 'APP-SOL-1', 'p2_sol', 2, 6);

    expect(getEffectiveGoddessSkillCost(s, 'p1', SKILL_IDS.DOOMSCROLL)).toBe(5);
    const res = applyAction(
      s,
      { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.DOOMSCROLL, targetFlank: 0 },
      data
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.players.p1.hype).toBe(7);
    expect(res.state.players.p1.flankCp).toEqual([4, 4, 4]);
  });

  it('enforces a 1-turn cooldown across consecutive turns for both P1 and P2 Metty, preserving hash & sanitized clones', () => {
    for (const mettyPlayer of ['p1', 'p2'] as PlayerId[]) {
      const oppPlayer: PlayerId = mettyPlayer === 'p1' ? 'p2' : 'p1';
      let st = makeSandbox({
        p1Faction: mettyPlayer === 'p1' ? 'Metty' : 'Appla',
        p2Faction: mettyPlayer === 'p2' ? 'Metty' : 'Appla',
        p1Hype: 12,
        p2Hype: 12,
        activePlayer: mettyPlayer,
      });
      const mettyId = mettyPlayer === 'p1' ? 'p1_goddess' : 'p2_goddess';
      addUnit(st, oppPlayer, 'APP-SOL-1', 'opp_sol', 2, 6);

      // Cast on Round 1
      const c1 = applyAction(
        st,
        { type: 'USE_SKILL', actorId: mettyId, skillId: SKILL_IDS.DOOMSCROLL, targetFlank: 0 },
        data
      );
      expect(c1.ok).toBe(true);
      if (!c1.ok) return;
      st = c1.state;
      expect(getSkillCooldownRemaining(st, mettyPlayer, SKILL_IDS.DOOMSCROLL)).toBe(1);
      expect(getSkillCooldownRemaining(getVisibleState(st, mettyPlayer), mettyPlayer, SKILL_IDS.DOOMSCROLL)).toBe(1);

      // Cannot cast twice on same turn & does not spend Hype
      const hypeBeforeFail = st.players[mettyPlayer].hype;
      const sameTurnRetry = applyAction(
        st,
        { type: 'USE_SKILL', actorId: mettyId, skillId: SKILL_IDS.DOOMSCROLL, targetFlank: 0 },
        data
      );
      expect(sameTurnRetry.ok).toBe(false);
      if (!sameTurnRetry.ok) expect(sameTurnRetry.error).toBe('SKILL_ON_COOLDOWN');
      expect(st.players[mettyPlayer].hype).toBe(hypeBeforeFail);

      // Hash differs when cooldown is removed
      const hashWithCd = computeStateHash(st);
      const cloneNoCd = {
        ...st,
        players: {
          ...st.players,
          [mettyPlayer]: { ...st.players[mettyPlayer], skillCooldowns: {}, skillLastCastTurn: {} },
        },
      };
      expect(computeStateHash(cloneNoCd)).not.toBe(hashWithCd);

      // End Metty R1 turn + Opponent R1 turn -> Metty R2 (immediately following turn)
      const e1 = applyAction(st, { type: 'END_TURN' }, data);
      expect(e1.ok).toBe(true);
      if (!e1.ok) return;
      const e2 = applyAction(e1.state, { type: 'END_TURN' }, data);
      expect(e2.ok).toBe(true);
      if (!e2.ok) return;
      st = e2.state;
      st.players[mettyPlayer].hype = 12;

      expect(getSkillCooldownRemaining(st, mettyPlayer, SKILL_IDS.DOOMSCROLL)).toBe(1);
      const r2Retry = applyAction(
        st,
        { type: 'USE_SKILL', actorId: mettyId, skillId: SKILL_IDS.DOOMSCROLL, targetFlank: 0 },
        data
      );
      expect(r2Retry.ok).toBe(false);
      if (!r2Retry.ok) expect(r2Retry.error).toBe('SKILL_ON_COOLDOWN');

      const previewCd = buildSkillPreview(st, data, st.units[mettyId], SKILL_IDS.DOOMSCROLL, true, mettyPlayer);
      expect(previewCd.canCast).toBe(false);
      expect(previewCd.timingNote).toContain('1-turn cooldown');
      expect(previewCd.disabledReason).toContain('on cooldown');
      expect(previewCd.targetRuleBadges?.cannotTarget).toContain('Goddesses');
      expect(previewCd.targetRuleBadges?.cannotTarget).toContain('Signatures');
      expect(previewCd.targetRuleBadges?.cannotTarget).toContain('Executives');
      expect(previewCd.targetRuleBadges?.cannotTarget).toContain('Lockdown Mode');

      // Skip Round 2 (Metty ends R2 + Opponent ends R2) -> Metty R3 ready again!
      const e3 = applyAction(st, { type: 'END_TURN' }, data);
      expect(e3.ok).toBe(true);
      if (!e3.ok) return;
      const e4 = applyAction(e3.state, { type: 'END_TURN' }, data);
      expect(e4.ok).toBe(true);
      if (!e4.ok) return;
      st = e4.state;
      st.players[mettyPlayer].hype = 12;

      expect(getSkillCooldownRemaining(st, mettyPlayer, SKILL_IDS.DOOMSCROLL)).toBe(0);
      const r3Cast = applyAction(
        st,
        { type: 'USE_SKILL', actorId: mettyId, skillId: SKILL_IDS.DOOMSCROLL, targetFlank: 0 },
        data
      );
      expect(r3Cast.ok).toBe(true);
    }
  });

  it('persists freeze through opponent entire next turn, prevents soft-lock on END_TURN, and clears at end of opponent turn', () => {
    const s = makeSandbox({
      p1Faction: 'Metty',
      p2Faction: 'Appla',
      p1Hype: 12,
      highGroundAt: { x: 8, y: 7 },
    });
    addUnit(s, 'p2', 'APP-SOL-1', 'p2_sol', 8, 6);
    addUnit(s, 'p1', 'MET-SOL-1', 'p1_adj', 9, 6);

    const cast = applyAction(
      s,
      { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.DOOMSCROLL, targetFlank: 1 },
      data
    );
    expect(cast.ok).toBe(true);
    if (!cast.ok) return;

    // End P1 turn -> Start of P2 turn: p2_sol MUST still be frozen!
    const p2Turn = applyAction(cast.state, { type: 'END_TURN' }, data);
    expect(p2Turn.ok).toBe(true);
    if (!p2Turn.ok) return;
    expect(isUnitFrozen(p2Turn.state.units.p2_sol)).toBe(true);

    const moveRes = applyAction(
      p2Turn.state,
      { type: 'MOVE', unitId: 'p2_sol', toX: 7, toY: 6 },
      data
    );
    expect(moveRes.ok).toBe(false);
    if (!moveRes.ok) expect(moveRes.error).toBe('FROZEN');

    const atkRes = applyAction(
      p2Turn.state,
      { type: 'ATTACK', attackerId: 'p2_sol', targetId: 'p1_adj' },
      data
    );
    expect(atkRes.ok).toBe(false);
    if (!atkRes.ok) expect(atkRes.error).toBe('FROZEN');

    const demoRes = applyAction(
      p2Turn.state,
      { type: 'DEMOLISH_HIGH_GROUND', attackerId: 'p2_sol', targetX: 8, targetY: 7 },
      data
    );
    expect(demoRes.ok).toBe(false);
    if (!demoRes.ok) expect(demoRes.error).toBe('FROZEN');

    // Soft-lock safeguard: P2 can still end turn freely even with frozen flank units
    const p2End = applyAction(p2Turn.state, { type: 'END_TURN' }, data);
    expect(p2End.ok).toBe(true);
    if (!p2End.ok) return;
    expect(isUnitFrozen(p2End.state.units.p2_sol)).toBe(false);

    // Next P2 turn: p2_sol can move and attack normally again
    const p2Next = applyAction(p2End.state, { type: 'END_TURN' }, data);
    expect(p2Next.ok).toBe(true);
    if (!p2Next.ok) return;
    expect(isUnitFrozen(p2Next.state.units.p2_sol)).toBe(false);
    expect(
      applyAction(p2Next.state, { type: 'MOVE', unitId: 'p2_sol', toX: 7, toY: 6 }, data).ok
    ).toBe(true);
    expect(
      applyAction(p2Next.state, { type: 'ATTACK', attackerId: 'p2_sol', targetId: 'p1_adj' }, data).ok
    ).toBe(true);
  });

  it('prevents TacticalAI from casting Doomscroll on cooldown or into VIP-only flanks', () => {
    const s = makeSandbox({ p1Faction: 'Metty', p2Faction: 'Appla', p1Hype: 6 });
    // Center flank contains only VIP / immune units
    addUnit(s, 'p2', 'APP-EXC-1', 'p2_exec', 7, 5);
    addUnit(s, 'p2', 'APP-SIG-1', 'p2_sig', 9, 5);
    addUnit(s, 'p2', 'APP-SPC-3', 'p2_lock', 6, 6);

    const vipAction = chooseTacticalAction(s, 'p1', data, 'quant_pro');
    expect(
      vipAction.type === 'USE_SKILL' && vipAction.skillId === SKILL_IDS.DOOMSCROLL
    ).toBe(false);

    // Add 2 standard squads, put Doomscroll on cooldown -> AI must NOT pick Doomscroll
    addUnit(s, 'p2', 'APP-SOL-1', 'p2_sol1', 6, 7);
    addUnit(s, 'p2', 'APP-SOL-1', 'p2_sol2', 7, 7);
    s.players.p1.skillCooldowns = { [SKILL_IDS.DOOMSCROLL]: 1 };
    s.players.p1.skillLastCastTurn = { [SKILL_IDS.DOOMSCROLL]: 1 };

    const cdAction = chooseTacticalAction(s, 'p1', data, 'quant_pro');
    expect(
      cdAction.type === 'USE_SKILL' && cdAction.skillId === SKILL_IDS.DOOMSCROLL
    ).toBe(false);
  });
});
