import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildNeutralMarketState,
  computeEffectiveStats,
  createGoddessInstance,
  createInitialState,
  formatSquadAtkPct,
  getSquadModelBreakpoints,
  getSquadModelInfo,
  instantiateDraftedUnit,
  loadCanonicalData,
  loadMap,
} from '../../src/core';
import type {
  CanonicalGameData,
  GameConfig,
  GameState,
  MapDef,
  SpriteIndex,
  SquadModelThreshold,
  TileType,
  UnitInstance,
  UnitsFile,
} from '../../src/core';
import { computeLiveModelCount } from '../../src/render/StandeeManager';
import { resolveModelSpritePath } from '../../src/state/gameStore';

let data: CanonicalGameData;
let mediumMap: MapDef;
let unitsFile: UnitsFile;
let gameConfig: GameConfig;

beforeAll(async () => {
  data = await loadCanonicalData();
  mediumMap = await loadMap('medium_ipo_trading_floor');
  unitsFile = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public/data/units.json'), 'utf8')
  ) as UnitsFile;
  gameConfig = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public/data/game_config.json'), 'utf8')
  ) as GameConfig;
});

function expectedFromConfig(
  hp: number,
  maxHp: number,
  baseModels: number,
  cfg: GameConfig
): { models: number; atkMultiplier: number } {
  if (hp <= 0) return { models: 0, atkMultiplier: 0 };
  const key = baseModels === 3 ? '3_models' : baseModels === 2 ? '2_models' : '1_model';
  const tiers: SquadModelThreshold[] = cfg.combat_formulas.squad_model_multipliers[key];
  // Match exact rational percentage comparison against min_hp_pct (0..100)
  const hpScaled = hp * 100;
  for (const tier of tiers) {
    const minPct = Math.round(tier.min_hp_pct);
    if (hpScaled >= minPct * maxHp) {
      return { models: tier.models, atkMultiplier: tier.atk_mult };
    }
  }
  const last = tiers[tiers.length - 1];
  return { models: last.models, atkMultiplier: last.atk_mult };
}

function makeCleanState(extraUnit: UnitInstance): GameState {
  const market = buildNeutralMarketState(new Date('2026-12-18T16:00:00Z'), {
    fogOfWarActive: false,
    marketSession: 'open',
  });
  const base = createInitialState({
    data,
    mapDef: mediumMap,
    matchSeed: 1337,
    marketState: market,
    rules: {
      tier: mediumMap.tier,
      mapId: mediumMap.map_id,
      fogOfWarActive: false,
      neutralMarketMode: true,
      enableV11Terrain: true,
      enableVixHazards: false,
      isRanked: true,
    },
  });
  const p1God = createGoddessInstance('p1', data.goddessesByFaction.Micro, 'p1_goddess', 0, base.rows - 1);
  const p2God = createGoddessInstance('p2', data.goddessesByFaction.Nivi, 'p2_goddess', base.cols - 1, 0);
  const tiles: TileType[][] = Array.from({ length: base.rows }, () =>
    Array.from({ length: base.cols }, () => 'plain' as TileType)
  );
  return {
    ...base,
    phase: 'PLAYING',
    activePlayer: 'p1',
    round: 1,
    turnNumber: 1,
    closingBellActive: false,
    tiles,
    players: {
      p1: { ...base.players.p1, faction: 'Micro', goddessId: p1God.defId, premiumMarginsPhase1Active: false },
      p2: { ...base.players.p2, faction: 'Nivi', goddessId: p2God.defId, premiumMarginsPhase1Active: false },
    },
    units: {
      [p1God.instanceId]: p1God,
      [p2God.instanceId]: p2God,
      [extraUnit.instanceId]: extraUnit,
    },
  };
}

describe('Squad Model Drop & Proportional ATK Scaling (v1.15.0)', () => {
  it('matches game_config.json thresholds and scales ATK proportionally across all 105 multi-model units for every integer HP 0..maxHp', () => {
    const multiModelUnits = unitsFile.units.filter((u) => u.models > 1);
    expect(multiModelUnits).toHaveLength(105);

    for (const unitDef of multiModelUnits) {
      const baseInst = instantiateDraftedUnit(data, 'p1', unitDef.id, `test_${unitDef.id}`, 5, 5);
      expect(baseInst).not.toBeNull();
      const inst = baseInst!;

      for (let hp = 0; hp <= unitDef.hp; hp++) {
        const info = getSquadModelInfo({ hp, maxHp: unitDef.hp, baseModels: unitDef.models });
        const expected = expectedFromConfig(hp, unitDef.hp, unitDef.models, gameConfig);
        expect(info.models, `${unitDef.id} at ${hp}/${unitDef.hp} models`).toBe(expected.models);
        expect(info.atkMultiplier, `${unitDef.id} at ${hp}/${unitDef.hp} mult`).toBe(expected.atkMultiplier);

        // Verify computeEffectiveStats scales ATK proportionally (without faction/aura modifiers)
        const damaged: UnitInstance = { ...inst, hp, alive: hp > 0 };
        const state = makeCleanState(damaged);
        const eff = computeEffectiveStats(state, damaged);
        expect(eff.models).toBe(expected.models);
        expect(eff.atkMultiplier).toBe(expected.atkMultiplier);
        expect(eff.atk).toBeCloseTo(unitDef.atk * expected.atkMultiplier, 6);
      }
    }
  });

  it('passes exact integer boundary cases (12/18, 6/18, 15/30, 16/30, 8/12, 4/12) and helper formatting/breakpoints', () => {
    // 3-model exact boundaries:
    // 12/18 = 66.666...% (< 67%) -> 2 models / 0.67
    expect(getSquadModelInfo({ hp: 12, maxHp: 18, baseModels: 3 })).toEqual({ models: 2, atkMultiplier: 0.67 });
    // 13/18 = 72.222...% (>= 67%) -> 3 models / 1.0
    expect(getSquadModelInfo({ hp: 13, maxHp: 18, baseModels: 3 })).toEqual({ models: 3, atkMultiplier: 1.0 });
    // 6/18 = 33.333...% (< 34%) -> 1 model / 0.33
    expect(getSquadModelInfo({ hp: 6, maxHp: 18, baseModels: 3 })).toEqual({ models: 1, atkMultiplier: 0.33 });
    // 7/18 = 38.888...% (>= 34%) -> 2 models / 0.67
    expect(getSquadModelInfo({ hp: 7, maxHp: 18, baseModels: 3 })).toEqual({ models: 2, atkMultiplier: 0.67 });
    // 8/12 = 66.666...% (< 67%) -> 2 models / 0.67
    expect(getSquadModelInfo({ hp: 8, maxHp: 12, baseModels: 3 })).toEqual({ models: 2, atkMultiplier: 0.67 });
    // 4/12 = 33.333...% (< 34%) -> 1 model / 0.33
    expect(getSquadModelInfo({ hp: 4, maxHp: 12, baseModels: 3 })).toEqual({ models: 1, atkMultiplier: 0.33 });

    // 2-model exact boundaries:
    // 15/30 = 50% (< 51%) -> 1 model / 0.5
    expect(getSquadModelInfo({ hp: 15, maxHp: 30, baseModels: 2 })).toEqual({ models: 1, atkMultiplier: 0.5 });
    // 16/30 = 53.333...% (>= 51%) -> 2 models / 1.0
    expect(getSquadModelInfo({ hp: 16, maxHp: 30, baseModels: 2 })).toEqual({ models: 2, atkMultiplier: 1.0 });

    // 1-model & 0 HP
    expect(getSquadModelInfo({ hp: 1, maxHp: 30, baseModels: 1 })).toEqual({ models: 1, atkMultiplier: 1.0 });
    expect(getSquadModelInfo({ hp: 0, maxHp: 18, baseModels: 3 })).toEqual({ models: 0, atkMultiplier: 0 });

    // formatSquadAtkPct
    expect(formatSquadAtkPct(1.0)).toBe('100%');
    expect(formatSquadAtkPct(0.67)).toBe('67%');
    expect(formatSquadAtkPct(0.5)).toBe('50%');
    expect(formatSquadAtkPct(0.33)).toBe('33%');
    expect(formatSquadAtkPct(0)).toBe('0%');

    // getSquadModelBreakpoints
    expect(getSquadModelBreakpoints(18, 3)).toEqual([Math.ceil(18 * 0.34), Math.ceil(18 * 0.67)]);
    expect(getSquadModelBreakpoints(30, 2)).toEqual([Math.ceil(30 * 0.51)]);
    expect(getSquadModelBreakpoints(40, 1)).toEqual([]);
  });

  it('keeps StandeeManager.computeLiveModelCount 100% identical to getSquadModelInfo(u).models across all 105 units and every integer HP 0..maxHp', () => {
    const multiModelUnits = unitsFile.units.filter((u) => u.models > 1);
    expect(multiModelUnits).toHaveLength(105);

    for (const unitDef of multiModelUnits) {
      for (let hp = 0; hp <= unitDef.hp; hp++) {
        const sample = { hp, maxHp: unitDef.hp, baseModels: unitDef.models };
        expect(computeLiveModelCount(sample), `${unitDef.id} @ ${hp}/${unitDef.hp}`).toBe(
          getSquadModelInfo(sample).models
        );
      }
    }
  });

  it('resolveModelSpritePath resolves modelVariants["2"] and modelVariants["1"] and falls back cleanly', () => {
    const mockIndex: SpriteIndex = {
      schema_version: '1.15.0',
      sprites: {
        'APP-SOL-1': {
          idle: 'assets/sprites/APP-SOL-1.webp',
          attack: 'assets/sprites/APP-SOL-1_atk.webp',
          reaction: 'assets/sprites/APP-SOL-1_rct.webp',
          modelVariants: {
            '2': {
              idle: 'assets/sprites/APP-SOL-1_m2.webp',
              attack: 'assets/sprites/APP-SOL-1_m2_atk.webp',
              reaction: 'assets/sprites/APP-SOL-1_m2_rct.webp',
            },
            '1': {
              idle: 'assets/sprites/APP-SOL-1_m1.webp',
              attack: null,
              reaction: 'assets/sprites/APP-SOL-1_m1_rct.webp',
            },
          },
        },
        'APP-SOL-2': {
          idle: 'assets/sprites/APP-SOL-2.webp',
          attack: 'assets/sprites/APP-SOL-2_atk.webp',
          reaction: 'assets/sprites/APP-SOL-2_rct.webp',
        },
        'APP-GOD-1': {
          idle: 'assets/sprites/goddess_appla_human.webp',
          attack: 'assets/sprites/goddess_appla_human_atk.webp',
          reaction: 'assets/sprites/goddess_appla_human_rct.webp',
          hyperscaleIdle: 'assets/sprites/goddess_appla_hyper.webp',
          hyperscaleAttack: 'assets/sprites/goddess_appla_hyper_atk.webp',
          hyperscaleReaction: 'assets/sprites/goddess_appla_hyper_rct.webp',
        },
      },
    };

    // Full 3-model squad uses base sprites
    expect(resolveModelSpritePath(mockIndex, 'APP-SOL-1', 'idle', { baseModels: 3, liveModels: 3 })).toBe(
      'assets/sprites/APP-SOL-1.webp'
    );
    expect(resolveModelSpritePath(mockIndex, 'APP-SOL-1', 'attack', { baseModels: 3, liveModels: 3 })).toBe(
      'assets/sprites/APP-SOL-1_atk.webp'
    );

    // 2-model variant resolves all three poses
    expect(resolveModelSpritePath(mockIndex, 'APP-SOL-1', 'idle', { baseModels: 3, liveModels: 2 })).toBe(
      'assets/sprites/APP-SOL-1_m2.webp'
    );
    expect(resolveModelSpritePath(mockIndex, 'APP-SOL-1', 'attack', { baseModels: 3, liveModels: 2 })).toBe(
      'assets/sprites/APP-SOL-1_m2_atk.webp'
    );
    expect(resolveModelSpritePath(mockIndex, 'APP-SOL-1', 'reaction', { baseModels: 3, liveModels: 2 })).toBe(
      'assets/sprites/APP-SOL-1_m2_rct.webp'
    );

    // 1-model variant resolves idle & reaction, and falls back to base attack when attack is null
    expect(resolveModelSpritePath(mockIndex, 'APP-SOL-1', 'idle', { baseModels: 3, liveModels: 1 })).toBe(
      'assets/sprites/APP-SOL-1_m1.webp'
    );
    expect(resolveModelSpritePath(mockIndex, 'APP-SOL-1', 'attack', { baseModels: 3, liveModels: 1 })).toBe(
      'assets/sprites/APP-SOL-1_atk.webp'
    );
    expect(resolveModelSpritePath(mockIndex, 'APP-SOL-1', 'reaction', { baseModels: 3, liveModels: 1 })).toBe(
      'assets/sprites/APP-SOL-1_m1_rct.webp'
    );

    // Unit without modelVariants falls back cleanly to base sprites
    expect(resolveModelSpritePath(mockIndex, 'APP-SOL-2', 'idle', { baseModels: 3, liveModels: 1 })).toBe(
      'assets/sprites/APP-SOL-2.webp'
    );
    expect(resolveModelSpritePath(mockIndex, 'APP-SOL-2', 'reaction', { baseModels: 3, liveModels: 2 })).toBe(
      'assets/sprites/APP-SOL-2_rct.webp'
    );

    // Hyperscale Goddess delegates cleanly to hyperscale variants
    expect(resolveModelSpritePath(mockIndex, 'APP-GOD-1', 'idle', { isHyperscale: true, baseModels: 1, liveModels: 1 })).toBe(
      'assets/sprites/goddess_appla_hyper.webp'
    );
    expect(resolveModelSpritePath(mockIndex, 'APP-GOD-1', 'attack', { isHyperscale: true, baseModels: 1, liveModels: 1 })).toBe(
      'assets/sprites/goddess_appla_hyper_atk.webp'
    );
    expect(resolveModelSpritePath(mockIndex, 'APP-GOD-1', 'reaction', { isHyperscale: true, baseModels: 1, liveModels: 1 })).toBe(
      'assets/sprites/goddess_appla_hyper_rct.webp'
    );

    // Unknown defId / null spriteIndex
    expect(resolveModelSpritePath(mockIndex, 'UNKNOWN-ID', 'idle', { baseModels: 3, liveModels: 2 })).toBeUndefined();
    expect(resolveModelSpritePath(null, 'APP-SOL-1', 'idle', { baseModels: 3, liveModels: 2 })).toBeUndefined();
  });

  it('public/data/sprite_index.json registers complete modelVariants for all 105 multi-model units and all 540 WebP files exist on disk', () => {
    const spriteIndex = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'public/data/sprite_index.json'), 'utf8')
    ) as SpriteIndex;
    const multiModelUnits = unitsFile.units.filter((u) => u.models > 1);
    expect(multiModelUnits).toHaveLength(105);

    let verifiedCount = 0;
    for (const unitDef of multiModelUnits) {
      const entry = spriteIndex.sprites[unitDef.id];
      expect(entry, `sprite_index entry for ${unitDef.id}`).toBeDefined();
      expect(entry.modelVariants, `modelVariants for ${unitDef.id}`).toBeDefined();

      const expectedKeys: ReadonlyArray<'1' | '2'> = unitDef.models === 3 ? ['2', '1'] : ['1'];
      for (const k of expectedKeys) {
        const set = entry.modelVariants?.[k];
        expect(set, `${unitDef.id} modelVariants[${k}]`).toBeDefined();
        const paths = [set!.idle, set!.attack, set!.reaction];
        for (const rel of paths) {
          expect(typeof rel).toBe('string');
          const diskPath = path.resolve(process.cwd(), 'public', rel!);
          expect(fs.existsSync(diskPath), `missing ${rel}`).toBe(true);
          expect(fs.statSync(diskPath).size, `empty ${rel}`).toBeGreaterThan(0);
          verifiedCount += 1;
        }
      }
    }
    expect(verifiedCount).toBe(540);
  });
});
