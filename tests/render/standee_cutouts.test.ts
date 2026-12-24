import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameState, UnitClass, UnitInstance } from '../../src/core/types';
import {
  StandeeManager,
  computeLiveModelCount,
  getStandeePlaneSpec,
  getTopDownStandeeScale,
} from '../../src/render/StandeeManager';

function makeStubCanvas(): HTMLCanvasElement {
  const ctx = {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    arc: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    measureText: vi.fn(() => ({ width: 40 })),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
  };
  return {
    width: 256,
    height: 256,
    getContext: vi.fn(() => ctx),
  } as unknown as HTMLCanvasElement;
}

function makeUnit(overrides: Partial<UnitInstance>): UnitInstance {
  return {
    instanceId: overrides.instanceId ?? 'u_test',
    defId: overrides.defId ?? 'APP-SOL-1',
    name: overrides.name ?? 'Test Squad',
    faction: overrides.faction ?? 'Appla',
    unitClass: overrides.unitClass ?? 'Soldier',
    tier: overrides.tier ?? 'Basic',
    footprint: overrides.footprint ?? '1x1',
    owner: overrides.owner ?? 'p1',
    x: overrides.x ?? 2,
    y: overrides.y ?? 2,
    hp: overrides.hp ?? 20,
    maxHp: overrides.maxHp ?? 20,
    atk: overrides.atk ?? 8,
    def: overrides.def ?? 4,
    mov: overrides.mov ?? 3,
    rangeMin: overrides.rangeMin ?? 1,
    rangeMax: overrides.rangeMax ?? 1,
    hitBonusPct: overrides.hitBonusPct ?? 0,
    baseModels: overrides.baseModels ?? 3,
    cost: overrides.cost ?? 3,
    alive: overrides.alive ?? true,
    hasMovedThisTurn: false,
    hasActedThisTurn: false,
    hasActivatedThisTurn: false,
    isHyperscale: overrides.isHyperscale ?? false,
    hiddenByTwoDrive: false,
    revealedByPaidHype: false,
    isShadowbanned: false,
    summonedToken: false,
    traits: [],
    passiveName: null,
    activeName: null,
    activeCooldownRemaining: 0,
    activeMaxCooldown: 0,
    activeUsedThisMatch: false,
    effects: [],
    ...overrides,
  } as UnitInstance;
}

describe('Standee cutout model count & single-plane rendering', () => {
  const originalDocument = globalThis.document;

  beforeEach(() => {
    (globalThis as unknown as { document: unknown }).document = {
      createElement: (tag: string) => {
        if (tag === 'canvas') return makeStubCanvas();
        return {};
      },
    };
  });

  afterEach(() => {
    (globalThis as unknown as { document: unknown }).document = originalDocument;
  });

  it('computes live model count thresholds accurately for 3-, 2-, and 1-model units', () => {
    expect(computeLiveModelCount({ hp: 20, maxHp: 20, baseModels: 3 })).toBe(3);
    expect(computeLiveModelCount({ hp: 14, maxHp: 20, baseModels: 3 })).toBe(3); // 70% > 66%
    expect(computeLiveModelCount({ hp: 13, maxHp: 20, baseModels: 3 })).toBe(2); // 65% <= 66%
    expect(computeLiveModelCount({ hp: 7, maxHp: 20, baseModels: 3 })).toBe(2); // 35% > 33%
    expect(computeLiveModelCount({ hp: 6, maxHp: 20, baseModels: 3 })).toBe(1); // 30% <= 33%
    expect(computeLiveModelCount({ hp: 0, maxHp: 20, baseModels: 3 })).toBe(0);

    expect(computeLiveModelCount({ hp: 20, maxHp: 20, baseModels: 2 })).toBe(2);
    expect(computeLiveModelCount({ hp: 11, maxHp: 20, baseModels: 2 })).toBe(2); // 55% > 50%
    expect(computeLiveModelCount({ hp: 10, maxHp: 20, baseModels: 2 })).toBe(1); // 50% <= 50%
    expect(computeLiveModelCount({ hp: 0, maxHp: 20, baseModels: 2 })).toBe(0);

    expect(computeLiveModelCount({ hp: 30, maxHp: 30, baseModels: 1 })).toBe(1);
    expect(computeLiveModelCount({ hp: 1, maxHp: 30, baseModels: 1 })).toBe(1);
    expect(computeLiveModelCount({ hp: 0, maxHp: 30, baseModels: 1 })).toBe(0);
  });

  it('returns proper plane dimensions across all unit classes and squad sizes', () => {
    const classes: Array<[UnitClass, number, number]> = [
      ['Signature', 1, 2.02],
      ['Goddess', 1, 1.38],
      ['Executive', 1, 1.24],
      ['Siege', 1, 1.16],
      ['Soldier', 3, 1.16],
      ['Tank', 2, 1.12],
      ['Death Fodder Token', 1, 1.06],
    ];
    for (const [cls, baseModels, expected] of classes) {
      const spec = getStandeePlaneSpec(cls, baseModels);
      expect(spec.width).toBeCloseTo(expected, 2);
      expect(spec.height).toBeCloseTo(expected, 2);
    }
  });

  it('renders strictly 1 standee mesh per unit regardless of baseModels or HP attrition', () => {
    const manager = new StandeeManager(4, () => 0);
    const units: Record<string, UnitInstance> = {
      sol3Full: makeUnit({ instanceId: 'sol3Full', defId: 'APP-SOL-1', unitClass: 'Soldier', baseModels: 3, hp: 20, maxHp: 20, x: 1, y: 1 }),
      sol3Two: makeUnit({ instanceId: 'sol3Two', defId: 'MET-CAV-3', unitClass: 'Fast Mover', baseModels: 3, hp: 12, maxHp: 20, x: 2, y: 1 }),
      sol3One: makeUnit({ instanceId: 'sol3One', defId: 'MIC-SOL-1', unitClass: 'Soldier', baseModels: 3, hp: 5, maxHp: 20, x: 3, y: 1 }),
      tnk2Full: makeUnit({ instanceId: 'tnk2Full', defId: 'APP-TNK-2', unitClass: 'Tank', baseModels: 2, hp: 24, maxHp: 24, x: 4, y: 1 }),
      tnk2One: makeUnit({ instanceId: 'tnk2One', defId: 'ALP-RNG-2', unitClass: 'Long Distance', baseModels: 2, hp: 10, maxHp: 24, x: 5, y: 1 }),
      sge1: makeUnit({ instanceId: 'sge1', defId: 'NIV-SGE-1', unitClass: 'Siege', baseModels: 1, hp: 22, maxHp: 22, x: 6, y: 1 }),
      exc1: makeUnit({ instanceId: 'exc1', defId: 'APP-EXC-1', unitClass: 'Executive', baseModels: 1, hp: 28, maxHp: 28, x: 7, y: 1 }),
      godNormal: makeUnit({ instanceId: 'godNormal', defId: 'APP-GOD-1', unitClass: 'Goddess', baseModels: 1, hp: 40, maxHp: 40, x: 8, y: 1, isHyperscale: false }),
      godHyper: makeUnit({ instanceId: 'godHyper', defId: 'MET-GOD-1', unitClass: 'Goddess', baseModels: 1, hp: 40, maxHp: 40, x: 9, y: 1, isHyperscale: true }),
      sig2x2: makeUnit({ instanceId: 'sig2x2', defId: 'APP-SIG-1', unitClass: 'Signature', footprint: '2x2', baseModels: 1, hp: 42, maxHp: 42, x: 1, y: 4 }),
    };

    const state = {
      phase: 'PLAYING',
      activePlayer: 'p1',
      units,
    } as unknown as GameState;

    manager.syncUnits({
      gameState: state,
      cols: 12,
      rows: 14,
      viewerPlayer: 'p1',
      selectedUnitId: 'sol3Full',
    });

    const stats = manager.getStandeeStats();
    expect(stats).toHaveLength(10);
    for (const s of stats) {
      expect(s.meshCount, `Unit ${s.instanceId} (${s.defId}) should render exactly 1 cutout plane`).toBe(1);
    }

    const byId = new Map(stats.map((s) => [s.instanceId, s]));
    expect(byId.get('sol3Full')?.liveModels).toBe(3);
    expect(byId.get('sol3Two')?.liveModels).toBe(2);
    expect(byId.get('sol3One')?.liveModels).toBe(1);
    expect(byId.get('tnk2Full')?.liveModels).toBe(2);
    expect(byId.get('tnk2One')?.liveModels).toBe(1);

    // Damage sol3Full down to 1/3 HP and re-sync: meshCount must STAY 1 while liveModels updates to 1
    units.sol3Full = { ...units.sol3Full, hp: 5 };
    manager.syncUnits({
      gameState: state,
      cols: 12,
      rows: 14,
      viewerPlayer: 'p1',
      selectedUnitId: 'sol3Full',
    });

    const updated = manager.getStandeeStats().find((s) => s.instanceId === 'sol3Full');
    expect(updated?.liveModels).toBe(1);
    expect(updated?.meshCount).toBe(1);

    manager.dispose();
  });

  it('verifies all 141 sprite_index.json entries resolve to existing asset files', () => {
    const publicDir = path.resolve(process.cwd(), 'public');
    const manifestPath = path.join(publicDir, 'data', 'sprite_index.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as {
      sprites: Record<string, Record<string, string>>;
    };
    const entries = Object.entries(manifest.sprites);
    expect(entries.length).toBe(141);
    for (const [unitId, variants] of entries) {
      for (const [variant, relPath] of Object.entries(variants)) {
        if (typeof relPath !== 'string') continue;
        const full = path.join(publicDir, relPath.replace(/^\/+/, ''));
        expect(fs.existsSync(full), `Missing sprite ${unitId}.${variant}: ${relPath}`).toBe(true);
      }
    }
  });

  it('scales standees uniformly smaller in top-down camera without squishing aspect ratio', () => {
    expect(getTopDownStandeeScale(0.06)).toBeCloseTo(0.94, 5);
    expect(getTopDownStandeeScale(0.56)).toBe(1);
    expect(getTopDownStandeeScale(1.02)).toBe(1);

    const manager = new StandeeManager(4, () => 0);
    const units: Record<string, UnitInstance> = {
      god: makeUnit({ instanceId: 'god', defId: 'APP-GOD-1', unitClass: 'Goddess', x: 2, y: 2 }),
      sig: makeUnit({ instanceId: 'sig', defId: 'APP-SIG-1', unitClass: 'Signature', footprint: '2x2', x: 4, y: 4 }),
    };
    const state = {
      phase: 'PLAYING',
      activePlayer: 'p1',
      units,
    } as unknown as GameState;

    manager.syncUnits({
      gameState: state,
      cols: 12,
      rows: 14,
      viewerPlayer: 'p1',
      selectedUnitId: null,
    });

    const visuals = (manager as unknown as {
      visuals: Map<string, { modelGroup: { scale: { x: number; y: number; z: number }; position: { x: number; z: number } } }>;
    }).visuals;

    manager.update(0.016, 0.5, 0, 0.06);
    for (const vis of visuals.values()) {
      expect(vis.modelGroup.scale.x).toBeCloseTo(0.94, 5);
      expect(vis.modelGroup.scale.y).toBeCloseTo(0.94, 5);
      expect(vis.modelGroup.scale.z).toBeCloseTo(0.94, 5);
    }

    manager.update(0.016, 0.5, -0.22, 0.56);
    for (const vis of visuals.values()) {
      expect(vis.modelGroup.scale.x).toBe(1);
      expect(vis.modelGroup.scale.y).toBe(1);
      expect(vis.modelGroup.scale.z).toBe(1);
      expect(vis.modelGroup.position.x).toBeCloseTo(0, 5);
      expect(vis.modelGroup.position.z).toBeCloseTo(0, 5);
    }

    manager.dispose();
  });
});
