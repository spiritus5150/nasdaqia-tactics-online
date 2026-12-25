/**
 * Nasdaqia Tactics Online v1 — Kawaii Standee & Tabletop Base Manager
 *
 * Strictly enforces locked standee rules (`AAA_UI_DESIGN_SYSTEM.md` §1.2 &
 * `maps_terrain_spec.md` §6.1):
 * - Flat beveled solid-fill RIMLESS 1×1 circular discs (zero outline/rim strokes!).
 * - Beveled rounded-square 2×2 Obsidian plinth (`#1e293b`) with subtle `#f59e0b`
 *   inlaid gold chamfer trim brackets for Signatures.
 * - Brushed-silver bevel sheen on Executives (`#cbd5e1`) for light-tile separation.
 * - Non-outline team cues: front-facing P1 Cyan `▲` (`#38bdf8`) / P2 Rose `▼`
 *   (`#fb7185`) badge + crisp HP bar with model threshold ticks.
 * - Active selection: soft radial `#fde047` golden floor bloom beneath base.
 * - Multi-model squad clusters (3→2 at <=66%, 2→1 at <=33%; 2→1 at <=50%).
 * - Hyperscale cutout swap + aura motes, Frozen icicles, ProPilot lock, TwoDrive
 *   sync-arrow mask, move hop, attack lunge, missile/siege arcs, hit popups, KO pops.
 */

import * as THREE from 'three';
import { getSquadModelInfo } from '../core/combat';
import { assetUrl } from '../core/dataLoader';
import { getUnitCoverStatus, type UnitCoverStatus } from '../core/fow';
import { shouldShowUnitHighGroundBadge } from '../core/highGround';
import { isUnitActiveOnBoard } from '../core/movement';
import type {
  GameState,
  GridPos,
  PlayerId,
  SpriteIndex,
  UnitClass,
  UnitInstance,
} from '../core/types';
import {
  getDecodedBattleImage,
  loadDecodedBattleImage,
} from '../ui/battle/spritePreload';
import {
  computeBadgeRenderOrder,
  computeEntityRenderOrder,
} from './depthSort';
import { tileToWorld } from './TerrainBuilder';
import {
  RENDER_TEAM_COLORS,
  STANDEE_BASE_COLORS,
  STANDEE_BEVEL_COLORS,
  type BoardViewer,
  type PrewarmStats,
} from './types';

export function computeLiveModelCount(
  unit: Pick<UnitInstance, 'hp' | 'maxHp' | 'baseModels'>
): number {
  return getSquadModelInfo(unit).models;
}

export function getStandeePlaneSpec(
  unitClass: UnitClass,
  baseModels: number
): { width: number; height: number } {
  if (unitClass === 'Signature') return { width: 2.02, height: 2.02 };
  if (unitClass === 'Goddess') return { width: 1.38, height: 1.38 };
  if (unitClass === 'Executive') return { width: 1.24, height: 1.24 };
  if (unitClass === 'Siege') return { width: 1.16, height: 1.16 };
  if (baseModels >= 3) return { width: 1.16, height: 1.16 };
  if (baseModels === 2) return { width: 1.12, height: 1.12 };
  return { width: 1.06, height: 1.06 };
}

export function getTopDownStandeeScale(cameraPitch: number): number {
  if (cameraPitch >= 0.25) return 1;
  const t = Math.max(0, Math.min(1, (cameraPitch - 0.06) / 0.19));
  return 0.94 + t * 0.06;
}

function createRoundedSquareShape(size: number, radius: number): THREE.Shape {
  const half = size * 0.5;
  const r = Math.min(radius, half * 0.8);
  const shape = new THREE.Shape();
  shape.moveTo(-half + r, -half);
  shape.lineTo(half - r, -half);
  shape.quadraticCurveTo(half, -half, half, -half + r);
  shape.lineTo(half, half - r);
  shape.quadraticCurveTo(half, half, half - r, half);
  shape.lineTo(-half + r, half);
  shape.quadraticCurveTo(-half, half, -half, half - r);
  shape.lineTo(-half, -half + r);
  shape.quadraticCurveTo(-half, -half, -half + r, -half);
  return shape;
}

interface UnitVisual {
  instanceId: string;
  defId: string;
  unitClass: UnitClass;
  footprint: '1x1' | '2x2';
  owner: PlayerId;
  root: THREE.Group;
  modelGroup: THREE.Group;
  modelMeshes: THREE.Mesh[];
  hitCollider: THREE.Mesh;
  badgeSprite: THREE.Sprite;
  hgBadgeSprite: THREE.Sprite;
  coverBadgeSprite: THREE.Sprite;
  coverBadgeMat: THREE.SpriteMaterial;
  coverStatus: UnitCoverStatus;
  badgeH: number;
  badgeMat: THREE.SpriteMaterial;
  badgeTex: THREE.CanvasTexture;
  bloomMesh: THREE.Mesh | null;
  frozenGroup: THREE.Group;
  lockSprite: THREE.Sprite;
  twoDriveSprite: THREE.Sprite;
  hyperAuraGroup: THREE.Group;
  gridX: number;
  gridY: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  baseModels: number;
  liveModels: number;
  hpSig: string;
  spriteKeyLoaded: string;
  isHyperscale: boolean;
  hiddenMasked: boolean;
  actedDimmed: boolean;
}

interface MoveAnimState {
  unitId: string;
  points: THREE.Vector3[];
  elapsed: number;
  duration: number;
}

interface LungeAnimState {
  unitId: string;
  dirX: number;
  dirZ: number;
  elapsed: number;
  duration: number;
  isMissile: boolean;
}

interface HitRecoilState {
  unitId: string;
  dirX: number;
  dirZ: number;
  elapsed: number;
  duration: number;
  isCrit: boolean;
}

interface ProjectileVisual {
  group: THREE.Group;
  coreMat: THREE.MeshBasicMaterial;
  haloMat: THREE.MeshBasicMaterial;
  start: THREE.Vector3;
  end: THREE.Vector3;
  prevPos: THREE.Vector3;
  arcHeight: number;
  elapsed: number;
  duration: number;
  trailAccum: number;
  isCrit: boolean;
  onImpact?: () => void;
}

interface ParticleBurst {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  elapsed: number;
  duration: number;
  baseScale: number;
  shrink: boolean;
}

interface ImpactRingVisual {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  elapsed: number;
  duration: number;
  maxScale: number;
  delay: number;
}

interface StarburstVisual {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  elapsed: number;
  duration: number;
  maxScale: number;
}

interface FloatingPopup {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  tex: THREE.CanvasTexture;
  tileX: number;
  tileY: number;
  baseX: number;
  startY: number;
  baseZ: number;
  driftX: number;
  scaleMult: number;
  elapsed: number;
  duration: number;
}

export class StandeeManager {
  public readonly group = new THREE.Group();
  public readonly pickGroup = new THREE.Group();
  private readonly fxGroup = new THREE.Group();

  private readonly texLoader = new THREE.TextureLoader();
  private readonly spriteTexCache = new Map<string, THREE.Texture>();
  private readonly fallbackTexCache = new Map<UnitClass, THREE.CanvasTexture>();
  private readonly pendingLoads = new Set<string>();
  private readonly failedLoadAttempts = new Map<string, number>();
  private readonly trackedSpriteKeys = new Set<string>();
  private readonly maxAnisotropy: number;

  private spriteIndex: SpriteIndex | null = null;
  private lastGameState: GameState | null = null;
  private lastMatchId: string | null = null;
  private fallbackRenders = 0;
  private disposed = false;
  private cachedPickMeshes: THREE.Object3D[] | null = null;
  private visuals = new Map<string, UnitVisual>();
  private moveAnims = new Map<string, MoveAnimState>();
  private lungeAnims = new Map<string, LungeAnimState>();
  private recoilAnims = new Map<string, HitRecoilState>();
  private projectiles: ProjectileVisual[] = [];
  private particles: ParticleBurst[] = [];
  private burstPool: THREE.Mesh[] = [];
  private trailPool: THREE.Mesh[] = [];
  private impactRings: ImpactRingVisual[] = [];
  private starbursts: StarburstVisual[] = [];
  private popups: FloatingPopup[] = [];

  private cols = 12;
  private rows = 14;
  private getElevation: (x: number, y: number) => number;
  private reducedMotion = false;
  private onImpactShake?: (intensity: number, durationSec: number) => void;
  private onTextureReady?: (tex: THREE.Texture) => void;

  // Shared geometries & textures
  private readonly shadowTex: THREE.CanvasTexture;
  private readonly bloomTex: THREE.CanvasTexture;
  private readonly lockTex: THREE.CanvasTexture;
  private readonly twoDriveTex: THREE.CanvasTexture;
  private readonly hiddenCutoutTex: THREE.CanvasTexture;
  private readonly starburstTex: THREE.CanvasTexture;
  private readonly hgBadgeTex: THREE.Texture | null;
  private readonly hiddenCoverBadgeTex: THREE.Texture | null;
  private readonly coverShieldBadgeTex: THREE.Texture | null;
  private readonly discShadowGeo = new THREE.PlaneGeometry(0.98, 0.98);
  private readonly sigShadowGeo = new THREE.PlaneGeometry(2.1, 2.1);
  private readonly bloomGeo = new THREE.PlaneGeometry(1.38, 1.38);
  private readonly sigBloomGeo = new THREE.PlaneGeometry(2.65, 2.65);
  private readonly barHGeo = new THREE.BoxGeometry(0.34, 0.014, 0.038);
  private readonly barVGeo = new THREE.BoxGeometry(0.038, 0.014, 0.34);
  private readonly iceGeo = new THREE.ConeGeometry(0.11, 0.36, 5);
  private readonly moteGeo = new THREE.OctahedronGeometry(0.065, 0);
  private readonly hyperRingGeo = new THREE.RingGeometry(0.46, 0.54, 24);
  private readonly sharedUnitGeos: ReadonlySet<THREE.BufferGeometry>;
  private readonly burstGeo = new THREE.BoxGeometry(0.055, 0.055, 0.22);
  private readonly trailGeo = new THREE.SphereGeometry(0.072, 6, 6);
  private readonly impactRingGeo = new THREE.RingGeometry(0.32, 0.46, 28);
  private readonly projCoreGeo = new THREE.SphereGeometry(0.12, 10, 10);
  private readonly projHaloGeo = new THREE.SphereGeometry(0.24, 10, 10);
  private readonly projConeGeo = new THREE.ConeGeometry(0.09, 0.34, 8);

  constructor(
    maxAnisotropy: number,
    getElevation: (x: number, y: number) => number,
    onImpactShake?: (intensity: number, durationSec: number) => void,
    onTextureReady?: (tex: THREE.Texture) => void
  ) {
    this.maxAnisotropy = Math.min(Math.max(1, maxAnisotropy), 8);
    this.getElevation = getElevation;
    this.onImpactShake = onImpactShake;
    this.onTextureReady = onTextureReady;

    this.discShadowGeo.rotateX(-Math.PI / 2);
    this.sigShadowGeo.rotateX(-Math.PI / 2);
    this.bloomGeo.rotateX(-Math.PI / 2);
    this.sigBloomGeo.rotateX(-Math.PI / 2);
    this.hyperRingGeo.rotateX(-Math.PI / 2);
    this.impactRingGeo.rotateX(-Math.PI / 2);
    this.projConeGeo.rotateX(Math.PI / 2);

    this.sharedUnitGeos = new Set<THREE.BufferGeometry>([
      this.discShadowGeo,
      this.sigShadowGeo,
      this.bloomGeo,
      this.sigBloomGeo,
      this.barHGeo,
      this.barVGeo,
      this.iceGeo,
      this.moteGeo,
      this.hyperRingGeo,
    ]);

    this.shadowTex = this.makeRadialTex('rgba(5,8,15,0.48)', 'rgba(5,8,15,0)');
    this.bloomTex = this.makeRadialTex('rgba(253,224,71,0.78)', 'rgba(253,224,71,0)');
    this.lockTex = this.makeLockIconTex();
    this.twoDriveTex = this.makeTwoDriveTex();
    this.hiddenCutoutTex = this.makeHiddenSilhouetteTex();
    this.starburstTex = this.makeStarburstTex();
    const loadIconTex = (relPath: string): THREE.Texture | null => {
      if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') {
        return null;
      }
      const tex = this.texLoader.load(assetUrl(relPath), (loaded) => {
        if (this.disposed) {
          loaded.dispose();
          return;
        }
        loaded.needsUpdate = true;
        this.onTextureReady?.(loaded);
      });
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      return tex;
    };
    this.hgBadgeTex = loadIconTex('assets/tiles/production/icons/high_ground_badge.webp');
    this.hiddenCoverBadgeTex = loadIconTex('assets/tiles/production/icons/hidden_cover_badge.webp');
    this.coverShieldBadgeTex = loadIconTex('assets/tiles/production/icons/cover_shield_badge.webp');

    this.group.add(this.fxGroup);
  }

  public setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  public setSpriteIndex(index: SpriteIndex | null): void {
    if (this.spriteIndex === index) return;
    this.spriteIndex = index;
    this.failedLoadAttempts.clear();
    // Refresh textures on existing visuals
    for (const v of this.visuals.values()) {
      v.spriteKeyLoaded = '';
    }
    if (this.spriteIndex && this.lastGameState) {
      this.prewarmMatchTextures(this.lastGameState);
    }
  }

  /**
   * Eagerly kicks off WebGL texture prewarming for ALL units in the match
   * (including fogged/hidden enemies and undeployed draft rosters), Goddess
   * Hyperscale standees, and Metty's Mini-Daemon token (`MET-TOK-1`) so
   * Forecast of War reveals, transforms, and summons never flash placeholders.
   */
  public prewarmMatchTextures(gameState: GameState | null): void {
    if (!gameState || !this.spriteIndex || this.disposed) return;

    const sprites = this.spriteIndex.sprites;
    let hasMetty = false;

    const warmDefId = (defId: string | null | undefined, forceHyperscale = false) => {
      if (!defId) return;
      if (defId === 'MET-GOD-1' || defId.startsWith('MET-')) {
        hasMetty = true;
      }
      const entry = sprites[defId];
      if (!entry) return;
      if (entry.idle) {
        this.prewarmTextureKey(entry.idle);
      }
      if ((forceHyperscale || entry.hyperscaleIdle) && entry.hyperscaleIdle) {
        this.prewarmTextureKey(entry.hyperscaleIdle);
      }
      if (entry.modelVariants?.['2']?.idle) {
        this.prewarmTextureKey(entry.modelVariants['2'].idle);
      }
      if (entry.modelVariants?.['1']?.idle) {
        this.prewarmTextureKey(entry.modelVariants['1'].idle);
      }
    };

    if (gameState.units) {
      for (const unit of Object.values(gameState.units)) {
        if (!unit) continue;
        if (unit.faction === 'Metty') {
          hasMetty = true;
        }
        warmDefId(unit.defId, unit.unitClass === 'Goddess');
      }
    }

    if (gameState.players) {
      for (const player of Object.values(gameState.players)) {
        if (!player) continue;
        if (player.faction === 'Metty' || player.goddessId === 'MET-GOD-1') {
          hasMetty = true;
        }
        warmDefId(player.goddessId, true);
        if (Array.isArray(player.draftUnitIds)) {
          for (const defId of player.draftUnitIds) {
            warmDefId(defId, false);
          }
        }
      }
    }

    if (hasMetty) {
      warmDefId('MET-TOK-1', false);
    }
  }

  public getPrewarmStats(): PrewarmStats {
    let loadedKeys = 0;
    let pendingKeys = 0;
    for (const key of this.trackedSpriteKeys) {
      if (this.spriteTexCache.has(key)) {
        loadedKeys += 1;
      } else if (this.pendingLoads.has(key)) {
        pendingKeys += 1;
      }
    }
    return {
      trackedKeys: this.trackedSpriteKeys.size,
      loadedKeys,
      pendingKeys,
      fallbackRenders: this.fallbackRenders,
    };
  }

  public getPickMeshes(): THREE.Object3D[] {
    if (!this.cachedPickMeshes) {
      const out: THREE.Object3D[] = [];
      for (const v of this.visuals.values()) {
        out.push(v.hitCollider);
      }
      this.cachedPickMeshes = out;
    }
    return this.cachedPickMeshes;
  }

  public getStandeeStats(): Array<{
    instanceId: string;
    defId: string;
    baseModels: number;
    liveModels: number;
    meshCount: number;
    highGroundBadgeVisible: boolean;
    coverStatus: UnitCoverStatus;
    coverBadgeVisible: boolean;
  }> {
    const out: Array<{
      instanceId: string;
      defId: string;
      baseModels: number;
      liveModels: number;
      meshCount: number;
      highGroundBadgeVisible: boolean;
      coverStatus: UnitCoverStatus;
      coverBadgeVisible: boolean;
    }> = [];
    for (const v of this.visuals.values()) {
      out.push({
        instanceId: v.instanceId,
        defId: v.defId,
        baseModels: v.baseModels,
        liveModels: v.liveModels,
        meshCount: v.modelMeshes.length,
        highGroundBadgeVisible: v.hgBadgeSprite.visible,
        coverStatus: v.coverStatus,
        coverBadgeVisible: v.coverBadgeSprite.visible,
      });
    }
    return out;
  }

  public getUnitTelemetry(): Array<{
    instanceId: string;
    defId: string;
    owner: PlayerId;
    x: number;
    y: number;
    worldX: number;
    worldY: number;
    worldZ: number;
    modelRenderOrder: number;
    highGroundBadgeVisible: boolean;
    coverStatus: UnitCoverStatus;
    coverBadgeVisible: boolean;
    hpBadgeWorld: { x: number; y: number; z: number };
    coverBadgeWorld: { x: number; y: number; z: number };
  }> {
    const out: Array<{
      instanceId: string;
      defId: string;
      owner: PlayerId;
      x: number;
      y: number;
      worldX: number;
      worldY: number;
      worldZ: number;
      modelRenderOrder: number;
      highGroundBadgeVisible: boolean;
      coverStatus: UnitCoverStatus;
      coverBadgeVisible: boolean;
      hpBadgeWorld: { x: number; y: number; z: number };
      coverBadgeWorld: { x: number; y: number; z: number };
    }> = [];
    for (const v of this.visuals.values()) {
      out.push({
        instanceId: v.instanceId,
        defId: v.defId,
        owner: v.owner,
        x: v.gridX,
        y: v.gridY,
        worldX: v.root.position.x,
        worldY: v.root.position.y,
        worldZ: v.root.position.z,
        modelRenderOrder: v.modelMeshes[0]?.renderOrder ?? 0,
        highGroundBadgeVisible: v.hgBadgeSprite.visible,
        coverStatus: v.coverStatus,
        coverBadgeVisible: v.coverBadgeSprite.visible,
        hpBadgeWorld: {
          x: v.root.position.x + v.badgeSprite.position.x,
          y: v.root.position.y + v.badgeSprite.position.y,
          z: v.root.position.z + v.badgeSprite.position.z,
        },
        coverBadgeWorld: {
          x: v.root.position.x + v.coverBadgeSprite.position.x,
          y: v.root.position.y + v.coverBadgeSprite.position.y,
          z: v.root.position.z + v.coverBadgeSprite.position.z,
        },
      });
    }
    return out;
  }

  public syncUnits(params: {
    gameState: GameState | null;
    cols: number;
    rows: number;
    viewerPlayer: BoardViewer;
    selectedUnitId: string | null;
    visibleUnitIds?: ReadonlySet<string> | null;
  }): void {
    const { gameState, cols, rows, viewerPlayer, selectedUnitId, visibleUnitIds } = params;
    this.cols = cols;
    this.rows = rows;
    this.lastGameState = gameState;

    if (!gameState) {
      this.clearAllUnits();
      this.lastMatchId = null;
      this.trackedSpriteKeys.clear();
      this.failedLoadAttempts.clear();
      this.fallbackRenders = 0;
      return;
    }

    const matchId = gameState.matchId ?? '__default__';
    if (this.lastMatchId !== null && this.lastMatchId !== matchId) {
      this.trackedSpriteKeys.clear();
      this.failedLoadAttempts.clear();
      this.fallbackRenders = 0;
    }
    this.lastMatchId = matchId;

    // Eagerly prewarm ALL match unit textures BEFORE visibleUnitIds fog filtering!
    this.prewarmMatchTextures(gameState);

    const activeIds = new Set<string>();
    const activePlayer = gameState.activePlayer;

    for (const unit of Object.values(gameState.units)) {
      if (!isUnitActiveOnBoard(unit)) continue;
      if (
        visibleUnitIds &&
        viewerPlayer !== 'spectator' &&
        unit.owner !== viewerPlayer &&
        !visibleUnitIds.has(unit.instanceId)
      ) {
        continue;
      }

      activeIds.add(unit.instanceId);
      const isHiddenEnemy =
        unit.hiddenByTwoDrive && !unit.revealedByPaidHype && unit.owner !== viewerPlayer;
      const isSelected = unit.instanceId === selectedUnitId;
      const shouldDim =
        gameState.phase === 'PLAYING' &&
        unit.owner === activePlayer &&
        unit.hasActivatedThisTurn;

      let vis = this.visuals.get(unit.instanceId);
      if (!vis || vis.footprint !== unit.footprint || vis.unitClass !== unit.unitClass) {
        if (vis) this.removeUnitVisual(unit.instanceId);
        vis = this.createUnitVisual(unit, isHiddenEnemy);
        this.visuals.set(unit.instanceId, vis);
        this.cachedPickMeshes = null;
      }

      // Compute anchor center position
      const centerX = unit.footprint === '2x2' ? unit.x + 0.5 : unit.x;
      const centerY = unit.footprint === '2x2' ? unit.y + 0.5 : unit.y;
      const { wx, wz } = tileToWorld(centerX, centerY, cols, rows);
      const wy = this.getStandeeBaseY(unit);

      // Update coordinates when not mid-hop animation
      vis.gridX = unit.x;
      vis.gridY = unit.y;
      vis.worldX = wx;
      vis.worldY = wy;
      vis.worldZ = wz;
      if (
        !this.moveAnims.has(unit.instanceId) &&
        !this.lungeAnims.has(unit.instanceId) &&
        !this.recoilAnims.has(unit.instanceId)
      ) {
        vis.root.position.set(wx, wy, wz);
      }

      // Check model KO pop!
      const modelInfo = getSquadModelInfo(unit);
      const newModels = modelInfo.models;
      const atkPct = Math.round(modelInfo.atkMultiplier * 100);
      if (newModels < vis.liveModels && !this.reducedMotion) {
        this.spawnBurst(wx, wy + 0.45, wz, STANDEE_BASE_COLORS[unit.unitClass], 14, 1.15);
      }
      vis.baseModels = unit.baseModels;
      vis.liveModels = newModels;
      vis.isHyperscale = unit.isHyperscale;
      vis.hiddenMasked = isHiddenEnemy;
      vis.actedDimmed = shouldDim;

      // Refresh cutout sprite texture if needed (always 1 pre-composed cutout plane per unit)
      const desiredSpriteKey = this.resolveSpriteKey(unit, isHiddenEnemy);
      if (vis.spriteKeyLoaded !== desiredSpriteKey || vis.modelMeshes.length !== 1) {
        vis.spriteKeyLoaded = desiredSpriteKey;
        this.rebuildModelCluster(vis, unit, isHiddenEnemy, desiredSpriteKey);
      }

      // Dim acted units gently (preserve base hue clarity and active hit recoil flashes)
      if (!this.recoilAnims.has(unit.instanceId)) {
        const tint = shouldDim ? 0xbfc7d4 : 0xffffff;
        for (const m of vis.modelMeshes) {
          const mat = m.material as THREE.MeshBasicMaterial;
          mat.color.setHex(tint);
        }
      }

      // Update HP bar & team badge canvas only when changed
      const hpSig = `${unit.owner}|${unit.hp}/${unit.maxHp}|${unit.baseModels}|${newModels}|${atkPct}|${isHiddenEnemy ? 1 : 0}|${unit.isHyperscale ? 1 : 0}`;
      if (vis.hpSig !== hpSig) {
        vis.hpSig = hpSig;
        this.drawUnitBadge(vis.badgeTex, unit, isHiddenEnemy);
      }

      // Selection ground bloom (#fde047 soft radial floor glow — NEVER strokes disc edge!)
      if (vis.bloomMesh) {
        vis.bloomMesh.visible = isSelected;
      }

      // Status indicators
      const isFrozen = unit.effects.some((e) => e.kind === 'FROZEN');
      const isProPilot = unit.effects.some(
        (e) => e.kind === 'PROPILOT_LOCK' || e.kind === 'PROPILOT_365_LOCK'
      );
      vis.frozenGroup.visible = isFrozen;
      vis.lockSprite.visible = isProPilot;
      vis.twoDriveSprite.visible = isHiddenEnemy;
      vis.hyperAuraGroup.visible = unit.isHyperscale && !isHiddenEnemy;
      vis.hgBadgeSprite.visible = Boolean(
        shouldShowUnitHighGroundBadge(gameState, unit) && !isHiddenEnemy
      );
      const coverStatus: UnitCoverStatus = isHiddenEnemy
        ? 'none'
        : getUnitCoverStatus(gameState, unit);
      vis.coverStatus = coverStatus;
      if (coverStatus === 'none') {
        vis.coverBadgeSprite.visible = false;
      } else {
        const desiredCoverTex =
          coverStatus === 'hidden' ? this.hiddenCoverBadgeTex : this.coverShieldBadgeTex;
        if (vis.coverBadgeMat.map !== (desiredCoverTex ?? null)) {
          vis.coverBadgeMat.map = desiredCoverTex ?? null;
          vis.coverBadgeMat.needsUpdate = true;
        }
        vis.coverBadgeSprite.visible = true;
      }
    }

    // Remove defeated / shadowbanned / fogged units (with KO pop if alive list lost them)
    for (const [id, vis] of Array.from(this.visuals.entries())) {
      if (!activeIds.has(id)) {
        const defeatedUnit = gameState.units[id];
        if (defeatedUnit && !defeatedUnit.alive && !this.reducedMotion) {
          this.spawnBurst(
            vis.worldX,
            vis.worldY + 0.5,
            vis.worldZ,
            defeatedUnit.owner === 'p1' ? RENDER_TEAM_COLORS.p1 : RENDER_TEAM_COLORS.p2,
            18
          );
        }
        this.removeUnitVisual(id);
      }
    }
  }

  private getStandeeBaseY(unit: UnitInstance): number {
    if (unit.footprint === '2x2') {
      return Math.max(
        this.getElevation(unit.x, unit.y),
        this.getElevation(unit.x + 1, unit.y),
        this.getElevation(unit.x, unit.y + 1),
        this.getElevation(unit.x + 1, unit.y + 1)
      );
    }
    return this.getElevation(unit.x, unit.y);
  }

  private createUnitVisual(unit: UnitInstance, isHiddenEnemy: boolean): UnitVisual {
    const root = new THREE.Group();
    const is2x2 = unit.footprint === '2x2';
    const isGoddess = unit.unitClass === 'Goddess';
    const isExec = unit.unitClass === 'Executive';

    const baseHex = STANDEE_BASE_COLORS[unit.unitClass] ?? '#94a3b8';
    const bevelHex = STANDEE_BEVEL_COLORS[unit.unitClass] ?? '#475569';

    // Grounded soft AO shadow disc underneath standee
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: isExec ? 0.55 : 0.44, // Stronger contact shadow under Executive silver!
    });
    const shadow = new THREE.Mesh(is2x2 ? this.sigShadowGeo : this.discShadowGeo, shadowMat);
    shadow.position.y = 0.014;
    shadow.renderOrder = 4;
    root.add(shadow);

    // Active selection radial golden floor bloom (#fde047 — never outlines disc edge!)
    const bloomMat = new THREE.MeshBasicMaterial({
      map: this.bloomTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const bloomMesh = new THREE.Mesh(is2x2 ? this.sigBloomGeo : this.bloomGeo, bloomMat);
    bloomMesh.position.y = 0.022;
    bloomMesh.visible = false;
    bloomMesh.renderOrder = 5;
    root.add(bloomMesh);

    let plinthTopY = 0.1;

    if (is2x2) {
      // Signature 2×2 Obsidian Plinth (#1e293b) — beveled rounded square + subtle gold chamfer trim
      const skirtShape = createRoundedSquareShape(1.86, 0.2);
      const skirtGeo = new THREE.ExtrudeGeometry(skirtShape, {
        depth: 0.08,
        bevelEnabled: true,
        bevelThickness: 0.025,
        bevelSize: 0.025,
        bevelSegments: 2,
      });
      skirtGeo.rotateX(Math.PI / 2);
      const skirtMat = new THREE.MeshStandardMaterial({
        color: bevelHex,
        roughness: 0.55,
        metalness: 0.45,
      });
      const skirt = new THREE.Mesh(skirtGeo, skirtMat);
      skirt.position.y = 0.105;
      root.add(skirt);

      const topShape = createRoundedSquareShape(1.72, 0.16);
      const topGeo = new THREE.ExtrudeGeometry(topShape, {
        depth: 0.036,
        bevelEnabled: true,
        bevelThickness: 0.012,
        bevelSize: 0.012,
        bevelSegments: 2,
      });
      topGeo.rotateX(Math.PI / 2);
      const topMat = new THREE.MeshStandardMaterial({
        color: baseHex,
        roughness: 0.36,
        metalness: 0.38,
      });
      const top = new THREE.Mesh(topGeo, topMat);
      top.position.y = 0.145;
      root.add(top);

      // Subtle inlaid #f59e0b gold chamfer corner brackets per maps_terrain_spec.md §6.1
      const goldMat = new THREE.MeshBasicMaterial({ color: '#f59e0b', transparent: true, opacity: 0.85 });
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const bh = new THREE.Mesh(this.barHGeo, goldMat);
          bh.position.set(sx * 0.62, 0.162, sz * 0.77);
          const bv = new THREE.Mesh(this.barVGeo, goldMat);
          bv.position.set(sx * 0.77, 0.162, sz * 0.62);
          root.add(bh, bv);
        }
      }
      plinthTopY = 0.16;
    } else {
      // 1×1 Solid-fill RIMLESS circular disc (ZERO outer outline strokes / ZERO inner rings!)
      const rTop = isGoddess ? 0.435 : isExec ? 0.41 : 0.38;
      const rBot = rTop + 0.035;
      const discH = isGoddess ? 0.12 : isExec ? 0.11 : 0.095;

      // Side bevel skirt
      const skirtGeo = new THREE.CylinderGeometry(rTop + 0.004, rBot, discH, 32, 1);
      const skirtMat = new THREE.MeshStandardMaterial({
        color: bevelHex,
        roughness: isExec ? 0.28 : 0.56,
        metalness: isExec ? 0.62 : 0.24,
      });
      const skirt = new THREE.Mesh(skirtGeo, skirtMat);
      skirt.position.y = discH * 0.5;
      root.add(skirt);

      // Pure solid-fill top cap (no outline strokes, no inner rings!)
      const capGeo = new THREE.CircleGeometry(rTop, 32);
      capGeo.rotateX(-Math.PI / 2);
      const capMat = new THREE.MeshStandardMaterial({
        color: baseHex,
        roughness: isExec ? 0.24 : isGoddess ? 0.32 : 0.46,
        metalness: isExec ? 0.58 : isGoddess ? 0.35 : 0.1,
        // Gentle self-lit floor readability so locked hues pop identically day or night
        emissive: baseHex,
        emissiveIntensity: 0.14,
      });
      const cap = new THREE.Mesh(capGeo, capMat);
      cap.position.y = discH + 0.003;
      root.add(cap);
      plinthTopY = discH + 0.006;
    }

    const modelGroup = new THREE.Group();
    modelGroup.position.y = plinthTopY;
    root.add(modelGroup);

    // Front-facing P1 Cyan ▲ / P2 Rose ▼ + Model Pips + HP Bar sprite
    const badgeCanvas = document.createElement('canvas');
    badgeCanvas.width = 256;
    badgeCanvas.height = 80;
    const badgeTex = new THREE.CanvasTexture(badgeCanvas);
    badgeTex.colorSpace = THREE.SRGBColorSpace;
    const badgeMat = new THREE.SpriteMaterial({
      map: badgeTex,
      transparent: true,
      depthTest: false,
    });
    const badgeSprite = new THREE.Sprite(badgeMat);
    const badgeW = is2x2 ? 1.38 : isGoddess ? 0.94 : 0.88;
    const badgeH = badgeW * (80 / 256);
    badgeSprite.scale.set(badgeW, badgeH, 1);
    badgeSprite.position.set(0, plinthTopY + (is2x2 ? 0.11 : 0.08), is2x2 ? 0.92 : 0.46);
    badgeSprite.renderOrder = 35;
    root.add(badgeSprite);

    const hgBadgeMat = new THREE.SpriteMaterial({
      map: this.hgBadgeTex ?? undefined,
      transparent: true,
      depthTest: false,
    });
    const hgBadgeSprite = new THREE.Sprite(hgBadgeMat);
    hgBadgeSprite.scale.set(0.30, 0.30, 1);
    hgBadgeSprite.position.set(
      0,
      badgeSprite.position.y + badgeH * 0.5 + 0.15 + 0.05,
      badgeSprite.position.z
    );
    hgBadgeSprite.renderOrder = 38;
    hgBadgeSprite.visible = false;
    root.add(hgBadgeSprite);

    const coverBadgeMat = new THREE.SpriteMaterial({
      map: this.coverShieldBadgeTex ?? undefined,
      transparent: true,
      depthTest: false,
    });
    const coverBadgeSprite = new THREE.Sprite(coverBadgeMat);
    coverBadgeSprite.scale.set(0.30, 0.30, 1);
    coverBadgeSprite.position.set(
      0,
      badgeSprite.position.y + badgeH * 0.5 + 0.15 + 0.05,
      badgeSprite.position.z
    );
    coverBadgeSprite.renderOrder = 38;
    coverBadgeSprite.visible = false;
    root.add(coverBadgeSprite);

    // Status: Frozen cyan icicles
    const frozenGroup = new THREE.Group();
    const iceMat = new THREE.MeshStandardMaterial({
      color: '#67e8f9',
      emissive: '#0284c7',
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.72,
      roughness: 0.12,
    });
    const ic1 = new THREE.Mesh(this.iceGeo, iceMat);
    ic1.position.set(-0.28, plinthTopY + 0.18, 0.12);
    ic1.rotation.z = 0.22;
    const ic2 = new THREE.Mesh(this.iceGeo, iceMat);
    ic2.position.set(0.28, plinthTopY + 0.15, 0.12);
    ic2.rotation.z = -0.26;
    ic2.scale.setScalar(0.8);
    frozenGroup.add(ic1, ic2);
    frozenGroup.visible = false;
    root.add(frozenGroup);

    // Status: ProPilot lock icon
    const lockMat = new THREE.SpriteMaterial({ map: this.lockTex, transparent: true, depthTest: false });
    const lockSprite = new THREE.Sprite(lockMat);
    lockSprite.scale.set(0.42, 0.42, 1);
    lockSprite.position.set(is2x2 ? 0.72 : 0.36, plinthTopY + (is2x2 ? 1.72 : 1.08), 0);
    lockSprite.renderOrder = 40;
    lockSprite.visible = false;
    root.add(lockSprite);

    // Status: TwoDrive spinning sync arrows masking enemy identity
    const tdMat = new THREE.SpriteMaterial({ map: this.twoDriveTex, transparent: true, depthTest: false });
    const twoDriveSprite = new THREE.Sprite(tdMat);
    twoDriveSprite.scale.set(0.56, 0.56, 1);
    twoDriveSprite.position.set(0, plinthTopY + 0.92, 0.18);
    twoDriveSprite.renderOrder = 41;
    twoDriveSprite.visible = isHiddenEnemy;
    root.add(twoDriveSprite);

    // Status: Hyperscale orbiting golden aura motes
    const hyperAuraGroup = new THREE.Group();
    const moteMat = new THREE.MeshBasicMaterial({ color: '#fef08a' });
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(this.moteGeo, moteMat);
      const ang = (i / 6) * Math.PI * 2;
      m.position.set(Math.cos(ang) * 0.52, 0.25 + (i % 3) * 0.28, Math.sin(ang) * 0.52);
      hyperAuraGroup.add(m);
    }
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#f59e0b',
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const ring = new THREE.Mesh(this.hyperRingGeo, ringMat);
    ring.position.y = plinthTopY + 0.04;
    hyperAuraGroup.add(ring);
    hyperAuraGroup.visible = false;
    root.add(hyperAuraGroup);

    // Raycast hit collider encapsulating standee cleanly
    const colliderH = is2x2 ? 1.85 : isGoddess ? 1.45 : 1.12;
    const hitGeo = is2x2
      ? new THREE.BoxGeometry(1.88, colliderH, 1.88)
      : new THREE.CylinderGeometry(0.45, 0.45, colliderH, 12);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const hitCollider = new THREE.Mesh(hitGeo, hitMat);
    hitCollider.position.y = colliderH * 0.5;
    hitCollider.userData = { unitId: unit.instanceId };
    root.add(hitCollider);

    this.group.add(root);

    const visual: UnitVisual = {
      instanceId: unit.instanceId,
      defId: unit.defId,
      unitClass: unit.unitClass,
      footprint: unit.footprint,
      owner: unit.owner,
      root,
      modelGroup,
      modelMeshes: [],
      hitCollider,
      badgeSprite,
      hgBadgeSprite,
      coverBadgeSprite,
      coverBadgeMat,
      coverStatus: 'none',
      badgeH,
      badgeMat,
      badgeTex,
      bloomMesh,
      frozenGroup,
      lockSprite,
      twoDriveSprite,
      hyperAuraGroup,
      gridX: unit.x,
      gridY: unit.y,
      worldX: 0,
      worldY: 0,
      worldZ: 0,
      baseModels: unit.baseModels,
      liveModels: computeLiveModelCount(unit),
      hpSig: '',
      spriteKeyLoaded: '',
      isHyperscale: unit.isHyperscale,
      hiddenMasked: isHiddenEnemy,
      actedDimmed: false,
    };

    this.drawUnitBadge(badgeTex, unit, isHiddenEnemy);

    // Preload Goddess Hyperscale texture into Three.js GPU cache so transform swaps are instant
    if (unit.unitClass === 'Goddess') {
      const hyperKey = this.spriteIndex?.sprites?.[unit.defId]?.hyperscaleIdle;
      if (hyperKey) {
        this.prewarmTextureKey(hyperKey);
      }
    }
    if (unit.baseModels > 1) {
      const variants = this.spriteIndex?.sprites?.[unit.defId]?.modelVariants;
      if (variants?.['2']?.idle) this.prewarmTextureKey(variants['2'].idle);
      if (variants?.['1']?.idle) this.prewarmTextureKey(variants['1'].idle);
    }

    return visual;
  }

  private resolveSpriteKey(unit: UnitInstance, isHiddenEnemy: boolean): string {
    if (isHiddenEnemy) return '__TWODRIVE_HIDDEN__';
    const entry = this.spriteIndex?.sprites?.[unit.defId];
    if (!entry) return `__FALLBACK__:${unit.unitClass}`;
    if (unit.isHyperscale && entry.hyperscaleIdle) {
      return entry.hyperscaleIdle;
    }
    const liveModels = getSquadModelInfo(unit).models;
    if (!unit.isHyperscale && unit.baseModels > 1 && liveModels > 0 && liveModels < unit.baseModels) {
      const variantIdle = entry.modelVariants?.[String(liveModels) as '1' | '2']?.idle;
      if (variantIdle) return variantIdle;
    }
    return entry.idle ?? `__FALLBACK__:${unit.unitClass}`;
  }

  private createTextureFromImage(img: HTMLImageElement): THREE.Texture {
    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  private applyLoadedTextureToVisuals(key: string, tex: THREE.Texture): void {
    for (const v of this.visuals.values()) {
      if (v.spriteKeyLoaded === key) {
        for (const mesh of v.modelMeshes) {
          const mat = mesh.material as THREE.MeshBasicMaterial;
          mat.map = tex;
          mat.needsUpdate = true;
        }
      }
    }
  }

  private prewarmTextureKey(key: string): void {
    if (!key || key === '__TWODRIVE_HIDDEN__' || key.startsWith('__FALLBACK__:')) {
      return;
    }
    this.ensureTextureLoading(key);
  }

  private ensureTextureLoading(key: string): THREE.Texture | null {
    if (this.disposed) return null;
    this.trackedSpriteKeys.add(key);

    const cached = this.spriteTexCache.get(key);
    if (cached) return cached;

    // Zero-double-fetch fast path: reuse already-decoded HTMLImageElement synchronously!
    const decodedImg = getDecodedBattleImage(key);
    if (decodedImg) {
      const tex = this.createTextureFromImage(decodedImg);
      this.spriteTexCache.set(key, tex);
      this.pendingLoads.delete(key);
      this.failedLoadAttempts.delete(key);
      this.onTextureReady?.(tex);
      this.applyLoadedTextureToVisuals(key, tex);
      return tex;
    }

    const attempts = this.failedLoadAttempts.get(key) ?? 0;
    if (attempts >= 3) {
      return null;
    }

    if (!this.pendingLoads.has(key)) {
      this.pendingLoads.add(key);
      if (typeof Image !== 'undefined') {
        // Pass timeoutMs = 0 (untimed) so main-thread WebGL shader compiles never falsely fail prewarming!
        void loadDecodedBattleImage(key, 0).then((img) => {
          if (this.disposed) return;
          this.pendingLoads.delete(key);
          if (!img) {
            this.failedLoadAttempts.set(key, (this.failedLoadAttempts.get(key) ?? 0) + 1);
            return;
          }
          this.failedLoadAttempts.delete(key);
          let tex = this.spriteTexCache.get(key);
          if (!tex) {
            tex = this.createTextureFromImage(img);
            this.spriteTexCache.set(key, tex);
            this.onTextureReady?.(tex);
          }
          this.applyLoadedTextureToVisuals(key, tex);
        });
      } else {
        this.texLoader.load(
          assetUrl(key),
          (tex) => {
            if (this.disposed) {
              tex.dispose();
              return;
            }
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = this.maxAnisotropy;
            tex.generateMipmaps = true;
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.magFilter = THREE.LinearFilter;
            this.spriteTexCache.set(key, tex);
            this.pendingLoads.delete(key);
            this.failedLoadAttempts.delete(key);
            this.onTextureReady?.(tex);
            this.applyLoadedTextureToVisuals(key, tex);
          },
          undefined,
          () => {
            this.pendingLoads.delete(key);
            this.failedLoadAttempts.set(key, (this.failedLoadAttempts.get(key) ?? 0) + 1);
          }
        );
      }
    }

    return null;
  }

  private getTextureForKey(key: string, unitClass: UnitClass): THREE.Texture {
    if (key === '__TWODRIVE_HIDDEN__') {
      return this.hiddenCutoutTex;
    }
    if (key.startsWith('__FALLBACK__:')) {
      this.fallbackRenders += 1;
      return this.getFallbackBadgeTex(unitClass);
    }

    const loaded = this.ensureTextureLoading(key);
    if (loaded) return loaded;

    this.fallbackRenders += 1;
    return this.getFallbackBadgeTex(unitClass);
  }

  private getFallbackBadgeTex(unitClass: UnitClass): THREE.CanvasTexture {
    const existing = this.fallbackTexCache.get(unitClass);
    if (existing) return existing;

    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 256, 256);
      const col = STANDEE_BASE_COLORS[unitClass] ?? '#94a3b8';
      // Crisp chibi standee silhouette placeholder
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(128, 92, 48, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(74, 136, 108, 104, 28);
      ctx.fill();
      ctx.fillStyle = '#05080f';
      ctx.font = '800 44px "Chakra Petch", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const abbrev = unitClass
        .split(' ')
        .map((s) => s[0])
        .join('')
        .slice(0, 3)
        .toUpperCase();
      ctx.fillText(abbrev, 128, 188);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.fallbackTexCache.set(unitClass, tex);
    return tex;
  }

  private rebuildModelCluster(
    vis: UnitVisual,
    unit: UnitInstance,
    _isHiddenEnemy: boolean,
    spriteKey: string
  ): void {
    const colorHex = vis.actedDimmed ? 0xbfc7d4 : 0xffffff;

    // Fast path: reuse existing single-plane mesh & material with zero placeholder flash
    if (vis.modelMeshes.length === 1) {
      const mesh = vis.modelMeshes[0];
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.color.setHex(colorHex);

      if (spriteKey === '__TWODRIVE_HIDDEN__') {
        mat.map = this.hiddenCutoutTex;
        mat.needsUpdate = true;
        return;
      }
      if (spriteKey.startsWith('__FALLBACK__:')) {
        mat.map = this.getTextureForKey(spriteKey, unit.unitClass);
        mat.needsUpdate = true;
        return;
      }

      const loaded = this.ensureTextureLoading(spriteKey);
      if (loaded) {
        if (mat.map !== loaded) {
          mat.map = loaded;
          mat.needsUpdate = true;
        }
        return;
      }

      // New variant is still decoding: retain current loaded sprite texture if one is already shown
      const fallbackTex = this.fallbackTexCache.get(unit.unitClass);
      const hasLoadedSprite =
        mat.map !== null && mat.map !== this.hiddenCutoutTex && mat.map !== fallbackTex;
      if (!hasLoadedSprite) {
        mat.map = this.getTextureForKey(spriteKey, unit.unitClass);
        mat.needsUpdate = true;
      }
      return;
    }

    for (const m of vis.modelMeshes) {
      vis.modelGroup.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    vis.modelMeshes = [];

    const tex = this.getTextureForKey(spriteKey, unit.unitClass);
    const spec = getStandeePlaneSpec(unit.unitClass, unit.baseModels);

    const geo = new THREE.PlaneGeometry(spec.width, spec.height);
    geo.translate(0, spec.height * 0.485, 0);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      alphaTest: 0.25,
      side: THREE.DoubleSide,
      color: colorHex,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, 0, 0);
    mesh.renderOrder = 12 + Math.max(0, vis.gridY) * 2 + 1;
    vis.modelGroup.add(mesh);
    vis.modelMeshes.push(mesh);
  }

  private drawUnitBadge(
    tex: THREE.CanvasTexture,
    unit: UnitInstance,
    isHiddenEnemy: boolean
  ): void {
    const canvas = tex.image as HTMLCanvasElement;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const teamHex = unit.owner === 'p1' ? RENDER_TEAM_COLORS.p1 : RENDER_TEAM_COLORS.p2;
    const showModelRow = unit.baseModels > 1 && !isHiddenEnemy;
    const modelInfo = getSquadModelInfo(unit);
    const liveModels = modelInfo.models;
    const atkPct = Math.round(modelInfo.atkMultiplier * 100);

    // Sleek dark pill backing
    const pillY = showModelRow ? 6 : 22;
    const pillH = showModelRow ? 66 : 36;
    ctx.fillStyle = 'rgba(9, 14, 26, 0.9)';
    ctx.beginPath();
    ctx.roundRect(10, pillY, w - 20, pillH, 12);
    ctx.fill();

    // Non-outline Team Arrow Badge (▲ P1 Cyan / ▼ P2 Rose)
    const barX = 60;
    const barW = w - 84;
    const barH = 20;
    const barY = showModelRow ? 42 : 30;
    const arrowTop = barY - 1;
    const arrowBot = barY + barH + 1;

    ctx.fillStyle = teamHex;
    ctx.beginPath();
    if (unit.owner === 'p1') {
      ctx.moveTo(34, arrowTop);
      ctx.lineTo(48, arrowBot);
      ctx.lineTo(20, arrowBot);
    } else {
      ctx.moveTo(20, arrowTop);
      ctx.lineTo(48, arrowTop);
      ctx.lineTo(34, arrowBot);
    }
    ctx.closePath();
    ctx.fill();

    // Multi-model live pips row directly above the HP bar with model count & active ATK% readout
    if (showModelRow) {
      const pipY = 23;
      const pipR = 6.5;
      const pipGap = 18;
      const total = Math.max(1, unit.baseModels);
      const startX = barX + 8;

      for (let i = 0; i < total; i++) {
        const cx = startX + i * pipGap;
        const alive = i < liveModels;
        ctx.beginPath();
        ctx.arc(cx, pipY, pipR, 0, Math.PI * 2);
        if (alive) {
          ctx.fillStyle = '#fef08a';
          ctx.fill();
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.9)';
          ctx.lineWidth = 2;
          ctx.stroke();
        } else {
          ctx.fillStyle = '#1e293b';
          ctx.fill();
          ctx.strokeStyle = '#64748b';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }

      const countX = startX + total * pipGap + 2;
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${liveModels}/${unit.baseModels}`, countX, pipY + 1);

      const atkColor = atkPct <= 35 ? '#fb7185' : atkPct < 100 ? '#fbbf24' : '#e2e8f0';
      ctx.fillStyle = atkColor;
      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${atkPct}% ATK`, barX + barW, pipY + 1);
    }

    // HP Bar track
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, 6);
    ctx.fill();

    if (isHiddenEnemy) {
      // Mask enemy exact HP when hidden by TwoDrive
      ctx.fillStyle = '#818cf8';
      ctx.font = '700 18px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SYNC ??', barX + barW / 2, barY + barH / 2 + 1);
    } else {
      const pct = Math.max(0, Math.min(1, unit.maxHp > 0 ? unit.hp / unit.maxHp : 0));
      ctx.fillStyle = unit.isHyperscale ? '#fbbf24' : teamHex;
      if (pct > 0) {
        ctx.beginPath();
        ctx.roundRect(barX, barY, Math.max(6, barW * pct), barH, 6);
        ctx.fill();
      }

      // Multi-model KO threshold tick marks aligned with getSquadModelInfo breakpoints
      ctx.fillStyle = 'rgba(5, 8, 15, 0.72)';
      if (unit.baseModels >= 3) {
        ctx.fillRect(barX + barW * 0.34, barY, 3, barH);
        ctx.fillRect(barX + barW * 0.67, barY, 3, barH);
      } else if (unit.baseModels === 2) {
        ctx.fillRect(barX + barW * 0.51, barY, 3, barH);
      }

      // Crisp tabular HP readout
      ctx.fillStyle = '#f3f6fb';
      ctx.font = '700 16px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${unit.hp}/${unit.maxHp}`, barX + barW / 2, barY + barH / 2 + 1);
    }

    tex.needsUpdate = true;
  }

  public triggerMoveAnim(unitId: string, path: readonly GridPos[]): void {
    const vis = this.visuals.get(unitId);
    if (!vis || path.length < 2 || this.reducedMotion) return;

    const points = path.map((p) => {
      const cx = vis.footprint === '2x2' ? p.x + 0.5 : p.x;
      const cy = vis.footprint === '2x2' ? p.y + 0.5 : p.y;
      const { wx, wz } = tileToWorld(cx, cy, this.cols, this.rows);
      let elev = this.getElevation(p.x, p.y);
      if (vis.footprint === '2x2') {
        for (let dy = 0; dy <= 1; dy++) {
          for (let dx = 0; dx <= 1; dx++) {
            const tx = p.x + dx;
            const ty = p.y + dy;
            if (tx >= 0 && tx < this.cols && ty >= 0 && ty < this.rows) {
              elev = Math.max(elev, this.getElevation(tx, ty));
            }
          }
        }
      }
      return new THREE.Vector3(wx, elev, wz);
    });
    const duration = Math.min(0.7, Math.max(0.16, (path.length - 1) * 0.14));
    this.moveAnims.set(unitId, { unitId, points, elapsed: 0, duration });
  }

  public triggerAttackAnim(
    from: GridPos,
    to: GridPos,
    isCrit = false,
    isMissile = false
  ): void {
    const fW = tileToWorld(from.x, from.y, this.cols, this.rows);
    const tW = tileToWorld(to.x, to.y, this.cols, this.rows);
    let attackerStartX = fW.wx;
    let attackerStartZ = fW.wz;
    const startY = this.getElevation(from.x, from.y) + 0.72;
    const endY = this.getElevation(to.x, to.y) + 0.62;

    const findUnitAt = (pos: GridPos): UnitVisual | null => {
      for (const vis of this.visuals.values()) {
        const span = vis.footprint === '2x2' ? 1 : 0;
        if (
          pos.x >= vis.gridX &&
          pos.x <= vis.gridX + span &&
          pos.y >= vis.gridY &&
          pos.y <= vis.gridY + span
        ) {
          return vis;
        }
      }
      return null;
    };

    const attackerVis = findUnitAt(from);
    const defenderVis = findUnitAt(to);
    if (attackerVis) {
      attackerStartX = attackerVis.worldX;
      attackerStartZ = attackerVis.worldZ;
    }
    const targetX = defenderVis ? defenderVis.worldX : tW.wx;
    const targetZ = defenderVis ? defenderVis.worldZ : tW.wz;

    const dx = targetX - attackerStartX;
    const dz = targetZ - attackerStartZ;
    const dist = Math.hypot(dx, dz) || 1;
    const dirX = dx / dist;
    const dirZ = dz / dist;

    // Attacker anticipation windup + directional lunge (works cleanly for 1×1 & 2×2!)
    if (attackerVis && !this.reducedMotion) {
      this.lungeAnims.set(attackerVis.instanceId, {
        unitId: attackerVis.instanceId,
        dirX,
        dirZ,
        elapsed: 0,
        duration: isMissile ? 0.36 : 0.4,
        isMissile,
      });
    }

    const triggerImpact = () => {
      this.spawnImpactFX(targetX, endY, targetZ, isCrit, dirX, dirZ, defenderVis?.instanceId ?? null);
    };

    if (this.reducedMotion) {
      this.spawnBurst(targetX, endY, targetZ, isCrit ? '#fef08a' : '#fb7185', isCrit ? 12 : 8, 0.9);
      return;
    }

    if (isMissile) {
      const group = new THREE.Group();
      const coreColor = isCrit ? '#fef08a' : '#f97316';
      const haloColor = isCrit ? '#f59e0b' : '#fbbf24';
      const coreMat = new THREE.MeshBasicMaterial({ color: coreColor });
      const haloMat = new THREE.MeshBasicMaterial({
        color: haloColor,
        transparent: true,
        opacity: 0.48,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const core = new THREE.Mesh(this.projCoreGeo, coreMat);
      const halo = new THREE.Mesh(this.projHaloGeo, haloMat);
      const nose = new THREE.Mesh(this.projConeGeo, coreMat);
      nose.position.z = 0.14;
      group.add(halo, core, nose);
      group.scale.setScalar(isCrit ? 1.32 : 1.0);
      group.position.set(attackerStartX, startY, attackerStartZ);
      this.fxGroup.add(group);

      const startVec = new THREE.Vector3(attackerStartX, startY, attackerStartZ);
      this.projectiles.push({
        group,
        coreMat,
        haloMat,
        start: startVec,
        end: new THREE.Vector3(targetX, endY, targetZ),
        prevPos: startVec.clone(),
        arcHeight: Math.min(3.8, 1.0 + dist * 0.36),
        elapsed: 0,
        duration: Math.min(0.48, Math.max(0.28, 0.22 + dist * 0.025)),
        trailAccum: 0,
        isCrit,
        onImpact: triggerImpact,
      });
    } else {
      // Short beat lets anticipation lunge snap into impact!
      triggerImpact();
    }
  }

  private spawnImpactFX(
    x: number,
    y: number,
    z: number,
    isCrit: boolean,
    dirX: number,
    dirZ: number,
    defenderId: string | null
  ): void {
    // 1. Expanding impact flash ring(s)
    const addRing = (color: string, maxScale: number, duration: number, delay: number) => {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.impactRingGeo, mat);
      mesh.position.set(x, Math.max(0.18, y - 0.32), z);
      mesh.scale.setScalar(0.35);
      mesh.renderOrder = 32;
      mesh.visible = delay <= 0;
      this.fxGroup.add(mesh);
      this.impactRings.push({ mesh, mat, elapsed: 0, duration, maxScale, delay });
    };

    if (isCrit) {
      addRing('#ffffff', 2.45, 0.34, 0);
      addRing('#fef08a', 3.4, 0.46, 0.05);
    } else {
      addRing('#fde047', 2.05, 0.32, 0);
    }

    // 2. Radial starburst flash over defender chest
    const sbMat = new THREE.SpriteMaterial({
      map: this.starburstTex,
      color: isCrit ? '#fef08a' : '#f8fafc',
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthTest: false,
    });
    const sb = new THREE.Sprite(sbMat);
    sb.position.set(x, y + 0.14, z);
    sb.scale.set(0.4, 0.4, 1);
    sb.renderOrder = 48;
    this.fxGroup.add(sb);
    this.starbursts.push({
      sprite: sb,
      mat: sbMat,
      elapsed: 0,
      duration: isCrit ? 0.34 : 0.22,
      maxScale: isCrit ? 2.85 : 1.75,
    });

    // 3. Hit-spark burst shards (extra gold shatter sparks on CRIT!)
    if (isCrit) {
      this.spawnBurst(x, y + 0.12, z, '#fef08a', 18, 1.35);
      this.spawnBurst(x, y + 0.12, z, '#f59e0b', 12, 1.15);
      this.spawnBurst(x, y + 0.16, z, '#ffffff', 8, 1.45);
    } else {
      this.spawnBurst(x, y + 0.1, z, '#fb7185', 8, 0.95);
      this.spawnBurst(x, y + 0.1, z, '#f8fafc', 8, 1.05);
    }

    // 4. Defender recoil + white/red emissive flash pulse
    if (defenderId && this.visuals.has(defenderId)) {
      this.recoilAnims.set(defenderId, {
        unitId: defenderId,
        dirX,
        dirZ,
        elapsed: 0,
        duration: isCrit ? 0.42 : 0.3,
        isCrit,
      });
    }

    // 5. Micro camera shake
    this.onImpactShake?.(isCrit ? 0.3 : 0.13, isCrit ? 0.24 : 0.14);
  }

  public triggerHitPopup(x: number, y: number, text: string, color = '#f3f6fb'): void {
    let baseWX = tileToWorld(x, y, this.cols, this.rows).wx;
    let baseWZ = tileToWorld(x, y, this.cols, this.rows).wz;
    let baseElev = this.getElevation(x, y);
    let is2x2Unit = false;
    for (const vis of this.visuals.values()) {
      const span = vis.footprint === '2x2' ? 1 : 0;
      if (x >= vis.gridX && x <= vis.gridX + span && y >= vis.gridY && y <= vis.gridY + span) {
        baseWX = vis.worldX;
        baseWZ = vis.worldZ;
        baseElev = vis.worldY;
        is2x2Unit = vis.footprint === '2x2';
        break;
      }
    }
    const wx = baseWX;
    const wz = baseWZ;

    // Smart horizontal/vertical jitter stacking so simultaneous AoE damage/heal popups never stack unreadably
    const nearbyActive = this.popups.filter(
      (p) => Math.hypot(p.tileX - x, p.tileY - y) <= 0.85 && p.elapsed < 0.72
    ).length;
    const slotOffsets: Array<[number, number]> = [
      [0, 0],
      [0.36, 0.4],
      [-0.36, 0.44],
      [0.24, 0.84],
      [-0.28, 0.88],
      [0, 1.24],
    ];
    const [ox, oy] = slotOffsets[nearbyActive % slotOffsets.length];
    const jitterX = (Math.random() - 0.5) * 0.14;
    const startY = baseElev + (is2x2Unit ? 2.05 : 1.48) + oy;

    const upper = text.toUpperCase();
    const isCrit = upper.includes('CRIT');
    const isMiss = upper.includes('MISS');
    const isHype = upper.includes('HYPE');
    const isHeal = !isHype && text.trim().startsWith('+');

    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 96;
    const ctx = c.getContext('2d');
    if (ctx) {
      let fontSize = isCrit ? 48 : 42;
      ctx.font = `italic 800 ${fontSize}px "Chakra Petch", system-ui, sans-serif`;
      let tw = ctx.measureText(text).width;
      while (tw > 276 && fontSize > 22) {
        fontSize -= 2;
        ctx.font = `italic 800 ${fontSize}px "Chakra Petch", system-ui, sans-serif`;
        tw = ctx.measureText(text).width;
      }

      // Crisp translucent dark pill backing so popups stay ultra-readable on Day & Night tiles
      const pillW = Math.min(312, tw + 40);
      const pillH = isCrit ? 62 : 52;
      const pillX = (320 - pillW) * 0.5;
      const pillY = (96 - pillH) * 0.5;
      ctx.fillStyle = isCrit
        ? 'rgba(30, 18, 5, 0.82)'
        : isHype
        ? 'rgba(30, 20, 6, 0.86)'
        : isHeal
        ? 'rgba(5, 28, 22, 0.78)'
        : isMiss
        ? 'rgba(15, 23, 42, 0.78)'
        : 'rgba(5, 8, 15, 0.74)';
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, 14);
      ctx.fill();
      if (isCrit || isHeal || isHype) {
        ctx.strokeStyle = isCrit
          ? 'rgba(254, 240, 138, 0.85)'
          : isHype
          ? 'rgba(245, 158, 11, 0.9)'
          : 'rgba(42, 245, 184, 0.72)';
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 8;
      ctx.strokeStyle = 'rgba(5, 8, 15, 0.96)';
      ctx.strokeText(text, 160, 49);
      ctx.fillStyle = isCrit ? '#fef08a' : isHeal && color === '#f3f6fb' ? '#2af5b8' : color;
      ctx.fillText(text, 160, 49);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    const scaleMult = isCrit ? 1.2 : isMiss ? 0.96 : 1.02;
    sprite.position.set(wx + ox + jitterX, startY, wz);
    sprite.scale.set(1.68 * scaleMult, 0.52 * scaleMult, 1);
    sprite.renderOrder = 140 + Math.min(20, nearbyActive);
    this.fxGroup.add(sprite);

    this.popups.push({
      sprite,
      mat,
      tex,
      tileX: x,
      tileY: y,
      baseX: wx + ox + jitterX,
      startY,
      baseZ: wz,
      driftX: isMiss ? 0.32 : ox * 0.22,
      scaleMult,
      elapsed: 0,
      duration: this.reducedMotion ? 0.5 : isCrit ? 1.28 : 1.1,
    });
  }

  private acquireParticleMesh(
    kind: 'burst' | 'trail',
    colorHex: string,
    opacity: number
  ): THREE.Mesh {
    const pool = kind === 'burst' ? this.burstPool : this.trailPool;
    const reused = pool.pop();
    if (reused) {
      const mat = reused.material as THREE.MeshBasicMaterial;
      mat.color.set(colorHex);
      mat.opacity = opacity;
      reused.scale.setScalar(1);
      reused.rotation.set(0, 0, 0);
      return reused;
    }
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    return new THREE.Mesh(kind === 'burst' ? this.burstGeo : this.trailGeo, mat);
  }

  private releaseParticleMesh(mesh: THREE.Mesh): void {
    this.fxGroup.remove(mesh);
    const pool = mesh.geometry === this.burstGeo ? this.burstPool : this.trailPool;
    if (pool.length < 96) {
      pool.push(mesh);
    } else {
      (mesh.material as THREE.Material).dispose();
    }
  }

  private spawnBurst(
    x: number,
    y: number,
    z: number,
    colorHex: string,
    count: number,
    speedScale = 1.0
  ): void {
    for (let i = 0; i < count; i++) {
      const mesh = this.acquireParticleMesh('burst', colorHex, 0.96);
      mesh.position.set(x, y, z);
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const spd = (1.3 + Math.random() * 2.5) * speedScale;
      const vx = Math.cos(ang) * spd;
      const vy = (1.6 + Math.random() * 2.7) * speedScale;
      const vz = Math.sin(ang) * spd;
      mesh.lookAt(x + vx, y + vy, z + vz);
      this.fxGroup.add(mesh);
      this.particles.push({
        mesh,
        vx,
        vy,
        vz,
        gravity: 7.4,
        elapsed: 0,
        duration: 0.38 + Math.random() * 0.24,
        baseScale: 0.8 + Math.random() * 0.55,
        shrink: true,
      });
    }
  }

  private spawnTrailDot(pos: THREE.Vector3, isCrit: boolean): void {
    const mesh = this.acquireParticleMesh('trail', isCrit ? '#fef08a' : '#f97316', 0.78);
    mesh.position.set(
      pos.x + (Math.random() - 0.5) * 0.06,
      pos.y + (Math.random() - 0.5) * 0.06,
      pos.z + (Math.random() - 0.5) * 0.06
    );
    const baseScale = isCrit ? 1.25 : 0.92;
    mesh.scale.setScalar(baseScale);
    this.fxGroup.add(mesh);
    this.particles.push({
      mesh,
      vx: (Math.random() - 0.5) * 0.22,
      vy: 0.25 + Math.random() * 0.25,
      vz: (Math.random() - 0.5) * 0.22,
      gravity: 0.4,
      elapsed: 0,
      duration: 0.28,
      baseScale,
      shrink: true,
    });
  }

  public update(dt: number, elapsed: number, cameraYaw: number, cameraPitch = 0.56): void {
    const clampedDt = Math.min(Math.max(dt, 0), 0.1);
    const tiltX = -Math.max(0, Math.PI / 2 - cameraPitch);
    const sinYaw = Math.sin(cameraYaw);
    const cosYaw = Math.cos(cameraYaw);
    const sinPitch = Math.sin(cameraPitch);
    const cosPitch = Math.cos(cameraPitch);
    const topDownScale = getTopDownStandeeScale(cameraPitch);
    const topDownBlend =
      cameraPitch < 0.25
        ? Math.max(0, Math.min(1, 1 - (cameraPitch - 0.06) / 0.19))
        : 0;

    // Billboard all cutouts cleanly toward camera yaw + pitch so sprites preserve exact 1:1 proportions
    for (const vis of this.visuals.values()) {
      const is2x2 = vis.footprint === '2x2';
      vis.modelGroup.rotation.order = 'YXZ';
      vis.modelGroup.rotation.y = cameraYaw;
      vis.modelGroup.rotation.x = tiltX;
      vis.modelGroup.scale.setScalar(topDownScale);
      const topDownShift = (is2x2 ? 0.64 : 0.30) * topDownBlend;
      vis.modelGroup.position.x = sinYaw * topDownShift;
      vis.modelGroup.position.z = cosYaw * topDownShift;

      const wx = vis.root.position.x;
      const wz = vis.root.position.z;
      const onHighGroundBonus = vis.root.position.y > 0.1 ? 3 : 2;
      const unitModelOrder = computeEntityRenderOrder(wx, wz, cameraYaw, onHighGroundBonus);
      for (let i = 0; i < vis.modelMeshes.length; i++) {
        vis.modelMeshes[i].renderOrder = unitModelOrder;
      }

      const badgeOffset = is2x2 ? 0.92 : 0.46;
      const depthOrder = computeBadgeRenderOrder(wx, wz, cameraYaw, 0);
      vis.badgeSprite.position.x = sinYaw * badgeOffset;
      vis.badgeSprite.position.z = cosYaw * badgeOffset;
      vis.badgeSprite.renderOrder = depthOrder;

      // Offset High-Ground & Cover/Hidden badges along camera screen-up vector so they never overlap the HP bar
      const badgeGap = vis.badgeH * 0.5 + 0.15 + 0.05;
      const upBaseX = vis.badgeSprite.position.x - sinYaw * cosPitch * badgeGap;
      const upBaseY = vis.badgeSprite.position.y + sinPitch * badgeGap;
      const upBaseZ = vis.badgeSprite.position.z - cosYaw * cosPitch * badgeGap;
      const bothTopBadges = vis.hgBadgeSprite.visible && vis.coverBadgeSprite.visible;
      const sideSplit = bothTopBadges ? 0.17 : 0;
      vis.hgBadgeSprite.position.set(
        upBaseX - cosYaw * sideSplit,
        upBaseY,
        upBaseZ + sinYaw * sideSplit
      );
      vis.hgBadgeSprite.renderOrder = depthOrder + 1;
      vis.coverBadgeSprite.position.set(
        upBaseX + cosYaw * sideSplit,
        upBaseY,
        upBaseZ - sinYaw * sideSplit
      );
      vis.coverBadgeSprite.renderOrder = depthOrder + 1;

      // Rotate status sprite offsets with cameraYaw so orbiting keeps them aligned on the standee
      const lockSide = is2x2 ? 0.72 : 0.36;
      vis.lockSprite.position.x = cosYaw * lockSide;
      vis.lockSprite.position.z = -sinYaw * lockSide;
      vis.lockSprite.renderOrder = depthOrder + 2;
      const tdFront = 0.18;
      vis.twoDriveSprite.position.x = sinYaw * tdFront;
      vis.twoDriveSprite.position.z = cosYaw * tdFront;
      vis.twoDriveSprite.renderOrder = depthOrder + 3;

      if (vis.bloomMesh && vis.bloomMesh.visible && !this.reducedMotion) {
        const s = 0.96 + 0.08 * Math.sin(elapsed * 4.2);
        vis.bloomMesh.scale.set(s, s, 1);
      }
      if (vis.twoDriveSprite.visible && !this.reducedMotion) {
        vis.twoDriveSprite.material.rotation = -elapsed * 1.9;
      }
      if (vis.hyperAuraGroup.visible && !this.reducedMotion) {
        vis.hyperAuraGroup.rotation.y = elapsed * 1.3;
      }
    }

    // Move hop animations
    if (this.moveAnims.size > 0) {
      for (const [id, anim] of this.moveAnims) {
        const vis = this.visuals.get(id);
        if (!vis) {
          this.moveAnims.delete(id);
          continue;
        }
        anim.elapsed += clampedDt;
        const u = Math.min(1, anim.elapsed / anim.duration);
        const segs = anim.points.length - 1;
        const scaled = u * segs;
        const idx = Math.min(segs - 1, Math.floor(scaled));
        const localT = scaled - idx;
        const p0 = anim.points[idx];
        const p1 = anim.points[idx + 1];
        const hopY = Math.sin(localT * Math.PI) * 0.34;
        vis.root.position.set(
          THREE.MathUtils.lerp(p0.x, p1.x, localT),
          THREE.MathUtils.lerp(p0.y, p1.y, localT) + hopY,
          THREE.MathUtils.lerp(p0.z, p1.z, localT)
        );
        if (u >= 1) {
          this.moveAnims.delete(id);
          vis.root.position.set(vis.worldX, vis.worldY, vis.worldZ);
        }
      }
    }

    // Attacker anticipation windup + directional lunge animations
    if (this.lungeAnims.size > 0) {
      for (const [id, anim] of this.lungeAnims) {
        const vis = this.visuals.get(id);
        if (!vis) {
          this.lungeAnims.delete(id);
          continue;
        }
        anim.elapsed += clampedDt;
        const u = Math.min(1, anim.elapsed / anim.duration);
        let thrust = 0;
        let hop = 0;
        if (u < 0.24) {
          // Anticipation pullback
          const p = u / 0.24;
          thrust = -Math.sin(p * Math.PI * 0.5) * 0.2;
        } else if (u < 0.54) {
          // Explosive strike lunge / missile kick
          const p = (u - 0.24) / 0.3;
          const maxThrust = anim.isMissile ? 0.28 : 0.62;
          thrust = THREE.MathUtils.lerp(-0.2, maxThrust, Math.sin(p * Math.PI * 0.5));
          hop = Math.sin(p * Math.PI) * (anim.isMissile ? 0.12 : 0.22);
        } else {
          // Crisp damped settle
          const p = (u - 0.54) / 0.46;
          const maxThrust = anim.isMissile ? 0.28 : 0.62;
          thrust = maxThrust * Math.pow(1 - p, 2);
        }
        vis.root.position.set(
          vis.worldX + anim.dirX * thrust,
          vis.worldY + hop,
          vis.worldZ + anim.dirZ * thrust
        );
        if (u >= 1) {
          this.lungeAnims.delete(id);
          vis.root.position.set(vis.worldX, vis.worldY, vis.worldZ);
        }
      }
    }

    // Defender hit recoil + white/red emissive flash pulse
    if (this.recoilAnims.size > 0) {
      for (const [id, anim] of this.recoilAnims) {
      const vis = this.visuals.get(id);
      if (!vis) {
        this.recoilAnims.delete(id);
        continue;
      }
      anim.elapsed += clampedDt;
      const u = Math.min(1, anim.elapsed / anim.duration);
      const decay = Math.pow(1 - u, 1.8);
      const knock = Math.sin(Math.min(1, u * 1.4) * Math.PI) * (anim.isCrit ? 0.32 : 0.2);
      const shake = Math.sin(u * Math.PI * 9) * (anim.isCrit ? 0.14 : 0.08) * decay;
      vis.root.position.set(
        vis.worldX + anim.dirX * knock - anim.dirZ * shake,
        vis.worldY,
        vis.worldZ + anim.dirZ * knock + anim.dirX * shake
      );

      // Flash tint: bright gold/white -> coral crimson -> restore
      const flashColor =
        u < 0.22 ? (anim.isCrit ? 0xfef08a : 0xffffff) : u < 0.62 ? 0xff4d6a : vis.actedDimmed ? 0xbfc7d4 : 0xffffff;
      for (const m of vis.modelMeshes) {
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.color.setHex(flashColor);
      }

      if (u >= 1) {
        this.recoilAnims.delete(id);
        vis.root.position.set(vis.worldX, vis.worldY, vis.worldZ);
        const restore = vis.actedDimmed ? 0xbfc7d4 : 0xffffff;
        for (const m of vis.modelMeshes) {
          const mat = m.material as THREE.MeshBasicMaterial;
          mat.color.setHex(restore);
        }
      }
      }
    }

    // Parabolic missile / siege projectiles with fading trail particles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.elapsed += clampedDt;
      const u = Math.min(1, p.elapsed / p.duration);
      p.prevPos.copy(p.group.position);
      p.group.position.lerpVectors(p.start, p.end, u);
      p.group.position.y += Math.sin(u * Math.PI) * p.arcHeight;
      if (p.group.position.distanceToSquared(p.prevPos) > 0.0001) {
        p.group.lookAt(
          p.group.position.x + (p.group.position.x - p.prevPos.x),
          p.group.position.y + (p.group.position.y - p.prevPos.y),
          p.group.position.z + (p.group.position.z - p.prevPos.z)
        );
      }
      p.trailAccum += clampedDt;
      if (p.trailAccum >= 0.022 && u < 0.98) {
        p.trailAccum = 0;
        this.spawnTrailDot(p.group.position, p.isCrit);
      }
      if (u >= 1) {
        this.fxGroup.remove(p.group);
        p.coreMat.dispose();
        p.haloMat.dispose();
        p.onImpact?.();
        this.projectiles.splice(i, 1);
      }
    }

    // Expanding impact flash rings
    for (let i = this.impactRings.length - 1; i >= 0; i--) {
      const r = this.impactRings[i];
      if (r.delay > 0) {
        r.delay -= clampedDt;
        if (r.delay <= 0) r.mesh.visible = true;
        continue;
      }
      r.elapsed += clampedDt;
      const u = Math.min(1, r.elapsed / r.duration);
      const easeOut = 1 - Math.pow(1 - u, 3);
      r.mesh.scale.setScalar(0.35 + easeOut * r.maxScale);
      r.mat.opacity = Math.max(0, (1 - u) * 0.9);
      if (u >= 1) {
        this.fxGroup.remove(r.mesh);
        r.mat.dispose();
        this.impactRings.splice(i, 1);
      }
    }

    // Starburst impact flashes
    for (let i = this.starbursts.length - 1; i >= 0; i--) {
      const sb = this.starbursts[i];
      sb.elapsed += clampedDt;
      const u = Math.min(1, sb.elapsed / sb.duration);
      const sc = 0.45 + Math.sin(u * Math.PI * 0.7) * sb.maxScale;
      sb.sprite.scale.set(sc, sc, 1);
      sb.mat.rotation = u * 1.4;
      sb.mat.opacity = Math.max(0, 1 - Math.pow(u, 1.4));
      if (u >= 1) {
        this.fxGroup.remove(sb.sprite);
        sb.mat.dispose();
        this.starbursts.splice(i, 1);
      }
    }

    // Particle bursts & projectile trails
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.elapsed += clampedDt;
      const u = Math.min(1, pt.elapsed / pt.duration);
      pt.vy -= pt.gravity * clampedDt;
      pt.mesh.position.x += pt.vx * clampedDt;
      pt.mesh.position.y += pt.vy * clampedDt;
      pt.mesh.position.z += pt.vz * clampedDt;
      if (pt.shrink) {
        pt.mesh.scale.setScalar(Math.max(0.05, pt.baseScale * (1 - u * 0.78)));
      }
      const m = pt.mesh.material as THREE.MeshBasicMaterial;
      m.opacity = Math.max(0, (1 - u) * 0.95);
      if (u >= 1) {
        this.releaseParticleMesh(pt.mesh);
        this.particles.splice(i, 1);
      }
    }

    // Floating damage / crit / miss / heal / status popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.elapsed += clampedDt;
      const u = Math.min(1, pop.elapsed / pop.duration);
      const scalePop = u < 0.14 ? 1.42 - (u / 0.14) * 0.42 : 1.0;
      pop.sprite.scale.set(2.05 * pop.scaleMult * scalePop, 0.62 * pop.scaleMult * scalePop, 1);
      pop.sprite.position.x = pop.baseX + pop.driftX * u;
      pop.sprite.position.y = pop.startY + (1 - Math.pow(1 - u, 2)) * 1.05;
      pop.mat.opacity = u > 0.66 ? Math.max(0, 1 - (u - 0.66) / 0.34) : 1;
      if (u >= 1) {
        this.fxGroup.remove(pop.sprite);
        pop.mat.dispose();
        pop.tex.dispose();
        this.popups.splice(i, 1);
      }
    }
  }

  private makeStarburstTex(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 128, 128);
      const rg = ctx.createRadialGradient(64, 64, 2, 64, 64, 58);
      rg.addColorStop(0, 'rgba(255,255,255,1)');
      rg.addColorStop(0.28, 'rgba(254,240,138,0.82)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, 128, 128);

      ctx.save();
      ctx.translate(64, 64);
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      for (let i = 0; i < 8; i++) {
        ctx.rotate(Math.PI / 4);
        ctx.beginPath();
        ctx.moveTo(0, -6);
        ctx.lineTo(i % 2 === 0 ? 60 : 38, 0);
        ctx.lineTo(0, 6);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private makeRadialTex(innerColor: string, outerColor: string): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
      grad.addColorStop(0, innerColor);
      grad.addColorStop(0.65, innerColor);
      grad.addColorStop(1, outerColor);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private makeLockIconTex(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 96;
    c.height = 96;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.beginPath();
      ctx.arc(48, 48, 40, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = '#4aa3ff';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(48, 38, 14, Math.PI, 0, false);
      ctx.stroke();
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.roundRect(28, 40, 40, 30, 6);
      ctx.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private makeTwoDriveTex(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.strokeStyle = '#67e8f9';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(64, 64, 38, 0.25, Math.PI * 0.9);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(64, 64, 38, Math.PI + 0.25, Math.PI * 1.9);
      ctx.stroke();
      ctx.fillStyle = '#67e8f9';
      ctx.beginPath();
      ctx.moveTo(22, 66); ctx.lineTo(38, 52); ctx.lineTo(38, 76); ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(106, 62); ctx.lineTo(90, 52); ctx.lineTo(90, 76); ctx.closePath(); ctx.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private makeHiddenSilhouetteTex(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 20, 0, 240);
      grad.addColorStop(0, '#6366f1');
      grad.addColorStop(1, '#1e293b');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(128, 92, 50, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(70, 138, 116, 102, 34);
      ctx.fill();
      ctx.fillStyle = '#e0e7ff';
      ctx.font = '800 64px "Chakra Petch", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', 128, 100);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private removeUnitVisual(id: string): void {
    const vis = this.visuals.get(id);
    if (!vis) return;
    this.group.remove(vis.root);
    vis.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry && !this.sharedUnitGeos.has(mesh.geometry)) {
        mesh.geometry.dispose();
      }
      if (mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) m.dispose();
      }
    });
    vis.badgeTex.dispose();
    this.visuals.delete(id);
    this.cachedPickMeshes = null;
    this.moveAnims.delete(id);
    this.lungeAnims.delete(id);
    this.recoilAnims.delete(id);
  }

  private clearAllUnits(): void {
    for (const id of Array.from(this.visuals.keys())) {
      this.removeUnitVisual(id);
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.lastGameState = null;
    this.lastMatchId = null;
    this.clearAllUnits();
    for (const p of this.projectiles) {
      this.fxGroup.remove(p.group);
      p.coreMat.dispose();
      p.haloMat.dispose();
    }
    this.projectiles = [];
    for (const r of this.impactRings) {
      this.fxGroup.remove(r.mesh);
      r.mat.dispose();
    }
    this.impactRings = [];
    for (const sb of this.starbursts) {
      this.fxGroup.remove(sb.sprite);
      sb.mat.dispose();
    }
    this.starbursts = [];
    for (const pt of this.particles) {
      this.fxGroup.remove(pt.mesh);
      (pt.mesh.material as THREE.Material).dispose();
    }
    this.particles = [];
    for (const mesh of this.burstPool) {
      (mesh.material as THREE.Material).dispose();
    }
    this.burstPool = [];
    for (const mesh of this.trailPool) {
      (mesh.material as THREE.Material).dispose();
    }
    this.trailPool = [];
    for (const pop of this.popups) {
      this.fxGroup.remove(pop.sprite);
      pop.mat.dispose();
      pop.tex.dispose();
    }
    this.popups = [];

    for (const tex of this.spriteTexCache.values()) tex.dispose();
    this.spriteTexCache.clear();
    this.pendingLoads.clear();
    this.failedLoadAttempts.clear();
    this.trackedSpriteKeys.clear();
    for (const tex of this.fallbackTexCache.values()) tex.dispose();
    this.fallbackTexCache.clear();

    this.shadowTex.dispose();
    this.bloomTex.dispose();
    this.lockTex.dispose();
    this.twoDriveTex.dispose();
    this.hiddenCutoutTex.dispose();
    this.starburstTex.dispose();
    this.hgBadgeTex?.dispose();
    this.hiddenCoverBadgeTex?.dispose();
    this.coverShieldBadgeTex?.dispose();
    this.discShadowGeo.dispose();
    this.sigShadowGeo.dispose();
    this.bloomGeo.dispose();
    this.sigBloomGeo.dispose();
    this.barHGeo.dispose();
    this.barVGeo.dispose();
    this.iceGeo.dispose();
    this.moteGeo.dispose();
    this.hyperRingGeo.dispose();
    this.burstGeo.dispose();
    this.trailGeo.dispose();
    this.impactRingGeo.dispose();
    this.projCoreGeo.dispose();
    this.projHaloGeo.dispose();
    this.projConeGeo.dispose();
  }
}
