import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getUnitCoverStatus, isUnitVisibleToPlayer } from '../../src/core/fow';
import type { GameState, TileType, UnitInstance } from '../../src/core/types';
import { StandeeManager } from '../../src/render/StandeeManager';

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
    baseModels: overrides.baseModels ?? 1,
    cost: overrides.cost ?? 3,
    alive: overrides.alive ?? true,
    hasMovedThisTurn: false,
    hasActedThisTurn: false,
    hasActivatedThisTurn: false,
    isHyperscale: overrides.isHyperscale ?? false,
    hiddenByTwoDrive: overrides.hiddenByTwoDrive ?? false,
    revealedByPaidHype: overrides.revealedByPaidHype ?? false,
    shadowbanned: overrides.shadowbanned ?? false,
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

function makeState(params: {
  fogOfWarActive: boolean;
  tiles?: TileType[][];
  units: Record<string, UnitInstance>;
  enableV11Terrain?: boolean;
}): GameState {
  const cols = 12;
  const rows = 12;
  const tiles =
    params.tiles ??
    Array.from({ length: rows }, () => Array.from({ length: cols }, () => 'plain' as TileType));
  return {
    matchId: 'test_cover_badges',
    mapId: 'medium_cloud_campus',
    phase: 'PLAYING',
    activePlayer: 'p1',
    cols,
    rows,
    flanks: [0, 1, 2],
    flankColumns: [
      [0, 3],
      [4, 7],
      [8, 11],
    ],
    rules: {
      fogOfWarActive: params.fogOfWarActive,
      enableV11Terrain: params.enableV11Terrain ?? true,
      neutralMarketMode: false,
    },
    tiles,
    exchangePoints: [],
    globalEffects: [],
    highGroundStructures: {},
    players: {
      p1: {
        id: 'p1',
        faction: 'Appla',
        flankCp: [0, 0, 0],
        nextTurnBonusCp: [0, 0, 0],
        nextTurnSiphonedCp: [0, 0, 0],
        draftUnitIds: [],
        webCrawlingEnteredUnitIds: [],
        proPilotPromptPending: null,
      },
      p2: {
        id: 'p2',
        faction: 'Micro',
        flankCp: [0, 0, 0],
        nextTurnBonusCp: [0, 0, 0],
        nextTurnSiphonedCp: [0, 0, 0],
        draftUnitIds: [],
        webCrawlingEnteredUnitIds: [],
        proPilotPromptPending: null,
      },
    },
    units: params.units,
    events: [],
    winner: null,
  } as unknown as GameState;
}

describe('v1.20.2 Diegetic Cover & Hidden status badges', () => {
  const iconDir = path.resolve(process.cwd(), 'public/assets/tiles/production/icons');

  it('ships valid 128x128 transparent WebP and PNG badge assets matching high_ground_badge', () => {
    for (const base of ['hidden_cover_badge', 'cover_shield_badge']) {
      const pngPath = path.join(iconDir, `${base}.png`);
      const webpPath = path.join(iconDir, `${base}.webp`);
      expect(fs.existsSync(pngPath), `${base}.png missing`).toBe(true);
      expect(fs.existsSync(webpPath), `${base}.webp missing`).toBe(true);

      const png = fs.readFileSync(pngPath);
      expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      const width = png.readUInt32BE(16);
      const height = png.readUInt32BE(20);
      const colorType = png.readUInt8(25);
      expect(width).toBe(128);
      expect(height).toBe(128);
      expect(colorType).toBe(6); // RGBA

      const webp = fs.readFileSync(webpPath);
      expect(webp.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(webp.subarray(8, 12).toString('ascii')).toBe('WEBP');
      expect(webp.length).toBeGreaterThan(1000);
    }
  });

  it('evaluates getUnitCoverStatus accurately across plain, dead, Open Market, and Forecast of War', () => {
    const tiles = Array.from({ length: 12 }, () => Array.from({ length: 12 }, () => 'plain' as TileType));
    tiles[3][3] = 'grove';
    tiles[4][5] = 'rubble';
    tiles[2][2] = 'road';
    tiles[6][6] = 'exchange_point';
    tiles[8][8] = 'high_ground';

    const uPlain = makeUnit({ instanceId: 'plain', owner: 'p1', x: 1, y: 1 });
    const uRoad = makeUnit({ instanceId: 'road', owner: 'p1', x: 2, y: 2 });
    const uEp = makeUnit({ instanceId: 'ep', owner: 'p1', x: 6, y: 6 });
    const uHg = makeUnit({ instanceId: 'hg', owner: 'p1', x: 8, y: 8 });
    const uGrove = makeUnit({ instanceId: 'grove', owner: 'p1', x: 3, y: 3 });
    const uRubble = makeUnit({ instanceId: 'rubble', owner: 'p1', x: 5, y: 4 });
    const uDeadGrove = makeUnit({ instanceId: 'dead', owner: 'p1', x: 3, y: 3, alive: false, hp: 0 });
    const p2Far = makeUnit({ instanceId: 'p2_far', owner: 'p2', x: 10, y: 10 });

    const openState = makeState({
      fogOfWarActive: false,
      tiles,
      units: { uPlain, uRoad, uEp, uHg, uGrove, uRubble, uDeadGrove, p2Far },
    });
    expect(getUnitCoverStatus(openState, uPlain)).toBe('none');
    expect(getUnitCoverStatus(openState, uRoad)).toBe('none');
    expect(getUnitCoverStatus(openState, uEp)).toBe('none');
    expect(getUnitCoverStatus(openState, uHg)).toBe('none');
    expect(getUnitCoverStatus(openState, uDeadGrove)).toBe('none');
    expect(getUnitCoverStatus(openState, uGrove)).toBe('cover');
    expect(getUnitCoverStatus(openState, uRubble)).toBe('cover');

    // Collapsed high-ground becomes rubble -> grants cover
    tiles[8][8] = 'rubble';
    expect(getUnitCoverStatus(openState, uHg)).toBe('cover');

    // Forecast of War: hidden while enemies are >= 2 tiles away
    const fowState = makeState({
      fogOfWarActive: true,
      tiles,
      units: { uGrove, uRubble, p2Far },
    });
    expect(isUnitVisibleToPlayer(fowState, 'p2', uGrove)).toBe(false);
    expect(getUnitCoverStatus(fowState, uGrove)).toBe('hidden');
    expect(isUnitVisibleToPlayer(fowState, 'p2', uRubble)).toBe(false);
    expect(getUnitCoverStatus(fowState, uRubble)).toBe('hidden');

    // Enemy moves to Manhattan distance 2 -> still hidden
    fowState.units.p2Far = makeUnit({ instanceId: 'p2_far', owner: 'p2', x: 3, y: 5 });
    expect(isUnitVisibleToPlayer(fowState, 'p2', uGrove)).toBe(false);
    expect(getUnitCoverStatus(fowState, uGrove)).toBe('hidden');

    // Enemy moves adjacent (Manhattan distance 1) -> revealed and swaps to 'cover'
    fowState.units.p2Far = makeUnit({ instanceId: 'p2_far', owner: 'p2', x: 3, y: 4 });
    expect(isUnitVisibleToPlayer(fowState, 'p2', uGrove)).toBe(true);
    expect(getUnitCoverStatus(fowState, uGrove)).toBe('cover');
    // Spotted enemy in rubble next to p2Far (dist = 2 to (5,4)) stays hidden; move p2 to (4,4) -> spotted!
    expect(getUnitCoverStatus(fowState, uRubble)).toBe('hidden');
    fowState.units.p2Far = makeUnit({ instanceId: 'p2_far', owner: 'p2', x: 4, y: 4 });
    expect(isUnitVisibleToPlayer(fowState, 'p2', uRubble)).toBe(true);
    expect(getUnitCoverStatus(fowState, uRubble)).toBe('cover');

    // Enemy moves back out of adjacent range -> immediately re-evaluates to 'hidden'
    fowState.units.p2Far = makeUnit({ instanceId: 'p2_far', owner: 'p2', x: 10, y: 10 });
    expect(isUnitVisibleToPlayer(fowState, 'p2', uGrove)).toBe(false);
    expect(getUnitCoverStatus(fowState, uGrove)).toBe('hidden');

    // Unit leaves grove onto plain -> immediately 'none'
    fowState.units.uGrove = makeUnit({ instanceId: 'grove', owner: 'p1', x: 1, y: 1 });
    expect(getUnitCoverStatus(fowState, fowState.units.uGrove)).toBe('none');

    // 2x2 Signature straddling 1 grove tile behaves consistently with isUnitVisibleToPlayer
    const sig = makeUnit({
      instanceId: 'sig',
      defId: 'APP-SIG-1',
      unitClass: 'Signature',
      footprint: '2x2',
      owner: 'p1',
      x: 2,
      y: 2, // occupies (2,2),(3,2),(2,3),(3,3) -> (3,3) is grove!
    });
    const sigState = makeState({
      fogOfWarActive: true,
      tiles,
      units: { sig, p2Far },
    });
    // Signature has 3 plain tiles visible to p2 within vision radius 3 only if p2 is close;
    // when p2 is far (10,10), none of the 4 tiles is visible -> hidden
    expect(isUnitVisibleToPlayer(sigState, 'p2', sig)).toBe(false);
    expect(getUnitCoverStatus(sigState, sig)).toBe('hidden');
    // When p2 moves within vision of a plain corner (e.g. (2,5), dist=2 to (2,3)), sig is revealed -> 'cover'
    sigState.units.p2Far = makeUnit({ instanceId: 'p2_far', owner: 'p2', x: 2, y: 5 });
    expect(isUnitVisibleToPlayer(sigState, 'p2', sig)).toBe(true);
    expect(getUnitCoverStatus(sigState, sig)).toBe('cover');
  });

  describe('StandeeManager coverBadgeSprite integration', () => {
    const originalDocument = globalThis.document;
    const loadedUrls: Array<{ url: string; tex: THREE.Texture }> = [];

    beforeEach(() => {
      loadedUrls.length = 0;
      (globalThis as unknown as { document: unknown }).document = {
        createElement: (tag: string) => (tag === 'canvas' ? makeStubCanvas() : {}),
        createElementNS: () => ({}),
      };
      vi.spyOn(THREE.TextureLoader.prototype, 'load').mockImplementation((url: string) => {
        const tex = new THREE.Texture();
        tex.name = url;
        loadedUrls.push({ url, tex });
        return tex;
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
      (globalThis as unknown as { document: unknown }).document = originalDocument;
    });

    it('swaps eye/shield textures, aligns above HP bar across 0/90/180/270 and Top-Down, splits beside HG badge, and hides on TwoDrive mask', () => {
      const manager = new StandeeManager(4, () => 0);
      const hiddenTex = loadedUrls.find((e) => e.url.includes('hidden_cover_badge.webp'))?.tex;
      const shieldTex = loadedUrls.find((e) => e.url.includes('cover_shield_badge.webp'))?.tex;
      expect(hiddenTex).toBeDefined();
      expect(shieldTex).toBeDefined();

      const tiles = Array.from({ length: 12 }, () => Array.from({ length: 12 }, () => 'plain' as TileType));
      tiles[3][3] = 'grove';
      tiles[5][5] = 'high_ground';
      tiles[5][6] = 'grove';

      const units: Record<string, UnitInstance> = {
        uPlain: makeUnit({ instanceId: 'uPlain', owner: 'p1', x: 1, y: 1 }),
        uGrove: makeUnit({ instanceId: 'uGrove', owner: 'p1', x: 3, y: 3 }),
        uEnemyTwoDrive: makeUnit({
          instanceId: 'uEnemyTwoDrive',
          owner: 'p2',
          x: 9,
          y: 9,
          hiddenByTwoDrive: true,
          revealedByPaidHype: false,
        }),
        uSigBoth: makeUnit({
          instanceId: 'uSigBoth',
          defId: 'APP-SIG-1',
          unitClass: 'Signature',
          footprint: '2x2',
          owner: 'p1',
          x: 5,
          y: 5, // overlaps high_ground (5,5) AND grove (6,5)
        }),
        uFarP2: makeUnit({ instanceId: 'uFarP2', owner: 'p2', x: 10, y: 10 }),
      };

      const state = makeState({ fogOfWarActive: true, tiles, units });
      manager.syncUnits({
        gameState: state,
        cols: 12,
        rows: 12,
        viewerPlayer: 'p1',
        selectedUnitId: null,
      });

      const visuals = (manager as unknown as {
        visuals: Map<
          string,
          {
            badgeSprite: THREE.Sprite;
            hgBadgeSprite: THREE.Sprite;
            coverBadgeSprite: THREE.Sprite;
            coverBadgeMat: THREE.SpriteMaterial;
          }
        >;
      }).visuals;

      // Plain unit: hidden
      expect(visuals.get('uPlain')!.coverBadgeSprite.visible).toBe(false);
      // TwoDrive-masked enemy: never leaks cover badge
      expect(visuals.get('uEnemyTwoDrive')!.coverBadgeSprite.visible).toBe(false);

      // Grove unit under FoW with no adjacent enemy: eye texture
      const groveVis = visuals.get('uGrove')!;
      expect(groveVis.coverBadgeSprite.visible).toBe(true);
      expect(groveVis.coverBadgeMat.depthTest).toBe(false);
      expect(groveVis.coverBadgeMat.map).toBe(hiddenTex);

      // Check screen-up alignment & renderOrder across yaw 0, 90, 180, 270 and Top-Down
      for (const yawDeg of [0, 90, 180, 270]) {
        const yaw = (yawDeg * Math.PI) / 180;
        const pitch = 0.56;
        manager.update(0.016, yaw, -0.22, pitch);
        const dx = groveVis.coverBadgeSprite.position.x - groveVis.badgeSprite.position.x;
        const dy = groveVis.coverBadgeSprite.position.y - groveVis.badgeSprite.position.y;
        const dz = groveVis.coverBadgeSprite.position.z - groveVis.badgeSprite.position.z;
        const dist = Math.hypot(dx, dy, dz);
        expect(dist).toBeGreaterThan(0.2);
        expect(dy).toBeGreaterThan(0);
        expect(groveVis.coverBadgeSprite.renderOrder).toBe(groveVis.badgeSprite.renderOrder + 1);
      }
      // Top-down pitch = 0.06
      manager.update(0.016, 0, 0, 0.06);
      expect(groveVis.coverBadgeSprite.position.z).toBeLessThan(groveVis.badgeSprite.position.z);

      // Both HG + Cover active on 2x2 Signature -> split horizontally without overlap
      const sigVis = visuals.get('uSigBoth')!;
      expect(sigVis.hgBadgeSprite.visible).toBe(true);
      expect(sigVis.coverBadgeSprite.visible).toBe(true);
      manager.update(0.016, 0, -0.22, 0.56);
      const splitDist = Math.hypot(
        sigVis.coverBadgeSprite.position.x - sigVis.hgBadgeSprite.position.x,
        sigVis.coverBadgeSprite.position.y - sigVis.hgBadgeSprite.position.y,
        sigVis.coverBadgeSprite.position.z - sigVis.hgBadgeSprite.position.z
      );
      expect(splitDist).toBeCloseTo(0.34, 2);

      // Move P2 adjacent to uGrove -> swaps immediately to shield texture
      state.units.uFarP2 = makeUnit({ instanceId: 'uFarP2', owner: 'p2', x: 3, y: 4 });
      manager.syncUnits({
        gameState: state,
        cols: 12,
        rows: 12,
        viewerPlayer: 'p1',
        selectedUnitId: null,
      });
      expect(groveVis.coverBadgeSprite.visible).toBe(true);
      expect(groveVis.coverBadgeMat.map).toBe(shieldTex);

      // Verify stats/telemetry expose coverStatus
      const groveStat = manager.getStandeeStats().find((s) => s.instanceId === 'uGrove');
      expect(groveStat?.coverStatus).toBe('cover');
      expect(groveStat?.coverBadgeVisible).toBe(true);

      // Open Market: far enemy still yields shield texture immediately
      state.rules.fogOfWarActive = false;
      state.units.uFarP2 = makeUnit({ instanceId: 'uFarP2', owner: 'p2', x: 10, y: 10 });
      manager.syncUnits({
        gameState: state,
        cols: 12,
        rows: 12,
        viewerPlayer: 'p1',
        selectedUnitId: null,
      });
      expect(groveVis.coverBadgeMat.map).toBe(shieldTex);

      // Dispose cleans up shared badge textures
      const hiddenDispose = vi.spyOn(hiddenTex!, 'dispose');
      const shieldDispose = vi.spyOn(shieldTex!, 'dispose');
      manager.dispose();
      expect(hiddenDispose).toHaveBeenCalledTimes(1);
      expect(shieldDispose).toHaveBeenCalledTimes(1);
    });
  });
});
