/**
 * Nasdaqia Tactics Online v1 — Sculpted 3D Tabletop Diorama Terrain Builder
 *
 * Constructs the beveled extruded tabletop slab (`#0f172a` / `#334155`),
 * desaturated low-saturation checkerboard tiles, distinct 3D geometry & GLSL
 * shaders for all 7 core tiles + all 8 v1.1+ extension/hazard tiles, cohesive
 * 2×2 Center Exchange trading pit, diegetic `flank_border` paywall/lock strips,
 * and strictly interior translucent tile overlays.
 */

import * as THREE from 'three';
import { assetUrl } from '../core/dataLoader';
import { getUnitPrimaryFlank, hasAlphaInMatch, isUnitActiveOnBoard } from '../core/movement';
import type {
  FlankIndex,
  GameState,
  GridPos,
  ParsedMap,
  PlayerId,
  TileType,
  VixRegime,
} from '../core/types';
import {
  RENDER_TEAM_COLORS,
  STANDEE_BASE_COLORS,
  type MapThemeEntry,
  type PendingDeployUnit,
  type ReachableTileRef,
} from './types';

export const TILE_SIZE = 1.0;
export const HIGH_GROUND_HEIGHT = 0.32;
export const RIVER_DEPTH = -0.18;

export function tileToWorld(
  x: number,
  y: number,
  cols: number,
  rows: number
): { wx: number; wz: number } {
  return {
    wx: x + 0.5 - cols / 2,
    wz: y + 0.5 - rows / 2,
  };
}

export function getTileSurfaceY(type: TileType, enableV11Terrain: boolean): number {
  if (type === 'high_ground' && enableV11Terrain) return HIGH_GROUND_HEIGHT;
  if (type === 'river') return RIVER_DEPTH;
  if (type === 'bridge') return 0.02;
  return 0;
}

interface MapBiomeStyle {
  mapId: string;
  slabBody: string;
  collarColor: string;
  cornerCapColor: string;
  basinColor: string;
  ledAccent: string;
  plainRoughness: number;
  plainMetalness: number;
  cyberGrid: boolean;
  roadBase: string;
  roadStripe: string;
  groveTurf: string;
  groveFoliageA: string;
  groveFoliageB: string;
  groveHolo: boolean;
  riverDeep: string;
  riverRipple: string;
  riverFiber: string;
  wallColor: string;
  wallCapColor: string;
  wallStripeColor: string;
  highGroundDeck: string;
  highGroundRail: string;
  moltenVents: boolean;
}

function getBiomeStyle(mapId: string, isNight: boolean): MapBiomeStyle {
  switch (mapId) {
    case 'small_silicon_strip':
      return {
        mapId,
        slabBody: isNight ? '#101b2d' : '#2c3a4f',
        collarColor: isNight ? '#344761' : '#586b82',
        cornerCapColor: '#14b8a6',
        basinColor: isNight ? '#071522' : '#0c2b3d',
        ledAccent: '#2dd4bf',
        plainRoughness: isNight ? 0.8 : 0.72,
        plainMetalness: 0.12,
        cyberGrid: false,
        roadBase: isNight ? '#2c415c' : '#8596aa',
        roadStripe: '#38bdf8',
        groveTurf: isNight ? '#20523c' : '#4a755e',
        groveFoliageA: isNight ? '#2e7d5b' : '#3d8764',
        groveFoliageB: isNight ? '#1f5b42' : '#2d6a4f',
        groveHolo: false,
        riverDeep: '#0e4a6d',
        riverRipple: '#2889b5',
        riverFiber: '#38bdf8',
        wallColor: isNight ? '#2c394d' : '#4b586b',
        wallCapColor: '#94a3b8',
        wallStripeColor: '#2dd4bf',
        highGroundDeck: isNight ? '#415673' : '#8b9cb0',
        highGroundRail: '#94a3b8',
        moltenVents: false,
      };
    case 'small_data_center_bridges':
      return {
        mapId,
        slabBody: isNight ? '#0b1628' : '#223247',
        collarColor: isNight ? '#243c5c' : '#465e7a',
        cornerCapColor: '#38bdf8',
        basinColor: isNight ? '#041224' : '#082542',
        ledAccent: '#38bdf8',
        plainRoughness: 0.62,
        plainMetalness: 0.28,
        cyberGrid: false,
        roadBase: isNight ? '#223854' : '#7389a3',
        roadStripe: '#38bdf8',
        groveTurf: isNight ? '#1a4942' : '#3d6e66',
        groveFoliageA: isNight ? '#287a6b' : '#358576',
        groveFoliageB: isNight ? '#1c5a52' : '#27665c',
        groveHolo: false,
        riverDeep: isNight ? '#0a3f6b' : '#0b4f82',
        riverRipple: '#38bdf8',
        riverFiber: '#7dd3fc',
        wallColor: isNight ? '#1f304a' : '#3b4f69',
        wallCapColor: '#67e8f9',
        wallStripeColor: '#38bdf8',
        highGroundDeck: isNight ? '#334d6e' : '#778ea8',
        highGroundRail: '#7dd3fc',
        moltenVents: false,
      };
    case 'small_garage_startup':
      return {
        mapId,
        slabBody: isNight ? '#1f1a17' : '#423932',
        collarColor: isNight ? '#4a3d33' : '#756354',
        cornerCapColor: '#f59e0b',
        basinColor: '#1a1614',
        ledAccent: '#fbbf24',
        plainRoughness: 0.9,
        plainMetalness: 0.06,
        cyberGrid: false,
        roadBase: isNight ? '#36322f' : '#857d75',
        roadStripe: '#fbbf24',
        groveTurf: isNight ? '#364d2b' : '#5e7348',
        groveFoliageA: isNight ? '#4a7038' : '#65854b',
        groveFoliageB: isNight ? '#37542a' : '#4d6b38',
        groveHolo: false,
        riverDeep: '#1d4454',
        riverRipple: '#3a7a91',
        riverFiber: '#fbbf24',
        wallColor: isNight ? '#423830' : '#695c51',
        wallCapColor: '#d97706',
        wallStripeColor: '#fbbf24',
        highGroundDeck: isNight ? '#54463b' : '#968473',
        highGroundRail: '#d97706',
        moltenVents: false,
      };
    case 'medium_ipo_trading_floor':
      return {
        mapId,
        slabBody: isNight ? '#1c1824' : '#3d332c',
        collarColor: isNight ? '#4f4030' : '#786248',
        cornerCapColor: '#f59e0b',
        basinColor: '#15121f',
        ledAccent: '#fde047',
        plainRoughness: 0.42,
        plainMetalness: 0.22,
        cyberGrid: false,
        roadBase: isNight ? '#2c2f4a' : '#8d8799',
        roadStripe: '#fde047',
        groveTurf: isNight ? '#1f4f3c' : '#42705a',
        groveFoliageA: isNight ? '#2e7558' : '#3f8265',
        groveFoliageB: isNight ? '#1f5741' : '#2e634c',
        groveHolo: false,
        riverDeep: '#193b5e',
        riverRipple: '#3b7bb8',
        riverFiber: '#fde047',
        wallColor: isNight ? '#302b3d' : '#574e47',
        wallCapColor: '#f59e0b',
        wallStripeColor: '#fde047',
        highGroundDeck: isNight ? '#4c465c' : '#9c9284',
        highGroundRail: '#f59e0b',
        moltenVents: false,
      };
    case 'medium_antitrust_canyon':
      return {
        mapId,
        slabBody: isNight ? '#181c26' : '#3d3b38',
        collarColor: isNight ? '#44413c' : '#756f64',
        cornerCapColor: '#d97706',
        basinColor: '#101826',
        ledAccent: '#f59e0b',
        plainRoughness: 0.82,
        plainMetalness: 0.1,
        cyberGrid: false,
        roadBase: isNight ? '#353945' : '#85827b',
        roadStripe: '#f59e0b',
        groveTurf: isNight ? '#2d4a36' : '#596e52',
        groveFoliageA: isNight ? '#426b49' : '#637d57',
        groveFoliageB: isNight ? '#2f5236' : '#4c6342',
        groveHolo: false,
        riverDeep: isNight ? '#12334d' : '#1b4a69',
        riverRipple: '#3b7396',
        riverFiber: '#f59e0b',
        wallColor: isNight ? '#47433c' : '#7a7368',
        wallCapColor: '#d6c7a8',
        wallStripeColor: '#f59e0b',
        highGroundDeck: isNight ? '#59544b' : '#9e9688',
        highGroundRail: '#d97706',
        moltenVents: false,
      };
    case 'medium_cloud_campus':
      return {
        mapId,
        slabBody: isNight ? '#0e2124' : '#2c4a47',
        collarColor: isNight ? '#274d4a' : '#5d827c',
        cornerCapColor: '#10b981',
        basinColor: isNight ? '#062629' : '#0d4f52',
        ledAccent: '#34d399',
        plainRoughness: 0.65,
        plainMetalness: 0.14,
        cyberGrid: false,
        roadBase: isNight ? '#25474a' : '#82a3a0',
        roadStripe: '#67e8f9',
        groveTurf: isNight ? '#195c3e' : '#3d825f',
        groveFoliageA: isNight ? '#289460' : '#35a36b',
        groveFoliageB: isNight ? '#1c6e47' : '#267d50',
        groveHolo: false,
        riverDeep: isNight ? '#0b5c63' : '#0f7a82',
        riverRipple: '#2dd4bf',
        riverFiber: '#a7f3d0',
        wallColor: isNight ? '#27474a' : '#5f7d7a',
        wallCapColor: '#a7f3d0',
        wallStripeColor: '#34d399',
        highGroundDeck: isNight ? '#396163' : '#87a8a3',
        highGroundRail: '#34d399',
        moltenVents: false,
      };
    case 'large_wall_street_corridor':
      return {
        mapId,
        slabBody: isNight ? '#121621' : '#2f3440',
        collarColor: isNight ? '#363e4f' : '#5b6270',
        cornerCapColor: '#eab308',
        basinColor: '#0c1220',
        ledAccent: '#fbbf24',
        plainRoughness: 0.52,
        plainMetalness: 0.24,
        cyberGrid: false,
        roadBase: isNight ? '#262d3d' : '#737985',
        roadStripe: '#facc15',
        groveTurf: isNight ? '#224a38' : '#4a6e59',
        groveFoliageA: isNight ? '#326e52' : '#42805f',
        groveFoliageB: isNight ? '#24523d' : '#316348',
        groveHolo: false,
        riverDeep: '#103952',
        riverRipple: '#2c6f94',
        riverFiber: '#facc15',
        wallColor: isNight ? '#2d3340' : '#535a69',
        wallCapColor: '#eab308',
        wallStripeColor: '#fbbf24',
        highGroundDeck: isNight ? '#444c5e' : '#868d9c',
        highGroundRail: '#eab308',
        moltenVents: false,
      };
    case 'large_fab_foundry':
      return {
        mapId,
        slabBody: isNight ? '#1c120f' : '#3b2b24',
        collarColor: isNight ? '#4a3126' : '#6e4e3e',
        cornerCapColor: '#f97316',
        basinColor: isNight ? '#2e0d05' : '#471508',
        ledAccent: '#fb923c',
        plainRoughness: 0.72,
        plainMetalness: 0.34,
        cyberGrid: false,
        roadBase: isNight ? '#382a24' : '#7d6b61',
        roadStripe: '#fb923c',
        groveTurf: isNight ? '#383d28' : '#5d6346',
        groveFoliageA: isNight ? '#506138' : '#6b7a4b',
        groveFoliageB: isNight ? '#3a4728' : '#525e39',
        groveHolo: false,
        riverDeep: isNight ? '#7c1d0a' : '#9a2a0e',
        riverRipple: '#f97316',
        riverFiber: '#fde047',
        wallColor: isNight ? '#382822' : '#5c463c',
        wallCapColor: '#fb923c',
        wallStripeColor: '#f97316',
        highGroundDeck: isNight ? '#4f3a31' : '#8c7264',
        highGroundRail: '#fb923c',
        moltenVents: true,
      };
    case 'large_metaverse_plaza':
      return {
        mapId,
        slabBody: isNight ? '#110d24' : '#2c254a',
        collarColor: isNight ? '#31245e' : '#534385',
        cornerCapColor: '#e879f9',
        basinColor: '#0c0821',
        ledAccent: '#e879f9',
        plainRoughness: 0.45,
        plainMetalness: 0.32,
        cyberGrid: true,
        roadBase: isNight ? '#241b4a' : '#6a5d99',
        roadStripe: '#f0abfc',
        groveTurf: isNight ? '#251e54' : '#4a3f82',
        groveFoliageA: '#38bdf8',
        groveFoliageB: '#c084fc',
        groveHolo: true,
        riverDeep: '#1d1654',
        riverRipple: '#a855f7',
        riverFiber: '#38bdf8',
        wallColor: isNight ? '#231b45' : '#453973',
        wallCapColor: '#38bdf8',
        wallStripeColor: '#e879f9',
        highGroundDeck: isNight ? '#362a66' : '#7365a8',
        highGroundRail: '#e879f9',
        moltenVents: false,
      };
    default:
      return {
        mapId,
        slabBody: '#0f172a',
        collarColor: isNight ? '#334155' : '#475569',
        cornerCapColor: isNight ? '#475569' : '#64748b',
        basinColor: isNight ? '#07131e' : '#0a2538',
        ledAccent: '#38bdf8',
        plainRoughness: isNight ? 0.84 : 0.78,
        plainMetalness: 0.08,
        cyberGrid: false,
        roadBase: isNight ? '#314763' : '#8e9bab',
        roadStripe: '#38bdf8',
        groveTurf: isNight ? '#214d3a' : '#4a6b5c',
        groveFoliageA: isNight ? '#2f7255' : '#3a7a5c',
        groveFoliageB: isNight ? '#21543f' : '#2d6349',
        groveHolo: false,
        riverDeep: isNight ? '#114d70' : '#0e4a6d',
        riverRipple: isNight ? '#2889b5' : '#2d7ea3',
        riverFiber: '#38bdf8',
        wallColor: isNight ? '#2d3748' : '#434c5c',
        wallCapColor: isNight ? '#7c8ba1' : '#94a3b8',
        wallStripeColor: '#38bdf8',
        highGroundDeck: isNight ? '#44546d' : '#8592a4',
        highGroundRail: isNight ? '#94a3b8' : '#64748b',
        moltenVents: false,
      };
  }
}

interface ExchangePointVisual {
  id: string;
  tiles: GridPos[];
  isCenter2x2: boolean;
  owner: PlayerId | null;
  trimMat: THREE.MeshStandardMaterial;
  emblemMat: THREE.MeshBasicMaterial;
  pulseMesh: THREE.Mesh;
  pulseMat: THREE.MeshBasicMaterial;
  holoRing: THREE.Mesh;
  holoRingMat: THREE.MeshBasicMaterial;
  beaconGroup: THREE.Group;
  beaconMat: THREE.MeshBasicMaterial;
  beaconHaloMat: THREE.MeshBasicMaterial;
  beaconBaseY: number;
}

interface FlankStripVisual {
  flankBoundary: 0 | 1; // 0 = W|C seam, 1 = C|E seam
  leftFlank: FlankIndex;
  rightFlank: FlankIndex;
  mat: THREE.MeshBasicMaterial;
  dashTex: THREE.CanvasTexture;
}

interface VentParticle {
  mesh: THREE.Mesh;
  baseX: number;
  baseZ: number;
  driftX: number;
  driftZ: number;
  phase: number;
  speed: number;
  isExtra: boolean;
}

interface SparkVisual {
  mesh: THREE.Object3D;
  phase: number;
  period: number;
}

interface CandleBarVisual {
  mesh: THREE.Mesh;
  wick: THREE.Mesh;
  baseScaleY: number;
  phase: number;
}

interface SwayTreeVisual {
  pivot: THREE.Object3D;
  phase: number;
  speed: number;
  amp: number;
}

interface BlinkLedVisual {
  mat: THREE.MeshBasicMaterial;
  phase: number;
  speed: number;
  onColor: THREE.Color;
  offColor: THREE.Color;
}

export class TerrainBuilder {
  public readonly group = new THREE.Group();
  public readonly overlayGroup = new THREE.Group();
  public readonly pickPlaneGroup = new THREE.Group();

  private readonly terrainGroup = new THREE.Group();
  private readonly slabGroup = new THREE.Group();
  private readonly flankGroup = new THREE.Group();
  private readonly coordsGroup = new THREE.Group();

  private readonly texLoader = new THREE.TextureLoader();
  private readonly textureCache = new Map<string, THREE.Texture>();
  private readonly maxAnisotropy: number;

  private cols = 12;
  private rows = 14;
  private builtKey = '';
  private effectiveTypes: TileType[][] = [];
  private enableV11 = true;

  private riverShaderMats: THREE.ShaderMaterial[] = [];
  private exchangeVisuals = new Map<string, ExchangePointVisual>();
  private flankStrips: FlankStripVisual[] = [];
  private ventParticles: VentParticle[] = [];
  private cableSparks: SparkVisual[] = [];
  private candleBars: CandleBarVisual[] = [];
  private riftRings: THREE.Mesh[] = [];
  private swayTrees: SwayTreeVisual[] = [];
  private rubbleLeds: BlinkLedVisual[] = [];
  private pickPlane: THREE.Mesh | null = null;
  private reducedMotion = false;
  private lowFx = false;

  // Independently-keyed overlay sub-groups & persistent shared resources (zero rebuilds on hover!)
  private readonly tileOverlaysGroup = new THREE.Group();
  private readonly pathOverlayGroup = new THREE.Group();
  private readonly overlayPadGeo = new THREE.PlaneGeometry(1, 1);
  private readonly overlayDeployP1Mat = new THREE.MeshBasicMaterial({
    color: RENDER_TEAM_COLORS.p1,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
  });
  private readonly overlayDeployP2Mat = new THREE.MeshBasicMaterial({
    color: RENDER_TEAM_COLORS.p2,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
  });
  private readonly overlayReachMat = new THREE.MeshBasicMaterial({
    color: '#38bdf8',
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  private readonly overlayReachFlankMat = new THREE.MeshBasicMaterial({
    color: '#f59e0b',
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  private readonly overlayAttackMat = new THREE.MeshBasicMaterial({
    color: '#ff4d6a',
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  private readonly pathTubeMat = new THREE.MeshBasicMaterial({
    color: '#fde047',
    transparent: true,
    opacity: 0.86,
    depthWrite: false,
  });
  private readonly pathArrowGeo = new THREE.ConeGeometry(0.16, 0.28, 4);
  private readonly pathArrowMat = new THREE.MeshBasicMaterial({ color: '#fde047' });
  private readonly hoverBracketGeo = new THREE.PlaneGeometry(0.94, 0.94);
  private hoverBracketTex: THREE.CanvasTexture | null = null;
  private hoverBracketMat: THREE.MeshBasicMaterial | null = null;
  private hoverBracketMesh: THREE.Mesh | null = null;
  private readonly deployGhost1x1Geo = new THREE.CylinderGeometry(0.38, 0.4, 0.09, 24);
  private readonly deployGhost2x2Geo = new THREE.BoxGeometry(1.74, 0.1, 1.74);
  private readonly deployGhostMat = new THREE.MeshBasicMaterial({
    color: '#38bdf8',
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  });
  private readonly deployGhost1x1Mesh: THREE.Mesh;
  private readonly deployGhost2x2Mesh: THREE.Mesh;

  private lastTileOverlaysSig = '';
  private lastPathOverlaySig = '';
  private disposed = false;
  private sharedResources: Array<{ dispose: () => void }> = [];

  constructor(maxAnisotropy = 4) {
    this.maxAnisotropy = Math.min(Math.max(1, maxAnisotropy), 8);
    this.overlayPadGeo.rotateX(-Math.PI / 2);
    this.pathArrowGeo.rotateX(Math.PI / 2);
    this.hoverBracketGeo.rotateX(-Math.PI / 2);

    this.deployGhost1x1Mesh = new THREE.Mesh(this.deployGhost1x1Geo, this.deployGhostMat);
    this.deployGhost1x1Mesh.renderOrder = 19;
    this.deployGhost1x1Mesh.visible = false;
    this.deployGhost2x2Mesh = new THREE.Mesh(this.deployGhost2x2Geo, this.deployGhostMat);
    this.deployGhost2x2Mesh.renderOrder = 19;
    this.deployGhost2x2Mesh.visible = false;

    this.overlayGroup.add(
      this.tileOverlaysGroup,
      this.pathOverlayGroup,
      this.deployGhost1x1Mesh,
      this.deployGhost2x2Mesh
    );

    this.group.add(this.slabGroup);
    this.group.add(this.terrainGroup);
    this.group.add(this.flankGroup);
    this.group.add(this.coordsGroup);
    this.group.add(this.overlayGroup);
    this.group.add(this.pickPlaneGroup);
  }

  public setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  public setLowFx(lowFx: boolean): void {
    this.lowFx = lowFx;
    for (const vp of this.ventParticles) {
      if (vp.isExtra) vp.mesh.visible = !lowFx;
    }
  }

  public getPickMeshes(): THREE.Object3D[] {
    return this.pickPlane ? [this.pickPlane] : [];
  }

  public getTileElevation(x: number, y: number): number {
    const t = this.effectiveTypes[y]?.[x];
    if (!t) return 0;
    return getTileSurfaceY(t, this.enableV11);
  }

  public getTileType(x: number, y: number): TileType {
    return this.effectiveTypes[y]?.[x] ?? 'plain';
  }

  public rebuildIfNeeded(params: {
    map: ParsedMap | null;
    mapTheme: MapThemeEntry | null;
    gameState: GameState | null;
    isNight: boolean;
    enableV11Terrain: boolean;
    vixRegime: VixRegime;
    showCoords: boolean;
    showFlankDividers: boolean;
  }): void {
    const {
      map,
      mapTheme,
      gameState,
      isNight,
      enableV11Terrain,
      vixRegime,
      showCoords,
      showFlankDividers,
    } = params;

    const cols = map?.def.cols ?? gameState?.cols ?? 12;
    const rows = map?.def.rows ?? gameState?.rows ?? 14;
    const mapId = map?.def.map_id ?? gameState?.mapId ?? 'default';
    const vixHazards = Boolean(gameState?.rules.enableVixHazards);
    const activeRiftKey =
      vixHazards && (vixRegime === 'elevated' || vixRegime === 'panic') ? 'rift1' : 'rift0';
    const key = [
      mapId,
      cols,
      rows,
      isNight ? 'N' : 'D',
      enableV11Terrain ? 'V11' : 'C7',
      activeRiftKey,
      vixRegime === 'elevated' || vixRegime === 'panic' ? 'H' : 'L',
      mapTheme?.surfaceTexture ?? '',
      showCoords ? 'CD1' : 'CD0',
    ].join('|');

    this.flankGroup.visible = showFlankDividers;

    if (key === this.builtKey) {
      this.syncExchangeOwners(gameState, map);
      this.syncFlankStates(gameState, map);
      return;
    }

    this.builtKey = key;
    this.cols = cols;
    this.rows = rows;
    this.enableV11 = enableV11Terrain;

    const biome = getBiomeStyle(mapId, isNight);
    this.clearTerrain();
    this.buildEffectiveGrid(map, gameState, enableV11Terrain, vixHazards, vixRegime);
    this.buildSlab(cols, rows, isNight, biome);
    this.buildTerrainTiles(map, mapTheme, gameState, isNight, enableV11Terrain, vixRegime, biome);
    this.buildFlankBorders(map, gameState);
    if (showCoords) {
      this.buildCoordTicks(cols, rows, isNight);
    }
    this.buildPickPlane(cols, rows);
    this.syncExchangeOwners(gameState, map);
    this.syncFlankStates(gameState, map);
    this.lastTileOverlaysSig = '';
    this.lastPathOverlaySig = '';
  }

  private buildEffectiveGrid(
    map: ParsedMap | null,
    gameState: GameState | null,
    enableV11: boolean,
    enableVixHazards: boolean,
    vixRegime: VixRegime
  ): void {
    this.effectiveTypes = [];
    for (let y = 0; y < this.rows; y++) {
      const row: TileType[] = [];
      for (let x = 0; x < this.cols; x++) {
        let t: TileType =
          gameState?.tiles?.[y]?.[x] ?? map?.tiles?.[y]?.[x]?.type ?? 'plain';
        if (!enableV11) {
          if (
            t === 'high_ground' ||
            t === 'hazard_cable_pit' ||
            t === 'hazard_server_vent' ||
            t === 'hazard_litigation' ||
            t === 'hazard_construction' ||
            t === 'hazard_volatility_rift'
          ) {
            t = 'plain';
          }
        } else if (
          t === 'hazard_volatility_rift' &&
          !(enableVixHazards && (vixRegime === 'elevated' || vixRegime === 'panic'))
        ) {
          t = 'plain';
        }
        row.push(t);
      }
      this.effectiveTypes.push(row);
    }
  }

  private loadTexture(relPath: string, repeatX = 1, repeatY = 1): THREE.Texture {
    const cacheKey = `${relPath}|${repeatX}|${repeatY}`;
    const existing = this.textureCache.get(cacheKey);
    if (existing) return existing;

    // Start with a clean placeholder texture, then normalize loaded image RGB
    // to [0.68..1.0] so material.color drives exact calibrated day/night hexes
    // without dark tex_plain_dark/tex_road/tex_foundry squaring to near-black.
    const tex = this.texLoader.load(assetUrl(relPath), (loaded) => {
      if (this.disposed) return;
      const img = loaded.image as HTMLImageElement | HTMLCanvasElement | undefined;
      if (!img || typeof document === 'undefined') return;
      const w = (img as HTMLImageElement).naturalWidth || (img as HTMLCanvasElement).width || 0;
      const h = (img as HTMLImageElement).naturalHeight || (img as HTMLCanvasElement).height || 0;
      if (w === 0 || h === 0) return;
      try {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img as CanvasImageSource, 0, 0, w, h);
        const id = ctx.getImageData(0, 0, w, h);
        const d = id.data;
        let sum = 0;
        const pxCount = w * h;
        for (let i = 0; i < d.length; i += 4) {
          sum += (d[i] + d[i + 1] + d[i + 2]) / 3;
        }
        const mean = sum / Math.max(1, pxCount);
        // Only lift dark textures; preserve high-value light/marble textures gently
        const targetLift = mean < 155 ? 1 : 0;
        for (let i = 0; i < d.length; i += 4) {
          const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
          const rel = targetLift ? (lum - mean) / Math.max(24, mean) : (lum - mean) / 255;
          // Preserve crisp bevel/grain seams in high-value neutral range [178..255]
          const norm = Math.max(0.68, Math.min(1.0, 0.88 + rel * (targetLift ? 0.18 : 0.65)));
          const v = Math.round(norm * 255);
          d[i] = v;
          d[i + 1] = v;
          d[i + 2] = v;
        }
        ctx.putImageData(id, 0, 0);
        loaded.image = c;
        loaded.needsUpdate = true;
      } catch {
        // Ignore CORS/taint errors safely; fall back to raw texture
      }
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = this.maxAnisotropy;
    this.textureCache.set(cacheKey, tex);
    return tex;
  }

  private liftNightColor(hex: string, minLum = 0.19, boostFactor = 1.45): string {
    const c = new THREE.Color(hex);
    const hsl = { h: 0, s: 0, l: 0 };
    c.getHSL(hsl, THREE.SRGBColorSpace);
    // Keep floors desaturated (<=18%) and lifted clearly above near-black void
    const nextL = Math.max(minLum, Math.min(0.32, hsl.l * boostFactor + 0.06));
    const nextS = Math.min(0.18, hsl.s);
    c.setHSL(hsl.h, nextS, nextL, THREE.SRGBColorSpace);
    return `#${c.getHexString(THREE.SRGBColorSpace)}`;
  }

  private createCanvasTexture(
    width: number,
    height: number,
    draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) draw(ctx, width, height);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    tex.needsUpdate = true;
    this.sharedResources.push(tex);
    return tex;
  }

  private buildSlab(cols: number, rows: number, isNight: boolean, biome: MapBiomeStyle): void {
    const pad = 0.36;
    const w = cols + pad * 2;
    const d = rows + pad * 2;

    // Grounded soft ambient drop shadow underneath the floating diorama slab
    const shadowTex = this.createCanvasTexture(256, 256, (ctx, cw, ch) => {
      const grad = ctx.createRadialGradient(cw / 2, ch / 2, cw * 0.12, cw / 2, ch / 2, cw * 0.5);
      grad.addColorStop(0, 'rgba(3, 6, 12, 0.68)');
      grad.addColorStop(0.7, 'rgba(3, 6, 12, 0.36)');
      grad.addColorStop(1, 'rgba(3, 6, 12, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, cw, ch);
    });
    const shadowGeo = new THREE.PlaneGeometry(w + 2.8, d + 2.8);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.y = -0.64;
    this.slabGroup.add(shadowMesh);
    this.sharedResources.push(shadowGeo, shadowMat);

    // Extruded biome-themed slab skirt
    const bodyGeo = new THREE.BoxGeometry(w, 0.58, d);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: biome.slabBody,
      roughness: 0.68,
      metalness: 0.28,
    });
    const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
    bodyMesh.position.y = -0.34;
    bodyMesh.receiveShadow = true;
    this.slabGroup.add(bodyMesh);
    this.sharedResources.push(bodyGeo, bodyMat);

    // Recessed floor pan below cooling/molten moats so rivers feel truly carved into the slab
    const basinGeo = new THREE.BoxGeometry(cols + 0.04, 0.08, rows + 0.04);
    const basinMat = new THREE.MeshStandardMaterial({
      color: biome.basinColor,
      roughness: 0.85,
      metalness: 0.12,
    });
    const basinMesh = new THREE.Mesh(basinGeo, basinMat);
    basinMesh.position.y = RIVER_DEPTH - 0.05;
    this.slabGroup.add(basinMesh);
    this.sharedResources.push(basinGeo, basinMat);

    // Crisp beveled outer collar per biome
    const collarHeight = 0.095;
    const collarThick = 0.34;
    const collarMat = new THREE.MeshStandardMaterial({
      color: biome.collarColor,
      roughness: 0.42,
      metalness: 0.45,
    });
    this.sharedResources.push(collarMat);

    const makeRail = (rw: number, rd: number, px: number, pz: number) => {
      const g = new THREE.BoxGeometry(rw, collarHeight, rd);
      const m = new THREE.Mesh(g, collarMat);
      m.position.set(px, -0.025, pz);
      m.receiveShadow = true;
      this.slabGroup.add(m);
      this.sharedResources.push(g);
    };
    makeRail(w + 0.04, collarThick, 0, -rows / 2 - collarThick / 2 - 0.01);
    makeRail(w + 0.04, collarThick, 0, rows / 2 + collarThick / 2 + 0.01);
    makeRail(collarThick, rows + 0.04, -cols / 2 - collarThick / 2 - 0.01, 0);
    makeRail(collarThick, rows + 0.04, cols / 2 + collarThick / 2 + 0.01, 0);

    // Glowing biome perimeter LED inlay strip recessed along outer collar rim (bloom-ready!)
    const ledMat = new THREE.MeshBasicMaterial({
      color: biome.ledAccent,
      transparent: true,
      opacity: isNight ? 0.92 : 0.65,
      toneMapped: false,
    });
    this.sharedResources.push(ledMat);
    const ledGeoH = new THREE.BoxGeometry(cols + 0.62, 0.02, 0.042);
    const ledGeoV = new THREE.BoxGeometry(0.042, 0.02, rows + 0.62);
    this.sharedResources.push(ledGeoH, ledGeoV);
    const ledN = new THREE.Mesh(ledGeoH, ledMat);
    ledN.position.set(0, 0.026, -rows / 2 - 0.33);
    const ledS = new THREE.Mesh(ledGeoH, ledMat);
    ledS.position.set(0, 0.026, rows / 2 + 0.33);
    const ledW = new THREE.Mesh(ledGeoV, ledMat);
    ledW.position.set(-cols / 2 - 0.33, 0.026, 0);
    const ledE = new THREE.Mesh(ledGeoV, ledMat);
    ledE.position.set(cols / 2 + 0.33, 0.026, 0);
    this.slabGroup.add(ledN, ledS, ledW, ledE);

    // Biome-accented brushed corner bracket caps
    const capGeo = new THREE.BoxGeometry(0.46, 0.118, 0.46);
    const capMat = new THREE.MeshStandardMaterial({
      color: biome.cornerCapColor,
      roughness: 0.3,
      metalness: 0.68,
      emissive: new THREE.Color(biome.ledAccent),
      emissiveIntensity: isNight ? 0.28 : 0.1,
    });
    this.sharedResources.push(capGeo, capMat);
    const cx = cols / 2 + 0.18;
    const cz = rows / 2 + 0.18;
    for (const [sx, sz] of [
      [-cx, -cz],
      [cx, -cz],
      [-cx, cz],
      [cx, cz],
    ]) {
      const cap = new THREE.Mesh(capGeo, capMat);
      cap.position.set(sx, -0.02, sz);
      this.slabGroup.add(cap);
    }

    // Subtle North/South orientation accent strip on slab bevel (P2 Rose North, P1 Cyan South)
    const stripGeo = new THREE.BoxGeometry(cols * 0.4, 0.018, 0.045);
    const p2Mat = new THREE.MeshBasicMaterial({
      color: RENDER_TEAM_COLORS.p2,
      transparent: true,
      opacity: 0.62,
      toneMapped: false,
    });
    const p1Mat = new THREE.MeshBasicMaterial({
      color: RENDER_TEAM_COLORS.p1,
      transparent: true,
      opacity: 0.62,
      toneMapped: false,
    });
    const northStrip = new THREE.Mesh(stripGeo, p2Mat);
    northStrip.position.set(0, 0.03, -rows / 2 - 0.16);
    const southStrip = new THREE.Mesh(stripGeo, p1Mat);
    southStrip.position.set(0, 0.03, rows / 2 + 0.16);
    this.slabGroup.add(northStrip, southStrip);
    this.sharedResources.push(stripGeo, p2Mat, p1Mat);
  }

  private buildTerrainTiles(
    map: ParsedMap | null,
    mapTheme: MapThemeEntry | null,
    gameState: GameState | null,
    isNight: boolean,
    enableV11: boolean,
    vixRegime: VixRegime,
    biome: MapBiomeStyle
  ): void {
    const surfaceTexPath =
      mapTheme?.surfaceTexture ?? (isNight ? 'assets/maps/tex_plain_dark.webp' : 'assets/maps/tex_plain_light.webp');
    const plainTex = this.loadTexture(surfaceTexPath, 1, 1);
    const roadTexBase = this.loadTexture('assets/maps/tex_road.webp', 1, 1);

    const colorA = isNight
      ? this.liftNightColor(mapTheme?.nightPlainA ?? '#2a3852', 0.22, 1.35)
      : mapTheme?.dayPlainA ?? '#c8ced6';
    const colorB = isNight
      ? this.liftNightColor(mapTheme?.nightPlainB ?? '#1f2b42', 0.165, 1.25)
      : mapTheme?.dayPlainB ?? '#bcc4cf';

    // Collect positions per tile type
    const plainA: GridPos[] = [];
    const plainB: GridPos[] = [];
    const roads: GridPos[] = [];
    const groves: GridPos[] = [];
    const rubbles: GridPos[] = [];
    const rivers: GridPos[] = [];
    const bridges: GridPos[] = [];
    const walls: GridPos[] = [];
    const highGrounds: GridPos[] = [];
    const cablePits: GridPos[] = [];
    const serverVents: GridPos[] = [];
    const litigations: GridPos[] = [];
    const constructions: GridPos[] = [];
    const rifts: GridPos[] = [];
    const dormantSockets: GridPos[] = [];

    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        const t = this.effectiveTypes[y][x];
        const raw = map?.tiles?.[y]?.[x]?.rawType ?? t;
        const pos = { x, y };
        if (t === 'plain') {
          if ((x + y) % 2 === 0) plainA.push(pos);
          else plainB.push(pos);
          if (raw === 'hazard_volatility_rift' && enableV11) {
            dormantSockets.push(pos);
          }
        } else if (t === 'road') {
          roads.push(pos);
        } else if (t === 'grove') {
          groves.push(pos);
        } else if (t === 'rubble') {
          rubbles.push(pos);
        } else if (t === 'river') {
          rivers.push(pos);
        } else if (t === 'bridge') {
          bridges.push(pos);
        } else if (t === 'wall') {
          walls.push(pos);
        } else if (t === 'high_ground') {
          highGrounds.push(pos);
        } else if (t === 'hazard_cable_pit') {
          cablePits.push(pos);
        } else if (t === 'hazard_server_vent') {
          serverVents.push(pos);
        } else if (t === 'hazard_litigation') {
          litigations.push(pos);
        } else if (t === 'hazard_construction') {
          constructions.push(pos);
        } else if (t === 'hazard_volatility_rift') {
          rifts.push(pos);
        } else if (t === 'exchange_point') {
          // Base sub-tile under exchange pit
          if ((x + y) % 2 === 0) plainA.push(pos);
          else plainB.push(pos);
        } else {
          if ((x + y) % 2 === 0) plainA.push(pos);
          else plainB.push(pos);
        }
      }
    }

    // 1. Plain Checkerboard (InstancedMesh with biome-tuned roughness/metalness)
    const tileGeo = new THREE.BoxGeometry(TILE_SIZE - 0.014, 0.16, TILE_SIZE - 0.014);
    this.sharedResources.push(tileGeo);
    const makePlainInst = (list: GridPos[], hex: string) => {
      if (list.length === 0) return;
      const mat = new THREE.MeshStandardMaterial({
        color: hex,
        map: plainTex,
        roughness: biome.plainRoughness,
        metalness: biome.plainMetalness,
      });
      const inst = new THREE.InstancedMesh(tileGeo, mat, list.length);
      inst.receiveShadow = true;
      const dummy = new THREE.Object3D();
      list.forEach((p, idx) => {
        const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
        dummy.position.set(wx, -0.08, wz);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      this.terrainGroup.add(inst);
      this.sharedResources.push(mat);
    };
    makePlainInst(plainA, colorA);
    makePlainInst(plainB, colorB);

    // Subtle synthwave neon grid overlay for Metaverse Plaza
    if (biome.cyberGrid) {
      const gridPoints: number[] = [];
      const halfW = this.cols / 2;
      const halfD = this.rows / 2;
      for (let x = 0; x <= this.cols; x += 2) {
        const wx = x - halfW;
        gridPoints.push(wx, 0.004, -halfD, wx, 0.004, halfD);
      }
      for (let y = 0; y <= this.rows; y += 2) {
        const wz = y - halfD;
        gridPoints.push(-halfW, 0.004, wz, halfW, 0.004, wz);
      }
      const gGeo = new THREE.BufferGeometry();
      gGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPoints, 3));
      const gMat = new THREE.LineBasicMaterial({
        color: isNight ? '#a855f7' : '#7c3aed',
        transparent: true,
        opacity: isNight ? 0.34 : 0.18,
        depthWrite: false,
      });
      const lines = new THREE.LineSegments(gGeo, gMat);
      this.terrainGroup.add(lines);
      this.sharedResources.push(gGeo, gMat);
    }

    // 2. Road tiles (biome-themed asphalt + lane markings)
    if (roads.length > 0) {
      this.buildRoadTiles(roads, roadTexBase, isNight, biome);
    }

    // 3. Grove tiles (biome-themed foliage / holographic crystal planters on Metaverse)
    if (groves.length > 0) {
      this.buildGroveTiles(groves, isNight, biome);
    }

    // 4. Rubble tiles (charcoal concrete + tilted server racks/barriers + subtle amber LED)
    if (rubbles.length > 0) {
      this.buildRubbleTiles(rubbles, isNight);
    }

    // 5. River tiles (recessed animated GLSL Moat — cryo, turquoise, or molten lava!)
    if (rivers.length > 0) {
      this.buildRiverTiles(rivers, isNight, biome);
    }

    // 6. Bridge tiles (industrial steel grating + low guardrails + ochre outer strips)
    if (bridges.length > 0) {
      this.buildBridgeTiles(bridges, isNight);
    }

    // 7. Exchange Points (1×1 octagonal inlays & cohesive 2×2 Center grand trading pit)
    this.buildExchangePoints(map, gameState, isNight);

    // 8. Wall monoliths (v1.1+ clipped low cap + biome architectural facade & LED band)
    if (walls.length > 0) {
      this.buildWallTiles(walls, isNight, enableV11, biome);
    }

    // 9. High Ground (+0.32 mezzanine, glass balustrade, beveled stair ramps, biome LEDs)
    if (highGrounds.length > 0 && enableV11) {
      this.buildHighGroundTiles(highGrounds, isNight, biome);
    }

    // 10. Hazards
    if (cablePits.length > 0) this.buildCablePits(cablePits, isNight);
    if (serverVents.length > 0) this.buildServerVents(serverVents, vixRegime, biome);
    if (litigations.length > 0) this.buildLitigationTiles(litigations);
    if (constructions.length > 0) this.buildConstructionTiles(constructions, isNight);
    if (rifts.length > 0) this.buildVolatilityRifts(rifts, true);
    if (dormantSockets.length > 0) this.buildVolatilityRifts(dormantSockets, false);
  }

  private buildRoadTiles(
    roads: GridPos[],
    roadTexBase: THREE.Texture,
    isNight: boolean,
    biome: MapBiomeStyle
  ): void {
    const roadSet = new Set(roads.map((r) => `${r.x},${r.y}`));
    const isRoadOrBridge = (x: number, y: number): boolean => {
      const t = this.effectiveTypes[y]?.[x];
      return t === 'road' || t === 'bridge' || t === 'exchange_point' || roadSet.has(`${x},${y}`);
    };

    const baseGeo = new THREE.BoxGeometry(TILE_SIZE - 0.008, 0.16, TILE_SIZE - 0.008);
    const baseMat = new THREE.MeshStandardMaterial({
      color: biome.roadBase,
      map: roadTexBase,
      roughness: 0.68,
      metalness: 0.18,
    });
    const inst = new THREE.InstancedMesh(baseGeo, baseMat, roads.length);
    inst.receiveShadow = true;

    const dashGeoH = new THREE.PlaneGeometry(0.24, 0.052);
    dashGeoH.rotateX(-Math.PI / 2);
    const dashGeoV = new THREE.PlaneGeometry(0.052, 0.24);
    dashGeoV.rotateX(-Math.PI / 2);
    const dashMat = new THREE.MeshBasicMaterial({
      color: biome.roadStripe,
      transparent: true,
      opacity: isNight ? 0.62 : 0.42,
      depthWrite: false,
      toneMapped: false,
    });
    this.sharedResources.push(baseGeo, baseMat, dashGeoH, dashGeoV, dashMat);

    const dummy = new THREE.Object3D();
    roads.forEach((p, idx) => {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      dummy.position.set(wx, -0.078, wz);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);

      const n = isRoadOrBridge(p.x, p.y - 1);
      const s = isRoadOrBridge(p.x, p.y + 1);
      const e = isRoadOrBridge(p.x + 1, p.y);
      const w = isRoadOrBridge(p.x - 1, p.y);

      if (n || s || (!e && !w)) {
        const d1 = new THREE.Mesh(dashGeoV, dashMat);
        d1.position.set(wx, 0.006, wz - 0.2);
        const d2 = new THREE.Mesh(dashGeoV, dashMat);
        d2.position.set(wx, 0.006, wz + 0.2);
        this.terrainGroup.add(d1, d2);
      }
      if (e || w) {
        const d1 = new THREE.Mesh(dashGeoH, dashMat);
        d1.position.set(wx - 0.2, 0.007, wz);
        const d2 = new THREE.Mesh(dashGeoH, dashMat);
        d2.position.set(wx + 0.2, 0.007, wz);
        this.terrainGroup.add(d1, d2);
      }
    });
    inst.instanceMatrix.needsUpdate = true;
    this.terrainGroup.add(inst);
  }

  private buildGroveTiles(groves: GridPos[], isNight: boolean, biome: MapBiomeStyle): void {
    const baseGeo = new THREE.BoxGeometry(TILE_SIZE - 0.014, 0.16, TILE_SIZE - 0.014);
    const turfMat = new THREE.MeshStandardMaterial({
      color: biome.groveTurf,
      roughness: biome.groveHolo ? 0.45 : 0.9,
      metalness: biome.groveHolo ? 0.35 : 0.02,
    });
    const inst = new THREE.InstancedMesh(baseGeo, turfMat, groves.length);
    inst.receiveShadow = true;

    const curbGeo = new THREE.BoxGeometry(0.94, 0.038, 0.94);
    const curbMat = new THREE.MeshStandardMaterial({
      color: biome.groveHolo ? '#31245e' : isNight ? '#3a4a4d' : '#85918f',
      roughness: 0.78,
    });
    const potGeo = new THREE.BoxGeometry(0.24, 0.08, 0.24);
    const potMat = new THREE.MeshStandardMaterial({
      color: biome.groveHolo ? '#3b2d6e' : isNight ? '#475569' : '#94a3b8',
      roughness: 0.65,
    });
    const trunkGeo = new THREE.CylinderGeometry(0.022, 0.034, 0.16, 6);
    const trunkMat = new THREE.MeshStandardMaterial({
      color: biome.groveHolo ? '#6366f1' : '#524032',
      roughness: 0.9,
    });
    const cypressConeA = new THREE.ConeGeometry(0.115, 0.22, 6);
    const cypressConeB = new THREE.ConeGeometry(0.085, 0.19, 6);
    const cypressConeC = new THREE.ConeGeometry(0.055, 0.14, 6);
    const bonsaiPadGeo = new THREE.DodecahedronGeometry(0.11, 0);
    const foliageA = new THREE.MeshStandardMaterial({
      color: biome.groveFoliageA,
      roughness: biome.groveHolo ? 0.28 : 0.84,
      metalness: biome.groveHolo ? 0.35 : 0.04,
      ...(biome.groveHolo ? { emissive: new THREE.Color(biome.groveFoliageA) } : {}),
      emissiveIntensity: biome.groveHolo ? (isNight ? 0.85 : 0.45) : 0,
      transparent: biome.groveHolo,
      opacity: biome.groveHolo ? 0.88 : 1,
      flatShading: true,
    });
    const foliageB = new THREE.MeshStandardMaterial({
      color: biome.groveFoliageB,
      roughness: biome.groveHolo ? 0.3 : 0.88,
      metalness: biome.groveHolo ? 0.3 : 0.04,
      ...(biome.groveHolo ? { emissive: new THREE.Color(biome.groveFoliageB) } : {}),
      emissiveIntensity: biome.groveHolo ? (isNight ? 0.75 : 0.4) : 0,
      transparent: biome.groveHolo,
      opacity: biome.groveHolo ? 0.85 : 1,
      flatShading: true,
    });

    this.sharedResources.push(
      baseGeo,
      turfMat,
      curbGeo,
      curbMat,
      potGeo,
      potMat,
      trunkGeo,
      trunkMat,
      cypressConeA,
      cypressConeB,
      cypressConeC,
      bonsaiPadGeo,
      foliageA,
      foliageB
    );

    const dummy = new THREE.Object3D();
    groves.forEach((p, idx) => {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      dummy.position.set(wx, -0.075, wz);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);

      const curb = new THREE.Mesh(curbGeo, curbMat);
      curb.position.set(wx, -0.002, wz);
      this.terrainGroup.add(curb);

      // Keep standee center pad clear by clustering bonsai & cypress planters at outer corners
      const offsets: Array<[number, number, boolean]> = [
        [-0.31, -0.31, true],
        [0.32, -0.3, false],
        [-0.31, 0.31, false],
        [0.31, 0.3, true],
      ];
      for (let k = 0; k < 3; k++) {
        const idxOff = (k + (p.x * 3 + p.y * 5)) % offsets.length;
        const [ox, oz, isCypress] = offsets[idxOff];

        const pot = new THREE.Mesh(potGeo, potMat);
        pot.position.set(wx + ox, 0.04, wz + oz);
        this.terrainGroup.add(pot);

        const pivot = new THREE.Group();
        pivot.position.set(wx + ox, 0.08, wz + oz);

        if (isCypress) {
          const t = new THREE.Mesh(trunkGeo, trunkMat);
          t.position.y = 0.06;
          t.scale.setScalar(0.85);
          const c1 = new THREE.Mesh(cypressConeA, foliageA);
          c1.position.y = 0.17;
          const c2 = new THREE.Mesh(cypressConeB, foliageB);
          c2.position.y = 0.29;
          c2.rotation.y = 0.5;
          const c3 = new THREE.Mesh(cypressConeC, foliageA);
          c3.position.y = 0.4;
          pivot.add(t, c1, c2, c3);
        } else {
          // Layered stylized bonsai canopy
          const t = new THREE.Mesh(trunkGeo, trunkMat);
          t.position.set(0.01, 0.07, 0);
          t.rotation.z = k % 2 === 0 ? 0.2 : -0.2;
          const pad1 = new THREE.Mesh(bonsaiPadGeo, foliageB);
          pad1.position.set(-0.04, 0.16, 0.01);
          pad1.scale.set(1.22, 0.55, 1.05);
          const pad2 = new THREE.Mesh(bonsaiPadGeo, foliageA);
          pad2.position.set(0.04, 0.24, -0.02);
          pad2.scale.set(0.95, 0.52, 0.85);
          pivot.add(t, pad1, pad2);
        }

        pivot.rotation.y = (p.x + p.y + k) * 0.85;
        this.terrainGroup.add(pivot);
        this.swayTrees.push({
          pivot,
          phase: idx * 0.9 + k * 1.4,
          speed: 1.35 + ((idx + k) % 3) * 0.28,
          amp: 0.055,
        });
      }
    });
    inst.instanceMatrix.needsUpdate = true;
    this.terrainGroup.add(inst);
  }

  private buildRubbleTiles(rubbles: GridPos[], isNight: boolean): void {
    const baseGeo = new THREE.BoxGeometry(TILE_SIZE - 0.014, 0.16, TILE_SIZE - 0.014);
    const mat = new THREE.MeshStandardMaterial({
      color: isNight ? '#3f4759' : '#717987',
      roughness: 0.88,
      metalness: 0.14,
    });
    const inst = new THREE.InstancedMesh(baseGeo, mat, rubbles.length);
    inst.receiveShadow = true;

    const rackFaceTex = this.createCanvasTexture(64, 128, (ctx, w, h) => {
      ctx.fillStyle = isNight ? '#1e2533' : '#334155';
      ctx.fillRect(0, 0, w, h);
      for (let y = 10; y < h - 8; y += 16) {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(6, y, w - 12, 10);
        ctx.fillStyle = 'rgba(148,163,184,0.45)';
        ctx.fillRect(10, y + 3, w - 26, 3);
      }
    });
    const rackGeo = new THREE.BoxGeometry(0.24, 0.22, 0.14);
    const rackMatSide = new THREE.MeshStandardMaterial({
      color: isNight ? '#2b3344' : '#434c5e',
      roughness: 0.55,
      metalness: 0.55,
    });
    const rackMatFace = new THREE.MeshStandardMaterial({
      map: rackFaceTex,
      roughness: 0.45,
      metalness: 0.45,
    });
    const rackMats = [rackMatSide, rackMatSide, rackMatSide, rackMatSide, rackMatFace, rackMatSide];

    const barrierBaseGeo = new THREE.BoxGeometry(0.28, 0.048, 0.11);
    const barrierTopGeo = new THREE.BoxGeometry(0.26, 0.068, 0.06);
    const barrierMat = new THREE.MeshStandardMaterial({
      color: isNight ? '#606f87' : '#9aa4b2',
      roughness: 0.88,
    });
    const cubPanelGeo = new THREE.BoxGeometry(0.28, 0.24, 0.032);
    const cubPanelMat = new THREE.MeshStandardMaterial({
      color: isNight ? '#94a3b8' : '#cbd5e1',
      transparent: true,
      opacity: 0.48,
      roughness: 0.25,
      metalness: 0.25,
    });
    const cubPostGeo = new THREE.BoxGeometry(0.024, 0.26, 0.038);
    const cubPostMat = new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.65, roughness: 0.38 });
    const ledGeo = new THREE.BoxGeometry(0.065, 0.018, 0.018);

    this.sharedResources.push(
      baseGeo,
      mat,
      rackGeo,
      rackMatSide,
      rackMatFace,
      barrierBaseGeo,
      barrierTopGeo,
      barrierMat,
      cubPanelGeo,
      cubPanelMat,
      cubPostGeo,
      cubPostMat,
      ledGeo
    );

    const dummy = new THREE.Object3D();
    rubbles.forEach((p, idx) => {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      dummy.position.set(wx, -0.075, wz);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);

      // Detailed tilted server rack blade w/ blinking amber/cyan LED strips
      const rackGrp = new THREE.Group();
      rackGrp.position.set(wx - 0.29, 0.095, wz - 0.29);
      rackGrp.rotation.set(0.16, 0.42 + (p.x % 3) * 0.24, -0.18);
      const rack = new THREE.Mesh(rackGeo, rackMats);
      rackGrp.add(rack);

      for (let l = 0; l < 2; l++) {
        const isCyan = (idx + l) % 2 === 0;
        const onHex = isCyan ? '#38bdf8' : '#f59e0b';
        const ledMat = new THREE.MeshBasicMaterial({ color: onHex });
        const led = new THREE.Mesh(ledGeo, ledMat);
        led.position.set(-0.03 + l * 0.06, 0.055 - l * 0.07, 0.074);
        rackGrp.add(led);
        this.sharedResources.push(ledMat);
        this.rubbleLeds.push({
          mat: ledMat,
          phase: idx * 1.3 + l * 2.1,
          speed: 2.0 + ((idx + l) % 3) * 0.9,
          onColor: new THREE.Color(onHex),
          offColor: new THREE.Color('#1e293b'),
        });
      }
      this.terrainGroup.add(rackGrp);

      // Tapered concrete Jersey barrier
      const bGrp = new THREE.Group();
      bGrp.position.set(wx + 0.28, 0.024, wz + 0.28);
      bGrp.rotation.y = -0.35 + (p.y % 2) * 0.48;
      const bBase = new THREE.Mesh(barrierBaseGeo, barrierMat);
      const bTop = new THREE.Mesh(barrierTopGeo, barrierMat);
      bTop.position.y = 0.048;
      bGrp.add(bBase, bTop);
      this.terrainGroup.add(bGrp);

      // Frosted cubicle divider pane on opposite corner
      const cub = new THREE.Group();
      cub.position.set(wx + 0.29, 0.12, wz - 0.31);
      cub.rotation.y = 0.38 - (p.x % 2) * 0.72;
      const pane = new THREE.Mesh(cubPanelGeo, cubPanelMat);
      const postL = new THREE.Mesh(cubPostGeo, cubPostMat);
      postL.position.x = -0.14;
      const postR = new THREE.Mesh(cubPostGeo, cubPostMat);
      postR.position.x = 0.14;
      cub.add(pane, postL, postR);
      this.terrainGroup.add(cub);
    });
    inst.instanceMatrix.needsUpdate = true;
    this.terrainGroup.add(inst);
  }

  private buildRiverTiles(rivers: GridPos[], isNight: boolean, biome: MapBiomeStyle): void {
    const waterGeo = new THREE.PlaneGeometry(TILE_SIZE + 0.01, TILE_SIZE + 0.01, 1, 1);
    waterGeo.rotateX(-Math.PI / 2);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uDeepColor: { value: new THREE.Color(biome.riverDeep) },
        uRippleColor: { value: new THREE.Color(biome.riverRipple) },
        uFiberColor: { value: new THREE.Color(biome.riverFiber) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uDeepColor;
        uniform vec3 uRippleColor;
        uniform vec3 uFiberColor;
        varying vec3 vWorldPos;

        void main() {
          vec2 p = vWorldPos.xz;
          float w1 = sin(p.x * 4.2 + uTime * 1.15) * cos(p.y * 3.8 - uTime * 0.85);
          float w2 = sin((p.x + p.y) * 5.6 - uTime * 1.45) * 0.5;
          float ripple = smoothstep(0.18, 0.92, w1 * 0.65 + w2 * 0.45);
          vec3 col = mix(uDeepColor, uRippleColor, ripple * 0.58);

          // Faint sunken fiber-optic conduits crossing beneath the coolant
          float cableA = 1.0 - smoothstep(0.02, 0.055, abs(fract(p.y * 0.72 + 0.15) - 0.5));
          float cablePulse = 0.55 + 0.45 * sin(p.x * 3.0 - uTime * 2.1);
          col = mix(col, uFiberColor, cableA * 0.22 * cablePulse);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.riverShaderMats.push(mat);

    const wallMat = new THREE.MeshStandardMaterial({
      color: isNight ? '#2c3a4f' : '#475569',
      roughness: 0.75,
    });
    const wallGeoX = new THREE.BoxGeometry(TILE_SIZE, 0.2, 0.04);
    const wallGeoZ = new THREE.BoxGeometry(0.04, 0.2, TILE_SIZE);
    this.sharedResources.push(waterGeo, mat, wallMat, wallGeoX, wallGeoZ);

    for (const p of rivers) {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      const water = new THREE.Mesh(waterGeo, mat);
      water.position.set(wx, RIVER_DEPTH + 0.03, wz);
      this.terrainGroup.add(water);

      // Recessed bank walls where moat meets higher land
      const bankChecks: Array<[number, number, THREE.BufferGeometry, number, number]> = [
        [0, -1, wallGeoX, 0, -0.49],
        [0, 1, wallGeoX, 0, 0.49],
        [-1, 0, wallGeoZ, -0.49, 0],
        [1, 0, wallGeoZ, 0.49, 0],
      ];
      for (const [dx, dy, geo, ox, oz] of bankChecks) {
        const nt = this.effectiveTypes[p.y + dy]?.[p.x + dx];
        if (nt && nt !== 'river') {
          const bank = new THREE.Mesh(geo, wallMat);
          bank.position.set(wx + ox, RIVER_DEPTH + 0.09, wz + oz);
          this.terrainGroup.add(bank);
        }
      }
    }
  }

  private buildBridgeTiles(bridges: GridPos[], isNight: boolean): void {
    const grateTex = this.createCanvasTexture(128, 128, (ctx, w, h) => {
      ctx.fillStyle = isNight ? '#56677f' : '#64748b';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
      ctx.lineWidth = 4;
      for (let i = 0; i < w; i += 16) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, h);
        ctx.stroke();
      }
      for (let j = 0; j < h; j += 24) {
        ctx.beginPath();
        ctx.moveTo(0, j);
        ctx.lineTo(w, j);
        ctx.stroke();
      }
    });
    const deckGeo = new THREE.BoxGeometry(TILE_SIZE - 0.01, 0.09, TILE_SIZE - 0.01);
    const deckMat = new THREE.MeshStandardMaterial({
      map: grateTex,
      roughness: 0.56,
      metalness: 0.55,
    });
    const railGeoX = new THREE.BoxGeometry(TILE_SIZE, 0.045, 0.055);
    const railGeoZ = new THREE.BoxGeometry(0.055, 0.045, TILE_SIZE);
    const railMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.38, metalness: 0.68 });
    const ochreMat = new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.72 });
    const ochreGeoX = new THREE.BoxGeometry(TILE_SIZE - 0.04, 0.022, 0.065);
    const ochreGeoZ = new THREE.BoxGeometry(0.065, 0.022, TILE_SIZE - 0.04);
    const postGeo = new THREE.BoxGeometry(0.055, 0.24, 0.055);
    const braceGeo = new THREE.BoxGeometry(0.032, 0.28, 0.032);
    const beaconCapGeo = new THREE.BoxGeometry(0.068, 0.04, 0.068);
    const beaconCapMat = new THREE.MeshBasicMaterial({ color: isNight ? '#7dd3fc' : '#f59e0b' });
    this.sharedResources.push(
      deckGeo,
      deckMat,
      railGeoX,
      railGeoZ,
      railMat,
      ochreMat,
      ochreGeoX,
      ochreGeoZ,
      postGeo,
      braceGeo,
      beaconCapGeo,
      beaconCapMat
    );

    const addTrussEdge = (wx: number, wz: number, axis: 'x' | 'z', side: -1 | 1) => {
      const grp = new THREE.Group();
      if (axis === 'x') {
        grp.position.set(wx, 0, wz + side * 0.465);
        const topRail = new THREE.Mesh(railGeoX, railMat);
        topRail.position.y = 0.21;
        const lowRail = new THREE.Mesh(railGeoX, railMat);
        lowRail.position.y = 0.04;
        const strip = new THREE.Mesh(ochreGeoX, ochreMat);
        strip.position.set(0, 0.026, -side * 0.045);
        grp.add(topRail, lowRail, strip);
        for (const sx of [-0.42, 0, 0.42]) {
          const post = new THREE.Mesh(postGeo, railMat);
          post.position.set(sx, 0.12, 0);
          grp.add(post);
        }
        for (const [bx, rz] of [[-0.21, 0.72], [-0.21, -0.72], [0.21, 0.72], [0.21, -0.72]]) {
          const b = new THREE.Mesh(braceGeo, railMat);
          b.position.set(bx, 0.125, 0);
          b.rotation.z = rz;
          grp.add(b);
        }
      } else {
        grp.position.set(wx + side * 0.465, 0, wz);
        const topRail = new THREE.Mesh(railGeoZ, railMat);
        topRail.position.y = 0.21;
        const lowRail = new THREE.Mesh(railGeoZ, railMat);
        lowRail.position.y = 0.04;
        const strip = new THREE.Mesh(ochreGeoZ, ochreMat);
        strip.position.set(-side * 0.045, 0.026, 0);
        grp.add(topRail, lowRail, strip);
        for (const sz of [-0.42, 0, 0.42]) {
          const post = new THREE.Mesh(postGeo, railMat);
          post.position.set(0, 0.12, sz);
          grp.add(post);
        }
        for (const [bz, rx] of [[-0.21, 0.72], [-0.21, -0.72], [0.21, 0.72], [0.21, -0.72]]) {
          const b = new THREE.Mesh(braceGeo, railMat);
          b.position.set(0, 0.125, bz);
          b.rotation.x = rx;
          grp.add(b);
        }
      }
      this.terrainGroup.add(grp);
    };

    for (const p of bridges) {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      const deck = new THREE.Mesh(deckGeo, deckMat);
      deck.position.set(wx, -0.025, wz);
      deck.receiveShadow = true;
      this.terrainGroup.add(deck);

      const nRiver = this.effectiveTypes[p.y - 1]?.[p.x] === 'river';
      const sRiver = this.effectiveTypes[p.y + 1]?.[p.x] === 'river';
      const wRiver = this.effectiveTypes[p.y]?.[p.x - 1] === 'river';
      const eRiver = this.effectiveTypes[p.y]?.[p.x + 1] === 'river';

      if (nRiver) addTrussEdge(wx, wz, 'x', -1);
      if (sRiver) addTrussEdge(wx, wz, 'x', 1);
      if (wRiver) addTrussEdge(wx, wz, 'z', -1);
      if (eRiver) addTrussEdge(wx, wz, 'z', 1);

      // Subtle bridgehead beacon posts at corners where bridge transitions to land
      const addBeaconPost = (bx: number, bz: number) => {
        const post = new THREE.Mesh(postGeo, railMat);
        post.position.set(bx, 0.14, bz);
        const cap = new THREE.Mesh(beaconCapGeo, beaconCapMat);
        cap.position.set(bx, 0.28, bz);
        this.terrainGroup.add(post, cap);
      };
      const nLand = this.effectiveTypes[p.y - 1]?.[p.x] !== 'river' && this.effectiveTypes[p.y - 1]?.[p.x] !== 'bridge';
      const sLand = this.effectiveTypes[p.y + 1]?.[p.x] !== 'river' && this.effectiveTypes[p.y + 1]?.[p.x] !== 'bridge';
      const wLand = this.effectiveTypes[p.y]?.[p.x - 1] !== 'river' && this.effectiveTypes[p.y]?.[p.x - 1] !== 'bridge';
      const eLand = this.effectiveTypes[p.y]?.[p.x + 1] !== 'river' && this.effectiveTypes[p.y]?.[p.x + 1] !== 'bridge';

      if ((wRiver || eRiver) && nLand) {
        if (wRiver) addBeaconPost(wx - 0.46, wz - 0.44);
        if (eRiver) addBeaconPost(wx + 0.46, wz - 0.44);
      }
      if ((wRiver || eRiver) && sLand) {
        if (wRiver) addBeaconPost(wx - 0.46, wz + 0.44);
        if (eRiver) addBeaconPost(wx + 0.46, wz + 0.44);
      }
      if ((nRiver || sRiver) && wLand) {
        if (nRiver) addBeaconPost(wx - 0.44, wz - 0.46);
        if (sRiver) addBeaconPost(wx - 0.44, wz + 0.46);
      }
      if ((nRiver || sRiver) && eLand) {
        if (nRiver) addBeaconPost(wx + 0.44, wz - 0.46);
        if (sRiver) addBeaconPost(wx + 0.44, wz + 0.46);
      }
    }
  }

  private buildExchangePoints(
    map: ParsedMap | null,
    gameState: GameState | null,
    isNight: boolean
  ): void {
    const eps =
      gameState?.exchangePoints ??
      map?.def.exchange_points.map((ep) => ({
        id: ep.id,
        name: ep.name,
        flank: ep.flank,
        tiles: ep.tiles.map(([x, y]) => ({ x, y })),
        owner: null as PlayerId | null,
      })) ??
      [];

    for (const ep of eps) {
      if (ep.tiles.length === 0) continue;
      const isCenter = ep.tiles.length === 4 || ep.id === 'XP_CENTER';
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const t of ep.tiles) {
        if (t.x < minX) minX = t.x;
        if (t.x > maxX) maxX = t.x;
        if (t.y < minY) minY = t.y;
        if (t.y > maxY) maxY = t.y;
      }
      const centerX = (minX + maxX) * 0.5;
      const centerY = (minY + maxY) * 0.5;
      const { wx, wz } = tileToWorld(centerX, centerY, this.cols, this.rows);

      const radius = isCenter ? 0.94 : 0.455;
      // Dark bronze-slate octagonal inlay
      const inlayGeo = new THREE.CylinderGeometry(radius, radius * 1.02, 0.036, 8);
      inlayGeo.rotateY(Math.PI / 8);
      const inlayMat = new THREE.MeshStandardMaterial({
        color: isNight ? '#3b2f14' : '#4a3d24',
        roughness: 0.48,
        metalness: 0.55,
      });
      const inlay = new THREE.Mesh(inlayGeo, inlayMat);
      inlay.position.set(wx, 0.012, wz);
      inlay.receiveShadow = true;
      this.terrainGroup.add(inlay);

      // Crisp octagonal border ring shifting to owner cyan / rose on capture
      const trimGeo = new THREE.RingGeometry(radius * 0.84, radius * 0.98, 8);
      trimGeo.rotateX(-Math.PI / 2);
      trimGeo.rotateY(Math.PI / 8);
      const trimMat = new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: '#f59e0b',
        emissiveIntensity: 0.45,
        roughness: 0.3,
        metalness: 0.72,
        side: THREE.DoubleSide,
      });
      const trim = new THREE.Mesh(trimGeo, trimMat);
      trim.position.set(wx, 0.033, wz);
      this.terrainGroup.add(trim);

      // Centered flat `$` emblem canvas texture
      const emblemTex = this.createCanvasTexture(256, 256, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        if (isCenter) {
          ctx.strokeStyle = 'rgba(255,255,255,0.32)';
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.arc(w / 2, h / 2, w * 0.39, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = '#ffffff';
        ctx.font = `800 ${isCenter ? 132 : 148}px "Chakra Petch", system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('$', w / 2, h / 2 + 6);
      });
      const emblemGeo = new THREE.PlaneGeometry(isCenter ? 1.2 : 0.56, isCenter ? 1.2 : 0.56);
      emblemGeo.rotateX(-Math.PI / 2);
      const emblemMat = new THREE.MeshBasicMaterial({
        map: emblemTex,
        color: '#f59e0b',
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      });
      const emblem = new THREE.Mesh(emblemGeo, emblemMat);
      emblem.position.set(wx, 0.036, wz);
      this.terrainGroup.add(emblem);

      // Subtle rising floor pulse ring inside pit
      const pulseGeo = new THREE.RingGeometry(radius * 0.52, radius * 0.62, 8);
      pulseGeo.rotateX(-Math.PI / 2);
      pulseGeo.rotateY(Math.PI / 8);
      const pulseMat = new THREE.MeshBasicMaterial({
        color: '#f59e0b',
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const pulseMesh = new THREE.Mesh(pulseGeo, pulseMat);
      pulseMesh.position.set(wx, 0.042, wz);
      this.terrainGroup.add(pulseMesh);

      // Elevated glowing bronze-gold octagonal holo-ring (rotates slowly & shifts on capture!)
      const holoRingGeo = new THREE.TorusGeometry(radius * 0.9, isCenter ? 0.028 : 0.018, 6, 8);
      holoRingGeo.rotateX(Math.PI / 2);
      const holoRingMat = new THREE.MeshBasicMaterial({
        color: '#f59e0b',
        transparent: true,
        opacity: 0.58,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const holoRing = new THREE.Mesh(holoRingGeo, holoRingMat);
      holoRing.position.set(wx, isCenter ? 0.24 : 0.16, wz);
      this.terrainGroup.add(holoRing);

      // Gently bobbing / rotating translucent `$` holo-beacon
      const beaconGroup = new THREE.Group();
      const beaconBaseY = isCenter ? 0.64 : 0.44;
      beaconGroup.position.set(wx, beaconBaseY, wz);

      const beaconTex = this.createCanvasTexture(128, 128, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        ctx.strokeStyle = 'rgba(255,255,255,0.65)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
          const rx = w / 2 + Math.cos(a) * 46;
          const ry = h / 2 + Math.sin(a) * 46;
          if (i === 0) ctx.moveTo(rx, ry);
          else ctx.lineTo(rx, ry);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 66px "Chakra Petch", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('$', w / 2, h / 2 + 4);
      });
      const beaconSize = isCenter ? 0.68 : 0.4;
      const beaconGeo = new THREE.PlaneGeometry(beaconSize, beaconSize);
      const beaconMat = new THREE.MeshBasicMaterial({
        map: beaconTex,
        color: '#f59e0b',
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const beaconPlane = new THREE.Mesh(beaconGeo, beaconMat);
      beaconPlane.renderOrder = 22;

      const beaconHaloGeo = new THREE.RingGeometry(beaconSize * 0.44, beaconSize * 0.52, 8);
      const beaconHaloMat = new THREE.MeshBasicMaterial({
        color: '#f59e0b',
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const beaconHalo = new THREE.Mesh(beaconHaloGeo, beaconHaloMat);
      beaconHalo.renderOrder = 21;
      beaconGroup.add(beaconPlane, beaconHalo);
      this.terrainGroup.add(beaconGroup);

      this.sharedResources.push(
        inlayGeo,
        inlayMat,
        trimGeo,
        trimMat,
        emblemGeo,
        emblemMat,
        pulseGeo,
        pulseMat,
        holoRingGeo,
        holoRingMat,
        beaconGeo,
        beaconMat,
        beaconHaloGeo,
        beaconHaloMat
      );

      this.exchangeVisuals.set(ep.id, {
        id: ep.id,
        tiles: ep.tiles,
        isCenter2x2: isCenter,
        owner: null,
        trimMat,
        emblemMat,
        pulseMesh,
        pulseMat,
        holoRing,
        holoRingMat,
        beaconGroup,
        beaconMat,
        beaconHaloMat,
        beaconBaseY,
      });
    }
  }

  private buildWallTiles(
    walls: GridPos[],
    isNight: boolean,
    enableV11: boolean,
    biome: MapBiomeStyle
  ): void {
    const height = enableV11 ? 0.52 : 0.28; // Clipped low cap so adjacent standees stay clear!
    const monolithGeo = new THREE.BoxGeometry(0.92, height, 0.92);
    const monolithMat = new THREE.MeshStandardMaterial({
      color: biome.wallColor,
      roughness: 0.58,
      metalness: 0.38,
    });
    const capGeo = new THREE.BoxGeometry(0.96, 0.055, 0.96);
    const capMat = new THREE.MeshStandardMaterial({
      color: biome.wallCapColor,
      roughness: 0.32,
      metalness: 0.72,
    });
    const stripeGeo = new THREE.BoxGeometry(0.945, 0.036, 0.945);
    const stripeMat = new THREE.MeshBasicMaterial({
      color: biome.wallStripeColor,
      transparent: true,
      opacity: isNight ? 0.85 : 0.52,
      toneMapped: false,
    });

    this.sharedResources.push(monolithGeo, monolithMat, capGeo, capMat, stripeGeo, stripeMat);

    for (const p of walls) {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      const m = new THREE.Mesh(monolithGeo, monolithMat);
      m.position.set(wx, height * 0.5 - 0.02, wz);
      m.castShadow = true;
      m.receiveShadow = true;
      const c = new THREE.Mesh(capGeo, capMat);
      c.position.set(wx, height - 0.01, wz);
      const st = new THREE.Mesh(stripeGeo, stripeMat);
      st.position.set(wx, height * 0.66, wz);
      this.terrainGroup.add(m, c, st);
    }
  }

  private buildHighGroundTiles(tiles: GridPos[], isNight: boolean, biome: MapBiomeStyle): void {
    const deckGeo = new THREE.BoxGeometry(TILE_SIZE - 0.012, HIGH_GROUND_HEIGHT + 0.16, TILE_SIZE - 0.012);
    const deckMat = new THREE.MeshStandardMaterial({
      color: biome.highGroundDeck,
      roughness: 0.54,
      metalness: 0.28,
    });
    const topLipGeo = new THREE.BoxGeometry(TILE_SIZE - 0.02, 0.032, TILE_SIZE - 0.02);
    const topLipMat = new THREE.MeshStandardMaterial({
      color: isNight ? '#7c8da6' : '#b2becd',
      roughness: 0.4,
      metalness: 0.5,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: biome.ledAccent,
      transparent: true,
      opacity: 0.26,
      roughness: 0.15,
      metalness: 0.22,
    });
    const railMetalMat = new THREE.MeshStandardMaterial({
      color: biome.highGroundRail,
      roughness: 0.28,
      metalness: 0.74,
    });
    const edgeLedMat = new THREE.MeshBasicMaterial({
      color: biome.ledAccent,
      transparent: true,
      opacity: isNight ? 0.85 : 0.55,
      toneMapped: false,
    });
    const railX = new THREE.BoxGeometry(TILE_SIZE - 0.1, 0.11, 0.032);
    const railZ = new THREE.BoxGeometry(0.032, 0.11, TILE_SIZE - 0.1);
    const capX = new THREE.BoxGeometry(TILE_SIZE - 0.08, 0.02, 0.05);
    const capZ = new THREE.BoxGeometry(0.05, 0.02, TILE_SIZE - 0.08);
    const edgeX = new THREE.BoxGeometry(TILE_SIZE - 0.06, 0.014, 0.018);
    const edgeZ = new THREE.BoxGeometry(0.018, 0.014, TILE_SIZE - 0.06);

    const stepGeo = new THREE.BoxGeometry(0.46, 0.075, 0.11);
    const stepLedGeo = new THREE.BoxGeometry(0.42, 0.014, 0.018);
    const stepMat = new THREE.MeshStandardMaterial({
      color: biome.highGroundDeck,
      roughness: 0.6,
      metalness: 0.28,
    });
    const bollardGeo = new THREE.CylinderGeometry(0.034, 0.04, 0.16, 8);
    const bollardCapGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.026, 8);
    const bollardCapMat = new THREE.MeshBasicMaterial({
      color: biome.ledAccent,
      toneMapped: false,
    });

    this.sharedResources.push(
      deckGeo,
      deckMat,
      topLipGeo,
      topLipMat,
      glassMat,
      railMetalMat,
      edgeLedMat,
      railX,
      railZ,
      capX,
      capZ,
      edgeX,
      edgeZ,
      stepGeo,
      stepLedGeo,
      stepMat,
      bollardGeo,
      bollardCapGeo,
      bollardCapMat
    );

    for (const p of tiles) {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      const deck = new THREE.Mesh(deckGeo, deckMat);
      deck.position.set(wx, HIGH_GROUND_HEIGHT * 0.5 - 0.08, wz);
      deck.receiveShadow = true;
      this.terrainGroup.add(deck);

      const lip = new THREE.Mesh(topLipGeo, topLipMat);
      lip.position.set(wx, HIGH_GROUND_HEIGHT - 0.014, wz);
      this.terrainGroup.add(lip);

      // Balustrade + handrail + edge LED on lower edges; stepped edge-lit stairs on one passable side
      let placedRamp = false;
      const dirs: Array<[number, number, THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry, number, number, number]> = [
        [0, 1, railX, capX, edgeX, 0, 0.47, 0],
        [0, -1, railX, capX, edgeX, 0, -0.47, Math.PI],
        [-1, 0, railZ, capZ, edgeZ, -0.47, 0, Math.PI / 2],
        [1, 0, railZ, capZ, edgeZ, 0.47, 0, -Math.PI / 2],
      ];
      let hasLowerEdge = false;
      for (const [dx, dy, rGeo, cGeo, eGeo, ox, oz, rotY] of dirs) {
        const nt = this.effectiveTypes[p.y + dy]?.[p.x + dx];
        if (nt && nt !== 'high_ground') {
          hasLowerEdge = true;
          const led = new THREE.Mesh(eGeo, edgeLedMat);
          led.position.set(wx + ox, HIGH_GROUND_HEIGHT - 0.002, wz + oz);
          this.terrainGroup.add(led);

          if (!placedRamp && nt !== 'river' && nt !== 'wall') {
            placedRamp = true;
            // 3 edge-lit stepped stair treads
            const stairGrp = new THREE.Group();
            stairGrp.position.set(wx + dx * 0.48, 0, wz + dy * 0.48);
            stairGrp.rotation.y = rotY;
            for (let s = 0; s < 3; s++) {
              const tread = new THREE.Mesh(stepGeo, stepMat);
              const sy = HIGH_GROUND_HEIGHT * (0.28 + s * 0.3);
              const sz = 0.22 - s * 0.095;
              tread.position.set(0, sy - 0.036, sz);
              const sLed = new THREE.Mesh(stepLedGeo, edgeLedMat);
              sLed.position.set(0, sy + 0.002, sz + 0.052);
              stairGrp.add(tread, sLed);
            }
            this.terrainGroup.add(stairGrp);
          } else {
            const glass = new THREE.Mesh(rGeo, glassMat);
            glass.position.set(wx + ox, HIGH_GROUND_HEIGHT + 0.055, wz + oz);
            const cap = new THREE.Mesh(cGeo, railMetalMat);
            cap.position.set(wx + ox, HIGH_GROUND_HEIGHT + 0.115, wz + oz);
            this.terrainGroup.add(glass, cap);
          }
        }
      }

      // Corner bollards on mezzanine perimeter tiles
      if (hasLowerEdge) {
        for (const [bx, bz] of [[-0.44, -0.44], [0.44, -0.44], [-0.44, 0.44], [0.44, 0.44]]) {
          const bol = new THREE.Mesh(bollardGeo, railMetalMat);
          bol.position.set(wx + bx, HIGH_GROUND_HEIGHT + 0.08, wz + bz);
          const cap = new THREE.Mesh(bollardCapGeo, bollardCapMat);
          cap.position.set(wx + bx, HIGH_GROUND_HEIGHT + 0.165, wz + bz);
          this.terrainGroup.add(bol, cap);
        }
      }
    }
  }

  private buildCablePits(tiles: GridPos[], isNight: boolean): void {
    const tex = this.createCanvasTexture(128, 128, (ctx, w, h) => {
      ctx.fillStyle = isNight ? '#222226' : '#3a3a40';
      ctx.fillRect(0, 0, w, h);
      // Grating bars
      ctx.fillStyle = 'rgba(15, 23, 42, 0.7)';
      for (let i = 10; i < w; i += 18) ctx.fillRect(i, 8, 8, h - 16);
      // Muted copper/teal cables underneath
      ctx.strokeStyle = '#9a633b';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(0, 32);
      ctx.bezierCurveTo(42, 8, 84, 72, 128, 48);
      ctx.stroke();
      ctx.strokeStyle = '#0f766e';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(0, 96);
      ctx.bezierCurveTo(50, 120, 74, 52, 128, 88);
      ctx.stroke();
    });
    const geo = new THREE.BoxGeometry(TILE_SIZE - 0.015, 0.14, TILE_SIZE - 0.015);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.72, metalness: 0.45 });
    const sparkGeo = new THREE.OctahedronGeometry(0.06, 0);
    const segGeo = new THREE.BoxGeometry(0.022, 0.022, 0.16);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: '#67e8f9',
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
    });
    const arcMat = new THREE.MeshBasicMaterial({
      color: '#e0f2fe',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
    });
    this.sharedResources.push(geo, mat, sparkGeo, segGeo, sparkMat, arcMat);

    tiles.forEach((p, idx) => {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      const pit = new THREE.Mesh(geo, mat);
      pit.position.set(wx, -0.09, wz);
      this.terrainGroup.add(pit);

      // Multi-segment jagged electric arc spark assembly
      const arcGrp = new THREE.Group();
      arcGrp.position.set(wx + (idx % 2 === 0 ? -0.08 : 0.08), 0.055, wz);
      const core = new THREE.Mesh(sparkGeo, sparkMat);
      arcGrp.add(core);
      for (let s = 0; s < 3; s++) {
        const seg = new THREE.Mesh(segGeo, s === 1 ? arcMat : sparkMat);
        seg.position.set(-0.14 + s * 0.14, 0.03 + (s % 2) * 0.055, (s - 1) * 0.06);
        seg.rotation.y = (s % 2 === 0 ? 0.85 : -0.65);
        seg.rotation.z = s === 1 ? 0.45 : -0.35;
        arcGrp.add(seg);
      }
      this.terrainGroup.add(arcGrp);
      this.cableSparks.push({ mesh: arcGrp, phase: idx * 1.45, period: 2.2 + (idx % 3) * 0.65 });
    });
  }

  private buildServerVents(
    tiles: GridPos[],
    vixRegime: VixRegime,
    biome: MapBiomeStyle
  ): void {
    const elevated = vixRegime === 'elevated' || vixRegime === 'panic' || biome.moltenVents;
    const tex = this.createCanvasTexture(128, 128, (ctx, w, h) => {
      ctx.fillStyle = biome.moltenVents ? '#241510' : '#292524';
      ctx.fillRect(0, 0, w, h);
      for (let y = 16; y < h - 10; y += 16) {
        ctx.fillStyle = biome.moltenVents ? '#f97316' : elevated ? '#c2410c' : '#7c2d12';
        ctx.globalAlpha = biome.moltenVents ? 0.85 : elevated ? 0.6 : 0.36;
        ctx.fillRect(14, y, w - 28, 6);
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#1c1917';
        ctx.fillRect(12, y + 6, w - 24, 6);
      }
    });
    const geo = new THREE.BoxGeometry(TILE_SIZE - 0.015, 0.16, TILE_SIZE - 0.015);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.6,
      metalness: 0.45,
      ...(biome.moltenVents ? { emissive: new THREE.Color('#ea580c') } : {}),
      emissiveIntensity: biome.moltenVents ? 0.55 : 0,
    });
    const wispGeo = new THREE.SphereGeometry(0.13, 8, 8);
    this.sharedResources.push(geo, mat, wispGeo);

    tiles.forEach((p, idx) => {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      const vent = new THREE.Mesh(geo, mat);
      vent.position.set(wx, -0.075, wz);
      this.terrainGroup.add(vent);

      // 3 layered staggered thermal steam puffs per vent tile (extra 2 hidden under lowFx)
      for (let k = 0; k < 3; k++) {
        const wispMat = new THREE.MeshBasicMaterial({
          color: biome.moltenVents ? '#fb923c' : elevated ? '#fdba74' : '#e2e8f0',
          transparent: true,
          opacity: biome.moltenVents ? 0.32 : 0.24,
          depthWrite: false,
        });
        const wisp = new THREE.Mesh(wispGeo, wispMat);
        const isExtra = k > 0;
        if (isExtra && this.lowFx) wisp.visible = false;
        this.terrainGroup.add(wisp);
        this.sharedResources.push(wispMat);
        this.ventParticles.push({
          mesh: wisp,
          baseX: wx + (k - 1) * 0.16,
          baseZ: wz + ((k % 2) * 0.16 - 0.08),
          driftX: (k - 1) * 0.08,
          driftZ: k === 1 ? 0.06 : -0.05,
          phase: idx * 0.71 + k * 0.34,
          speed: elevated ? 0.78 : 0.42,
          isExtra,
        });
      }
    });
  }

  private buildLitigationTiles(tiles: GridPos[]): void {
    const tex = this.createCanvasTexture(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#3f3c36';
      ctx.fillRect(0, 0, w, h);
      // Shredded documents specks
      ctx.fillStyle = 'rgba(226, 222, 210, 0.28)';
      for (let i = 0; i < 24; i++) {
        ctx.save();
        ctx.translate((i * 47) % w, (i * 29) % h);
        ctx.rotate((i % 5) * 0.4);
        ctx.fillRect(-8, -4, 16, 9);
        ctx.restore();
      }
      // Diagonal muted ochre subpoena tape strips (zero canary yellow!)
      ctx.strokeStyle = '#92400e';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(-10, 26);
      ctx.lineTo(w + 10, 102);
      ctx.moveTo(-10, 102);
      ctx.lineTo(w + 10, 24);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(180, 130, 70, 0.58)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(-10, 26);
      ctx.lineTo(w + 10, 102);
      ctx.stroke();
    });
    const geo = new THREE.BoxGeometry(TILE_SIZE - 0.015, 0.16, TILE_SIZE - 0.015);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 });
    const postGeo = new THREE.CylinderGeometry(0.024, 0.028, 0.26, 6);
    const postMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.45, metalness: 0.65 });
    const tapeGeoX = new THREE.BoxGeometry(0.84, 0.044, 0.014);
    const tapeGeoZ = new THREE.BoxGeometry(0.014, 0.044, 0.84);
    const tapeMat = new THREE.MeshBasicMaterial({ color: '#b45309', transparent: true, opacity: 0.85 });
    this.sharedResources.push(geo, mat, postGeo, postMat, tapeGeoX, tapeGeoZ, tapeMat);

    for (const p of tiles) {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(wx, -0.075, wz);
      this.terrainGroup.add(m);

      // Subpoena tape corner posts + taut perimeter ribbon (standee pad stays open!)
      for (const [ox, oz] of [[-0.41, -0.41], [0.41, -0.41], [-0.41, 0.41], [0.41, 0.41]]) {
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(wx + ox, 0.12, wz + oz);
        this.terrainGroup.add(post);
      }
      const tn = new THREE.Mesh(tapeGeoX, tapeMat);
      tn.position.set(wx, 0.2, wz - 0.41);
      const ts = new THREE.Mesh(tapeGeoX, tapeMat);
      ts.position.set(wx, 0.16, wz + 0.41);
      const tw = new THREE.Mesh(tapeGeoZ, tapeMat);
      tw.position.set(wx - 0.41, 0.18, wz);
      this.terrainGroup.add(tn, ts, tw);
    }
  }

  private buildConstructionTiles(tiles: GridPos[], isNight: boolean): void {
    const geo = new THREE.BoxGeometry(TILE_SIZE - 0.015, 0.16, TILE_SIZE - 0.015);
    const mat = new THREE.MeshStandardMaterial({
      color: isNight ? '#3b3b3b' : '#787878',
      roughness: 0.95,
    });
    // Muted rust-brown cones (#9a3412) w/ reflective silver collar so Siege orange (#f97316) stays unmistakable!
    const coneGeo = new THREE.ConeGeometry(0.068, 0.17, 8);
    const coneMat = new THREE.MeshStandardMaterial({ color: '#9a3412', roughness: 0.65 });
    const collarGeo = new THREE.CylinderGeometry(0.044, 0.056, 0.036, 8);
    const collarMat = new THREE.MeshBasicMaterial({ color: '#e2e8f0' });
    const coneBaseGeo = new THREE.BoxGeometry(0.16, 0.02, 0.16);
    const barGeo = new THREE.BoxGeometry(0.56, 0.028, 0.028);
    const barMat = new THREE.MeshStandardMaterial({ color: '#52525b', metalness: 0.72, roughness: 0.38 });
    const footGeo = new THREE.BoxGeometry(0.14, 0.06, 0.14);
    const footMat = new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.9 });
    this.sharedResources.push(geo, mat, coneGeo, coneMat, collarGeo, collarMat, coneBaseGeo, barGeo, barMat, footGeo, footMat);

    const addCone = (cx: number, cz: number) => {
      const base = new THREE.Mesh(coneBaseGeo, barMat);
      base.position.set(cx, 0.01, cz);
      const c = new THREE.Mesh(coneGeo, coneMat);
      c.position.set(cx, 0.095, cz);
      const col = new THREE.Mesh(collarGeo, collarMat);
      col.position.set(cx, 0.105, cz);
      this.terrainGroup.add(base, c, col);
    };

    for (const p of tiles) {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      const base = new THREE.Mesh(geo, mat);
      base.position.set(wx, -0.075, wz);
      this.terrainGroup.add(base);

      addCone(wx - 0.33, wz - 0.33);
      addCone(wx + 0.33, wz + 0.32);

      // Concrete footing block with crossed exposed rebar rods
      const foot = new THREE.Mesh(footGeo, footMat);
      foot.position.set(wx + 0.3, 0.03, wz - 0.3);
      this.terrainGroup.add(foot);
      for (let r = 0; r < 2; r++) {
        const reb = new THREE.Mesh(barGeo, barMat);
        reb.scale.x = 0.65;
        reb.position.set(wx + 0.3, 0.08 + r * 0.03, wz - 0.3);
        reb.rotation.y = r === 0 ? 0.45 : -0.65;
        reb.rotation.z = 0.18;
        this.terrainGroup.add(reb);
      }

      const bar = new THREE.Mesh(barGeo, barMat);
      bar.position.set(wx - 0.08, 0.032, wz - 0.36);
      bar.rotation.y = 0.22;
      this.terrainGroup.add(bar);
    }
  }

  private buildVolatilityRifts(tiles: GridPos[], active: boolean): void {
    const geo = new THREE.BoxGeometry(TILE_SIZE - 0.015, 0.16, TILE_SIZE - 0.015);
    const mat = new THREE.MeshStandardMaterial({
      color: active ? '#1e1b2e' : '#242938',
      roughness: 0.55,
      metalness: 0.4,
    });
    const ringGeo = new THREE.RingGeometry(0.32, 0.41, 6);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: active ? '#f59e0b' : '#a855f7',
      transparent: true,
      opacity: active ? 0.78 : 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const barGeo = new THREE.BoxGeometry(0.052, 0.16, 0.052);
    const wickGeo = new THREE.BoxGeometry(0.016, 0.28, 0.016);
    const greenMat = new THREE.MeshBasicMaterial({
      color: '#00e5a0',
      transparent: true,
      opacity: 0.86,
      toneMapped: false,
    });
    const redMat = new THREE.MeshBasicMaterial({
      color: '#ff5277',
      transparent: true,
      opacity: 0.86,
      toneMapped: false,
    });
    this.sharedResources.push(geo, mat, ringGeo, ringMat, barGeo, wickGeo, greenMat, redMat);

    tiles.forEach((p, idx) => {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      if (active) {
        const base = new THREE.Mesh(geo, mat);
        base.position.set(wx, -0.075, wz);
        this.terrainGroup.add(base);
      }
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(wx, 0.016, wz);
      this.terrainGroup.add(ring);
      this.riftRings.push(ring);

      if (active) {
        for (let b = 0; b < 5; b++) {
          const isGreen = (idx + b) % 2 === 0;
          const m = isGreen ? greenMat : redMat;
          const bar = new THREE.Mesh(barGeo, m);
          const wick = new THREE.Mesh(wickGeo, m);
          const ox = -0.32 + b * 0.16;
          bar.position.set(wx + ox, 0.09, wz - 0.34);
          wick.position.set(wx + ox, 0.12, wz - 0.34);
          this.terrainGroup.add(bar, wick);
          this.candleBars.push({
            mesh: bar,
            wick,
            baseScaleY: 0.55 + ((idx + b) % 4) * 0.32,
            phase: idx * 0.9 + b * 1.15,
          });
        }
      }
    });
  }

  private buildFlankBorders(map: ParsedMap | null, gameState: GameState | null): void {
    const flankCols = gameState?.flankColumns ?? map?.flankColumns;
    if (!flankCols) return;

    const seams: Array<{ idx: 0 | 1; leftCol: number; leftFlank: FlankIndex; rightFlank: FlankIndex }> = [
      { idx: 0, leftCol: flankCols[0][1], leftFlank: 0, rightFlank: 1 },
      { idx: 1, leftCol: flankCols[1][1], leftFlank: 1, rightFlank: 2 },
    ];

    const geo = new THREE.PlaneGeometry(0.11, this.rows);
    geo.rotateX(-Math.PI / 2);
    this.sharedResources.push(geo);

    for (const seam of seams) {
      const dashTex = this.createCanvasTexture(32, 256, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#ffffff';
        for (let y = 8; y < h; y += 32) {
          ctx.fillRect(10, y, 12, 18);
        }
      });
      dashTex.wrapT = THREE.RepeatWrapping;
      dashTex.repeat.set(1, Math.max(4, Math.floor(this.rows / 2)));

      const mat = new THREE.MeshBasicMaterial({
        map: dashTex,
        color: '#f59e0b',
        transparent: true,
        opacity: 0.64,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      const wx = seam.leftCol + 1 - this.cols / 2;
      mesh.position.set(wx, 0.024, 0);
      mesh.renderOrder = 6;
      this.flankGroup.add(mesh);
      this.sharedResources.push(mat);

      this.flankStrips.push({
        flankBoundary: seam.idx,
        leftFlank: seam.leftFlank,
        rightFlank: seam.rightFlank,
        mat,
        dashTex,
      });
    }
  }

  private buildCoordTicks(cols: number, rows: number, isNight: boolean): void {
    const ink = isNight ? '#94a3b8' : '#334155';
    const geo = new THREE.PlaneGeometry(0.46, 0.24);
    geo.rotateX(-Math.PI / 2);
    this.sharedResources.push(geo);

    for (let x = 0; x < cols; x++) {
      const tex = this.createCanvasTexture(64, 32, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = ink;
        ctx.font = '600 18px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(x), w / 2, h / 2);
      });
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
      const label = new THREE.Mesh(geo, mat);
      const { wx } = tileToWorld(x, rows - 1, cols, rows);
      label.position.set(wx, 0.035, rows / 2 + 0.19);
      this.coordsGroup.add(label);
      this.sharedResources.push(mat);
    }

    for (let y = 0; y < rows; y++) {
      const tex = this.createCanvasTexture(64, 32, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = ink;
        ctx.font = '600 16px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`R${String(y).padStart(2, '0')}`, w / 2, h / 2);
      });
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
      const label = new THREE.Mesh(geo, mat);
      const { wz } = tileToWorld(0, y, cols, rows);
      label.position.set(-cols / 2 - 0.19, 0.035, wz);
      this.coordsGroup.add(label);
      this.sharedResources.push(mat);
    }
  }

  private buildPickPlane(cols: number, rows: number): void {
    const geo = new THREE.PlaneGeometry(cols, rows);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ visible: false });
    this.pickPlane = new THREE.Mesh(geo, mat);
    this.pickPlane.position.y = 0.01;
    this.pickPlaneGroup.add(this.pickPlane);
    this.sharedResources.push(geo, mat);
  }

  private syncExchangeOwners(gameState: GameState | null, _map: ParsedMap | null): void {
    if (!gameState) return;
    for (const ep of gameState.exchangePoints) {
      const vis = this.exchangeVisuals.get(ep.id);
      if (!vis) continue;
      if (vis.owner === ep.owner) continue;
      vis.owner = ep.owner;
      const color =
        ep.owner === 'p1'
          ? RENDER_TEAM_COLORS.p1
          : ep.owner === 'p2'
          ? RENDER_TEAM_COLORS.p2
          : '#f59e0b';
      vis.trimMat.color.set(color);
      vis.trimMat.emissive.set(color);
      vis.emblemMat.color.set(color);
      vis.pulseMat.color.set(color);
      vis.holoRingMat.color.set(color);
      vis.beaconMat.color.set(color);
      vis.beaconHaloMat.color.set(color);
    }
  }

  private syncFlankStates(gameState: GameState | null, _map: ParsedMap | null): void {
    if (!gameState) return;
    // Detect Bucky (CUDA Lock-In) per flank
    const buckyFlanks: [boolean, boolean, boolean] = [false, false, false];
    for (const u of Object.values(gameState.units)) {
      if (isUnitActiveOnBoard(u) && u.defId === 'NIV-EXC-2') {
        buckyFlanks[getUnitPrimaryFlank(u, gameState.flankColumns)] = true;
      }
    }
    const alphaInMatch = hasAlphaInMatch(gameState);
    const monetized = gameState.monetizedFlank;

    for (const strip of this.flankStrips) {
      const hasCudaLock = buckyFlanks[strip.leftFlank] || buckyFlanks[strip.rightFlank];
      const touchesMonetized =
        alphaInMatch &&
        (monetized === strip.leftFlank || monetized === strip.rightFlank);
      if (hasCudaLock) {
        strip.mat.color.set('#38bdf8');
        strip.mat.opacity = 0.88;
      } else if (touchesMonetized) {
        strip.mat.color.set('#fde047');
        strip.mat.opacity = 0.82;
      } else {
        strip.mat.color.set('#f59e0b');
        strip.mat.opacity = 0.52;
      }
    }
  }

  /**
   * Updates strictly interior translucent overlays for deploy zones,
   * reachable moves, attackable targets, hover bracket, path arrows, and
   * pending deploy ghost preview without rebuilding static layers on hover.
   */
  public updateOverlays(params: {
    reachableTiles: readonly (GridPos | ReachableTileRef)[];
    attackableTiles: readonly GridPos[];
    deployZones: readonly GridPos[];
    hoveredTile: GridPos | null;
    previewPath: readonly GridPos[];
    pendingDeployUnit: PendingDeployUnit | null;
    viewerPlayer: PlayerId | 'spectator';
  }): void {
    const {
      reachableTiles,
      attackableTiles,
      deployZones,
      hoveredTile,
      previewPath,
      pendingDeployUnit,
      viewerPlayer,
    } = params;

    // 1. Tile highlight pads (deploy / reachable / attackable) — only rebuild when these change!
    let tileSig = `${this.builtKey}|${viewerPlayer}|D:${deployZones.length}`;
    for (let i = 0; i < deployZones.length; i++) {
      tileSig += `;${deployZones[i].x},${deployZones[i].y}`;
    }
    tileSig += `|R:${reachableTiles.length}`;
    for (let i = 0; i < reachableTiles.length; i++) {
      const rt = reachableTiles[i];
      tileSig += `;${rt.x},${rt.y}${'crossesFlank' in rt && rt.crossesFlank ? '!' : ''}`;
    }
    tileSig += `|A:${attackableTiles.length}`;
    for (let i = 0; i < attackableTiles.length; i++) {
      tileSig += `;${attackableTiles[i].x},${attackableTiles[i].y}`;
    }

    if (tileSig !== this.lastTileOverlaysSig) {
      this.lastTileOverlaysSig = tileSig;
      this.clearGroupMeshes(this.tileOverlaysGroup);

      const addInteriorPad = (
        x: number,
        y: number,
        mat: THREE.MeshBasicMaterial,
        scale: number,
        yBias: number
      ) => {
        const mesh = new THREE.Mesh(this.overlayPadGeo, mat);
        mesh.scale.set(scale, 1, scale);
        const { wx, wz } = tileToWorld(x, y, this.cols, this.rows);
        mesh.position.set(wx, this.getTileElevation(x, y) + yBias, wz);
        mesh.renderOrder = 10;
        this.tileOverlaysGroup.add(mesh);
      };

      const deployMat =
        viewerPlayer === 'p2' ? this.overlayDeployP2Mat : this.overlayDeployP1Mat;
      for (const dt of deployZones) {
        addInteriorPad(dt.x, dt.y, deployMat, 0.82, 0.02);
      }

      for (const rt of reachableTiles) {
        const crosses = 'crossesFlank' in rt && Boolean(rt.crossesFlank);
        addInteriorPad(
          rt.x,
          rt.y,
          crosses ? this.overlayReachFlankMat : this.overlayReachMat,
          0.76,
          0.028
        );
      }

      for (const at of attackableTiles) {
        addInteriorPad(at.x, at.y, this.overlayAttackMat, 0.8, 0.032);
      }
    }

    // 2. Preview path ribbon + directional arrow chevron — only rebuild when path changes!
    let pathSig = `${this.builtKey}|P:${previewPath.length}`;
    for (let i = 0; i < previewPath.length; i++) {
      pathSig += `;${previewPath[i].x},${previewPath[i].y}`;
    }

    if (pathSig !== this.lastPathOverlaySig) {
      this.lastPathOverlaySig = pathSig;
      this.clearGroupMeshes(this.pathOverlayGroup);

      if (previewPath.length >= 2) {
        const points = previewPath.map((p) => {
          const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
          return new THREE.Vector3(wx, this.getTileElevation(p.x, p.y) + 0.06, wz);
        });
        const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.15);
        const tubeGeo = new THREE.TubeGeometry(curve, previewPath.length * 8, 0.065, 6, false);
        const tube = new THREE.Mesh(tubeGeo, this.pathTubeMat);
        tube.renderOrder = 15;
        tube.userData.disposeGeo = true;
        this.pathOverlayGroup.add(tube);

        const last = previewPath[previewPath.length - 1];
        const prev = previewPath[previewPath.length - 2];
        const { wx: lx, wz: lz } = tileToWorld(last.x, last.y, this.cols, this.rows);
        const arrow = new THREE.Mesh(this.pathArrowGeo, this.pathArrowMat);
        arrow.position.set(lx, this.getTileElevation(last.x, last.y) + 0.075, lz);
        arrow.rotation.y = Math.atan2(last.x - prev.x, last.y - prev.y);
        arrow.renderOrder = 16;
        this.pathOverlayGroup.add(arrow);
      }
    }

    // 3. Persistent hover corner-bracket + pending deploy ghost (zero allocations on hover!)
    const validHover =
      hoveredTile &&
      hoveredTile.x >= 0 &&
      hoveredTile.y >= 0 &&
      hoveredTile.x < this.cols &&
      hoveredTile.y < this.rows;

    if (validHover && hoveredTile) {
      const hoverMesh = this.ensureHoverBracketMesh();
      const { wx, wz } = tileToWorld(hoveredTile.x, hoveredTile.y, this.cols, this.rows);
      const tileElev = this.getTileElevation(hoveredTile.x, hoveredTile.y);
      hoverMesh.position.set(wx, tileElev + 0.042, wz);
      hoverMesh.visible = true;

      if (pendingDeployUnit) {
        const is2x2 = pendingDeployUnit.footprint === '2x2';
        const gColor = STANDEE_BASE_COLORS[pendingDeployUnit.unitClass] ?? '#38bdf8';
        this.deployGhostMat.color.set(gColor);
        const gx = is2x2 ? hoveredTile.x + 0.5 : hoveredTile.x;
        const gy = is2x2 ? hoveredTile.y + 0.5 : hoveredTile.y;
        const { wx: gwx, wz: gwz } = tileToWorld(gx, gy, this.cols, this.rows);
        if (is2x2) {
          this.deployGhost2x2Mesh.position.set(gwx, tileElev + 0.07, gwz);
          this.deployGhost2x2Mesh.visible = true;
          this.deployGhost1x1Mesh.visible = false;
        } else {
          this.deployGhost1x1Mesh.position.set(gwx, tileElev + 0.07, gwz);
          this.deployGhost1x1Mesh.visible = true;
          this.deployGhost2x2Mesh.visible = false;
        }
      } else {
        this.deployGhost1x1Mesh.visible = false;
        this.deployGhost2x2Mesh.visible = false;
      }
    } else {
      if (this.hoverBracketMesh) {
        this.hoverBracketMesh.visible = false;
      }
      this.deployGhost1x1Mesh.visible = false;
      this.deployGhost2x2Mesh.visible = false;
    }
  }

  private ensureHoverBracketMesh(): THREE.Mesh {
    if (this.hoverBracketMesh) return this.hoverBracketMesh;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.strokeStyle = '#f3f6fb';
      ctx.lineWidth = 6;
      const len = 26;
      const pad = 8;
      // 4 crisp corner brackets (never touches standee base disc directly)
      ctx.beginPath();
      ctx.moveTo(pad, pad + len); ctx.lineTo(pad, pad); ctx.lineTo(pad + len, pad);
      ctx.moveTo(128 - pad - len, pad); ctx.lineTo(128 - pad, pad); ctx.lineTo(128 - pad, pad + len);
      ctx.moveTo(pad, 128 - pad - len); ctx.lineTo(pad, 128 - pad); ctx.lineTo(pad + len, 128 - pad);
      ctx.moveTo(128 - pad - len, 128 - pad); ctx.lineTo(128 - pad, 128 - pad); ctx.lineTo(128 - pad, 128 - pad - len);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.hoverBracketGeo, mat);
    mesh.renderOrder = 18;
    mesh.visible = false;
    this.hoverBracketTex = tex;
    this.hoverBracketMat = mat;
    this.hoverBracketMesh = mesh;
    this.overlayGroup.add(mesh);
    return mesh;
  }

  public update(elapsed: number): void {
    const t = this.reducedMotion ? 0 : elapsed;

    for (const mat of this.riverShaderMats) {
      mat.uniforms.uTime.value = t;
    }

    for (const ev of this.exchangeVisuals.values()) {
      if (this.reducedMotion) {
        ev.pulseMesh.scale.setScalar(1);
        ev.pulseMat.opacity = 0.28;
        ev.beaconGroup.position.y = ev.beaconBaseY;
      } else {
        const wave = 0.5 + 0.5 * Math.sin(elapsed * 2.2);
        ev.pulseMesh.scale.setScalar(0.92 + wave * 0.16);
        ev.pulseMat.opacity = 0.18 + wave * 0.28;
        ev.holoRing.rotation.y = elapsed * 0.48;
        ev.holoRing.position.y = (ev.isCenter2x2 ? 0.24 : 0.16) + Math.sin(elapsed * 1.9) * 0.03;
        ev.beaconGroup.position.y = ev.beaconBaseY + Math.sin(elapsed * 2.4) * 0.08;
        ev.beaconGroup.rotation.y = elapsed * 0.95;
      }
    }

    for (const strip of this.flankStrips) {
      if (!this.reducedMotion) {
        strip.dashTex.offset.y = -(elapsed * 0.18) % 1;
      }
    }

    for (const vp of this.ventParticles) {
      if (vp.isExtra && this.lowFx) {
        vp.mesh.visible = false;
        continue;
      }
      vp.mesh.visible = true;
      const cycle = this.reducedMotion ? 0.35 : (elapsed * vp.speed + vp.phase) % 1;
      vp.mesh.position.set(
        vp.baseX + vp.driftX * cycle,
        0.05 + cycle * 0.68,
        vp.baseZ + vp.driftZ * cycle
      );
      vp.mesh.scale.setScalar(0.58 + cycle * 1.05);
      const m = vp.mesh.material as THREE.MeshBasicMaterial;
      m.opacity = Math.sin(cycle * Math.PI) * 0.28;
    }

    for (const sp of this.cableSparks) {
      if (this.reducedMotion) {
        sp.mesh.visible = false;
        continue;
      }
      const mod = (elapsed + sp.phase) % sp.period;
      const flashing = mod < 0.18;
      sp.mesh.visible = flashing;
      if (flashing) {
        const s = 0.78 + (mod / 0.18) * 0.65;
        sp.mesh.scale.setScalar(s);
        sp.mesh.rotation.y = Math.floor(elapsed * 22) * 1.1;
      }
    }

    for (const cb of this.candleBars) {
      const wave = this.reducedMotion ? 1 : 0.65 + 0.55 * Math.abs(Math.sin(elapsed * 2.5 + cb.phase));
      const sy = cb.baseScaleY * wave;
      cb.mesh.scale.y = sy;
      cb.mesh.position.y = 0.02 + sy * 0.08;
      cb.wick.scale.y = 0.8 + wave * 0.4;
      cb.wick.position.y = 0.02 + sy * 0.09;
    }

    if (!this.reducedMotion) {
      for (const rr of this.riftRings) {
        rr.rotation.y = elapsed * 0.65;
      }
      for (const st of this.swayTrees) {
        st.pivot.rotation.z = Math.sin(elapsed * st.speed + st.phase) * st.amp;
        st.pivot.rotation.x = Math.cos(elapsed * st.speed * 0.8 + st.phase) * (st.amp * 0.5);
      }
      for (const led of this.rubbleLeds) {
        const on = Math.sin(elapsed * led.speed + led.phase) > 0.12;
        led.mat.color.copy(on ? led.onColor : led.offColor);
      }
    }
  }

  private clearGroupMeshes(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[0] as THREE.Mesh;
      group.remove(child);
      if (child.userData.disposeGeo && child.geometry) child.geometry.dispose();
      if (child.userData.disposeMat && child.material) {
        const mat = child.material as THREE.MeshBasicMaterial;
        if (child.userData.disposeMap && mat.map) mat.map.dispose();
        mat.dispose();
      }
    }
  }

  private clearOverlays(): void {
    this.clearGroupMeshes(this.tileOverlaysGroup);
    this.clearGroupMeshes(this.pathOverlayGroup);
    if (this.hoverBracketMesh) this.hoverBracketMesh.visible = false;
    this.deployGhost1x1Mesh.visible = false;
    this.deployGhost2x2Mesh.visible = false;
    this.lastTileOverlaysSig = '';
    this.lastPathOverlaySig = '';
  }

  private clearTerrain(): void {
    this.clearOverlays();
    const clearGrp = (g: THREE.Group) => {
      while (g.children.length > 0) {
        g.remove(g.children[0]);
      }
    };
    clearGrp(this.slabGroup);
    clearGrp(this.terrainGroup);
    clearGrp(this.flankGroup);
    clearGrp(this.coordsGroup);
    clearGrp(this.pickPlaneGroup);
    this.pickPlane = null;
    this.riverShaderMats = [];
    this.exchangeVisuals.clear();
    this.flankStrips = [];
    this.ventParticles = [];
    this.cableSparks = [];
    this.candleBars = [];
    this.riftRings = [];
    this.swayTrees = [];
    this.rubbleLeds = [];

    for (const res of this.sharedResources) {
      res.dispose();
    }
    this.sharedResources = [];
  }

  public dispose(): void {
    this.disposed = true;
    this.clearTerrain();
    this.overlayPadGeo.dispose();
    this.overlayDeployP1Mat.dispose();
    this.overlayDeployP2Mat.dispose();
    this.overlayReachMat.dispose();
    this.overlayReachFlankMat.dispose();
    this.overlayAttackMat.dispose();
    this.pathTubeMat.dispose();
    this.pathArrowGeo.dispose();
    this.pathArrowMat.dispose();
    this.hoverBracketGeo.dispose();
    this.hoverBracketMat?.dispose();
    this.hoverBracketTex?.dispose();
    this.hoverBracketMat = null;
    this.hoverBracketTex = null;
    this.hoverBracketMesh = null;
    this.deployGhost1x1Geo.dispose();
    this.deployGhost2x2Geo.dispose();
    this.deployGhostMat.dispose();
    for (const tex of this.textureCache.values()) {
      tex.dispose();
    }
    this.textureCache.clear();
  }
}
