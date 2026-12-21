import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  SKILL_IDS,
  applyAction,
  buildNeutralMarketState,
  createGoddessInstance,
  createInitialState,
  forecastCombat,
  instantiateDraftedUnit,
  loadCanonicalData,
  loadMap,
  rollD100,
} from '../../src/core';
import type {
  Action,
  CanonicalGameData,
  Faction,
  GameState,
  MapDef,
  SpriteIndex,
  TileType,
  UnitInstance,
} from '../../src/core';
import { rawSpritePath } from '../../src/state/gameStore';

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
  p1Faction?: Faction;
  p2Faction?: Faction;
  p1Hype?: number;
  p2Hype?: number;
  round?: number;
  turnNumber?: number;
  closingBellStartRound?: number;
  enableV11Terrain?: boolean;
  extraUnits?: UnitInstance[];
  tileOverrides?: Array<{ x: number; y: number; type: TileType }>;
}): GameState {
  const market = buildNeutralMarketState(new Date('2026-12-18T16:00:00Z'), {
    fogOfWarActive: false,
    marketSession: 'open',
  });
  const base = createInitialState({
    data,
    mapDef: mediumMap,
    matchSeed: 4242,
    marketState: market,
    rules: {
      tier: mediumMap.tier,
      mapId: mediumMap.map_id,
      fogOfWarActive: false,
      neutralMarketMode: true,
      enableV11Terrain: options?.enableV11Terrain ?? true,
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
    round: options?.round ?? 1,
    turnNumber: options?.turnNumber ?? 1,
    closingBellStartRound: options?.closingBellStartRound ?? 10,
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

function findRngState(
  hitPct: number,
  critPct: number,
  predicate: (hitRoll: number, critRoll: number | null) => boolean
): number {
  for (let seed = 1; seed < 50000; seed++) {
    const c0 = { state: seed, seq: 0 };
    const hitStep = rollD100(c0);
    if (hitStep.value > hitPct) {
      if (predicate(hitStep.value, null)) return seed;
      continue;
    }
    const critStep = rollD100(hitStep.cursor);
    if (predicate(hitStep.value, critStep.value)) return seed;
  }
  throw new Error(`Could not find rngState for hitPct=${hitPct}, critPct=${critPct}`);
}

function mustApply(state: GameState, action: Action) {
  const res = applyAction(state, action, data);
  if (!res.ok) {
    throw new Error(`Expected action ${action.type} to succeed, got ${res.error}: ${res.message}`);
  }
  return res;
}

describe('BattleEvent contract for Battle Theater & animations', () => {
  it('normal attack HIT emits type ATTACK with damage & roll payload (not DAMAGE / ATTACK_MISS)', () => {
    const atk = mustUnit('p1', 'APP-SOL-2', 'p1_sol', 5, 5);
    const def = mustUnit('p2', 'MIC-SOL-2', 'p2_sol', 5, 4);
    let state = makeSandboxState({ extraUnits: [atk, def] });

    const fc = forecastCombat(state, atk.instanceId, def.instanceId);
    expect(fc.canAttack).toBe(true);
    expect(fc.baseDamage).toBeGreaterThan(0);

    const rngState = findRngState(
      fc.hitPct,
      fc.critPct,
      (hitRoll, critRoll) => hitRoll <= fc.hitPct && critRoll !== null && critRoll > fc.critPct
    );
    state = { ...state, rngState, rngSeq: 0 };

    const res = mustApply(state, {
      type: 'ATTACK',
      player: 'p1',
      attackerId: atk.instanceId,
      targetId: def.instanceId,
    });

    const attackEvents = res.events.filter((e) => e.type === 'ATTACK');
    expect(attackEvents).toHaveLength(1);
    expect(res.events.some((e) => e.type === 'ATTACK_MISS')).toBe(false);
    expect(res.events.some((e) => e.type === 'DAMAGE')).toBe(false);

    const ev = attackEvents[0];
    expect(ev.actorId).toBe(atk.instanceId);
    expect(ev.targetId).toBe(def.instanceId);
    expect(ev.value).toBe(fc.baseDamage);
    expect(ev.value).toBeGreaterThan(0);
    expect(ev.isCrit).toBe(false);
    expect(ev.payload).toBeDefined();
    expect(typeof ev.payload?.hitRoll).toBe('number');
    expect(ev.payload?.hitRoll).toBeLessThanOrEqual(fc.hitPct);
    expect(ev.payload?.hitPct).toBe(fc.hitPct);
    expect(typeof ev.payload?.critRoll).toBe('number');
    expect(ev.payload?.critRoll).toBeGreaterThan(fc.critPct);
    expect(ev.payload?.critPct).toBe(fc.critPct);
    expect(res.state.units[def.instanceId].hp).toBe(def.hp - fc.baseDamage);
  });

  it('attack CRIT emits type ATTACK with isCrit: true and 1.5x rounded damage', () => {
    const atk = mustUnit('p1', 'APP-SOL-2', 'p1_sol', 5, 5);
    const def = mustUnit('p2', 'MIC-SOL-2', 'p2_sol', 5, 4);
    let state = makeSandboxState({ extraUnits: [atk, def] });

    const fc = forecastCombat(state, atk.instanceId, def.instanceId);
    expect(fc.critPct).toBeGreaterThan(0);
    const expectedCritDmg = Math.max(1, Math.round(fc.baseDamage * 1.5));
    expect(fc.critDamage).toBe(expectedCritDmg);

    const rngState = findRngState(
      fc.hitPct,
      fc.critPct,
      (hitRoll, critRoll) => hitRoll <= fc.hitPct && critRoll !== null && critRoll <= fc.critPct
    );
    state = { ...state, rngState, rngSeq: 0 };

    const res = mustApply(state, {
      type: 'ATTACK',
      player: 'p1',
      attackerId: atk.instanceId,
      targetId: def.instanceId,
    });

    const attackEvents = res.events.filter((e) => e.type === 'ATTACK');
    expect(attackEvents).toHaveLength(1);
    const ev = attackEvents[0];
    expect(ev.isCrit).toBe(true);
    expect(ev.value).toBe(expectedCritDmg);
    expect(ev.payload?.critRoll).toBeLessThanOrEqual(fc.critPct);
    expect(ev.payload?.hitRoll).toBeLessThanOrEqual(fc.hitPct);
    expect(res.events.some((e) => e.type === 'ATTACK_MISS')).toBe(false);
    expect(res.events.some((e) => e.type === 'DAMAGE')).toBe(false);
  });

  it('attack MISS emits type ATTACK_MISS with value (hitRoll) > secondaryValue (hitPct)', () => {
    const atk = mustUnit('p1', 'APP-SOL-2', 'p1_sol', 5, 5);
    const def = mustUnit('p2', 'MIC-SOL-2', 'p2_sol', 5, 4);
    let state = makeSandboxState({ extraUnits: [atk, def] });

    const fc = forecastCombat(state, atk.instanceId, def.instanceId);
    expect(fc.hitPct).toBeLessThan(100);

    const rngState = findRngState(fc.hitPct, fc.critPct, (hitRoll) => hitRoll > fc.hitPct);
    state = { ...state, rngState, rngSeq: 0 };

    const res = mustApply(state, {
      type: 'ATTACK',
      player: 'p1',
      attackerId: atk.instanceId,
      targetId: def.instanceId,
    });

    const missEvents = res.events.filter((e) => e.type === 'ATTACK_MISS');
    expect(missEvents).toHaveLength(1);
    expect(res.events.some((e) => e.type === 'ATTACK')).toBe(false);
    expect(res.events.some((e) => e.type === 'DAMAGE')).toBe(false);

    const ev = missEvents[0];
    expect(ev.actorId).toBe(atk.instanceId);
    expect(ev.targetId).toBe(def.instanceId);
    expect(typeof ev.value).toBe('number');
    expect(typeof ev.secondaryValue).toBe('number');
    expect(ev.value!).toBeGreaterThan(ev.secondaryValue!);
    expect(ev.secondaryValue).toBe(fc.hitPct);
    expect(res.state.units[def.instanceId].hp).toBe(def.hp);
  });

  it('true-damage skills (One More Thing & Metaverse Meltdown) emit SKILL_CAST + DAMAGE', () => {
    // Appla — One More Thing (APP-SKL-3)
    const p2Target = mustUnit('p2', 'MIC-SOL-3', 'p2_sol', 1, 5);
    const applaState = makeSandboxState({ p1Faction: 'Appla', p1Hype: 10, extraUnits: [p2Target] });
    const applaRes = mustApply(applaState, {
      type: 'USE_SKILL',
      player: 'p1',
      actorId: 'p1_goddess',
      skillId: SKILL_IDS.ONE_MORE_THING,
      targetFlank: 0,
    });
    expect(applaRes.events.some((e) => e.type === 'SKILL_CAST' && e.skillId === SKILL_IDS.ONE_MORE_THING)).toBe(true);
    const applaDmg = applaRes.events.find((e) => e.type === 'DAMAGE' && e.targetId === p2Target.instanceId);
    expect(applaDmg).toBeDefined();
    expect(applaDmg?.isTrueDamage).toBe(true);
    expect(applaDmg?.value).toBe(20);
    expect(applaDmg?.skillId).toBe(SKILL_IDS.ONE_MORE_THING);

    // Metty — Metaverse Meltdown (MET-SKL-3)
    const p2Target2 = mustUnit('p2', 'MIC-SOL-3', 'p2_sol_2', 1, 5);
    const mettyState = makeSandboxState({ p1Faction: 'Metty', p1Hype: 10, extraUnits: [p2Target2] });
    const mettyRes = mustApply(mettyState, {
      type: 'USE_SKILL',
      player: 'p1',
      actorId: 'p1_goddess',
      skillId: SKILL_IDS.METAVERSE_MELTDOWN,
      targetFlank: 0,
    });
    expect(mettyRes.events.some((e) => e.type === 'SKILL_CAST' && e.skillId === SKILL_IDS.METAVERSE_MELTDOWN)).toBe(true);
    const mettyDmg = mettyRes.events.find((e) => e.type === 'DAMAGE' && e.targetId === p2Target2.instanceId);
    expect(mettyDmg).toBeDefined();
    expect(mettyDmg?.isTrueDamage).toBe(true);
    expect(mettyDmg?.value).toBe(Math.max(1, Math.round(p2Target2.maxHp * 0.3)));
    expect(mettyDmg?.skillId).toBe(SKILL_IDS.METAVERSE_MELTDOWN);
  });

  it('healing skills (Product Launch & Patch Tuesday) emit SKILL_CAST + HEAL', () => {
    // Appla — Product Launch (APP-SKL-2)
    const woundedAlly = { ...mustUnit('p1', 'APP-SOL-3', 'p1_sol', 2, 7), hp: 10 };
    const applaState = makeSandboxState({ p1Faction: 'Appla', p1Hype: 10, extraUnits: [woundedAlly] });
    const applaRes = mustApply(applaState, {
      type: 'USE_SKILL',
      player: 'p1',
      actorId: 'p1_goddess',
      skillId: SKILL_IDS.PRODUCT_LAUNCH,
      targetUnitId: woundedAlly.instanceId,
    });
    expect(applaRes.events.some((e) => e.type === 'SKILL_CAST' && e.skillId === SKILL_IDS.PRODUCT_LAUNCH)).toBe(true);
    const heal1 = applaRes.events.find((e) => e.type === 'HEAL' && e.targetId === woundedAlly.instanceId);
    expect(heal1).toBeDefined();
    expect(heal1?.value).toBe(woundedAlly.maxHp - 10);

    // Micro — Patch Tuesday (MIC-SKL-1)
    const woundedMicro = { ...mustUnit('p1', 'MIC-SOL-3', 'p1_mic', 2, 7), hp: 10 };
    const microState = makeSandboxState({ p1Faction: 'Micro', p1Hype: 10, extraUnits: [woundedMicro] });
    const microRes = mustApply(microState, {
      type: 'USE_SKILL',
      player: 'p1',
      actorId: 'p1_goddess',
      skillId: SKILL_IDS.PATCH_TUESDAY,
    });
    expect(microRes.events.some((e) => e.type === 'SKILL_CAST' && e.skillId === SKILL_IDS.PATCH_TUESDAY)).toBe(true);
    const heal2 = microRes.events.find((e) => e.type === 'HEAL' && e.targetId === woundedMicro.instanceId);
    expect(heal2).toBeDefined();
    expect(heal2?.value).toBe(Math.round(woundedMicro.maxHp * 0.35));
  });

  it('emits EARNINGS_CALL (Round 4 Coletta/Nivi), HYPERSCALE_TRANSFORM, CLOSING_BELL_START, EXCHANGE_CAPTURE, MONOPOLY_TICK, HAZARD_TRIGGER, and MATCH_END', () => {
    // 1. HYPERSCALE_TRANSFORM at 10 Hype
    const hsState = makeSandboxState({ p1Faction: 'Nivi', p1Hype: 10 });
    const hsRes = mustApply(hsState, { type: 'ACTIVATE_HYPERSCALE', player: 'p1' });
    expect(hsRes.events.some((e) => e.type === 'HYPERSCALE_TRANSFORM' && e.actorId === 'p1_goddess')).toBe(true);

    // 2. EARNINGS_CALL on Round 4 start for Nivi with Coletta (NIV-EXC-1)
    const coletta = mustUnit('p1', 'NIV-EXC-1', 'p1_coletta', 2, 8);
    const ecState = {
      ...makeSandboxState({
        p1Faction: 'Nivi',
        p2Faction: 'Appla',
        round: 3,
        turnNumber: 6,
        closingBellStartRound: 10,
        extraUnits: [coletta],
      }),
      activePlayer: 'p2' as const,
    };
    const ecRes = mustApply(ecState, { type: 'END_TURN', player: 'p2' });
    expect(ecRes.state.round).toBe(4);
    expect(ecRes.state.activePlayer).toBe('p1');
    const ecEvt = ecRes.events.find((e) => e.type === 'EARNINGS_CALL' && e.player === 'p1');
    expect(ecEvt).toBeDefined();
    expect([1, -1]).toContain(ecEvt?.value);

    // 3. CLOSING_BELL_START on reaching closingBellStartRound
    const cbState = {
      ...makeSandboxState({
        round: 9,
        turnNumber: 18,
        closingBellStartRound: 10,
      }),
      activePlayer: 'p2' as const,
    };
    const cbRes = mustApply(cbState, { type: 'END_TURN', player: 'p2' });
    expect(cbRes.state.closingBellActive).toBe(true);
    expect(cbRes.events.some((e) => e.type === 'CLOSING_BELL_START')).toBe(true);

    // 4. EXCHANGE_CAPTURE when moving onto an unowned Exchange Point tile
    const ep = mediumMap.exchange_points[0];
    const [epX, epY] = ep.tiles[0];
    const mover = mustUnit('p1', 'APP-SOL-1', 'p1_capturer', epX, epY + 1);
    const capState = makeSandboxState({ extraUnits: [mover] });
    const capRes = mustApply(capState, {
      type: 'MOVE',
      player: 'p1',
      unitId: mover.instanceId,
      toX: epX,
      toY: epY,
    });
    expect(capRes.events.some((e) => e.type === 'EXCHANGE_CAPTURE' && e.player === 'p1')).toBe(true);

    // 5. MONOPOLY_TICK (and MATCH_END on 3/3) when owning all 5 Exchange Points
    const monoBase = makeSandboxState();
    const allOwnedEps = monoBase.exchangePoints.map((p) => ({ ...p, owner: 'p1' as const, capturedAtTurn: 1 }));
    expect(allOwnedEps).toHaveLength(5);
    const monoTickState: GameState = {
      ...monoBase,
      activePlayer: 'p2',
      round: 2,
      turnNumber: 4,
      exchangePoints: allOwnedEps,
      players: {
        ...monoBase.players,
        p1: { ...monoBase.players.p1, monopolyTurnsHeld: 0 },
      },
    };
    const tick1 = mustApply(monoTickState, { type: 'END_TURN', player: 'p2' });
    expect(tick1.events.some((e) => e.type === 'MONOPOLY_TICK' && e.player === 'p1' && e.value === 1)).toBe(true);

    const monoWinState: GameState = {
      ...monoTickState,
      players: {
        ...monoTickState.players,
        p1: { ...monoTickState.players.p1, monopolyTurnsHeld: 2 },
      },
    };
    const tick3 = mustApply(monoWinState, { type: 'END_TURN', player: 'p2' });
    expect(tick3.events.some((e) => e.type === 'MONOPOLY_TICK' && e.value === 3)).toBe(true);
    expect(tick3.events.some((e) => e.type === 'MATCH_END' && e.player === 'p1')).toBe(true);
    expect(tick3.state.winner?.reason).toBe('MARKET_MONOPOLY');

    // 6. HAZARD_TRIGGER on END_TURN when standing on hazard_server_vent / hazard_cable_pit
    const hazUnit = mustUnit('p1', 'APP-SOL-1', 'p1_haz', 4, 5);
    const hazState = makeSandboxState({
      enableV11Terrain: true,
      extraUnits: [hazUnit],
      tileOverrides: [{ x: 4, y: 5, type: 'hazard_server_vent' }],
    });
    const hazRes = mustApply(hazState, { type: 'END_TURN', player: 'p1' });
    const hazEvt = hazRes.events.find((e) => e.type === 'HAZARD_TRIGGER' && e.targetId === hazUnit.instanceId);
    expect(hazEvt).toBeDefined();
    expect(hazEvt?.value).toBe(2);
    expect(hazEvt?.isTrueDamage).toBe(true);

    // 7. MATCH_END on lethal combat attack against enemy Goddess
    const killer = mustUnit('p1', 'APP-SOL-3', 'p1_killer', mediumMap.cols - 2, 1);
    const lethalBase = makeSandboxState({ extraUnits: [killer] });
    const weakP2God = { ...lethalBase.units.p2_goddess, hp: 1 };
    const lethalFc = forecastCombat(
      { ...lethalBase, units: { ...lethalBase.units, p2_goddess: weakP2God } },
      killer.instanceId,
      'p2_goddess'
    );
    const hitSeed = findRngState(lethalFc.hitPct, lethalFc.critPct, (hitRoll) => hitRoll <= lethalFc.hitPct);
    const lethalRes = mustApply(
      { ...lethalBase, rngState: hitSeed, rngSeq: 0, units: { ...lethalBase.units, p2_goddess: weakP2God } },
      { type: 'ATTACK', player: 'p1', attackerId: killer.instanceId, targetId: 'p2_goddess' }
    );
    expect(lethalRes.events.some((e) => e.type === 'ATTACK' && e.targetId === 'p2_goddess')).toBe(true);
    expect(lethalRes.events.some((e) => e.type === 'UNIT_DEFEAT' && e.targetId === 'p2_goddess')).toBe(true);
    expect(lethalRes.events.some((e) => e.type === 'MATCH_END' && e.player === 'p1')).toBe(true);
    expect(lethalRes.state.phase).toBe('FINISHED');
  });

  it('gameStore.ts processEvents contract handles ATTACK, DAMAGE, and ATTACK_MISS', () => {
    const storePath = path.resolve(process.cwd(), 'src/state/gameStore.ts');
    const source = fs.readFileSync(storePath, 'utf8');
    const startIdx = source.indexOf('const processEvents =');
    expect(startIdx).toBeGreaterThan(-1);
    const attackIdx = source.indexOf("action.type === 'ATTACK'", startIdx);
    expect(attackIdx).toBeGreaterThan(-1);
    const afterAttack = source.slice(attackIdx + "action.type === 'ATTACK'".length, attackIdx + 1200);
    // Must match e.type === 'ATTACK' inside the events lookup (not only DAMAGE / ATTACK_MISS)
    expect(afterAttack).toMatch(/events\.find\([\s\S]{0,200}\.type\s*===\s*['"]ATTACK['"]/);
    expect(afterAttack).toMatch(/\.type\s*===\s*['"]ATTACK_MISS['"]/);
    // Must NOT treat only DAMAGE as a hit (that silently skips every normal attack & crit!)
    expect(afterAttack).not.toMatch(/const\s+isHit\s*=\s*\w+\.type\s*===\s*['"]DAMAGE['"]\s*;/);
  });

  it('sprite_index.json defines both human-form reaction and hyperscaleReaction for all 5 Goddesses and gameStore/BattleClashModal/CodexScreen wire hit vs. miss reaction selection', () => {
    const spriteIndexPath = path.resolve(process.cwd(), 'public/data/sprite_index.json');
    const spriteIndex = JSON.parse(fs.readFileSync(spriteIndexPath, 'utf8')) as {
      sprites: Record<
        string,
        {
          idle?: string | null;
          attack?: string | null;
          reaction?: string | null;
          hyperscaleIdle?: string | null;
          hyperscaleAttack?: string | null;
          hyperscaleReaction?: string | null;
          hyperscaleCutin?: string | null;
        }
      >;
    };

    const expectedByGoddess: ReadonlyArray<[string, string, string, string, string]> = [
      [
        'APP-GOD-1',
        'assets/sprites/goddess_appla_human.webp',
        'assets/sprites/goddess_appla_human_rct.webp',
        'assets/sprites/goddess_appla_hyper.webp',
        'assets/sprites/goddess_appla_hyper_rct.webp',
      ],
      [
        'MIC-GOD-1',
        'assets/sprites/goddess_micro_human.webp',
        'assets/sprites/goddess_micro_human_rct.webp',
        'assets/sprites/goddess_micro_hyper.webp',
        'assets/sprites/goddess_micro_hyper_rct.webp',
      ],
      [
        'ALP-GOD-1',
        'assets/sprites/goddess_alpha_human.webp',
        'assets/sprites/goddess_alpha_human_rct.webp',
        'assets/sprites/goddess_alpha_hyper.webp',
        'assets/sprites/goddess_alpha_hyper_rct.webp',
      ],
      [
        'MET-GOD-1',
        'assets/sprites/goddess_metty_human.webp',
        'assets/sprites/goddess_metty_human_rct.webp',
        'assets/sprites/goddess_metty_hyper.webp',
        'assets/sprites/goddess_metty_hyper_rct.webp',
      ],
      [
        'NIV-GOD-1',
        'assets/sprites/goddess_nivi_human.webp',
        'assets/sprites/goddess_nivi_human_rct.webp',
        'assets/sprites/goddess_nivi_hyper.webp',
        'assets/sprites/goddess_nivi_hyper_rct.webp',
      ],
    ];

    for (const [defId, expectedHumanIdle, expectedHumanRct, expectedHyperIdle, expectedHyperRct] of expectedByGoddess) {
      const entry = spriteIndex.sprites[defId];
      expect(entry).toBeDefined();
      expect(entry.idle).toBe(expectedHumanIdle);
      expect(entry.reaction).toBe(expectedHumanRct);
      expect(entry.hyperscaleIdle).toBe(expectedHyperIdle);
      expect(entry.hyperscaleReaction).toBe(expectedHyperRct);
    }

    // Verify gameStore.ts selects hyperscaleReaction when Hyperscaled and reaction when Human Form via resolveModelSpritePath
    const storeSource = fs.readFileSync(path.resolve(process.cwd(), 'src/state/gameStore.ts'), 'utf8');
    expect(storeSource).toMatch(/variant === ['"]hyperscaleReaction['"]/);
    expect(storeSource).toMatch(/entry\.hyperscaleReaction \?\? entry\.hyperscaleIdle \?\? entry\.idle/);
    expect(storeSource).toMatch(/entry\[variant\] \?\? entry\.idle/);
    expect(storeSource).toMatch(
      /reactionSprite:\s*resolveModelSpritePath\(\s*spriteIndex,\s*defUnit\.defId,\s*['"]reaction['"],\s*\{[\s\S]{0,160}isHyperscale:\s*defUnit\.isHyperscale/
    );
    expect(storeSource).toMatch(/sprite_index\.json|loadSpriteIndex/);

    // Verify both debug hit-test helpers are exposed on window.__NASDAQIA_DEBUG__
    expect(storeSource).toMatch(/triggerHyperscaleHitTest:\s*\(/);
    expect(storeSource).toMatch(/triggerHumanHitTest:\s*\(/);
    const humanHelperIdx = storeSource.indexOf('triggerHumanHitTest:');
    expect(humanHelperIdx).toBeGreaterThan(-1);
    const humanHelperEnd = storeSource.indexOf('triggerHyperscaleAttackTest:', humanHelperIdx);
    const humanHelperBody = storeSource.slice(
      humanHelperIdx,
      humanHelperEnd > humanHelperIdx ? humanHelperEnd : humanHelperIdx + 4000
    );
    expect(humanHelperBody).toMatch(/idleSprite:\s*rawSpritePath\(spriteIndex,\s*defId,\s*['"]idle['"]\)/);
    expect(humanHelperBody).toMatch(/reactionSprite:\s*rawSpritePath\(spriteIndex,\s*defId,\s*['"]reaction['"]\)/);
    expect(humanHelperBody).toMatch(/isHyperscale:\s*false/);
    expect(humanHelperBody).toMatch(/enqueueClash\(clashData\)/);

    // Verify BattleClashModal.tsx keeps idle on miss (!data.isHit) and swaps to reaction/afterReaction on hit
    const modalSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/ui/battle/BattleClashModal.tsx'),
      'utf8'
    );
    expect(modalSource).toMatch(/if\s*\(!data\.isHit\)\s*\{\s*defActiveUrl\s*=\s*pickFirstReady\(\[defIdleUrl,\s*defReactionUrl\]\)/);
    expect(modalSource).toMatch(/defActiveUrl\s*=\s*pickFirstReady\(\[defReactionUrl,\s*defIdleUrl\]\)/);

    // Verify CodexScreen.tsx exposes the human-form Reaction preview button for Goddesses as well
    const codexSource = fs.readFileSync(path.resolve(process.cwd(), 'src/ui/CodexScreen.tsx'), 'utf8');
    expect(codexSource).not.toMatch(/!selIsGoddess\s*&&[\s\S]{0,120}setArtVariant\(['"]reaction['"]\)/);
    expect(codexSource).toMatch(/setArtVariant\(['"]reaction['"]\)/);
  });

  it('resolves hyperscaleAttack and human attack sprites for all 5 Goddesses, verifies disk assets, enqueueClash wiring, triggerHyperscaleAttackTest, and sw.js cache bump', () => {
    const spriteIndexPath = path.resolve(process.cwd(), 'public/data/sprite_index.json');
    const spriteIndex = JSON.parse(fs.readFileSync(spriteIndexPath, 'utf8')) as SpriteIndex;

    const expectedGoddessAttacks: ReadonlyArray<[string, string, string]> = [
      ['APP-GOD-1', 'assets/sprites/goddess_appla_human_atk.webp', 'assets/sprites/goddess_appla_hyper_atk.webp'],
      ['MIC-GOD-1', 'assets/sprites/goddess_micro_human_atk.webp', 'assets/sprites/goddess_micro_hyper_atk.webp'],
      ['ALP-GOD-1', 'assets/sprites/goddess_alpha_human_atk.webp', 'assets/sprites/goddess_alpha_hyper_atk.webp'],
      ['MET-GOD-1', 'assets/sprites/goddess_metty_human_atk.webp', 'assets/sprites/goddess_metty_hyper_atk.webp'],
      ['NIV-GOD-1', 'assets/sprites/goddess_nivi_human_atk.webp', 'assets/sprites/goddess_nivi_hyper_atk.webp'],
    ];

    for (const [defId, expectedHumanAtk, expectedHyperAtk] of expectedGoddessAttacks) {
      const entry = spriteIndex.sprites[defId];
      expect(entry).toBeDefined();
      expect(entry.attack).toBe(expectedHumanAtk);
      expect(entry.hyperscaleAttack).toBe(expectedHyperAtk);

      // Verify rawSpritePath resolves exact attack sprites for Human vs Hyperscale forms
      expect(rawSpritePath(spriteIndex, defId, 'attack')).toBe(expectedHumanAtk);
      expect(rawSpritePath(spriteIndex, defId, 'hyperscaleAttack')).toBe(expectedHyperAtk);

      // Verify all 5 goddess_*_hyper_atk.webp (and human_atk.webp) files exist on disk and are non-empty
      const hyperDiskPath = path.resolve(process.cwd(), 'public', expectedHyperAtk);
      expect(fs.existsSync(hyperDiskPath)).toBe(true);
      expect(fs.statSync(hyperDiskPath).size).toBeGreaterThan(0);

      const humanDiskPath = path.resolve(process.cwd(), 'public', expectedHumanAtk);
      expect(fs.existsSync(humanDiskPath)).toBe(true);
      expect(fs.statSync(humanDiskPath).size).toBeGreaterThan(0);
    }

    // Verify gameStore.ts enqueueClash wires hyperscaleAttack vs attack via resolveModelSpritePath and exposes triggerHyperscaleAttackTest
    const storeSource = fs.readFileSync(path.resolve(process.cwd(), 'src/state/gameStore.ts'), 'utf8');
    expect(storeSource).toMatch(
      /attackSprite:\s*resolveModelSpritePath\(\s*spriteIndex,\s*atkUnit\.defId,\s*['"]attack['"],\s*\{[\s\S]{0,160}isHyperscale:\s*atkUnit\.isHyperscale/
    );
    expect(storeSource).toMatch(/sprite_index\.json|loadSpriteIndex/);

    const atkHelperIdx = storeSource.indexOf('triggerHyperscaleAttackTest:');
    expect(atkHelperIdx).toBeGreaterThan(-1);
    const atkHelperEnd = storeSource.indexOf('triggerSquadModelDropTest:', atkHelperIdx);
    const atkHelperBody = storeSource.slice(
      atkHelperIdx,
      atkHelperEnd > atkHelperIdx ? atkHelperEnd : atkHelperIdx + 4000
    );
    expect(atkHelperBody).toMatch(/const isHyperscale = opts\?\.isHyperscale \?\? true;/);
    expect(atkHelperBody).toMatch(
      /idleSprite:\s*rawSpritePath\(spriteIndex,\s*defId,\s*isHyperscale \? ['"]hyperscaleIdle['"] : ['"]idle['"]\)/
    );
    expect(atkHelperBody).toMatch(
      /attackSprite:\s*rawSpritePath\(spriteIndex,\s*defId,\s*isHyperscale \? ['"]hyperscaleAttack['"] : ['"]attack['"]\)/
    );
    expect(atkHelperBody).toMatch(/enqueueClash\(clashData\)/);

    // Verify public/sw.js bumped CACHE_NAME to nasdaqia-shell-v11
    const swSource = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');
    expect(swSource).toContain("const CACHE_NAME = 'nasdaqia-shell-v11';");
  });
});
