import { beforeAll, describe, expect, it } from 'vitest';
import {
  SKILL_IDS,
  applyAction,
  buildNeutralMarketState,
  computeEffectiveStats,
  computeStateHash,
  createGoddessInstance,
  createHighGroundStructureState,
  createInitialState,
  forecastCombat,
  getEffectiveMov,
  getVisibleState,
  highGroundKey,
  instantiateDraftedUnit,
  isUnitVisibleToPlayer,
  loadCanonicalData,
  loadMap,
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
  p1Faction?: Faction;
  p2Faction?: Faction;
  p1Hype?: number;
  p2Hype?: number;
  round?: number;
  turnNumber?: number;
  fogOfWarActive?: boolean;
  closingBellActive?: boolean;
  monetizedFlank?: 0 | 1 | 2;
  extraUnits?: UnitInstance[];
  tileOverrides?: Array<{ x: number; y: number; type: TileType }>;
}): GameState {
  const fow = options?.fogOfWarActive ?? false;
  const market = buildNeutralMarketState(new Date('2026-12-23T16:00:00Z'), {
    fogOfWarActive: fow,
    marketSession: 'open',
  });
  const base = createInitialState({
    data,
    mapDef: mediumMap,
    matchSeed: 11614,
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
    closingBellActive: options?.closingBellActive ?? false,
    monetizedFlank: options?.monetizedFlank ?? 1,
    tiles,
    highGroundStructures: {},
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
    exchangePoints: base.exchangePoints.map((ep) => ({
      ...ep,
      owner: null,
      capturedAtTurn: null,
      lastHypeRoundByPlayer: { p1: null, p2: null },
    })),
  };
}

function mustUnit(
  owner: 'p1' | 'p2',
  defId: string,
  instanceId: string,
  x: number,
  y: number,
  overrides?: Partial<UnitInstance>
): UnitInstance {
  const u = instantiateDraftedUnit(data, owner, defId, instanceId, x, y);
  if (!u) throw new Error(`Unknown defId: ${defId}`);
  return overrides ? { ...u, ...overrides } : u;
}

describe('v1.16.14 Gameplay Audit & Asha Savior Fix', () => {
  it('caps Asha Savior to once per unit per match and tracks saviorTriggered in stateHash', () => {
    const asha = mustUnit('p2', 'MIC-EXC-2', 'p2_asha', 2, 5);
    const defender = mustUnit('p2', 'MIC-TNK-1', 'p2_def', 2, 6, {
      hp: 18,
      maxHp: 100,
      def: 0,
    });
    const otherAlly = mustUnit('p2', 'MIC-TNK-1', 'p2_def2', 3, 6, {
      hp: 18,
      maxHp: 100,
      def: 0,
    });
    const attacker = mustUnit('p1', 'APP-SOL-1', 'p1_atk', 2, 7, {
      atk: 8,
      hitBonusPct: 40,
    });
    const attacker2 = mustUnit('p1', 'APP-SOL-1', 'p1_atk2', 3, 7, {
      atk: 8,
      hitBonusPct: 40,
    });

    const s = makeSandbox({
      p1Faction: 'Appla',
      p2Faction: 'Micro',
      extraUnits: [asha, defender, otherAlly, attacker, attacker2],
    });

    const hashBeforeFlag = computeStateHash(s);
    const flipped = {
      ...s,
      units: { ...s.units, p2_def: { ...s.units.p2_def, saviorTriggered: true } },
    };
    expect(computeStateHash(flipped)).not.toBe(hashBeforeFlag);

    // Hit 1: triggers Savior once (+50% Max HP = +50) whether normal (9 dmg -> 9 left) or crit (14 dmg -> 4 left)
    const fc1 = forecastCombat(s, attacker.instanceId, defender.instanceId);
    expect(fc1.baseDamage).toBe(9);
    const hit1 = applyAction(
      s,
      { type: 'ATTACK', attackerId: attacker.instanceId, targetId: defender.instanceId },
      data
    );
    expect(hit1.ok).toBe(true);
    if (!hit1.ok) return;
    expect(hit1.state.units.p2_def.saviorTriggered).toBe(true);
    expect(hit1.state.units.p2_def.hp).toBeGreaterThanOrEqual(54);
    expect(hit1.state.units.p2_def.hp).toBeLessThanOrEqual(59);
    expect(hit1.events.some((e) => e.type === 'PASSIVE_TRIGGER' && e.skillId === 'MIC-PASSIVE-SAVIOR')).toBe(true);

    // Hit 2 on SAME unit dropped back into 1..10% HP: Savior MUST NOT trigger again
    const prepSecond: GameState = {
      ...hit1.state,
      units: {
        ...hit1.state.units,
        p2_def: { ...hit1.state.units.p2_def, hp: 18 },
        p1_atk: { ...hit1.state.units.p1_atk, hasAttackedThisTurn: false, hasActivatedThisTurn: false },
      },
    };
    const hit2 = applyAction(
      prepSecond,
      { type: 'ATTACK', attackerId: attacker.instanceId, targetId: defender.instanceId },
      data
    );
    expect(hit2.ok).toBe(true);
    if (!hit2.ok) return;
    expect(hit2.state.units.p2_def.hp).toBeGreaterThanOrEqual(4);
    expect(hit2.state.units.p2_def.hp).toBeLessThanOrEqual(9);
    expect(hit2.events.some((e) => e.type === 'PASSIVE_TRIGGER' && e.skillId === 'MIC-PASSIVE-SAVIOR')).toBe(false);

    // Hit 3 kills it cleanly
    const prepKill: GameState = {
      ...hit2.state,
      units: {
        ...hit2.state.units,
        p2_def: { ...hit2.state.units.p2_def, hp: 5 },
        p1_atk: { ...hit2.state.units.p1_atk, hasAttackedThisTurn: false, hasActivatedThisTurn: false },
      },
    };
    const kill = applyAction(
      prepKill,
      { type: 'ATTACK', attackerId: attacker.instanceId, targetId: defender.instanceId },
      data
    );
    expect(kill.ok).toBe(true);
    if (!kill.ok) return;
    expect(kill.state.units.p2_def.alive).toBe(false);

    // Distinct ally in Asha's flank still gets its own one-time Savior
    const hitOther = applyAction(
      kill.state,
      { type: 'ATTACK', attackerId: attacker2.instanceId, targetId: otherAlly.instanceId },
      data
    );
    expect(hitOther.ok).toBe(true);
    if (!hitOther.ok) return;
    expect(hitOther.state.units.p2_def2.saviorTriggered).toBe(true);
    expect(hitOther.state.units.p2_def2.hp).toBeGreaterThanOrEqual(54);
    expect(hitOther.state.units.p2_def2.hp).toBeLessThanOrEqual(59);

    // Closing Bell still disables Savior and does not consume saviorTriggered
    const cbState = makeSandbox({
      p1Faction: 'Appla',
      p2Faction: 'Micro',
      closingBellActive: true,
      extraUnits: [asha, defender, attacker],
    });
    const cbHit = applyAction(
      cbState,
      { type: 'ATTACK', attackerId: attacker.instanceId, targetId: defender.instanceId },
      data
    );
    expect(cbHit.ok).toBe(true);
    if (!cbHit.ok) return;
    expect(cbHit.state.units.p2_def.saviorTriggered).toBe(false);
    expect(cbHit.state.units.p2_def.hp).toBeLessThanOrEqual(10);
  });

  it('keeps hasActedThisTurn false after RESOLVE_PROPILOT so start-of-turn skills can cast', () => {
    const sundy = mustUnit('p1', 'ALP-EXC-1', 'p1_sundy', 2, 10);
    const s = makeSandbox({
      p1Faction: 'Alpha',
      p2Faction: 'Micro',
      p1Hype: 6,
      extraUnits: [sundy],
    });
    s.players.p1.proPilotPromptPending = {
      unitInstanceIds: ['p1_sundy'],
      sourceSkillId: 'MIC-PASSIVE-PROPILOT',
      perUnitCost: 1,
      bulkBuyoutCost: null,
      siphonToOpponent: true,
    };

    const resolved = applyAction(
      s,
      { type: 'RESOLVE_PROPILOT', player: 'p1', payUnitIds: ['p1_sundy'] },
      data
    );
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.state.players.p1.hasActedThisTurn).toBe(false);

    const dbe = applyAction(
      resolved.state,
      { type: 'USE_SKILL', actorId: 'p1_sundy', skillId: SKILL_IDS.DONT_BE_EVIL },
      data
    );
    expect(dbe.ok).toBe(true);
  });

  it('fixes Hostile Takeover hijacked skills, Charge distance reset, TwoDrive masking, and hazard return order', () => {
    const satya = mustUnit('p1', 'MIC-EXC-1', 'p1_satya', 2, 10);
    const enemyExec = mustUnit('p2', 'ALP-EXC-1', 'p2_sundy', 10, 10, {
      tilesMovedThisTurn: 3,
      hiddenByTwoDrive: true,
    });
    const enemySol = mustUnit('p2', 'ALP-SOL-1', 'p2_sol', 9, 10, {
      hp: 20,
      maxHp: 20,
      tilesMovedThisTurn: 2,
    });

    const s = makeSandbox({
      p1Faction: 'Micro',
      p2Faction: 'Alpha',
      p1Hype: 12,
      extraUnits: [satya, enemyExec, enemySol],
      tileOverrides: [{ x: 9, y: 10, type: 'hazard_volatility_rift' }],
    });
    // Simulate originalOwner (p2) having an active TwoDrive hide effect
    s.globalEffects.push({
      id: 'td_p2_active',
      kind: 'TWODRIVE_HIDE',
      sourcePlayer: 'p2',
      targetScope: 'player',
      targetPlayer: 'p2',
      remainingTurns: 2,
      expiresAt: 'end_of_enemy_turn',
    });

    const ht = applyAction(
      s,
      {
        type: 'USE_SKILL',
        actorId: 'p1_goddess',
        skillId: SKILL_IDS.HOSTILE_TAKEOVER,
        targetFlank: 1,
      },
      data
    );
    expect(ht.ok).toBe(true);
    if (!ht.ok) return;
    expect(ht.state.units.p2_sundy.hijackedBy).toBe('p1');
    expect(ht.state.units.p2_sundy.tilesMovedThisTurn).toBe(0);
    expect(ht.state.units.p2_sundy.hiddenByTwoDrive).toBe(false);
    expect(ht.state.units.p2_sol.tilesMovedThisTurn).toBe(0);

    // Hijacked unit cannot cast active skills
    const withHype: GameState = {
      ...ht.state,
      players: {
        ...ht.state.players,
        p1: { ...ht.state.players.p1, hype: 10, hasActedThisTurn: false },
      },
    };
    const badCast = applyAction(
      withHype,
      { type: 'USE_SKILL', actorId: 'p2_sundy', skillId: SKILL_IDS.DONT_BE_EVIL },
      data
    );
    expect(badCast.ok).toBe(false);
    if (!badCast.ok) expect(badCast.error).toBe('INVALID_ACTION');

    // Preview also reports hijacked disabledReason
    const preview = buildSkillPreview(
      withHype,
      data,
      withHype.units.p2_sundy,
      SKILL_IDS.DONT_BE_EVIL,
      true,
      'p1'
    );
    expect(preview.canCast).toBe(false);
    expect(preview.disabledReason).toMatch(/Hijacked/i);

    // Micro casting TwoDrive does NOT mask hijacked enemy units
    const td = applyAction(
      withHype,
      { type: 'USE_SKILL', actorId: 'p1_satya', skillId: SKILL_IDS.TWODRIVE },
      data
    );
    expect(td.ok).toBe(true);
    if (!td.ok) return;
    expect(td.state.units.p2_sundy.hiddenByTwoDrive).toBe(false);
    expect(td.state.units.p2_sol.hiddenByTwoDrive).toBe(false);
    expect(td.state.units.p1_satya.hiddenByTwoDrive).toBe(true);

    // END_TURN returns hijacked units BEFORE end-of-turn hazards (no Rift Hype for p1, no Rift dmg on p1 turn)
    const hypeBeforeEnd = td.state.players.p1.hype;
    const ended = applyAction(td.state, { type: 'END_TURN' }, data);
    expect(ended.ok).toBe(true);
    if (!ended.ok) return;
    expect(ended.state.units.p2_sol.owner).toBe('p2');
    expect(ended.state.units.p2_sol.hp).toBe(20);
    expect(ended.state.units.p2_sol.tilesMovedThisTurn).toBe(0);
    expect(ended.state.players.p1.hype).toBe(hypeBeforeEnd);
    expect(ended.events.some((e) => e.type === 'HAZARD_TRIGGER' && e.targetId === 'p2_sol')).toBe(false);
    // Original owner TwoDrive hide is restored since td_p2_active is still active
    expect(ended.state.units.p2_sundy.hiddenByTwoDrive).toBe(true);
  });

  it('resets action flags, tilesMovedThisTurn, and TwoDrive flags on Acquisition Binge', () => {
    const enemySol = mustUnit('p2', 'APP-SOL-1', 'p2_sol', 3, 10, {
      hp: 10,
      maxHp: 30,
      hasActivatedThisTurn: true,
      hasMovedThisTurn: true,
      hasAttackedThisTurn: true,
      tilesMovedThisTurn: 3,
      hiddenByTwoDrive: true,
      revealedByPaidHype: true,
    });
    const s = makeSandbox({
      p1Faction: 'Micro',
      p2Faction: 'Appla',
      p1Hype: 10,
      extraUnits: [enemySol],
    });
    const res = applyAction(
      s,
      {
        type: 'USE_SKILL',
        actorId: 'p1_goddess',
        skillId: SKILL_IDS.ACQUISITION_BINGE,
        targetUnitId: 'p2_sol',
      },
      data
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const stolen = res.state.units.p2_sol;
    expect(stolen.owner).toBe('p1');
    expect(stolen.hasActivatedThisTurn).toBe(false);
    expect(stolen.hasMovedThisTurn).toBe(false);
    expect(stolen.hasAttackedThisTurn).toBe(false);
    expect(stolen.tilesMovedThisTurn).toBe(0);
    expect(stolen.hiddenByTwoDrive).toBe(false);
    expect(stolen.revealedByPaidHype).toBe(false);
  });

  it('rejects Product Launch on full-HP targets', () => {
    const fullAlly = mustUnit('p1', 'APP-SOL-1', 'p1_full', 2, 12);
    const s = makeSandbox({
      p1Faction: 'Appla',
      p2Faction: 'Micro',
      p1Hype: 10,
      extraUnits: [fullAlly],
    });
    const res = applyAction(
      s,
      {
        type: 'USE_SKILL',
        actorId: 'p1_goddess',
        skillId: SKILL_IDS.PRODUCT_LAUNCH,
        targetUnitId: 'p1_full',
      },
      data
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toBe('INVALID_TARGET');
  });

  it('enforces FoW visibility on One More Thing flank-only targeting', () => {
    const hid1 = mustUnit('p2', 'MIC-SOL-1', 'p2_hid1', 15, 2);
    const hid2 = mustUnit('p2', 'MIC-SOL-1', 'p2_hid2', 15, 3);
    const sAllHidden = makeSandbox({
      p1Faction: 'Appla',
      p2Faction: 'Micro',
      p1Hype: 12,
      fogOfWarActive: true,
      extraUnits: [hid1, hid2],
      tileOverrides: [
        { x: 15, y: 2, type: 'grove' },
        { x: 15, y: 3, type: 'grove' },
        { x: 16, y: 0, type: 'grove' },
      ],
    });
    // Put p2 goddess far/concealed in flank 2 too
    sAllHidden.units.p2_goddess.x = 16;
    sAllHidden.units.p2_goddess.y = 0;

    const failRes = applyAction(
      sAllHidden,
      {
        type: 'USE_SKILL',
        actorId: 'p1_goddess',
        skillId: SKILL_IDS.ONE_MORE_THING,
        targetFlank: 2,
      },
      data
    );
    expect(failRes.ok).toBe(false);
    if (!failRes.ok) expect(failRes.error).toBe('TARGET_CONCEALED');

    // Add one visible scout next to a visible enemy in flank 2; only visible enemy gets hit
    const visEnemy = mustUnit('p2', 'MIC-SOL-1', 'p2_vis', 15, 10);
    const p1Spotter = mustUnit('p1', 'APP-SOL-1', 'p1_spot', 14, 10);
    const sMixed: GameState = {
      ...sAllHidden,
      units: {
        ...sAllHidden.units,
        p2_vis: visEnemy,
        p1_spot: p1Spotter,
      },
    };
    const okRes = applyAction(
      sMixed,
      {
        type: 'USE_SKILL',
        actorId: 'p1_goddess',
        skillId: SKILL_IDS.ONE_MORE_THING,
        targetFlank: 2,
      },
      data
    );
    expect(okRes.ok).toBe(true);
    if (!okRes.ok) return;
    expect(okRes.state.units.p2_vis.hp).toBe(Math.max(0, visEnemy.hp - 20));
    expect(okRes.state.units.p2_vis.alive).toBe(false);
    expect(okRes.state.units.p2_hid1.hp).toBe(hid1.hp);
    expect(okRes.state.units.p2_hid2.hp).toBe(hid2.hp);
  });

  it('persists Earnings Call Ping through the opponent turn in FoW and expires after opponent ends turn', () => {
    const s = makeSandbox({
      p1Faction: 'Appla',
      p2Faction: 'Micro',
      p1Hype: 10,
      fogOfWarActive: true,
      tileOverrides: [{ x: 1, y: 15, type: 'grove' }],
    });
    const cast = applyAction(
      s,
      { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.WALLED_GARDEN },
      data
    );
    expect(cast.ok).toBe(true);
    if (!cast.ok) return;
    const ping = cast.state.globalEffects.find((e) => e.metadata?.earningsCallPingUnitId === 'p1_goddess');
    expect(ping?.expiresAt).toBe('end_of_enemy_turn');

    // P1 ends turn -> now P2's turn: P1 goddess MUST still be revealed
    const p2Turn = applyAction(cast.state, { type: 'END_TURN' }, data);
    expect(p2Turn.ok).toBe(true);
    if (!p2Turn.ok) return;
    expect(isUnitVisibleToPlayer(p2Turn.state, 'p2', p2Turn.state.units.p1_goddess)).toBe(true);

    // P2 ends turn -> back to P1's turn: ping expired, P1 goddess concealed in grove again
    const p1Turn2 = applyAction(p2Turn.state, { type: 'END_TURN' }, data);
    expect(p1Turn2.ok).toBe(true);
    if (!p1Turn2.ok) return;
    expect(
      p1Turn2.state.globalEffects.some((e) => e.metadata?.earningsCallPingUnitId === 'p1_goddess')
    ).toBe(false);
    expect(isUnitVisibleToPlayer(p1Turn2.state, 'p2', p1Turn2.state.units.p1_goddess)).toBe(false);
  });

  it('blocks frozen actors from USE_SKILL and stunned/frozen Goddesses from ACTIVATE_HYPERSCALE', () => {
    const s = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Micro', p1Hype: 12 });
    const frozenState: GameState = {
      ...s,
      units: {
        ...s.units,
        p1_goddess: {
          ...s.units.p1_goddess,
          effects: [
            {
              id: 'eff_frz',
              kind: 'FROZEN',
              sourcePlayer: 'p2',
              targetScope: 'unit',
              targetUnitId: 'p1_goddess',
              remainingTurns: 1,
              expiresAt: 'end_of_enemy_turn',
            },
          ],
        },
      },
    };

    const frozenSkill = applyAction(
      frozenState,
      { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.WALLED_GARDEN },
      data
    );
    expect(frozenSkill.ok).toBe(false);
    if (!frozenSkill.ok) expect(frozenSkill.error).toBe('FROZEN');

    const frozenHyper = applyAction(frozenState, { type: 'ACTIVATE_HYPERSCALE' }, data);
    expect(frozenHyper.ok).toBe(false);
    if (!frozenHyper.ok) expect(frozenHyper.error).toBe('FROZEN');

    const frozenPreview = buildSkillPreview(
      frozenState,
      data,
      frozenState.units.p1_goddess,
      SKILL_IDS.WALLED_GARDEN,
      true,
      'p1'
    );
    expect(frozenPreview.canCast).toBe(false);
    expect(frozenPreview.disabledReason).toMatch(/frozen/i);

    const stunnedState: GameState = {
      ...s,
      units: {
        ...s.units,
        p1_goddess: {
          ...s.units.p1_goddess,
          effects: [
            {
              id: 'eff_stn',
              kind: 'STUNNED',
              sourcePlayer: 'p2',
              targetScope: 'unit',
              targetUnitId: 'p1_goddess',
              remainingTurns: 1,
              expiresAt: 'end_of_enemy_turn',
            },
          ],
        },
      },
    };
    const stunnedHyper = applyAction(stunnedState, { type: 'ACTIVATE_HYPERSCALE' }, data);
    expect(stunnedHyper.ok).toBe(false);
    if (!stunnedHyper.ok) expect(stunnedHyper.error).toBe('STUNNED');
  });

  it('protects Lockdown Mode (APP-SPC-3) from Mossi Rage Bait and Fairwater Behemoth Bloatware+', () => {
    const ld = mustUnit('p1', 'APP-SPC-3', 'p1_ld', 2, 10);
    const mossi = mustUnit('p2', 'MET-EXC-2', 'p2_mossi', 2, 4);
    const behemoth = mustUnit('p2', 'MIC-SIG-1', 'p2_beh', 3, 2);
    const s = makeSandbox({
      p1Faction: 'Appla',
      p2Faction: 'Metty',
      extraUnits: [ld, mossi, behemoth],
    });
    const eff = computeEffectiveStats(s, ld);
    expect(eff.rageBaited).toBe(false);
    expect(eff.def).toBeGreaterThan(0);
    expect(getEffectiveMov(s, ld)).toBe(ld.mov);
  });

  it('prevents Alpha Bot from self-triggering Web Crawling Hype on its own Monetized Flank entry', () => {
    const sBase = makeSandbox({
      p1Faction: 'Alpha',
      p2Faction: 'Appla',
      p1Hype: 4,
      monetizedFlank: 1,
    });
    const borderX = sBase.flankColumns[0][1];
    // Place 2x2 Alpha Bot flush at the left edge of West flank (occupying borderX-1, borderX)
    const alphaBot = mustUnit('p1', 'ALP-SIG-1', 'p1_bot', borderX - 1, 10, { mov: 6 });
    const s: GameState = {
      ...sBase,
      units: { ...sBase.units, [alphaBot.instanceId]: alphaBot },
    };
    // Full-commit crossing right by +2 puts anchor flush in Center flank (borderX+1)
    const mv = applyAction(
      s,
      { type: 'MOVE', unitId: 'p1_bot', toX: borderX + 1, toY: 10 },
      data
    );
    expect(mv.ok).toBe(true);
    if (!mv.ok) return;
    expect(mv.state.players.p1.hype).toBe(4);
    expect(mv.state.players.p1.webCrawlingHypeGainedThisTurn).toBe(0);
  });

  it('does not credit kills, Supply Chain, or Shadow Profile Op for friendly-fire high-ground demolition', () => {
    const timmy = mustUnit('p1', 'APP-EXC-1', 'p1_timmy', 2, 11);
    const eliteAtk = mustUnit('p1', 'APP-TNK-3', 'p1_elite', 2, 9);
    const friendlyVictim = mustUnit('p1', 'APP-SOL-1', 'p1_vic', 2, 8, { hp: 1, maxHp: 20 });
    const s = makeSandbox({
      p1Faction: 'Appla',
      p2Faction: 'Micro',
      p1Hype: 4,
      extraUnits: [timmy, eliteAtk, friendlyVictim],
      tileOverrides: [{ x: 2, y: 8, type: 'high_ground' }],
    });
    s.highGroundStructures![highGroundKey(2, 8)] = createHighGroundStructureState(
      2,
      8,
      'hg_office',
      1
    );

    const demo = applyAction(
      s,
      { type: 'DEMOLISH_HIGH_GROUND', attackerId: 'p1_elite', targetX: 2, targetY: 8 },
      data
    );
    expect(demo.ok).toBe(true);
    if (!demo.ok) return;
    expect(demo.state.units.p1_vic.alive).toBe(false);
    expect(demo.state.players.p1.kills).toBe(0);
    expect(demo.state.players.p1.hype).toBe(4);

    // Same check for Metty Shadow Profile Op (MET-SPC-3)
    const spo = mustUnit('p1', 'MET-SPC-3', 'p1_spo', 4, 9);
    const fVic2 = mustUnit('p1', 'MET-SOL-1', 'p1_vic2', 4, 8, { hp: 1, maxHp: 20 });
    const s2 = makeSandbox({
      p1Faction: 'Metty',
      p2Faction: 'Appla',
      p1Hype: 4,
      extraUnits: [spo, fVic2],
      tileOverrides: [{ x: 4, y: 8, type: 'high_ground' }],
    });
    s2.highGroundStructures![highGroundKey(4, 8)] = createHighGroundStructureState(
      4,
      8,
      'hg_office',
      1
    );
    const demo2 = applyAction(
      s2,
      { type: 'DEMOLISH_HIGH_GROUND', attackerId: 'p1_spo', targetX: 4, targetY: 8 },
      data
    );
    expect(demo2.ok).toBe(true);
    if (!demo2.ok) return;
    expect(demo2.state.units.p1_vic2.alive).toBe(false);
    expect(demo2.state.players.p1.kills).toBe(0);
    // Metty still gets +1 from The Algorithm (fires on ANY death), NOT +2 (no Shadow Profile Op bonus)
    expect(demo2.state.players.p1.hype).toBe(5);
  });

  it('rejects explicit movement paths that revisit tiles', () => {
    const unit = mustUnit('p1', 'APP-SOL-1', 'p1_u', 5, 5, { mov: 6 });
    const s = makeSandbox({ p1Faction: 'Appla', p2Faction: 'Micro', extraUnits: [unit] });
    const res = validateMoveAction(s, unit, 6, 5, [
      { x: 5, y: 5 },
      { x: 6, y: 5 },
      { x: 5, y: 5 },
      { x: 6, y: 5 },
    ]);
    expect(res.ok).toBe(false);
    expect(res.error).toBe('INVALID_ACTION');
  });

  it('preserves pendingUndo EP hype metadata and highGroundStructures in getVisibleState', () => {
    const [epX, epY] = mediumMap.exchange_points[0].tiles[0];
    const unit = mustUnit('p1', 'APP-SOL-1', 'p1_u', epX, epY + 1, { mov: 4 });
    const s = makeSandbox({
      p1Faction: 'Appla',
      p2Faction: 'Micro',
      p1Hype: 4,
      fogOfWarActive: false,
      extraUnits: [unit],
      tileOverrides: [
        { x: epX, y: epY, type: 'exchange_point' },
        { x: 2, y: 8, type: 'high_ground' },
      ],
    });
    s.highGroundStructures![highGroundKey(2, 8)] = createHighGroundStructureState(
      2,
      8,
      'hg_office',
      2
    );

    const moved = applyAction(s, { type: 'MOVE', unitId: 'p1_u', toX: epX, toY: epY }, data);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.state.pendingUndo?.exchangeCaptureHypeGranted).toBe(1);

    const vis = getVisibleState(moved.state, 'p1');
    expect(vis.pendingUndo?.exchangeCaptureHypeGranted).toBe(1);
    expect(vis.pendingUndo?.prevExchangePointLastHypeRoundByPlayer).toEqual(
      moved.state.pendingUndo?.prevExchangePointLastHypeRoundByPlayer
    );
    expect(vis.highGroundStructures?.[highGroundKey(2, 8)]?.structureHp).toBe(2);
  });
});
