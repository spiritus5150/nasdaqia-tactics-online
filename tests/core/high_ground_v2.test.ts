import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ACTION_TYPE_CODES,
  HIGH_GROUND_RULES,
  applyAction,
  buildInitialHighGroundStructures,
  buildNeutralMarketState,
  computeStateHash,
  createGoddessInstance,
  createInitialState,
  decodeActionPacket,
  encodeActionPacket,
  forecastCombat,
  forecastDemolishStructure,
  getDemolishableHighGroundTargets,
  getEffectiveAttackRange,
  getHighGroundStructureAt,
  getHighGroundThemeForMap,
  getLegalMoves,
  getUnitVisionRadius,
  highGroundKey,
  instantiateDraftedUnit,
  isTileActiveHighGround,
  isUnitStunned,
  loadCanonicalData,
  loadMap,
  shouldShowUnitHighGroundBadge,
  validateMoveAction,
} from '../../src/core';
import type {
  Action,
  CanonicalGameData,
  GameState,
  MapDef,
  PlayerId,
  TileType,
  UnitInstance,
} from '../../src/core';
import { chooseTacticalAction } from '../../src/ai/TacticalAI';

const rootDir = process.cwd();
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
  enableV11Terrain?: boolean;
  fogOfWarActive?: boolean;
  mapDef?: MapDef;
}): GameState {
  const mapDef = options?.mapDef ?? mediumMap;
  const state = createInitialState({
    data,
    mapDef,
    matchSeed: 4242,
    marketState: buildNeutralMarketState(),
    rules: {
      tier: mapDef.tier,
      enableV11Terrain: options?.enableV11Terrain ?? true,
      enableVixHazards: false,
      fogOfWarActive: options?.fogOfWarActive ?? false,
      neutralMarketMode: true,
    },
  });

  state.phase = 'PLAYING';
  state.activePlayer = 'p1';
  state.tiles = makePlainGrid(state.cols, state.rows, 'plain');
  state.highGroundStructures = {};
  state.players.p1.faction = 'Appla';
  state.players.p2.faction = 'Micro';
  state.players.p1.goddessId = 'APP-GOD-1';
  state.players.p2.goddessId = 'MIC-GOD-1';
  state.players.p1.hype = 12;
  state.players.p2.hype = 12;
  state.players.p1.flankCp = [6, 6, 6];
  state.players.p2.flankCp = [6, 6, 6];

  const p1G = createGoddessInstance('p1', data.goddessesById['APP-GOD-1'], 'p1_god', 1, state.rows - 1);
  const p2G = createGoddessInstance('p2', data.goddessesById['MIC-GOD-1'], 'p2_god', state.cols - 2, 0);
  state.units[p1G.instanceId] = p1G;
  state.units[p2G.instanceId] = p2G;
  state.stateHash = computeStateHash(state);
  return state;
}

function placeHg(state: GameState, x: number, y: number, theme?: 'hg_office' | 'hg_datacenter' | 'hg_retail'): void {
  state.tiles[y][x] = 'high_ground';
  if (!state.highGroundStructures) state.highGroundStructures = {};
  const built = buildInitialHighGroundStructures(
    theme === 'hg_datacenter'
      ? 'small_data_center_bridges'
      : theme === 'hg_retail'
        ? 'medium_ipo_trading_floor'
        : 'medium_antitrust_canyon',
    state.tiles,
    state.rules.enableV11Terrain
  );
  const key = highGroundKey(x, y);
  if (built[key]) {
    state.highGroundStructures[key] = built[key];
  }
}

function spawnUnit(state: GameState, owner: PlayerId, defId: string, id: string, x: number, y: number): UnitInstance {
  const unit = instantiateDraftedUnit(data, owner, defId, id, x, y);
  if (!unit) {
    throw new Error(`Unable to instantiate ${defId}`);
  }
  state.units[unit.instanceId] = unit;
  state.stateHash = computeStateHash(state);
  return unit;
}

describe('High-Ground v2.1 Installation & Mechanics', () => {
  it('installs all 18 dual-view building sprites, badge icons, manifest, and rules JSON', () => {
    const manifestPath = path.resolve(rootDir, 'public/assets/tiles/production/high_ground_manifest.json');
    const rulesPath = path.resolve(rootDir, 'public/data/high_ground_rules.json');
    expect(fs.existsSync(manifestPath)).toBe(true);
    expect(fs.existsSync(rulesPath)).toBe(true);

    const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
    expect(rules.schema_version).toBe('2.1.0');
    expect(rules.movement.climb_cost_mov).toBe(2);
    expect(rules.movement.exit_cost_mov).toBe(2);
    expect(rules.offense_from_high_ground.bonus_range).toBe(1);
    expect(rules.offense_from_high_ground.bonus_hit_pct).toBe(5);
    expect(rules.demolition.max_structure_hp).toBe(2);

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    expect(manifest.themes).toHaveLength(3);
    for (const theme of manifest.themes) {
      for (const stName of ['intact', 'cracked', 'collapsed'] as const) {
        const entry = theme.states[stName];
        expect(fs.existsSync(path.resolve(rootDir, 'public/assets/tiles/production', entry.iso_25d))).toBe(true);
        expect(fs.existsSync(path.resolve(rootDir, 'public/assets/tiles/production', entry.topdown))).toBe(true);
      }
    }

    expect(fs.existsSync(path.resolve(rootDir, 'public/assets/tiles/production/icons/high_ground_badge.webp'))).toBe(true);
    expect(fs.existsSync(path.resolve(rootDir, 'public/assets/tiles/production/icons/high_ground_badge.png'))).toBe(true);
  });

  it('allocates sparing 180-degree-symmetric high_ground tiles and valid themes across all 12 maps', () => {
    const index = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'public/data/maps/index.json'), 'utf8')) as {
      maps: Array<{ map_id: string; file: string; tier: string }>;
    };
    const themes = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'public/data/map_themes.json'), 'utf8')) as {
      maps: Record<string, { highGroundTheme?: string }>;
    };

    const allowedThemes = new Set([
      'hg_office',
      'hg_datacenter',
      'hg_retail',
      'cc_hg_brick_hall',
      'hg_np_workshop',
      'hg_np_ice_tower',
      'hg_cv_chalet',
      'hg_pe_station',
    ]);
    expect(index.maps).toHaveLength(13);

    for (const entry of index.maps) {
      const mapJson = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'public/data', entry.file), 'utf8')) as {
        cols: number;
        rows: number;
        ascii_grid: string[];
      };
      const hgCoords: Array<[number, number]> = [];
      for (let y = 0; y < mapJson.rows; y++) {
        for (let x = 0; x < mapJson.cols; x++) {
          if (mapJson.ascii_grid[y][x] === '^') {
            hgCoords.push([x, y]);
            const symX = mapJson.cols - 1 - x;
            const symY = mapJson.rows - 1 - y;
            expect(mapJson.ascii_grid[symY][symX], `${entry.map_id} symmetry at (${x},${y})`).toBe('^');
          }
        }
      }
      expect([0, 2, 4]).toContain(hgCoords.length);

      const theme = themes.maps[entry.map_id]?.highGroundTheme;
      expect(allowedThemes.has(theme ?? ''), `${entry.map_id} theme`).toBe(true);
      expect(theme).toBe(getHighGroundThemeForMap(entry.map_id));
    }
  });

  it('charges 2 MOV to climb onto and exit off active high ground (1 MOV HG-to-HG) for 1x1 and 2x2 with Dijkstra parity', () => {
    const state = makeSandbox();
    placeHg(state, 8, 10, 'hg_office');
    placeHg(state, 9, 10, 'hg_office');

    // 1x1 unit
    const sol = spawnUnit(state, 'p1', 'APP-SOL-1', 'sol1', 7, 10);
    const climb = validateMoveAction(state, sol, 8, 10);
    expect(climb.ok).toBe(true);
    expect(climb.cost).toBe(2);
    const moveOnClimb = getLegalMoves(state, sol.instanceId).find((m) => m.x === 8 && m.y === 10);
    expect(moveOnClimb?.cost).toBe(2);

    // Move unit onto HG and check HG-to-HG = 1 and exit = 2
    sol.x = 8;
    sol.y = 10;
    const hgToHg = validateMoveAction(state, sol, 9, 10);
    expect(hgToHg.cost).toBe(1);
    const exit = validateMoveAction(state, sol, 8, 11);
    expect(exit.cost).toBe(2);
    const legalFromHg = getLegalMoves(state, sol.instanceId);
    expect(legalFromHg.find((m) => m.x === 9 && m.y === 10)?.cost).toBe(1);
    expect(legalFromHg.find((m) => m.x === 8 && m.y === 11)?.cost).toBe(2);

    // 2x2 Signature footprint (stay clear of flank borders: center flank on medium map)
    const state2 = makeSandbox();
    placeHg(state2, 9, 10, 'hg_office');
    const sig = spawnUnit(state2, 'p1', 'APP-SIG-1', 'sig1', 7, 10);
    // Moving (7,10) -> (8,10) steps footprint onto (9,10)
    const sigClimb = validateMoveAction(state2, sig, 8, 10);
    expect(sigClimb.ok).toBe(true);
    expect(sigClimb.cost).toBe(2);
    expect(getLegalMoves(state2, sig.instanceId).find((m) => m.x === 8 && m.y === 10)?.cost).toBe(2);

    sig.x = 8;
    sig.y = 10;
    const sigExit = validateMoveAction(state2, sig, 7, 10);
    expect(sigExit.ok).toBe(true);
    expect(sigExit.cost).toBe(2);
    expect(getLegalMoves(state2, sig.instanceId).find((m) => m.x === 7 && m.y === 10)?.cost).toBe(2);
  });

  it('grants +1 Range and +5% Hit from active HG for qualifying ranged units and enforces the targeting matrix', () => {
    const state = makeSandbox();
    placeHg(state, 8, 10, 'hg_retail');

    const ranger = spawnUnit(state, 'p1', 'APP-RNG-1', 'rng', 8, 10); // Long Distance (1-2 -> 1-3)
    const lowTarget = spawnUnit(state, 'p2', 'MIC-SOL-1', 'tgt', 8, 7); // dist 3 (only in range with +1 HG!)
    const effRange = getEffectiveAttackRange(state, ranger);
    expect(effRange.highGroundBonusRange).toBe(1);
    expect(effRange.max).toBe(ranger.rangeMax + 1);
    expect(shouldShowUnitHighGroundBadge(state, ranger)).toBe(true);

    const fcRng = forecastCombat(state, ranger.instanceId, lowTarget.instanceId);
    expect(fcRng.canAttack).toBe(true);
    expect(fcRng.highGroundModifierPct).toBe(5);
    expect(fcRng.highGroundRangeBonus).toBe(1);
    expect(fcRng.hitPct).toBe(77); // 80 - (3-2)*8 + 5

    // Special Forces and Siege qualify too
    const spc = spawnUnit(state, 'p1', 'APP-SPC-1', 'spc', 8, 10);
    expect(getEffectiveAttackRange(state, spc).highGroundBonusRange).toBe(1);
    expect(shouldShowUnitHighGroundBadge(state, spc)).toBe(true);
    delete state.units[spc.instanceId];

    // Melee on active HG gets NO bonus range/hit, while canonical v2.1 badge shows for any living unit on active HG
    const stateM = makeSandbox();
    placeHg(stateM, 8, 10, 'hg_office');
    const meleeOnHg = spawnUnit(stateM, 'p1', 'APP-SOL-1', 'melee_hg', 8, 10);
    expect(getEffectiveAttackRange(stateM, meleeOnHg).highGroundBonusRange).toBe(0);
    expect(shouldShowUnitHighGroundBadge(stateM, meleeOnHg)).toBe(true);

    // Targeting matrix against defender on active HG
    const lowMelee = spawnUnit(stateM, 'p2', 'MIC-SOL-1', 'low_sol', 8, 9);
    expect(shouldShowUnitHighGroundBadge(stateM, lowMelee)).toBe(false);
    const lowTank = spawnUnit(stateM, 'p2', 'MIC-TNK-1', 'low_tnk', 7, 10);
    const lowCav = spawnUnit(stateM, 'p2', 'MIC-CAV-1', 'low_cav', 9, 10);
    const lowRng = spawnUnit(stateM, 'p2', 'MIC-RNG-1', 'low_rng', 8, 8);
    const lowSig = spawnUnit(stateM, 'p2', 'MIC-SIG-1', 'low_sig', 7, 11);
    const p2God = stateM.units['p2_god'];
    p2God.x = 8;
    p2God.y = 11;

    expect(forecastCombat(stateM, lowMelee.instanceId, meleeOnHg.instanceId).reason).toBe('HIGH_GROUND_TARGET_BLOCKED');
    expect(forecastCombat(stateM, lowTank.instanceId, meleeOnHg.instanceId).reason).toBe('HIGH_GROUND_TARGET_BLOCKED');
    expect(forecastCombat(stateM, lowCav.instanceId, meleeOnHg.instanceId).reason).toBe('HIGH_GROUND_TARGET_BLOCKED');
    expect(forecastCombat(stateM, p2God.instanceId, meleeOnHg.instanceId).reason).toBe('HIGH_GROUND_TARGET_BLOCKED');
    expect(forecastCombat(stateM, lowRng.instanceId, meleeOnHg.instanceId).canAttack).toBe(true);
    expect(forecastCombat(stateM, lowSig.instanceId, meleeOnHg.instanceId).canAttack).toBe(true);

    // Ranged Executives (baseRange >= 2) can directly target active HG; melee Executive (baseRange 1) stays blocked
    const rangedTimmy = spawnUnit(stateM, 'p2', 'APP-EXC-1', 'exc_timmy', 8, 12); // range 1-2
    const rangedDemmy = spawnUnit(stateM, 'p2', 'ALP-EXC-2', 'exc_demmy', 8, 7); // range 1-3
    const meleeAsha = spawnUnit(stateM, 'p2', 'MIC-EXC-2', 'exc_asha', 7, 9); // range 1-1
    // Place meleeAsha adjacent orthogonally to (8,10) so range is not the blocking factor
    meleeAsha.x = 7;
    meleeAsha.y = 10;
    lowTank.x = 6;
    lowTank.y = 10;

    expect(forecastCombat(stateM, rangedTimmy.instanceId, meleeOnHg.instanceId).canAttack).toBe(true);
    expect(forecastCombat(stateM, rangedDemmy.instanceId, meleeOnHg.instanceId).canAttack).toBe(true);
    expect(forecastCombat(stateM, meleeAsha.instanceId, meleeOnHg.instanceId).reason).toBe('HIGH_GROUND_TARGET_BLOCKED');
  });

  it('executes 2-hit demolition (intact -> cracked -> collapsed rubble), 35% fall damage, 1T STUN, expiry, KO, packet & replay parity', () => {
    const state = makeSandbox({ fogOfWarActive: true });
    placeHg(state, 8, 10, 'hg_datacenter');

    const attacker = spawnUnit(state, 'p1', 'APP-SOL-1', 'atk', 8, 11);
    const defender = spawnUnit(state, 'p2', 'MIC-SOL-1', 'def', 8, 10);
    expect(getUnitVisionRadius(state, defender)).toBe(4);

    // Hit 1: cracks structure (2 -> 1 HP), still active high ground
    const hit1Action: Action = {
      type: 'DEMOLISH_HIGH_GROUND',
      player: 'p1',
      attackerId: attacker.instanceId,
      targetX: 8,
      targetY: 10,
    };
    const res1 = applyAction(state, hit1Action, data);
    expect(res1.ok).toBe(true);
    if (!res1.ok) return;
    const st1 = res1.state;
    const struct1 = getHighGroundStructureAt(st1, 8, 10);
    expect(struct1?.damageState).toBe('cracked');
    expect(struct1?.structureHp).toBe(1);
    expect(isTileActiveHighGround(st1, 8, 10)).toBe(true);
    expect(res1.events.some((e) => e.type === 'STRUCTURE_DAMAGED')).toBe(true);

    // Verify packet encoding round-trip
    expect(ACTION_TYPE_CODES.DEMOLISH_HIGH_GROUND).toBe(0x0f);
    const pkt = encodeActionPacket(hit1Action, { player: 'p1', seed: 1 });
    const decoded = decodeActionPacket(pkt);
    expect(decoded.actionType).toBe('DEMOLISH_HIGH_GROUND');
    expect(decoded.targetX).toBe(8);
    expect(decoded.targetY).toBe(10);

    // End P1 turn, end P2 turn to refresh P1 attacker
    const e1 = applyAction(st1, { type: 'END_TURN', player: 'p1' }, data);
    const e2 = applyAction(e1.state, { type: 'END_TURN', player: 'p2' }, data);
    expect(e2.ok).toBe(true);

    // Preview Hit 2 before applying
    const preview2 = forecastDemolishStructure(e2.state, attacker.instanceId, 8, 10);
    expect(preview2.willCollapse).toBe(true);
    const expectedDmg = Math.round(defender.maxHp * HIGH_GROUND_RULES.collapse_fall_penalty.fall_damage_pct);
    expect(preview2.fallPreview[0]?.damage).toBe(expectedDmg);

    // Hit 2: collapses to rubble, deals 35% max HP true damage, applies 1T STUN
    const res2 = applyAction(e2.state, hit1Action, data);
    expect(res2.ok).toBe(true);
    if (!res2.ok) return;
    const st2 = res2.state;
    expect(st2.tiles[10][8]).toBe('rubble');
    expect(isTileActiveHighGround(st2, 8, 10)).toBe(false);
    expect(getHighGroundStructureAt(st2, 8, 10)?.damageState).toBe('collapsed');
    expect(res2.events.some((e) => e.type === 'STRUCTURE_COLLAPSED')).toBe(true);
    const stunnedDef = st2.units[defender.instanceId];
    expect(stunnedDef.hp).toBe(defender.maxHp - expectedDmg);
    expect(isUnitStunned(stunnedDef)).toBe(true);
    expect(getUnitVisionRadius(st2, stunnedDef)).toBe(3); // lost +1 HG vision

    // Replay hash determinism check
    const replayRes1 = applyAction(state, hit1Action, data);
    expect(replayRes1.state.stateHash).toBe(res1.state.stateHash);

    // STUNNED unit cannot move or attack on P2 turn, then stun expires at end of P2 turn
    const p2Start = applyAction(st2, { type: 'END_TURN', player: 'p1' }, data).state;
    expect(validateMoveAction(p2Start, p2Start.units[defender.instanceId], 7, 10).error).toBe('STUNNED');
    const badAtk = applyAction(
      p2Start,
      { type: 'ATTACK', player: 'p2', attackerId: defender.instanceId, targetId: attacker.instanceId },
      data
    );
    expect(badAtk.ok).toBe(false);
    if (!badAtk.ok) {
      expect(badAtk.error).toBe('STUNNED');
    }

    const p2End = applyAction(p2Start, { type: 'END_TURN', player: 'p2' }, data).state;
    expect(isUnitStunned(p2End.units[defender.instanceId])).toBe(false);

    // KO test: low HP defender dies on collapse
    const koState = makeSandbox();
    placeHg(koState, 8, 10, 'hg_office');
    const koAtk = spawnUnit(koState, 'p1', 'APP-SOL-1', 'ko_atk', 8, 11);
    const koDef = spawnUnit(koState, 'p2', 'MIC-SOL-1', 'ko_def', 8, 10);
    koState.highGroundStructures![highGroundKey(8, 10)].structureHp = 1;
    koState.highGroundStructures![highGroundKey(8, 10)].damageState = 'cracked';
    koDef.hp = 1;
    const koRes = applyAction(
      koState,
      { type: 'DEMOLISH_HIGH_GROUND', player: 'p1', attackerId: koAtk.instanceId, targetX: 8, targetY: 10 },
      data
    );
    expect(koRes.ok).toBe(true);
    expect(koRes.state.units[koDef.instanceId].alive).toBe(false);
  });

  it('has melee AI select DEMOLISH_HIGH_GROUND against an enemy standing on active high ground', () => {
    const state = makeSandbox();
    placeHg(state, 8, 10, 'hg_office');
    const p1Def = spawnUnit(state, 'p1', 'APP-SOL-1', 'p1_hg_def', 8, 10);
    // Keep p2 Goddess safe far away, put p2 melee next to p1 on HG
    const p2Melee = spawnUnit(state, 'p2', 'MIC-SOL-1', 'p2_melee', 8, 9);
    state.activePlayer = 'p2';
    state.players.p2.hype = 0;
    state.players.p2.flankCp = [4, 4, 4];
    state.units['p1_god'].x = 0;
    state.units['p1_god'].y = 19;
    // Mark p2 Goddess already acted so AI focuses on p2_melee
    state.units['p2_god'].hasActivatedThisTurn = true;
    state.stateHash = computeStateHash(state);

    expect(forecastCombat(state, p2Melee.instanceId, p1Def.instanceId).reason).toBe('HIGH_GROUND_TARGET_BLOCKED');
    const aiAction = chooseTacticalAction(state, 'p2', data, 'quant_pro');
    expect(aiAction.type).toBe('DEMOLISH_HIGH_GROUND');
    if (aiAction.type === 'DEMOLISH_HIGH_GROUND') {
      expect(aiAction.targetX).toBe(8);
      expect(aiAction.targetY).toBe(10);
    }
  });

  it('degrades cleanly in Classic Core-7 mode (enableV11Terrain: false)', () => {
    const state = createInitialState({
      data,
      mapDef: mediumMap,
      matchSeed: 99,
      marketState: buildNeutralMarketState(),
      rules: { tier: mediumMap.tier, enableV11Terrain: false, neutralMarketMode: true },
    });
    expect(Object.keys(state.highGroundStructures ?? {})).toHaveLength(0);
    state.phase = 'PLAYING';
    state.activePlayer = 'p1';
    state.tiles[10][8] = 'high_ground';
    const u = spawnUnit(state, 'p1', 'APP-RNG-1', 'u1', 8, 10);
    expect(isTileActiveHighGround(state, 8, 10)).toBe(false);
    expect(shouldShowUnitHighGroundBadge(state, u)).toBe(false);
    expect(getEffectiveAttackRange(state, u).highGroundBonusRange).toBe(0);
    expect(getDemolishableHighGroundTargets(state, u.instanceId)).toHaveLength(0);
  });
});
