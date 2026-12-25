import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as THREE from 'three';
import type { GameState, SpriteIndex, UnitInstance } from '../../src/core/types';
import { StandeeManager } from '../../src/render/StandeeManager';
import { TerrainBuilder } from '../../src/render/TerrainBuilder';
import {
  clearDecodedBattleImageCache,
  isBattleImageDecoded,
  preloadAndDecodeImage,
  prewarmMatchSprites,
} from '../../src/ui/battle/spritePreload';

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
    rect: vi.fn(),
    clip: vi.fn(),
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

class MockImage {
  public static instances: MockImage[] = [];
  public static requestedUrls: string[] = [];

  public crossOrigin: string | null = null;
  public decoding = 'auto';
  public complete = false;
  public naturalWidth = 0;
  public naturalHeight = 0;
  public width = 0;
  public height = 0;
  public onload: (() => void) | null = null;
  public onerror: (() => void) | null = null;
  private _src = '';

  constructor() {
    MockImage.instances.push(this);
  }

  public get src(): string {
    return this._src;
  }

  public set src(value: string) {
    this._src = value;
    MockImage.requestedUrls.push(value);
  }

  public decode(): Promise<void> {
    return Promise.resolve();
  }

  public triggerLoad(): void {
    this.complete = true;
    this.naturalWidth = 256;
    this.naturalHeight = 256;
    this.width = 256;
    this.height = 256;
    this.onload?.();
  }

  public static flushAll(): void {
    for (const img of MockImage.instances) {
      if (!img.complete && img.src) {
        img.triggerLoad();
      }
    }
  }

  public static reset(): void {
    MockImage.instances = [];
    MockImage.requestedUrls = [];
  }
}

const TEST_SPRITE_INDEX: SpriteIndex = {
  schema_version: '1.0',
  sprites: {
    'APP-SOL-1': {
      idle: 'assets/sprites/APP-SOL-1.webp',
      attack: 'assets/sprites/atk_APP-SOL-1.webp',
      reaction: 'assets/sprites/rct_APP-SOL-1.webp',
    },
    'APP-GOD-1': {
      idle: 'assets/sprites/goddess_appla_human.webp',
      attack: 'assets/sprites/goddess_appla_human_atk.webp',
      reaction: 'assets/sprites/goddess_appla_human_rct.webp',
      hyperscaleIdle: 'assets/sprites/goddess_appla_hyper.webp',
      hyperscaleAttack: 'assets/sprites/goddess_appla_hyper_atk.webp',
      hyperscaleReaction: 'assets/sprites/goddess_appla_hyper_rct.webp',
      hyperscaleCutin: 'assets/sprites/cutin_appla.webp',
    },
    'MIC-GOD-1': {
      idle: 'assets/sprites/goddess_micro_human.webp',
      attack: 'assets/sprites/goddess_micro_human_atk.webp',
      reaction: 'assets/sprites/goddess_micro_human_rct.webp',
      hyperscaleIdle: 'assets/sprites/goddess_micro_hyper.webp',
      hyperscaleAttack: 'assets/sprites/goddess_micro_hyper_atk.webp',
      hyperscaleReaction: 'assets/sprites/goddess_micro_hyper_rct.webp',
      hyperscaleCutin: 'assets/sprites/cutin_micro.webp',
    },
    'ALP-GOD-1': {
      idle: 'assets/sprites/goddess_alpha_human.webp',
      attack: 'assets/sprites/goddess_alpha_human_atk.webp',
      reaction: 'assets/sprites/goddess_alpha_human_rct.webp',
      hyperscaleIdle: 'assets/sprites/goddess_alpha_hyper.webp',
      hyperscaleAttack: 'assets/sprites/goddess_alpha_hyper_atk.webp',
      hyperscaleReaction: 'assets/sprites/goddess_alpha_hyper_rct.webp',
      hyperscaleCutin: 'assets/sprites/cutin_alpha.webp',
    },
    'NIV-SOL-1': {
      idle: 'assets/sprites/NIV-SOL-1.webp',
      attack: 'assets/sprites/atk_NIV-SOL-1.webp',
      reaction: 'assets/sprites/rct_NIV-SOL-1.webp',
    },
    'NIV-GOD-1': {
      idle: 'assets/sprites/goddess_nivi_human.webp',
      attack: 'assets/sprites/goddess_nivi_human_atk.webp',
      reaction: 'assets/sprites/goddess_nivi_human_rct.webp',
      hyperscaleIdle: 'assets/sprites/goddess_nivi_hyper.webp',
      hyperscaleAttack: 'assets/sprites/goddess_nivi_hyper_atk.webp',
      hyperscaleReaction: 'assets/sprites/goddess_nivi_hyper_rct.webp',
      hyperscaleCutin: 'assets/sprites/cutin_nivi.webp',
    },
    'NIV-SIG-1': {
      idle: 'assets/sprites/NIV-SIG-1.webp',
      attack: 'assets/sprites/atk_NIV-SIG-1.webp',
      reaction: 'assets/sprites/rct_NIV-SIG-1.webp',
    },
    'MET-GOD-1': {
      idle: 'assets/sprites/goddess_metty_human.webp',
      attack: 'assets/sprites/goddess_metty_human_atk.webp',
      reaction: 'assets/sprites/goddess_metty_human_rct.webp',
      hyperscaleIdle: 'assets/sprites/goddess_metty_hyper.webp',
      hyperscaleAttack: 'assets/sprites/goddess_metty_hyper_atk.webp',
      hyperscaleReaction: 'assets/sprites/goddess_metty_hyper_rct.webp',
      hyperscaleCutin: 'assets/sprites/cutin_metty.webp',
    },
    'MET-SOL-1': {
      idle: 'assets/sprites/MET-SOL-1.webp',
      attack: 'assets/sprites/atk_MET-SOL-1.webp',
      reaction: 'assets/sprites/rct_MET-SOL-1.webp',
    },
    'MET-TOK-1': {
      idle: 'assets/sprites/MET-TOK-1.webp',
      attack: 'assets/sprites/atk_MET-TOK-1.webp',
      reaction: 'assets/sprites/rct_MET-TOK-1.webp',
    },
  },
};

function makeUnit(overrides: Partial<UnitInstance>): UnitInstance {
  return {
    instanceId: overrides.instanceId ?? 'u_test',
    defId: overrides.defId ?? 'APP-SOL-1',
    name: overrides.name ?? 'Test Unit',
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

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('StandeeManager eager prewarm & Forecast of War zero-placeholder reveal', () => {
  const originalDocument = globalThis.document;
  const originalImage = globalThis.Image;
  let canvasCreateCount = 0;

  beforeEach(() => {
    canvasCreateCount = 0;
    MockImage.reset();
    clearDecodedBattleImageCache();
    (globalThis as unknown as { Image: typeof MockImage }).Image = MockImage;
    (globalThis as unknown as { document: unknown }).document = {
      createElement: (tag: string) => {
        if (tag === 'canvas') {
          canvasCreateCount += 1;
          return makeStubCanvas();
        }
        return {};
      },
    };
  });

  afterEach(() => {
    clearDecodedBattleImageCache();
    (globalThis as unknown as { document: unknown }).document = originalDocument;
    (globalThis as unknown as { Image: unknown }).Image = originalImage;
  });

  it('prewarms fogged/non-visible enemy units and Goddess hyperscaleIdle immediately on syncUnits() so reveal has 0 fallback renders', async () => {
    const gpuUploadedTextures: THREE.Texture[] = [];
    const manager = new StandeeManager(
      4,
      () => 0,
      undefined,
      (tex) => gpuUploadedTextures.push(tex)
    );
    manager.setSpriteIndex(TEST_SPRITE_INDEX);

    const units: Record<string, UnitInstance> = {
      p1_sol: makeUnit({ instanceId: 'p1_sol', defId: 'APP-SOL-1', owner: 'p1', faction: 'Appla', unitClass: 'Soldier', x: 2, y: 11 }),
      p1_god: makeUnit({ instanceId: 'p1_god', defId: 'APP-GOD-1', owner: 'p1', faction: 'Appla', unitClass: 'Goddess', baseModels: 1, x: 5, y: 11 }),
      p2_sol: makeUnit({ instanceId: 'p2_sol', defId: 'NIV-SOL-1', owner: 'p2', faction: 'Nivi', unitClass: 'Soldier', x: 2, y: 2 }),
      p2_god: makeUnit({ instanceId: 'p2_god', defId: 'NIV-GOD-1', owner: 'p2', faction: 'Nivi', unitClass: 'Goddess', baseModels: 1, x: 5, y: 2 }),
      p2_sig: makeUnit({ instanceId: 'p2_sig', defId: 'NIV-SIG-1', owner: 'p2', faction: 'Nivi', unitClass: 'Signature', footprint: '2x2', baseModels: 1, x: 8, y: 2 }),
    };

    const state = {
      matchId: 'fow-match-1',
      phase: 'PLAYING',
      activePlayer: 'p1',
      units,
    } as unknown as GameState;

    // Forecast of War: only P1 units are visible; all 3 P2 enemy units are fogged!
    const foggedVisibleIds = new Set(['p1_sol', 'p1_god']);
    manager.syncUnits({
      gameState: state,
      cols: 12,
      rows: 14,
      viewerPlayer: 'p1',
      selectedUnitId: null,
      visibleUnitIds: foggedVisibleIds,
    });

    // Only P1's 2 units should be rendered on board right now
    expect(manager.getStandeeStats()).toHaveLength(2);

    // ALL 5 units' idle sprites + BOTH Goddesses' hyperscaleIdle (7 total) must ALREADY be tracked & loading!
    const beforeLoad = manager.getPrewarmStats();
    expect(beforeLoad.trackedKeys).toBe(7);
    expect(beforeLoad.pendingKeys).toBe(7);
    expect(beforeLoad.loadedKeys).toBe(0);

    // Confirm fogged enemies AND both Goddess hyperscaleIdle were requested immediately (and NOT MET-TOK-1)
    expect(MockImage.requestedUrls.some((u) => u.endsWith('NIV-SOL-1.webp'))).toBe(true);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('goddess_nivi_human.webp'))).toBe(true);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('goddess_nivi_hyper.webp'))).toBe(true);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('NIV-SIG-1.webp'))).toBe(true);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('goddess_appla_hyper.webp'))).toBe(true);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('MET-TOK-1.webp'))).toBe(false);

    // Complete async image decode while enemies are STILL in the fog
    MockImage.flushAll();
    await flushMicrotasks();

    const warmedStats = manager.getPrewarmStats();
    expect(warmedStats.trackedKeys).toBe(7);
    expect(warmedStats.loadedKeys).toBe(7);
    expect(warmedStats.pendingKeys).toBe(0);
    expect(gpuUploadedTextures).toHaveLength(7);

    const fallbacksBeforeReveal = warmedStats.fallbackRenders;
    const fetchCountBeforeReveal = MockImage.requestedUrls.length;

    // Now reveal ALL fogged enemy units in Forecast of War!
    const revealedVisibleIds = new Set(['p1_sol', 'p1_god', 'p2_sol', 'p2_god', 'p2_sig']);
    manager.syncUnits({
      gameState: state,
      cols: 12,
      rows: 14,
      viewerPlayer: 'p1',
      selectedUnitId: null,
      visibleUnitIds: revealedVisibleIds,
    });

    expect(manager.getStandeeStats()).toHaveLength(5);
    const afterReveal = manager.getPrewarmStats();
    // Zero placeholder flash on enemy reveal and zero duplicate network fetches!
    expect(afterReveal.fallbackRenders).toBe(fallbacksBeforeReveal);
    expect(MockImage.requestedUrls.length).toBe(fetchCountBeforeReveal);

    manager.dispose();
  });

  it('prewarms Metty hyperscaleIdle AND MET-TOK-1 whenever Metty is in the match (even when fogged)', async () => {
    const manager = new StandeeManager(4, () => 0);
    manager.setSpriteIndex(TEST_SPRITE_INDEX);

    const units: Record<string, UnitInstance> = {
      p1_sol: makeUnit({ instanceId: 'p1_sol', defId: 'APP-SOL-1', owner: 'p1', faction: 'Appla', x: 2, y: 11 }),
      p2_metty: makeUnit({ instanceId: 'p2_metty', defId: 'MET-GOD-1', owner: 'p2', faction: 'Metty', unitClass: 'Goddess', baseModels: 1, x: 5, y: 1 }),
      p2_met_sol: makeUnit({ instanceId: 'p2_met_sol', defId: 'MET-SOL-1', owner: 'p2', faction: 'Metty', x: 6, y: 1 }),
    };

    const state = {
      matchId: 'fow-metty-match',
      phase: 'PLAYING',
      activePlayer: 'p1',
      units,
    } as unknown as GameState;

    // Metty and her army are completely hidden in fog
    manager.syncUnits({
      gameState: state,
      cols: 12,
      rows: 14,
      viewerPlayer: 'p1',
      selectedUnitId: null,
      visibleUnitIds: new Set(['p1_sol']),
    });

    // APP-SOL-1, MET-GOD-1, MET-GOD-1 hyper, MET-SOL-1, and MET-TOK-1 = 5 keys
    const stats = manager.getPrewarmStats();
    expect(stats.trackedKeys).toBe(5);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('goddess_metty_human.webp'))).toBe(true);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('goddess_metty_hyper.webp'))).toBe(true);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('MET-SOL-1.webp'))).toBe(true);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('MET-TOK-1.webp'))).toBe(true);

    MockImage.flushAll();
    await flushMicrotasks();

    // Summon a Mini-Daemon token and transform Metty into Hyperscale: zero fallback renders!
    const fallbacksBefore = manager.getPrewarmStats().fallbackRenders;
    units.p2_metty = { ...units.p2_metty, isHyperscale: true };
    units.p2_tok = makeUnit({
      instanceId: 'p2_tok',
      defId: 'MET-TOK-1',
      owner: 'p2',
      faction: 'Metty',
      unitClass: 'Death Fodder Token',
      baseModels: 1,
      x: 4,
      y: 2,
    });

    manager.syncUnits({
      gameState: state,
      cols: 12,
      rows: 14,
      viewerPlayer: 'p1',
      selectedUnitId: null,
      visibleUnitIds: new Set(['p1_sol', 'p2_metty', 'p2_met_sol', 'p2_tok']),
    });

    expect(manager.getPrewarmStats().fallbackRenders).toBe(fallbacksBefore);
    manager.dispose();
  });

  it('triggers prewarming immediately when setSpriteIndex() receives manifest after syncUnits() already saw gameState', () => {
    const manager = new StandeeManager(4, () => 0);

    const state = {
      matchId: 'late-manifest-match',
      phase: 'DEPLOY',
      activePlayer: 'p1',
      players: {
        p1: { id: 'p1', faction: 'Appla', goddessId: 'APP-GOD-1', draftUnitIds: ['APP-SOL-1'] },
        p2: { id: 'p2', faction: 'Metty', goddessId: 'MET-GOD-1', draftUnitIds: ['MET-SOL-1'] },
      },
      units: {},
    } as unknown as GameState;

    // Sync before sprite index is available
    manager.syncUnits({
      gameState: state,
      cols: 12,
      rows: 14,
      viewerPlayer: 'p1',
      selectedUnitId: null,
      visibleUnitIds: new Set(),
    });
    expect(manager.getPrewarmStats().trackedKeys).toBe(0);

    // Manifest arrives -> must immediately prewarm all drafted + goddess + hyperscale + MET-TOK-1 sprites!
    manager.setSpriteIndex(TEST_SPRITE_INDEX);

    const stats = manager.getPrewarmStats();
    // APP-GOD-1 (idle + hyper), APP-SOL-1, MET-GOD-1 (idle + hyper), MET-SOL-1, MET-TOK-1 = 7
    expect(stats.trackedKeys).toBe(7);
    expect(stats.fallbackRenders).toBe(0);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('MET-TOK-1.webp'))).toBe(true);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('goddess_metty_hyper.webp'))).toBe(true);

    manager.dispose();
  });

  it('prewarmMatchSprites starts idle/hyperscaleIdle/MET-TOK-1 immediately and StandeeManager reuses decoded images synchronously with 0 double-fetches and 0 fallback renders', async () => {
    prewarmMatchSprites(
      [
        { defId: 'APP-SOL-1', faction: 'Appla' },
        { defId: 'APP-GOD-1', faction: 'Appla' },
        { defId: 'MET-GOD-1', faction: 'Metty' },
      ],
      TEST_SPRITE_INDEX
    );

    // Must start IMMEDIATELY (synchronously, zero setTimeout / requestIdleCallback delay)
    expect(MockImage.requestedUrls.some((u) => u.endsWith('APP-SOL-1.webp'))).toBe(true);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('goddess_appla_human.webp'))).toBe(true);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('goddess_appla_hyper.webp'))).toBe(true);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('goddess_metty_human.webp'))).toBe(true);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('goddess_metty_hyper.webp'))).toBe(true);
    expect(MockImage.requestedUrls.some((u) => u.endsWith('MET-TOK-1.webp'))).toBe(true);

    MockImage.flushAll();
    await flushMicrotasks();

    const fetchesAfterPrewarm = MockImage.requestedUrls.length;

    // Now mount StandeeManager: it should synchronously reuse decoded HTMLImageElements!
    const manager = new StandeeManager(4, () => 0);
    manager.setSpriteIndex(TEST_SPRITE_INDEX);

    const state = {
      matchId: 'reuse-cache-match',
      phase: 'PLAYING',
      activePlayer: 'p1',
      units: {
        p1_sol: makeUnit({ instanceId: 'p1_sol', defId: 'APP-SOL-1', owner: 'p1', faction: 'Appla', x: 2, y: 11 }),
        p1_god: makeUnit({ instanceId: 'p1_god', defId: 'APP-GOD-1', owner: 'p1', faction: 'Appla', unitClass: 'Goddess', baseModels: 1, x: 5, y: 11 }),
        p2_god: makeUnit({ instanceId: 'p2_god', defId: 'MET-GOD-1', owner: 'p2', faction: 'Metty', unitClass: 'Goddess', baseModels: 1, x: 5, y: 2 }),
      },
    } as unknown as GameState;

    manager.syncUnits({
      gameState: state,
      cols: 12,
      rows: 14,
      viewerPlayer: 'p1',
      selectedUnitId: null,
      visibleUnitIds: new Set(['p1_sol', 'p1_god', 'p2_god']),
    });

    const stats = manager.getPrewarmStats();
    expect(stats.trackedKeys).toBe(6);
    expect(stats.loadedKeys).toBe(6);
    expect(stats.pendingKeys).toBe(0);
    expect(stats.fallbackRenders).toBe(0);
    // Zero duplicate Image fetches!
    expect(MockImage.requestedUrls.length).toBe(fetchesAfterPrewarm);

    manager.dispose();
  });

  it('TerrainBuilder reuses hover bracket canvas texture across tile hovers without rebuilding tile overlays', () => {
    const tb = new TerrainBuilder(4);
    const reachable = [
      { x: 1, y: 1 },
      { x: 1, y: 2 },
      { x: 2, y: 1 },
    ];
    const attackable = [{ x: 3, y: 3 }];

    tb.updateOverlays({
      reachableTiles: reachable,
      attackableTiles: attackable,
      deployZones: [],
      hoveredTile: { x: 1, y: 1 },
      previewPath: [],
      pendingDeployUnit: null,
      viewerPlayer: 'p1',
    });

    const canvasesAfterFirstHover = canvasCreateCount;
    expect(canvasesAfterFirstHover).toBe(2);

    // Move mouse across 15 different tiles: must create ZERO additional canvas textures!
    for (let i = 0; i < 15; i++) {
      tb.updateOverlays({
        reachableTiles: reachable,
        attackableTiles: attackable,
        deployZones: [],
        hoveredTile: { x: i % 10, y: (i * 3) % 10 },
        previewPath: [],
        pendingDeployUnit: null,
        viewerPlayer: 'p1',
      });
    }

    expect(canvasCreateCount).toBe(canvasesAfterFirstHover);
    tb.dispose();
  });

  it('survives long main-thread shader-compile stalls (>6s) without dropping img.onload or blacklisting standee textures', async () => {
    vi.useFakeTimers();
    try {
      // Simulate a blocking UI gate timing out at 3000ms alongside untimed prewarmMatchSprites + StandeeManager
      const modalGatePromise = preloadAndDecodeImage('assets/sprites/NIV-SOL-1.webp', 3000);
      prewarmMatchSprites(
        [
          { defId: 'APP-SOL-1', faction: 'Appla' },
          { defId: 'NIV-SOL-1', faction: 'Nivi' },
          { defId: 'NIV-GOD-1', faction: 'Nivi' },
        ],
        TEST_SPRITE_INDEX
      );

      const manager = new StandeeManager(4, () => 0);
      manager.setSpriteIndex(TEST_SPRITE_INDEX);

      const units: Record<string, UnitInstance> = {
        p1_sol: makeUnit({ instanceId: 'p1_sol', defId: 'APP-SOL-1', owner: 'p1', faction: 'Appla', x: 2, y: 11 }),
        p2_sol: makeUnit({ instanceId: 'p2_sol', defId: 'NIV-SOL-1', owner: 'p2', faction: 'Nivi', x: 2, y: 2 }),
        p2_god: makeUnit({ instanceId: 'p2_god', defId: 'NIV-GOD-1', owner: 'p2', faction: 'Nivi', unitClass: 'Goddess', baseModels: 1, x: 5, y: 2 }),
      };
      const state = {
        matchId: 'stall-resilience-match',
        phase: 'PLAYING',
        activePlayer: 'p1',
        units,
      } as unknown as GameState;

      // Sync while P2 units are fogged
      manager.syncUnits({
        gameState: state,
        cols: 12,
        rows: 14,
        viewerPlayer: 'p1',
        selectedUnitId: null,
        visibleUnitIds: new Set(['p1_sol']),
      });

      // Advance fake timers by 15s (simulating heavy SwiftShader shader compile blocking main thread)
      await vi.advanceTimersByTimeAsync(15000);

      // Blocking 3s modal caller safely resolved false so UI never hangs...
      await expect(modalGatePromise).resolves.toBe(false);

      // ...but StandeeManager did NOT abort or blacklist ANY prewarming sprite!
      const duringStall = manager.getPrewarmStats();
      expect(duringStall.trackedKeys).toBe(4);
      expect(duringStall.pendingKeys).toBe(4);
      expect(duringStall.loadedKeys).toBe(0);

      // Main thread unblocks at t=15s and browser dispatches img.onload for all HTTP 200 images
      MockImage.flushAll();
      await flushMicrotasks();

      expect(isBattleImageDecoded('assets/sprites/NIV-SOL-1.webp')).toBe(true);
      const afterUnblock = manager.getPrewarmStats();
      expect(afterUnblock.trackedKeys).toBe(4);
      expect(afterUnblock.loadedKeys).toBe(4);
      expect(afterUnblock.pendingKeys).toBe(0);

      // Reveal fogged enemies now: ZERO fallback renders!
      const fallbacksBeforeReveal = afterUnblock.fallbackRenders;
      manager.syncUnits({
        gameState: state,
        cols: 12,
        rows: 14,
        viewerPlayer: 'p1',
        selectedUnitId: null,
        visibleUnitIds: new Set(['p1_sol', 'p2_sol', 'p2_god']),
      });
      expect(manager.getPrewarmStats().fallbackRenders).toBe(fallbacksBeforeReveal);

      manager.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('prewarms hyperscaleReaction alongside hyperscaleAttack and hyperscaleCutin for all 5 Goddesses', async () => {
    vi.useFakeTimers();
    try {
      prewarmMatchSprites(
        [
          { defId: 'APP-GOD-1', faction: 'Appla' },
          { defId: 'MIC-GOD-1', faction: 'Micro' },
          { defId: 'ALP-GOD-1', faction: 'Alpha' },
          { defId: 'MET-GOD-1', faction: 'Metty' },
          { defId: 'NIV-GOD-1', faction: 'Nivi' },
        ],
        TEST_SPRITE_INDEX
      );

      // Advance past secondaryUrls scheduling (30ms setTimeout / requestIdleCallback)
      await vi.advanceTimersByTimeAsync(300);

      const expectedHyperReactions = [
        'goddess_appla_hyper_rct.webp',
        'goddess_micro_hyper_rct.webp',
        'goddess_alpha_hyper_rct.webp',
        'goddess_metty_hyper_rct.webp',
        'goddess_nivi_hyper_rct.webp',
      ];
      for (const file of expectedHyperReactions) {
        expect(MockImage.requestedUrls.some((u) => u.endsWith(file))).toBe(true);
      }

      MockImage.flushAll();
      await flushMicrotasks();

      for (const file of expectedHyperReactions) {
        expect(isBattleImageDecoded(`assets/sprites/${file}`)).toBe(true);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('prewarms human-form reaction alongside attack for all 5 Goddesses', async () => {
    vi.useFakeTimers();
    try {
      prewarmMatchSprites(
        [
          { defId: 'APP-GOD-1', faction: 'Appla' },
          { defId: 'MIC-GOD-1', faction: 'Micro' },
          { defId: 'ALP-GOD-1', faction: 'Alpha' },
          { defId: 'MET-GOD-1', faction: 'Metty' },
          { defId: 'NIV-GOD-1', faction: 'Nivi' },
        ],
        TEST_SPRITE_INDEX
      );

      // Advance past secondaryUrls scheduling (30ms setTimeout / requestIdleCallback)
      await vi.advanceTimersByTimeAsync(300);

      const expectedHumanReactions = [
        'goddess_appla_human_rct.webp',
        'goddess_micro_human_rct.webp',
        'goddess_alpha_human_rct.webp',
        'goddess_metty_human_rct.webp',
        'goddess_nivi_human_rct.webp',
      ];
      for (const file of expectedHumanReactions) {
        expect(MockImage.requestedUrls.some((u) => u.endsWith(file))).toBe(true);
      }

      MockImage.flushAll();
      await flushMicrotasks();

      for (const file of expectedHumanReactions) {
        expect(isBattleImageDecoded(`assets/sprites/${file}`)).toBe(true);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
