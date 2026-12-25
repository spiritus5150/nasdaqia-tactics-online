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
import { getHighGroundThemeForMap, highGroundKey } from '../core/highGround';
import { getUnitPrimaryFlank, hasAlphaInMatch, isUnitActiveOnBoard } from '../core/movement';
import { normalizeMapId } from '../core/seasonal';
import type {
  FactionKey,
  FlankIndex,
  GameState,
  GridPos,
  HighGroundDamageState,
  HighGroundThemeId,
  ParsedMap,
  PlayerId,
  TileType,
  VixRegime,
} from '../core/types';
import {
  getTileAmbientFx,
  type ResolvedBoardAtmosphere,
} from './boardAtmosphere.js';
import { computeEntityRenderOrder } from './depthSort';
import { resolveCustomTileAsset } from './holidayV11Assets';
import {
  computeReachablePerimeterEdges,
  drawReachablePerimeterToContext,
  resolveMovementHighlightColor,
} from './movementHighlight';
import { ProceduralPropFactory, hasProceduralProp3D } from './ProceduralProps3D';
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
  const normalizedId = normalizeMapId(mapId);
  switch (normalizedId) {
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
    case 'small_christmas_village':
      return {
        mapId: normalizedId,
        slabBody: isNight ? '#261b15' : '#4a3d35',
        collarColor: isNight ? '#423026' : '#736053',
        cornerCapColor: '#fbbf24',
        basinColor: isNight ? '#1c120d' : '#2e221b',
        ledAccent: '#fbbf24',
        plainRoughness: isNight ? 0.72 : 0.66,
        plainMetalness: 0.1,
        cyberGrid: false,
        roadBase: isNight ? '#44352b' : '#968a80',
        roadStripe: '#fde047',
        groveTurf: isNight ? '#1e4a35' : '#356e52',
        groveFoliageA: isNight ? '#1f6e49' : '#278056',
        groveFoliageB: isNight ? '#155237' : '#1b5e3f',
        groveHolo: false,
        riverDeep: isNight ? '#124269' : '#1b5e8a',
        riverRipple: '#bae6fd',
        riverFiber: '#fde047',
        wallColor: isNight ? '#3d2c24' : '#6e5245',
        wallCapColor: '#f5efe6',
        wallStripeColor: '#fbbf24',
        highGroundDeck: isNight ? '#4e382e' : '#b59f8f',
        highGroundRail: '#fbbf24',
        moltenVents: false,
      };
    case 'medium_polar_express_depot':
      return {
        mapId: normalizedId,
        slabBody: isNight ? '#121d2b' : '#324256',
        collarColor: isNight ? '#2a3d57' : '#5b708a',
        cornerCapColor: '#fbbf24',
        basinColor: isNight ? '#0a1e33' : '#0f2c47',
        ledAccent: '#fbbf24',
        plainRoughness: isNight ? 0.66 : 0.6,
        plainMetalness: 0.14,
        cyberGrid: false,
        roadBase: isNight ? '#323f52' : '#7b8b9e',
        roadStripe: '#fbbf24',
        groveTurf: isNight ? '#184237' : '#316354',
        groveFoliageA: isNight ? '#1b634b' : '#217358',
        groveFoliageB: isNight ? '#124737' : '#185441',
        groveHolo: false,
        riverDeep: isNight ? '#103e63' : '#256c9c',
        riverRipple: '#bae6fd',
        riverFiber: '#fde047',
        wallColor: isNight ? '#452429' : '#7d343d',
        wallCapColor: '#eef4fa',
        wallStripeColor: '#fbbf24',
        highGroundDeck: isNight ? '#404e63' : '#9fb0c4',
        highGroundRail: '#fbbf24',
        moltenVents: false,
      };
    case 'large_north_pole':
      return {
        mapId,
        slabBody: isNight ? '#0e1f33' : '#2f4966',
        collarColor: isNight ? '#21445e' : '#577a96',
        cornerCapColor: '#2dd4bf',
        basinColor: isNight ? '#072233' : '#0b3148',
        ledAccent: '#2dd4bf',
        plainRoughness: isNight ? 0.64 : 0.58,
        plainMetalness: 0.14,
        cyberGrid: false,
        roadBase: isNight ? '#2b435c' : '#7f99b3',
        roadStripe: '#7dd3fc',
        groveTurf: isNight ? '#154442' : '#2f6f65',
        groveFoliageA: isNight ? '#155e53' : '#1d7567',
        groveFoliageB: isNight ? '#0f4742' : '#165a50',
        groveHolo: false,
        riverDeep: isNight ? '#0e4766' : '#1a6a91',
        riverRipple: '#7dd3fc',
        riverFiber: '#2dd4bf',
        wallColor: isNight ? '#2b415a' : '#5b718a',
        wallCapColor: '#eef7fc',
        wallStripeColor: '#f59e0b',
        highGroundDeck: isNight ? '#3c5878' : '#a4bed6',
        highGroundRail: '#f59e0b',
        moltenVents: false,
      };
    case 'medium_new_years_2027':
      return {
        mapId,
        slabBody: isNight ? '#11151f' : '#232833',
        collarColor: isNight ? '#7a6230' : '#9e7f3a',
        cornerCapColor: '#f7c468',
        basinColor: '#0c1018',
        ledAccent: '#f7c468',
        plainRoughness: isNight ? 0.56 : 0.5,
        plainMetalness: 0.22,
        cyberGrid: false,
        roadBase: isNight ? '#252b38' : '#3d4557',
        roadStripe: '#c9a24b',
        groveTurf: isNight ? '#242a38' : '#353d4f',
        groveFoliageA: '#c9a24b',
        groveFoliageB: '#f7c468',
        groveHolo: false,
        riverDeep: '#101b2e',
        riverRipple: '#c9a24b',
        riverFiber: '#f7c468',
        wallColor: isNight ? '#222836' : '#394154',
        wallCapColor: '#c9a24b',
        wallStripeColor: '#f7c468',
        highGroundDeck: isNight ? '#2d3547' : '#4a5469',
        highGroundRail: '#f7c468',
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
        basinColor: isNight ? '#0a202c' : '#103445',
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
        riverDeep: '#123e54',
        riverRipple: '#38bdf8',
        riverFiber: '#fb923c',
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
  private activeRiverBedGeo: THREE.PlaneGeometry | null = null;
  private activeRiverBedMat: THREE.MeshStandardMaterial | null = null;
  private activeRiverWaterGeo: THREE.PlaneGeometry | null = null;
  private activeRiverWaterMat: THREE.ShaderMaterial | null = null;
  private atmosphere: ResolvedBoardAtmosphere | null = null;
  private exchangeVisuals = new Map<string, ExchangePointVisual>();
  private flankStrips: FlankStripVisual[] = [];
  private ventParticles: VentParticle[] = [];
  private cableSparks: SparkVisual[] = [];
  private candleBars: CandleBarVisual[] = [];
  private riftRings: THREE.Mesh[] = [];
  private swayTrees: SwayTreeVisual[] = [];
  private rubbleLeds: BlinkLedVisual[] = [];
  private highGroundVisuals: Array<{
    key: string;
    gridX: number;
    gridY: number;
    worldX: number;
    worldZ: number;
    footprintW: number;
    footprintH: number;
    buildingGroup?: THREE.Group;
    rubbleMesh?: THREE.Mesh;
    roofMesh?: THREE.Mesh;
    theme: HighGroundThemeId;
    damageState: HighGroundDamageState;
  }> = [];
  private highGroundPickMeshes: THREE.Object3D[] = [];
  private hgWallTexCache = new Map<string, THREE.CanvasTexture>();
  private uprightTileVisuals: Array<{
    gridX?: number;
    gridY: number;
    worldX: number;
    worldZ: number;
    assetId?: string;
    role?: string;
    isStationary3d?: boolean;
    isoPivot: THREE.Group;
    isoMesh: THREE.Object3D;
    topMesh: THREE.Mesh;
    shadowMesh?: THREE.Mesh;
    topMat: THREE.MeshBasicMaterial;
    topTexPath: string;
    topTexBound: boolean;
  }> = [];
  private propFactory: ProceduralPropFactory | null = null;
  private northPoleBridge3dMeshes: THREE.Object3D[] = [];
  private npContactShadowTex: THREE.CanvasTexture | null = null;
  private reachableOverlayMats: THREE.MeshBasicMaterial[] = [];
  private lastCameraYaw = 0;
  private lastCameraPitch = 0.56;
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
  private readonly overlayDemolishMat = new THREE.MeshBasicMaterial({
    color: '#f59e0b',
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

  public setAtmosphere(atmosphere: ResolvedBoardAtmosphere | null): void {
    this.atmosphere = atmosphere;
    const riverFx = getTileAmbientFx('river', atmosphere);
    const shimmerSpeed = riverFx ? riverFx.speed : 0;
    const shimmerOpacity = riverFx ? riverFx.opacity : 0;
    const shimmerTint = riverFx?.tint ?? '#7dd3fc';
    for (const mat of this.riverShaderMats) {
      if (mat.uniforms.uShimmerSpeed) mat.uniforms.uShimmerSpeed.value = shimmerSpeed;
      if (mat.uniforms.uShimmerOpacity) mat.uniforms.uShimmerOpacity.value = shimmerOpacity;
      if (mat.uniforms.uShimmerTint) mat.uniforms.uShimmerTint.value.set(shimmerTint);
    }
    const steamFx = getTileAmbientFx('hazard_server_vent', atmosphere);
    for (const vp of this.ventParticles) {
      vp.mesh.visible = Boolean(steamFx) && !(vp.isExtra && this.lowFx);
    }
  }

  public getPickMeshes(): THREE.Object3D[] {
    return this.pickPlane ? [this.pickPlane] : [];
  }

  public getHighGroundPickMeshes(): THREE.Object3D[] {
    return this.highGroundPickMeshes;
  }

  public getHighGroundTelemetry(): Array<{
    key: string;
    x: number;
    y: number;
    worldX: number;
    worldZ: number;
    footprintW: number;
    footprintH: number;
    damageState: HighGroundDamageState;
    rotationX: number;
    rotationY: number;
    rotationZ: number;
    renderOrder: number;
    visible: boolean;
    roofY: number;
  }> {
    return this.highGroundVisuals.map((hg) => {
      const grp = hg.buildingGroup;
      const rub = hg.rubbleMesh;
      const active = hg.damageState !== 'collapsed';
      return {
        key: hg.key,
        x: hg.gridX,
        y: hg.gridY,
        worldX: hg.worldX,
        worldZ: hg.worldZ,
        footprintW: hg.footprintW,
        footprintH: hg.footprintH,
        damageState: hg.damageState,
        rotationX: grp ? grp.rotation.x : 0,
        rotationY: grp ? grp.rotation.y : 0,
        rotationZ: grp ? grp.rotation.z : 0,
        renderOrder: active ? (hg.roofMesh?.renderOrder ?? grp?.renderOrder ?? 0) : (rub?.renderOrder ?? 0),
        visible: active ? Boolean(grp?.visible) : Boolean(rub?.visible),
        roofY: active ? HIGH_GROUND_HEIGHT : 0.012,
      };
    });
  }

  public getPropGroundTelemetry(): {
    stationaryProps: Array<{
      x: number;
      y: number;
      worldX: number;
      worldZ: number;
      assetId: string;
      role: string;
      posY: number;
      rotX: number;
      rotY: number;
      rotZ: number;
      renderOrder: number;
      visible: boolean;
      hasShadow: boolean;
    }>;
    billboardProps: Array<{
      x: number;
      y: number;
      worldX: number;
      worldZ: number;
      assetId: string;
      posY: number;
      renderOrder: number;
      visible: boolean;
      hasShadow: boolean;
    }>;
  } {
    const stationaryProps: Array<{
      x: number;
      y: number;
      worldX: number;
      worldZ: number;
      assetId: string;
      role: string;
      posY: number;
      rotX: number;
      rotY: number;
      rotZ: number;
      renderOrder: number;
      visible: boolean;
      hasShadow: boolean;
    }> = [];
    const billboardProps: Array<{
      x: number;
      y: number;
      worldX: number;
      worldZ: number;
      assetId: string;
      posY: number;
      renderOrder: number;
      visible: boolean;
      hasShadow: boolean;
    }> = [];

    for (const u of this.uprightTileVisuals) {
      let order = u.isoMesh.renderOrder;
      if (u.isStationary3d) {
        u.isoPivot.traverse((o) => {
          if (o instanceof THREE.Mesh) order = o.renderOrder;
        });
        stationaryProps.push({
          x: u.gridX ?? 0,
          y: u.gridY,
          worldX: u.worldX,
          worldZ: u.worldZ,
          assetId: u.assetId ?? '',
          role: u.role ?? '',
          posY: u.isoPivot.position.y,
          rotX: u.isoPivot.rotation.x,
          rotY: u.isoPivot.rotation.y,
          rotZ: u.isoPivot.rotation.z,
          renderOrder: order,
          visible: u.isoPivot.visible,
          hasShadow: Boolean(u.shadowMesh),
        });
      } else {
        billboardProps.push({
          x: u.gridX ?? 0,
          y: u.gridY,
          worldX: u.worldX,
          worldZ: u.worldZ,
          assetId: u.assetId ?? u.topTexPath,
          posY: u.isoPivot.position.y,
          renderOrder: order,
          visible: u.isoPivot.visible,
          hasShadow: Boolean(u.shadowMesh),
        });
      }
    }

    return { stationaryProps, billboardProps };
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
    let hgSig = 'hg0';
    if (enableV11Terrain && gameState?.highGroundStructures) {
      const hgKeys = Object.keys(gameState.highGroundStructures).sort();
      hgSig = hgKeys
        .map((k) => {
          const s = gameState.highGroundStructures![k];
          return `${k}:${s.structureHp}:${s.damageState}`;
        })
        .join(',');
    }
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
      hgSig,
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

  private static readonly XMAS_TILE_KEYS = new Set([
    'plain',
    'road',
    'grove',
    'rubble',
    'river',
    'bridge',
    'exchange_point',
    'wall',
  ]);

  private static readonly NEWYEARS_TILE_MAP: Readonly<Record<string, string>> = {
    plain: 'nye_plain',
    road: 'nye_road',
    exchange_point: 'nye_exchange_point',
    grove: 'nye_bollard_cover',
  };

  private static readonly NORTH_POLE_TILE_MAP: Readonly<Record<string, string>> = {
    plain: 'np_snow_plain_a',
    plain_a: 'np_snow_plain_a',
    plain_b: 'np_snow_plain_b',
    plain_c: 'np_snow_plain_c',
    road: 'np_ice_road',
    river: 'np_frozen_river',
    bridge: 'np_candy_bridge',
    exchange_point: 'np_exchange_point',
    rubble: 'np_cover_gifts',
    grove: 'np_grove_pines',
    hazard_cable_pit: 'np_hazard_thin_ice',
    hazard_server_vent: 'np_hazard_hot_cocoa_vent',
  };

  private loadBlenderTileTexture(relPath: string): THREE.Texture {
    const cacheKey = `blender|${relPath}`;
    const existing = this.textureCache.get(cacheKey);
    if (existing) return existing;

    const tex = this.texLoader.load(assetUrl(relPath), (loaded) => {
      if (this.disposed) {
        loaded.dispose();
        return;
      }
      loaded.needsUpdate = true;
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = this.maxAnisotropy;
    if (
      /^assets\/tiles\/production\/topdown\/(?:bridge|exchange_point|hazard_cable_pit|hazard_server_vent)\.webp$/.test(
        relPath
      )
    ) {
      tex.offset.set(29 / 512, 29 / 512);
      tex.repeat.set(454 / 512, 454 / 512);
    } else if (/^assets\/tiles\/north_pole\/topdown\/(?:np_|hg_np_).+\.webp$/.test(relPath)) {
      tex.offset.set(2 / 512, 2 / 512);
      tex.repeat.set(508 / 512, 508 / 512);
    } else {
      const m = /^assets\/tiles\/(?:master_v3|holiday_v1_1)\/topdown\/([^/]+)\.webp$/.exec(relPath);
      const resolved = m ? resolveCustomTileAsset(m[1]) : null;
      const spec = resolved?.spec;
      if (spec && spec.renderLayer === 'ground_flat') {
        const [x0, y0, x1, y1] = spec.topCrop;
        tex.offset.set(x0 / 512, (512 - y1) / 512);
        tex.repeat.set((x1 - x0) / 512, (y1 - y0) / 512);
      }
    }
    this.textureCache.set(cacheKey, tex);
    return tex;
  }

  private resolveTileTexture(
    tileKey: string,
    tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole'
  ): THREE.Texture {
    if (tileSet === 'christmas' && TerrainBuilder.XMAS_TILE_KEYS.has(tileKey)) {
      return this.loadBlenderTileTexture(`assets/tiles/christmas/topdown/xmas_${tileKey}.webp`);
    }
    if (tileSet === 'newyears') {
      const mapped = TerrainBuilder.NEWYEARS_TILE_MAP[tileKey];
      if (mapped) {
        return this.loadBlenderTileTexture(`assets/tiles/newyears/topdown/${mapped}.webp`);
      }
    }
    if (tileSet === 'north_pole') {
      const mapped = TerrainBuilder.NORTH_POLE_TILE_MAP[tileKey];
      if (mapped) {
        return this.loadBlenderTileTexture(`assets/tiles/north_pole/topdown/${mapped}.webp`);
      }
    }
    return this.loadBlenderTileTexture(`assets/tiles/production/topdown/${tileKey}.webp`);
  }

  private tintBlend(baseHex: string, biomeHex: string, ratio: number): string {
    const a = new THREE.Color(baseHex);
    const b = new THREE.Color(biomeHex);
    a.lerp(b, Math.max(0, Math.min(1, ratio)));
    return `#${a.getHexString(THREE.SRGBColorSpace)}`;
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

    // Extruded biome-themed slab skirt (top at -0.095 so recessed rivers stay visible!)
    const bodyGeo = new THREE.BoxGeometry(w, 0.54, d);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: biome.slabBody,
      roughness: 0.68,
      metalness: 0.28,
    });
    const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
    bodyMesh.position.y = -0.365;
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

    // Blender Cycles beveled brass-inlay modular edge rails (`frame_edge_flank.webp`, `nye_prop_confetti_trim.webp`, `np_frame_candy_trim.webp`, or `cv_frame_village_trim.webp`)
    const isNewYearsBoard = biome.mapId === 'medium_new_years_2027';
    const isNorthPoleBoard = biome.mapId === 'large_north_pole';
    const isChristmasVillageBoard = biome.mapId === 'small_christmas_village';
    const isPolarExpressBoard = biome.mapId === 'medium_polar_express_depot';
    const edgeFrameTex = this.loadBlenderTileTexture(
      isNorthPoleBoard
        ? 'assets/perimeter/topdown/np_frame_candy_trim.webp'
        : isChristmasVillageBoard
          ? 'assets/tiles/holiday_v1_1/topdown/cv_frame_village_trim.webp'
          : isNewYearsBoard
            ? 'assets/perimeter/topdown/nye_prop_confetti_trim.webp'
            : 'assets/perimeter/topdown/frame_edge_flank.webp'
    );
    const cornerFrameTex = this.loadBlenderTileTexture('assets/perimeter/topdown/frame_corner.webp');
    const frameTint =
      isChristmasVillageBoard
        ? isNight
          ? '#d8cab8'
          : '#fff6ea'
        : isPolarExpressBoard || isNorthPoleBoard
          ? isNight
            ? '#d6e4f7'
            : '#f4f8ff'
          : isNewYearsBoard
            ? isNight
              ? '#e8dec8'
              : '#ffffff'
            : isNight
              ? '#ccd8eb'
              : '#ffffff';

    const createCroppedPlane = (
      pw: number,
      pd: number,
      x0: number,
      y0: number,
      x1: number,
      y1: number
    ): THREE.PlaneGeometry => {
      const geo = new THREE.PlaneGeometry(pw, pd);
      const uv = geo.attributes.uv as THREE.BufferAttribute;
      const uMin = x0 / 512;
      const uMax = x1 / 512;
      const vTop = 1 - y0 / 512;
      const vBot = 1 - y1 / 512;
      uv.setXY(0, uMin, vTop);
      uv.setXY(1, uMax, vTop);
      uv.setXY(2, uMin, vBot);
      uv.setXY(3, uMax, vBot);
      uv.needsUpdate = true;
      geo.rotateX(-Math.PI / 2);
      return geo;
    };

    const edgePlateGeo = isNorthPoleBoard
      ? createCroppedPlane(1.0, collarThick, 2, 149, 510, 363)
      : isChristmasVillageBoard
        ? createCroppedPlane(1.0, collarThick, 2, 212, 510, 301)
        : isNewYearsBoard
          ? createCroppedPlane(1.0, collarThick, 36, 181, 476, 331)
          : createCroppedPlane(1.0, collarThick, 37, 182, 474, 329);
    const edgePlateMat = new THREE.MeshStandardMaterial({
      map: edgeFrameTex,
      color: frameTint,
      roughness: 0.44,
      metalness: 0.34,
    });
    const edgeCount = cols * 2 + rows * 2;
    const edgeInst = new THREE.InstancedMesh(edgePlateGeo, edgePlateMat, edgeCount);
    edgeInst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    let ei = 0;
    const railOffsetZ = rows / 2 + collarThick / 2 + 0.01;
    const railOffsetX = cols / 2 + collarThick / 2 + 0.01;
    for (let x = 0; x < cols; x++) {
      const wx = x + 0.5 - cols / 2;
      // South rail (rotY = 0 -> brass inlay along outer South lip)
      dummy.position.set(wx, 0.025, railOffsetZ);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      edgeInst.setMatrixAt(ei++, dummy.matrix);
      // North rail (rotY = PI -> brass inlay along outer North lip)
      dummy.position.set(wx, 0.025, -railOffsetZ);
      dummy.rotation.set(0, Math.PI, 0);
      dummy.updateMatrix();
      edgeInst.setMatrixAt(ei++, dummy.matrix);
    }
    for (let y = 0; y < rows; y++) {
      const wz = y + 0.5 - rows / 2;
      // East rail (rotY = +PI/2 -> brass inlay along outer East lip)
      dummy.position.set(railOffsetX, 0.025, wz);
      dummy.rotation.set(0, Math.PI / 2, 0);
      dummy.updateMatrix();
      edgeInst.setMatrixAt(ei++, dummy.matrix);
      // West rail (rotY = -PI/2 -> brass inlay along outer West lip)
      dummy.position.set(-railOffsetX, 0.025, wz);
      dummy.rotation.set(0, -Math.PI / 2, 0);
      dummy.updateMatrix();
      edgeInst.setMatrixAt(ei++, dummy.matrix);
    }
    edgeInst.instanceMatrix.needsUpdate = true;
    this.slabGroup.add(edgeInst);
    this.sharedResources.push(edgePlateGeo, edgePlateMat);

    // Glowing biome perimeter LED inlay strip recessed along outer collar rim (bloom-ready!)
    const rimAccent = this.atmosphere?.rimHighlight ?? biome.ledAccent;
    const ledMat = new THREE.MeshBasicMaterial({
      color: rimAccent,
      transparent: true,
      opacity: isNight ? 0.92 : 0.68,
      toneMapped: false,
    });
    this.sharedResources.push(ledMat);
    const ledGeoH = new THREE.BoxGeometry(cols + 0.62, 0.02, 0.042);
    const ledGeoV = new THREE.BoxGeometry(0.042, 0.02, rows + 0.62);
    this.sharedResources.push(ledGeoH, ledGeoV);
    const ledN = new THREE.Mesh(ledGeoH, ledMat);
    ledN.position.set(0, 0.029, -rows / 2 - 0.33);
    const ledS = new THREE.Mesh(ledGeoH, ledMat);
    ledS.position.set(0, 0.029, rows / 2 + 0.33);
    const ledW = new THREE.Mesh(ledGeoV, ledMat);
    ledW.position.set(-cols / 2 - 0.33, 0.029, 0);
    const ledE = new THREE.Mesh(ledGeoV, ledMat);
    ledE.position.set(cols / 2 + 0.33, 0.029, 0);
    this.slabGroup.add(ledN, ledS, ledW, ledE);

    // Biome-accented brushed corner bracket caps topped w/ Blender Cycles `frame_corner.webp`
    const capGeo = new THREE.BoxGeometry(0.46, 0.118, 0.46);
    const capMat = new THREE.MeshStandardMaterial({
      color: biome.cornerCapColor,
      roughness: 0.3,
      metalness: 0.68,
      emissive: new THREE.Color(rimAccent),
      emissiveIntensity: isNight ? 0.32 : 0.14,
    });
    const cornerPlateGeo = createCroppedPlane(0.46, 0.46, 77, 77, 434, 434);
    const cornerPlateMat = new THREE.MeshStandardMaterial({
      map: cornerFrameTex,
      color: frameTint,
      roughness: 0.38,
      metalness: 0.42,
    });
    this.sharedResources.push(capGeo, capMat, cornerPlateGeo, cornerPlateMat);
    const cx = cols / 2 + 0.18;
    const cz = rows / 2 + 0.18;
    const cornerSpecs: Array<[number, number, number]> = [
      [-cx, cz, 0], // SW corner (bolt at outer SW)
      [cx, cz, Math.PI / 2], // SE corner
      [cx, -cz, Math.PI], // NE corner
      [-cx, -cz, -Math.PI / 2], // NW corner
    ];
    for (const [sx, sz, rotY] of cornerSpecs) {
      const cap = new THREE.Mesh(capGeo, capMat);
      cap.position.set(sx, -0.02, sz);
      const plate = new THREE.Mesh(cornerPlateGeo, cornerPlateMat);
      plate.position.set(sx, 0.042, sz);
      plate.rotation.y = rotY;
      plate.receiveShadow = true;
      this.slabGroup.add(cap, plate);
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
    northStrip.position.set(0, 0.032, -rows / 2 - 0.16);
    const southStrip = new THREE.Mesh(stripGeo, p1Mat);
    southStrip.position.set(0, 0.032, rows / 2 + 0.16);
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
    const tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole' =
      mapTheme?.tileSet === 'christmas'
        ? 'christmas'
        : mapTheme?.tileSet === 'newyears' || biome.mapId === 'medium_new_years_2027'
          ? 'newyears'
          : mapTheme?.tileSet === 'north_pole' || biome.mapId === 'large_north_pole'
            ? 'north_pole'
            : 'production';
    const customAssets = tileSet === 'production' ? map?.def.custom_assets : undefined;
    const tileAssetOverrides =
      tileSet === 'production' ? map?.def.tile_asset_overrides : undefined;
    const getCustomAssetStr = (key: string): string | undefined => {
      const val = customAssets?.[key];
      return typeof val === 'string' && resolveCustomTileAsset(val) ? val : undefined;
    };
    const customPlainAsset = getCustomAssetStr('plain');
    const customPlainVariants =
      Array.isArray(customAssets?.plain_variants) &&
      customAssets!.plain_variants.length === 3 &&
      customAssets!.plain_variants.every((id) => typeof id === 'string' && Boolean(resolveCustomTileAsset(id)))
        ? (customAssets!.plain_variants as readonly [string, string, string])
        : undefined;
    const customRoadAsset = getCustomAssetStr('road');
    const customRiverAsset = getCustomAssetStr('river');
    const customBridgeAsset = getCustomAssetStr('bridge');
    const customEpAsset = getCustomAssetStr('exchange_point');
    const resolveMasterV3Asset = (x: number, y: number, type: TileType): string | null => {
      if (tileSet !== 'production') return null;
      const ov = tileAssetOverrides?.[`${x},${y}`];
      if (ov && resolveCustomTileAsset(ov)) return ov;
      const ca = getCustomAssetStr(type);
      if (ca) return ca;
      return null;
    };

    const loadCustomTopdown = (assetId: string): THREE.Texture => {
      const info = resolveCustomTileAsset(assetId);
      const dir = info?.dir ?? 'master_v3';
      return this.loadBlenderTileTexture(`assets/tiles/${dir}/topdown/${assetId}.webp`);
    };

    const plainTex = customPlainAsset
      ? loadCustomTopdown(customPlainAsset)
      : this.resolveTileTexture('plain', tileSet);
    const roadTexBase = customRoadAsset
      ? loadCustomTopdown(customRoadAsset)
      : this.resolveTileTexture('road', tileSet);

    const rawColorA = isNight
      ? this.liftNightColor(mapTheme?.nightPlainA ?? '#2a3852', 0.22, 1.35)
      : mapTheme?.dayPlainA ?? '#c8ced6';
    const rawColorB = isNight
      ? this.liftNightColor(mapTheme?.nightPlainB ?? '#1f2b42', 0.165, 1.25)
      : mapTheme?.dayPlainB ?? '#bcc4cf';

    const colorA = customPlainAsset
      ? isNight
        ? '#c2d4ea'
        : '#ffffff'
      : tileSet === 'christmas'
        ? isNight
          ? '#cadbf0'
          : '#ffffff'
        : tileSet === 'north_pole'
          ? isNight
            ? '#c8ddf2'
            : '#ffffff'
          : tileSet === 'newyears'
            ? isNight
              ? '#cbd2e0'
              : '#f4f2ec'
            : isNight
              ? this.tintBlend('#d0dcf0', rawColorA, 0.4)
              : this.tintBlend('#ffffff', rawColorA, 0.32);
    const colorB = customPlainAsset
      ? isNight
        ? '#b0c4dc'
        : '#f3f5f8'
      : tileSet === 'christmas'
        ? isNight
          ? '#b6cae6'
          : '#eaf3fc'
        : tileSet === 'north_pole'
          ? isNight
            ? '#b2cbe6'
            : '#e8f4fc'
          : tileSet === 'newyears'
            ? isNight
              ? '#b4bdd0'
              : '#e2dfd6'
            : isNight
              ? this.tintBlend('#b8c7df', rawColorB, 0.46)
              : this.tintBlend('#eef2f7', rawColorB, 0.38);

    // Collect positions per tile type
    const plainA: GridPos[] = [];
    const plainB: GridPos[] = [];
    const roads: GridPos[] = [];
    const groves: GridPos[] = [];
    const rubbles: GridPos[] = [];
    const rivers: GridPos[] = [];
    const bridges: GridPos[] = [];
    const walls: GridPos[] = [];
    const masterUprightTiles: Array<{ x: number; y: number; assetId: string }> = [];
    const cablePits: GridPos[] = [];
    const serverVents: GridPos[] = [];
    const litigations: GridPos[] = [];
    const constructions: GridPos[] = [];
    const rifts: GridPos[] = [];
    const dormantSockets: GridPos[] = [];

    const hgEntryMap = new Map<
      string,
      { x: number; y: number; theme: HighGroundThemeId; damageState: HighGroundDamageState }
    >();
    const defaultHgTheme: HighGroundThemeId =
      mapTheme?.highGroundTheme ??
      getHighGroundThemeForMap(map?.def.map_id ?? gameState?.mapId ?? 'default');
    if (enableV11 && gameState?.highGroundStructures) {
      for (const s of Object.values(gameState.highGroundStructures)) {
        hgEntryMap.set(highGroundKey(s.x, s.y), {
          x: s.x,
          y: s.y,
          theme: s.theme,
          damageState: s.damageState,
        });
      }
    }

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
          const mv3 = resolveMasterV3Asset(x, y, t);
          if (mv3 && resolveCustomTileAsset(mv3)?.spec.renderLayer === 'upright_billboard') {
            masterUprightTiles.push({ x, y, assetId: mv3 });
            if ((x + y) % 2 === 0) plainA.push(pos);
            else plainB.push(pos);
          } else {
            groves.push(pos);
            if (tileSet === 'north_pole') {
              plainA.push(pos);
            }
          }
        } else if (t === 'rubble') {
          if (!hgEntryMap.has(highGroundKey(x, y))) {
            const mv3 = resolveMasterV3Asset(x, y, t);
            if (mv3 && resolveCustomTileAsset(mv3)?.spec.renderLayer === 'upright_billboard') {
              masterUprightTiles.push({ x, y, assetId: mv3 });
              if ((x + y) % 2 === 0) plainA.push(pos);
              else plainB.push(pos);
            } else {
              rubbles.push(pos);
              if (tileSet === 'north_pole') {
                plainA.push(pos);
              }
            }
          }
        } else if (t === 'river') {
          rivers.push(pos);
        } else if (t === 'bridge') {
          bridges.push(pos);
        } else if (t === 'wall') {
          const mv3 = resolveMasterV3Asset(x, y, t);
          if (mv3 && resolveCustomTileAsset(mv3)?.spec.renderLayer === 'upright_billboard') {
            masterUprightTiles.push({ x, y, assetId: mv3 });
            if ((x + y) % 2 === 0) plainA.push(pos);
            else plainB.push(pos);
          } else {
            walls.push(pos);
          }
        } else if (t === 'high_ground') {
          const hk = highGroundKey(x, y);
          if (enableV11 && !hgEntryMap.has(hk)) {
            hgEntryMap.set(hk, { x, y, theme: defaultHgTheme, damageState: 'intact' });
          }
          if (tileSet === 'north_pole' || customPlainAsset) {
            const hgEntry = hgEntryMap.get(hk);
            if (!hgEntry || hgEntry.damageState !== 'collapsed') {
              if ((x + y) % 2 === 0) plainA.push(pos);
              else plainB.push(pos);
            }
          }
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

    // 1. Plain Checkerboard (InstancedMesh with Blender Cycles tile texture + subtle biome tint)
    const gloss = this.atmosphere?.surfaceGloss ?? 0;
    const plainRoughness = Math.max(0.24, Math.min(0.88, biome.plainRoughness - gloss * 0.28));
    const plainMetalness = Math.max(0.06, Math.min(0.42, biome.plainMetalness + gloss * 0.14));
    const tileGeo = new THREE.BoxGeometry(TILE_SIZE - 0.014, 0.16, TILE_SIZE - 0.014);
    this.sharedResources.push(tileGeo);
    const makePlainInst = (list: GridPos[], hex: string) => {
      if (list.length === 0) return;
      const mat = new THREE.MeshStandardMaterial({
        color: hex,
        map: plainTex,
        roughness: plainRoughness,
        metalness: plainMetalness,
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
    if (tileSet === 'north_pole') {
      const snowA: GridPos[] = [];
      const snowB: GridPos[] = [];
      const snowC: GridPos[] = [];
      for (const p of [...plainA, ...plainB]) {
        const variant =
          map?.def.snow_variant_grid?.[p.y]?.[p.x] ??
          (['a', 'b', 'c'][(p.x * 7 + p.y * 13) % 3] as 'a' | 'b' | 'c');
        if (variant === 'b') snowB.push(p);
        else if (variant === 'c') snowC.push(p);
        else snowA.push(p);
      }
      const npTint = isNight ? '#c4dbf2' : '#ffffff';
      const makeSnowInst = (list: GridPos[], key: 'plain_a' | 'plain_b' | 'plain_c') => {
        if (list.length === 0) return;
        const tex = this.resolveTileTexture(key, tileSet);
        const mat = new THREE.MeshStandardMaterial({
          color: npTint,
          map: tex,
          roughness: plainRoughness,
          metalness: plainMetalness,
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
      makeSnowInst(snowA, 'plain_a');
      makeSnowInst(snowB, 'plain_b');
      makeSnowInst(snowC, 'plain_c');
    } else if (customPlainVariants) {
      const varBuckets: [GridPos[], GridPos[], GridPos[]] = [[], [], []];
      for (const p of [...plainA, ...plainB]) {
        varBuckets[(p.x * 7 + p.y * 13) % 3].push(p);
      }
      const varTint = isNight ? '#c2d6ec' : '#ffffff';
      for (let i = 0; i < 3; i++) {
        const list = varBuckets[i];
        if (list.length === 0) continue;
        const tex = loadCustomTopdown(customPlainVariants[i]);
        const mat = new THREE.MeshStandardMaterial({
          color: varTint,
          map: tex,
          roughness: plainRoughness,
          metalness: plainMetalness,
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
      }
    } else {
      makePlainInst(plainA, colorA);
      makePlainInst(plainB, colorB);
    }

    // Subtle synthwave neon grid overlay for Metaverse Plaza (suppressed when Master v3 obsidian grid tile is active)
    if (biome.cyberGrid && customPlainAsset !== 'mp_floor_obsidian_grid') {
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

    // 2. Road tiles (Blender asphalt/snowbank/Master v3 texture + subtle directional markings)
    if (roads.length > 0) {
      this.buildRoadTiles(roads, roadTexBase, isNight, biome, tileSet, customRoadAsset);
    }

    // 3. Grove tiles (Blender foliage base + 3D corner planters / holiday ornaments)
    if (groves.length > 0) {
      this.buildGroveTiles(groves, isNight, biome, tileSet);
    }

    // 4. Rubble tiles (Blender rubble base + 3D server racks or holiday gift crates)
    if (rubbles.length > 0) {
      this.buildRubbleTiles(rubbles, isNight, tileSet);
    }

    // 5. River tiles (Blender riverbed / ice floes / Master v3 data stream + translucent animated GLSL ripples)
    if (rivers.length > 0) {
      this.buildRiverTiles(rivers, isNight, biome, tileSet, customRiverAsset);
    }

    // 6. Bridge tiles (Blender bridge deck / Master v3 bridge + guardrails / festive holiday garlands)
    if (bridges.length > 0) {
      this.buildBridgeTiles(bridges, isNight, biome, tileSet, customBridgeAsset);
    }

    // 7. Exchange Points (Blender pad/wreath + owner-colored octagonal rings & holo-beacon)
    this.buildExchangePoints(map, gameState, isNight, tileSet, customEpAsset);

    // 8. Wall monoliths (clipped low cap + Blender facade texture)
    if (walls.length > 0) {
      this.buildWallTiles(walls, isNight, enableV11, biome, tileSet);
    }

    // 8B. Master v3.0 / Holiday v1.1 dual-view upright billboard tiles (trees, walls, landmarks, cover props)
    if (masterUprightTiles.length > 0) {
      this.buildMasterV3UprightTiles(masterUprightTiles, isNight);
    }

    // 9. High Ground v2.1 dual-view Blender buildings (intact, cracked, collapsed rubble)
    const hgEntries = Array.from(hgEntryMap.values());
    if (hgEntries.length > 0 && enableV11) {
      this.buildHighGroundStructures(
        hgEntries,
        isNight,
        biome,
        tileSet,
        Boolean(customPlainAsset),
        customPlainAsset ? plainTex : undefined
      );
    }

    // 10. Hazards (Blender Cycles hazard tile art + 3D animated sparks/steam/tape/cones/candles)
    if (cablePits.length > 0) this.buildCablePits(cablePits, isNight, tileSet);
    if (serverVents.length > 0) this.buildServerVents(serverVents, vixRegime, biome, tileSet);
    if (litigations.length > 0) this.buildLitigationTiles(litigations, isNight, tileSet);
    if (constructions.length > 0) this.buildConstructionTiles(constructions, isNight, tileSet);
    if (rifts.length > 0) this.buildVolatilityRifts(rifts, true, tileSet);
    if (dormantSockets.length > 0) this.buildVolatilityRifts(dormantSockets, false, tileSet);

    // 11. North Pole v1.3 & Holiday v1.1 soft warm/cool atmospheric light pools (opacity <= 0.22)
    if (
      tileSet === 'north_pole' ||
      biome.mapId === 'small_christmas_village' ||
      biome.mapId === 'medium_polar_express_depot'
    ) {
      const eps =
        gameState?.exchangePoints ??
        map?.def.exchange_points.map((ep) => ({
          id: ep.id,
          tiles: ep.tiles.map(([x, y]) => ({ x, y })),
        })) ??
        [];
      this.addNorthPoleLightPools(hgEntries, eps, serverVents, isNight);
    }

    // 12. Ensure initial upright/top-down prop visibility matches active camera preset immediately
    this.syncBoardCamera(this.lastCameraYaw, this.lastCameraPitch);
  }

  private buildRoadTiles(
    roads: GridPos[],
    roadTexBase: THREE.Texture,
    isNight: boolean,
    biome: MapBiomeStyle,
    tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole',
    customRoadAsset?: string
  ): void {
    const roadSet = new Set(roads.map((r) => `${r.x},${r.y}`));
    const isRoadOrBridge = (x: number, y: number): boolean => {
      const t = this.effectiveTypes[y]?.[x];
      return t === 'road' || t === 'bridge' || t === 'exchange_point' || roadSet.has(`${x},${y}`);
    };

    const baseGeo = new THREE.BoxGeometry(TILE_SIZE - 0.008, 0.16, TILE_SIZE - 0.008);
    const roadTint = customRoadAsset
      ? isNight
        ? '#c8daf0'
        : '#ffffff'
      : tileSet === 'christmas' || tileSet === 'north_pole'
        ? isNight
          ? '#d4e4f7'
          : '#ffffff'
        : this.tintBlend(isNight ? '#cad6e8' : '#ffffff', biome.roadBase, 0.18);
    const baseMat = new THREE.MeshStandardMaterial({
      color: roadTint,
      map: roadTexBase,
      roughness: 0.68,
      metalness: 0.16,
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
      opacity: isNight ? 0.42 : 0.28,
      depthWrite: false,
      toneMapped: false,
    });
    this.sharedResources.push(baseGeo, baseMat, dashGeoH, dashGeoV, dashMat);

    const dummy = new THREE.Object3D();
    roads.forEach((p, idx) => {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      const n = isRoadOrBridge(p.x, p.y - 1);
      const s = isRoadOrBridge(p.x, p.y + 1);
      const e = isRoadOrBridge(p.x + 1, p.y);
      const w = isRoadOrBridge(p.x - 1, p.y);

      dummy.position.set(wx, -0.078, wz);
      if (tileSet === 'north_pole') {
        const isNorthSouthAvenue = (n || s) && !(e && w);
        dummy.rotation.set(0, isNorthSouthAvenue ? Math.PI / 2 : 0, 0);
      } else if (customRoadAsset) {
        const ewCount = Number(e) + Number(w);
        const nsCount = Number(n) + Number(s);
        const isEastWest = ewCount > nsCount || (ewCount === nsCount && e && w);
        dummy.rotation.set(0, isEastWest ? Math.PI / 2 : 0, 0);
      } else {
        dummy.rotation.set(0, 0, 0);
      }
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);

      if (tileSet === 'north_pole' || customRoadAsset) {
        return;
      }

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

  private buildGroveTiles(
    groves: GridPos[],
    isNight: boolean,
    biome: MapBiomeStyle,
    tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole'
  ): void {
    const isXmas = tileSet === 'christmas';
    const isNewYears = tileSet === 'newyears';
    const groveTex = this.resolveTileTexture('grove', tileSet);
    const baseGeo = new THREE.BoxGeometry(TILE_SIZE - 0.014, 0.16, TILE_SIZE - 0.014);
    const turfMat = new THREE.MeshStandardMaterial({
      color: isNewYears ? (isNight ? '#d6dce8' : '#ffffff') : isNight ? '#c4d4e8' : '#ffffff',
      map: groveTex,
      roughness: isNewYears ? 0.52 : biome.groveHolo ? 0.45 : 0.86,
      metalness: isNewYears ? 0.24 : biome.groveHolo ? 0.35 : 0.04,
    });
    const inst = new THREE.InstancedMesh(baseGeo, turfMat, groves.length);
    inst.receiveShadow = true;

    if (tileSet === 'north_pole') {
      inst.dispose();
      baseGeo.dispose();
      turfMat.dispose();
      const spec = { cx: 279.5, opaqueWFrac: 0.6875, bottomYFrac: 0.6875, targetWidthTiles: 0.96 };
      const effSize = spec.targetWidthTiles / spec.opaqueWFrac;
      const isoGeo = new THREE.PlaneGeometry(effSize, effSize);
      isoGeo.translate((0.5 - spec.cx / 512) * effSize, (spec.bottomYFrac - 0.5) * effSize, 0);
      const isoTex = this.loadBlenderTileTexture('assets/tiles/north_pole/iso_25d/np_grove_pines.webp');
      const isoMat = new THREE.MeshBasicMaterial({
        map: isoTex,
        color: isNight ? '#c8ddf2' : '#ffffff',
        alphaTest: 0.22,
        side: THREE.DoubleSide,
      });
      const topGeo = new THREE.PlaneGeometry(TILE_SIZE - 0.008, TILE_SIZE - 0.008);
      topGeo.rotateX(-Math.PI / 2);
      const topMat = new THREE.MeshBasicMaterial({
        color: isNight ? '#c4d4e8' : '#ffffff',
        transparent: true,
        alphaTest: 0.06,
      });
      const shadowGeo = new THREE.PlaneGeometry(0.42 * 2, 0.26 * 2);
      shadowGeo.rotateX(-Math.PI / 2);
      const shadowMat = new THREE.MeshBasicMaterial({
        map: this.getNpContactShadowTex(),
        transparent: true,
        opacity: isNight ? 0.34 : 0.26,
        depthWrite: false,
      });
      this.sharedResources.push(isoGeo, isoMat, topGeo, topMat, shadowGeo, shadowMat);

      for (const p of groves) {
        const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
        const isoPivot = new THREE.Group();
        isoPivot.position.set(wx, 0.0, wz);
        const isoMesh = new THREE.Mesh(isoGeo, isoMat);
        isoMesh.renderOrder = computeEntityRenderOrder(wx, wz, this.lastCameraYaw, 0);
        isoPivot.add(isoMesh);
        this.terrainGroup.add(isoPivot);

        const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
        shadowMesh.position.set(wx, 0.004, wz);
        shadowMesh.renderOrder = 2;
        this.terrainGroup.add(shadowMesh);

        const topMesh = new THREE.Mesh(topGeo, topMat);
        topMesh.position.set(wx, 0.003, wz);
        topMesh.renderOrder = 2;
        topMesh.visible = false;
        this.terrainGroup.add(topMesh);

        this.uprightTileVisuals.push({
          gridY: p.y,
          worldX: wx,
          worldZ: wz,
          isoPivot,
          isoMesh,
          topMesh,
          shadowMesh,
          topMat,
          topTexPath: 'assets/tiles/north_pole/topdown/np_grove_pines.webp',
          topTexBound: false,
        });
      }
      return;
    }

    if (isNewYears) {
      // Blender nye_bollard_cover already renders obsidian-gold VIP corner bollards & open standee center pad;
      // add crisp low brass-amber LED caps at the 4 corners for Night readability.
      const capGeo = new THREE.CylinderGeometry(0.036, 0.042, 0.11, 8);
      const capMat = new THREE.MeshStandardMaterial({
        color: '#c9a24b',
        roughness: 0.3,
        metalness: 0.78,
        emissive: new THREE.Color('#f7c468'),
        emissiveIntensity: isNight ? 0.65 : 0.18,
      });
      this.sharedResources.push(baseGeo, turfMat, capGeo, capMat);
      const capInst = new THREE.InstancedMesh(capGeo, capMat, groves.length * 4);
      const dummy = new THREE.Object3D();
      const corners: Array<[number, number]> = [
        [-0.36, -0.36],
        [0.36, -0.36],
        [-0.36, 0.36],
        [0.36, 0.36],
      ];
      let ci = 0;
      groves.forEach((p, idx) => {
        const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
        dummy.position.set(wx, -0.075, wz);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
        for (const [cx, cz] of corners) {
          dummy.position.set(wx + cx, 0.055, wz + cz);
          dummy.updateMatrix();
          capInst.setMatrixAt(ci++, dummy.matrix);
        }
      });
      inst.instanceMatrix.needsUpdate = true;
      capInst.instanceMatrix.needsUpdate = true;
      this.terrainGroup.add(inst, capInst);
      return;
    }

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
    const snowTipMat = new THREE.MeshStandardMaterial({
      color: isNight ? '#dce9f8' : '#f8fafc',
      roughness: 0.75,
    });
    const ornGeo = new THREE.SphereGeometry(0.024, 6, 6);
    const ornGoldMat = new THREE.MeshBasicMaterial({ color: '#fde047', toneMapped: false });
    const ornRedMat = new THREE.MeshBasicMaterial({ color: '#f87171', toneMapped: false });

    this.sharedResources.push(
      baseGeo,
      turfMat,
      potGeo,
      potMat,
      trunkGeo,
      trunkMat,
      cypressConeA,
      cypressConeB,
      cypressConeC,
      bonsaiPadGeo,
      foliageA,
      foliageB,
      snowTipMat,
      ornGeo,
      ornGoldMat,
      ornRedMat
    );

    const dummy = new THREE.Object3D();
    groves.forEach((p, idx) => {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      dummy.position.set(wx, -0.075, wz);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);

      // Keep standee center pad clear by clustering bonsai & cypress planters at outer corners
      const offsets: Array<[number, number, boolean]> = [
        [-0.31, -0.31, true],
        [0.32, -0.3, isXmas],
        [-0.31, 0.31, isXmas],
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
          const c3 = new THREE.Mesh(cypressConeC, isXmas ? snowTipMat : foliageA);
          c3.position.y = 0.4;
          pivot.add(t, c1, c2, c3);
          if (isXmas) {
            const o1 = new THREE.Mesh(ornGeo, ornGoldMat);
            o1.position.set(0.07, 0.2, 0.04);
            const o2 = new THREE.Mesh(ornGeo, ornRedMat);
            o2.position.set(-0.06, 0.28, -0.03);
            const star = new THREE.Mesh(ornGeo, ornGoldMat);
            star.position.y = 0.47;
            pivot.add(o1, o2, star);
          }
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

  private buildRubbleTiles(
    rubbles: GridPos[],
    isNight: boolean,
    tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole'
  ): void {
    const isXmas = tileSet === 'christmas';
    const rubbleTex = this.resolveTileTexture('rubble', tileSet);
    const baseGeo = new THREE.BoxGeometry(TILE_SIZE - 0.014, 0.16, TILE_SIZE - 0.014);
    const mat = new THREE.MeshStandardMaterial({
      color: isNight ? '#c4d2e6' : '#ffffff',
      map: rubbleTex,
      roughness: 0.84,
      metalness: 0.12,
    });
    const inst = new THREE.InstancedMesh(baseGeo, mat, rubbles.length);
    inst.receiveShadow = true;
    this.sharedResources.push(baseGeo, mat);

    const dummy = new THREE.Object3D();
    if (tileSet === 'north_pole') {
      inst.dispose();
      const spec = { cx: 265.0, opaqueWFrac: 0.49805, bottomYFrac: 0.68359, targetWidthTiles: 0.88 };
      const effSize = spec.targetWidthTiles / spec.opaqueWFrac;
      const isoGeo = new THREE.PlaneGeometry(effSize, effSize);
      isoGeo.translate((0.5 - spec.cx / 512) * effSize, (spec.bottomYFrac - 0.5) * effSize, 0);
      const isoTex = this.loadBlenderTileTexture('assets/tiles/north_pole/iso_25d/np_cover_gifts.webp');
      const isoMat = new THREE.MeshBasicMaterial({
        map: isoTex,
        color: isNight ? '#c8ddf2' : '#ffffff',
        alphaTest: 0.22,
        side: THREE.DoubleSide,
      });
      const topGeo = new THREE.PlaneGeometry(TILE_SIZE - 0.008, TILE_SIZE - 0.008);
      topGeo.rotateX(-Math.PI / 2);
      const topMat = new THREE.MeshBasicMaterial({
        color: isNight ? '#c4d2e6' : '#ffffff',
        transparent: true,
        alphaTest: 0.06,
      });
      const shadowGeo = new THREE.PlaneGeometry(0.38 * 2, 0.24 * 2);
      shadowGeo.rotateX(-Math.PI / 2);
      const shadowMat = new THREE.MeshBasicMaterial({
        map: this.getNpContactShadowTex(),
        transparent: true,
        opacity: isNight ? 0.34 : 0.26,
        depthWrite: false,
      });
      this.sharedResources.push(isoGeo, isoMat, topGeo, topMat, shadowGeo, shadowMat);

      for (const p of rubbles) {
        const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
        const isoPivot = new THREE.Group();
        isoPivot.position.set(wx, 0.0, wz);
        const isoMesh = new THREE.Mesh(isoGeo, isoMat);
        isoMesh.renderOrder = computeEntityRenderOrder(wx, wz, this.lastCameraYaw, 0);
        isoPivot.add(isoMesh);
        this.terrainGroup.add(isoPivot);

        const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
        shadowMesh.position.set(wx, 0.004, wz);
        shadowMesh.renderOrder = 2;
        this.terrainGroup.add(shadowMesh);

        const topMesh = new THREE.Mesh(topGeo, topMat);
        topMesh.position.set(wx, 0.003, wz);
        topMesh.renderOrder = 2;
        topMesh.visible = false;
        this.terrainGroup.add(topMesh);

        this.uprightTileVisuals.push({
          gridY: p.y,
          worldX: wx,
          worldZ: wz,
          isoPivot,
          isoMesh,
          topMesh,
          shadowMesh,
          topMat,
          topTexPath: 'assets/tiles/north_pole/topdown/np_cover_gifts.webp',
          topTexBound: false,
        });
      }
      return;
    }
    if (isXmas) {
      const boxGeoA = new THREE.BoxGeometry(0.22, 0.19, 0.22);
      const boxGeoB = new THREE.BoxGeometry(0.18, 0.15, 0.18);
      const ribGeoA1 = new THREE.BoxGeometry(0.232, 0.2, 0.04);
      const ribGeoA2 = new THREE.BoxGeometry(0.04, 0.2, 0.232);
      const ribGeoB1 = new THREE.BoxGeometry(0.192, 0.16, 0.036);
      const ribGeoB2 = new THREE.BoxGeometry(0.036, 0.16, 0.192);
      const bowGeo = new THREE.OctahedronGeometry(0.038, 0);
      const matRed = new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.55 });
      const matGreen = new THREE.MeshStandardMaterial({ color: '#15803d', roughness: 0.55 });
      const matNavy = new THREE.MeshStandardMaterial({ color: '#1d4ed8', roughness: 0.55 });
      const matGold = new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        roughness: 0.32,
        metalness: 0.68,
        emissive: '#f59e0b',
        emissiveIntensity: isNight ? 0.25 : 0.08,
      });
      this.sharedResources.push(
        boxGeoA,
        boxGeoB,
        ribGeoA1,
        ribGeoA2,
        ribGeoB1,
        ribGeoB2,
        bowGeo,
        matRed,
        matGreen,
        matNavy,
        matGold
      );
      const wrapMats = [matRed, matGreen, matNavy];

      rubbles.forEach((p, idx) => {
        const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
        dummy.position.set(wx, -0.075, wz);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);

        const g1 = new THREE.Group();
        g1.position.set(wx - 0.31, 0.095, wz - 0.31);
        g1.rotation.y = 0.24 + (p.x % 3) * 0.22;
        g1.add(
          new THREE.Mesh(boxGeoA, wrapMats[idx % 3]),
          new THREE.Mesh(ribGeoA1, matGold),
          new THREE.Mesh(ribGeoA2, matGold)
        );
        const bow1 = new THREE.Mesh(bowGeo, matGold);
        bow1.position.y = 0.115;
        g1.add(bow1);

        const g2 = new THREE.Group();
        g2.position.set(wx + 0.31, 0.075, wz + 0.3);
        g2.rotation.y = -0.35 + (p.y % 2) * 0.42;
        g2.add(
          new THREE.Mesh(boxGeoB, wrapMats[(idx + 1) % 3]),
          new THREE.Mesh(ribGeoB1, matGold),
          new THREE.Mesh(ribGeoB2, matGold)
        );
        const bow2 = new THREE.Mesh(bowGeo, matGold);
        bow2.position.y = 0.095;
        g2.add(bow2);

        const g3 = new THREE.Group();
        g3.position.set(wx + 0.32, 0.075, wz - 0.31);
        g3.rotation.y = 0.5;
        g3.add(
          new THREE.Mesh(boxGeoB, wrapMats[(idx + 2) % 3]),
          new THREE.Mesh(ribGeoB1, matGold),
          new THREE.Mesh(ribGeoB2, matGold)
        );
        this.terrainGroup.add(g1, g2, g3);
      });
      inst.instanceMatrix.needsUpdate = true;
      this.terrainGroup.add(inst);
      return;
    }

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

  private buildRiverTiles(
    rivers: GridPos[],
    isNight: boolean,
    biome: MapBiomeStyle,
    tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole',
    customRiverAsset?: string
  ): void {
    const isXmas = tileSet === 'christmas';
    const riverInfo = customRiverAsset ? resolveCustomTileAsset(customRiverAsset) : null;
    const riverTex = riverInfo
      ? this.loadBlenderTileTexture(`assets/tiles/${riverInfo.dir}/topdown/${customRiverAsset}.webp`)
      : this.resolveTileTexture('river', tileSet);
    // Keep strictly above bodyMesh top (-0.095) and recessed below floor (0.000)
    const RIVER_BED_Y = -0.068;
    const RIVER_WATER_Y = -0.048;

    const makeRiverBedGeo = (yTop: number, yBot: number): THREE.PlaneGeometry => {
      const geo = new THREE.PlaneGeometry(TILE_SIZE + 0.008, TILE_SIZE + 0.008);
      if (customRiverAsset) {
        geo.rotateX(-Math.PI / 2);
        return geo;
      }
      if (tileSet === 'north_pole') {
        // loadBlenderTileTexture already crops outer 2px margin [2..510]; map inner snow-bank crop inside [0..1]
        const uv = geo.attributes.uv as THREE.BufferAttribute;
        const vTop = 1 - (yTop - 2) / 508;
        const vBot = 1 - (yBot - 2) / 508;
        uv.setXY(0, 0, vTop);
        uv.setXY(1, 1, vTop);
        uv.setXY(2, 0, vBot);
        uv.setXY(3, 1, vBot);
        uv.needsUpdate = true;
      } else if (!isXmas) {
        const uv = geo.attributes.uv as THREE.BufferAttribute;
        const uMin = 30 / 512;
        const uMax = 482 / 512;
        const vTop = 1 - yTop / 512;
        const vBot = 1 - yBot / 512;
        uv.setXY(0, uMin, vTop);
        uv.setXY(1, uMax, vTop);
        uv.setXY(2, uMin, vBot);
        uv.setXY(3, uMax, vBot);
        uv.needsUpdate = true;
      }
      geo.rotateX(-Math.PI / 2);
      return geo;
    };

    const isNP = tileSet === 'north_pole';
    const bedGeoBothBanks = makeRiverBedGeo(isNP ? 2 : 30, isNP ? 510 : 482);
    const bedGeoNorthBank = makeRiverBedGeo(isNP ? 2 : 30, isNP ? 418 : 404);
    const bedGeoSouthBank = makeRiverBedGeo(isNP ? 94 : 108, isNP ? 510 : 482);
    const bedGeoPureWater = makeRiverBedGeo(isNP ? 94 : 108, isNP ? 418 : 404);
    const bedMat = new THREE.MeshStandardMaterial({
      color: isNight ? '#d8ecfc' : '#ffffff',
      map: riverTex,
      roughness: 0.16,
      metalness: 0.22,
    });

    const waterGeo = new THREE.PlaneGeometry(TILE_SIZE + 0.01, TILE_SIZE + 0.01, 1, 1);
    waterGeo.rotateX(-Math.PI / 2);

    const riverFx = getTileAmbientFx('river', this.atmosphere);
    const shimmerTintHex = riverFx?.tint ?? this.atmosphere?.rimHighlight ?? '#7dd3fc';

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uDeepColor: { value: new THREE.Color(biome.riverDeep) },
        uRippleColor: { value: new THREE.Color(biome.riverRipple) },
        uFiberColor: { value: new THREE.Color(biome.riverFiber) },
        uOpacity: { value: customRiverAsset ? 0.12 : isXmas ? 0.2 : isNight ? 0.22 : 0.17 },
        uShimmerSpeed: { value: riverFx ? riverFx.speed : 0 },
        uShimmerOpacity: { value: riverFx ? riverFx.opacity : 0 },
        uShimmerTint: { value: new THREE.Color(shimmerTintHex) },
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
        uniform float uOpacity;
        uniform float uShimmerSpeed;
        uniform float uShimmerOpacity;
        uniform vec3 uShimmerTint;
        varying vec3 vWorldPos;

        void main() {
          vec2 p = vWorldPos.xz;
          float t = uTime * max(0.0, uShimmerSpeed);
          float w1 = sin(p.x * 4.2 + t * 1.15) * cos(p.y * 3.8 - t * 0.85);
          float w2 = sin((p.x + p.y) * 5.6 - t * 1.45) * 0.5;
          float ripple = smoothstep(0.14, 0.92, w1 * 0.65 + w2 * 0.45);
          vec3 col = mix(uDeepColor, uRippleColor, ripple * 0.62);

          // Faint sunken fiber-optic conduits crossing beneath the coolant
          float cableA = 1.0 - smoothstep(0.02, 0.055, abs(fract(p.y * 0.72 + 0.15) - 0.5));
          float cablePulse = 0.55 + 0.45 * sin(p.x * 3.0 - t * 2.1);
          col = mix(col, uFiberColor, cableA * 0.24 * cablePulse);

          // Specular caustic sparkle streaks driven by boardAtmosphere riverShimmer
          float caustic = pow(max(0.0, ripple), 2.6) * uShimmerOpacity;
          col += uShimmerTint * caustic;
          float alpha = clamp(uOpacity + caustic * 0.65, 0.0, 0.85);

          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    this.riverShaderMats.push(mat);
    this.activeRiverBedGeo = bedGeoPureWater;
    this.activeRiverBedMat = bedMat;
    this.activeRiverWaterGeo = waterGeo;
    this.activeRiverWaterMat = mat;

    const wallMat = new THREE.MeshStandardMaterial({
      color: isXmas ? (isNight ? '#4d6a8c' : '#94adc7') : isNight ? '#4b6078' : '#788ba3',
      roughness: 0.62,
      metalness: 0.22,
    });
    const wallGeoX = new THREE.BoxGeometry(TILE_SIZE, 0.072, 0.04);
    const wallGeoZ = new THREE.BoxGeometry(0.04, 0.072, TILE_SIZE);
    this.sharedResources.push(
      bedGeoBothBanks,
      bedGeoNorthBank,
      bedGeoSouthBank,
      bedGeoPureWater,
      bedMat,
      waterGeo,
      mat,
      wallMat,
      wallGeoX,
      wallGeoZ
    );

    const isWaterOrBridge = (tx: number, ty: number): boolean => {
      const t = this.effectiveTypes[ty]?.[tx];
      return t === 'river' || t === 'bridge';
    };

    for (const p of rivers) {
      const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
      const nWater = isWaterOrBridge(p.x, p.y - 1);
      const sWater = isWaterOrBridge(p.x, p.y + 1);
      const eWater = isWaterOrBridge(p.x + 1, p.y);
      const wWater = isWaterOrBridge(p.x - 1, p.y);
      const chosenBedGeo = customRiverAsset
        ? bedGeoPureWater
        : nWater && sWater
          ? bedGeoPureWater
          : !nWater && sWater
            ? bedGeoNorthBank
            : nWater && !sWater
              ? bedGeoSouthBank
              : bedGeoBothBanks;

      const bed = new THREE.Mesh(chosenBedGeo, bedMat);
      bed.position.set(wx, RIVER_BED_Y, wz);
      if (customRiverAsset && (Number(eWater) + Number(wWater)) > (Number(nWater) + Number(sWater))) {
        bed.rotation.y = Math.PI / 2;
      }
      bed.receiveShadow = true;
      this.terrainGroup.add(bed);

      const water = new THREE.Mesh(waterGeo, mat);
      water.position.set(wx, RIVER_WATER_Y, wz);
      this.terrainGroup.add(water);

      // Recessed bank walls where moat meets higher land (spans -0.072 to 0.000)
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
          bank.position.set(wx + ox, -0.036, wz + oz);
          this.terrainGroup.add(bank);
        }
      }
    }
  }

  private buildBridgeTiles(
    bridges: GridPos[],
    isNight: boolean,
    biome: MapBiomeStyle,
    tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole',
    customBridgeAsset?: string
  ): void {
    const isNorthPole = tileSet === 'north_pole';
    const isXmas = tileSet === 'christmas' || isNorthPole;
    const bridgeInfo = customBridgeAsset ? resolveCustomTileAsset(customBridgeAsset) : null;
    const bridgeTex = bridgeInfo
      ? this.loadBlenderTileTexture(`assets/tiles/${bridgeInfo.dir}/topdown/${customBridgeAsset}.webp`)
      : this.resolveTileTexture('bridge', tileSet);
    const deckGeo = new THREE.BoxGeometry(
      customBridgeAsset ? TILE_SIZE - 0.006 : TILE_SIZE - 0.01,
      isNorthPole || customBridgeAsset ? 0.044 : 0.036,
      customBridgeAsset ? TILE_SIZE - 0.006 : TILE_SIZE - 0.01
    );
    const deckMat = new THREE.MeshStandardMaterial({
      color: isNight ? '#ccd9ec' : '#ffffff',
      map: bridgeTex,
      transparent: false,
      roughness: 0.34,
      metalness: isXmas ? 0.32 : customBridgeAsset ? 0.42 : 0.56,
    });
    const railGeoX = new THREE.BoxGeometry(TILE_SIZE, 0.045, 0.055);
    const railGeoZ = new THREE.BoxGeometry(0.055, 0.045, TILE_SIZE);
    const railMat = new THREE.MeshStandardMaterial({
      color: isNorthPole ? '#dc2626' : isXmas ? '#14532d' : '#475569',
      roughness: isXmas ? 0.62 : 0.38,
      metalness: isXmas ? 0.25 : 0.68,
    });
    const ochreMat = new THREE.MeshStandardMaterial({
      color: isNorthPole ? '#f8fafc' : isXmas ? '#b91c1c' : '#92400e',
      roughness: 0.65,
    });
    const ochreGeoX = new THREE.BoxGeometry(TILE_SIZE - 0.04, 0.022, 0.065);
    const ochreGeoZ = new THREE.BoxGeometry(0.065, 0.022, TILE_SIZE - 0.04);
    const postGeo = new THREE.BoxGeometry(0.055, customBridgeAsset ? 0.16 : 0.24, 0.055);
    const braceGeo = new THREE.BoxGeometry(0.032, 0.28, 0.032);
    const beaconCapGeo = new THREE.BoxGeometry(0.068, 0.04, 0.068);
    const beaconCapMat = new THREE.MeshBasicMaterial({
      color: isNorthPole
        ? '#2dd4bf'
        : isXmas
          ? '#fde047'
          : this.atmosphere?.rimHighlight ?? biome.ledAccent ?? (isNight ? '#7dd3fc' : '#f59e0b'),
      toneMapped: false,
    });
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

    // North Pole 3D peppermint bridge rail resources (hidden in Top-Down mode!)
    const npCurbMat = isNorthPole
      ? new THREE.MeshStandardMaterial({
          color: isNight ? '#9db6cf' : '#dce8f5',
          roughness: 0.56,
          metalness: 0.14,
        })
      : null;
    const npPostMat = isNorthPole
      ? new THREE.MeshStandardMaterial({
          color: isNight ? '#c5d6e8' : '#f1f5f9',
          roughness: 0.5,
          metalness: 0.12,
        })
      : null;
    const npCurbGeoX = isNorthPole ? new THREE.BoxGeometry(TILE_SIZE, 0.09, 0.085) : null;
    const npCurbGeoZ = isNorthPole ? new THREE.BoxGeometry(0.085, 0.09, TILE_SIZE) : null;
    const npPostGeo = isNorthPole ? new THREE.BoxGeometry(0.072, 0.28, 0.072) : null;
    const npEndPostGeo = isNorthPole ? new THREE.BoxGeometry(0.082, 0.32, 0.082) : null;
    const npSegGeoX = isNorthPole ? new THREE.BoxGeometry(0.2, 0.056, 0.068) : null;
    const npSegGeoZ = isNorthPole ? new THREE.BoxGeometry(0.068, 0.056, 0.2) : null;
    const npFinialGeo = isNorthPole ? new THREE.BoxGeometry(0.095, 0.075, 0.095) : null;
    if (isNorthPole) {
      this.sharedResources.push(
        npCurbMat!,
        npPostMat!,
        npCurbGeoX!,
        npCurbGeoZ!,
        npPostGeo!,
        npEndPostGeo!,
        npSegGeoX!,
        npSegGeoZ!,
        npFinialGeo!
      );
    }

    const addNorthPoleRailEdge = (wx: number, wz: number, axis: 'x' | 'z', side: -1 | 1) => {
      const grp = new THREE.Group();
      if (axis === 'x') {
        grp.position.set(wx, 0, wz + side * 0.455);
        const curb = new THREE.Mesh(npCurbGeoX!, npCurbMat!);
        curb.position.y = -0.018;
        grp.add(curb);
        for (const sx of [-0.42, 0, 0.42]) {
          const post = new THREE.Mesh(npPostGeo!, npPostMat!);
          post.position.set(sx, 0.14, 0);
          grp.add(post);
        }
        for (let i = 0; i < 5; i++) {
          const seg = new THREE.Mesh(npSegGeoX!, i % 2 === 0 ? railMat : ochreMat);
          seg.position.set(-0.4 + i * 0.2, 0.28, 0);
          grp.add(seg);
        }
      } else {
        grp.position.set(wx + side * 0.455, 0, wz);
        const curb = new THREE.Mesh(npCurbGeoZ!, npCurbMat!);
        curb.position.y = -0.018;
        grp.add(curb);
        for (const sz of [-0.42, 0, 0.42]) {
          const post = new THREE.Mesh(npPostGeo!, npPostMat!);
          post.position.set(0, 0.14, sz);
          grp.add(post);
        }
        for (let i = 0; i < 5; i++) {
          const seg = new THREE.Mesh(npSegGeoZ!, i % 2 === 0 ? railMat : ochreMat);
          seg.position.set(0, 0.28, -0.4 + i * 0.2);
          grp.add(seg);
        }
      }
      this.terrainGroup.add(grp);
      this.northPoleBridge3dMeshes.push(grp);
    };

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

      const nRiver = this.effectiveTypes[p.y - 1]?.[p.x] === 'river';
      const sRiver = this.effectiveTypes[p.y + 1]?.[p.x] === 'river';
      const wRiver = this.effectiveTypes[p.y]?.[p.x - 1] === 'river';
      const eRiver = this.effectiveTypes[p.y]?.[p.x + 1] === 'river';

      // Render recessed clear water plane beneath bridge tiles strictly above slab top (-0.095)
      if (
        (nRiver || sRiver || wRiver || eRiver) &&
        this.activeRiverBedGeo &&
        this.activeRiverBedMat &&
        this.activeRiverWaterGeo &&
        this.activeRiverWaterMat
      ) {
        const underBed = new THREE.Mesh(this.activeRiverBedGeo, this.activeRiverBedMat);
        underBed.position.set(wx, -0.068, wz);
        underBed.receiveShadow = true;
        this.terrainGroup.add(underBed);

        const underWater = new THREE.Mesh(this.activeRiverWaterGeo, this.activeRiverWaterMat);
        underWater.position.set(wx, -0.048, wz);
        this.terrainGroup.add(underWater);
      }

      const deck = new THREE.Mesh(deckGeo, deckMat);
      deck.position.set(wx, isNorthPole || customBridgeAsset ? 0.012 : 0.002, wz);
      if ((nRiver || sRiver) && !(wRiver || eRiver)) {
        deck.rotation.y = Math.PI / 2;
      }
      deck.receiveShadow = true;
      this.terrainGroup.add(deck);

      if (isNorthPole) {
        if (nRiver) addNorthPoleRailEdge(wx, wz, 'x', -1);
        if (sRiver) addNorthPoleRailEdge(wx, wz, 'x', 1);
        if (wRiver) addNorthPoleRailEdge(wx, wz, 'z', -1);
        if (eRiver) addNorthPoleRailEdge(wx, wz, 'z', 1);
      } else if (!customBridgeAsset) {
        if (nRiver) addTrussEdge(wx, wz, 'x', -1);
        if (sRiver) addTrussEdge(wx, wz, 'x', 1);
        if (wRiver) addTrussEdge(wx, wz, 'z', -1);
        if (eRiver) addTrussEdge(wx, wz, 'z', 1);
      }

      // Subtle bridgehead beacon posts at corners where bridge transitions to land
      const addBeaconPost = (bx: number, bz: number) => {
        if (isNorthPole) {
          const post = new THREE.Mesh(npEndPostGeo!, npPostMat!);
          post.position.set(bx, 0.16, bz);
          const cap = new THREE.Mesh(npFinialGeo!, beaconCapMat);
          cap.position.set(bx, 0.34, bz);
          this.terrainGroup.add(post, cap);
          this.northPoleBridge3dMeshes.push(post, cap);
        } else if (customBridgeAsset) {
          const post = new THREE.Mesh(postGeo, railMat);
          post.position.set(bx, 0.1, bz);
          const cap = new THREE.Mesh(beaconCapGeo, beaconCapMat);
          cap.position.set(bx, 0.2, bz);
          this.terrainGroup.add(post, cap);
          this.northPoleBridge3dMeshes.push(post, cap);
        } else {
          const post = new THREE.Mesh(postGeo, railMat);
          post.position.set(bx, 0.14, bz);
          const cap = new THREE.Mesh(beaconCapGeo, beaconCapMat);
          cap.position.set(bx, 0.28, bz);
          this.terrainGroup.add(post, cap);
        }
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
    isNight: boolean,
    tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole',
    customEpAsset?: string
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

    const epInfo = customEpAsset ? resolveCustomTileAsset(customEpAsset) : null;
    const epTex = epInfo
      ? this.loadBlenderTileTexture(`assets/tiles/${epInfo.dir}/topdown/${customEpAsset}.webp`)
      : this.resolveTileTexture('exchange_point', tileSet);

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
      const padSize = isCenter ? TILE_SIZE * 2 - 0.03 : TILE_SIZE - 0.03;
      // Blender Cycles textured Exchange Point pad (festive golden wreath on Christmas!)
      const inlayGeo = new THREE.BoxGeometry(padSize, 0.036, padSize);
      const inlayMat = new THREE.MeshStandardMaterial({
        color: isNight ? '#dce6f5' : '#ffffff',
        map: epTex,
        roughness: 0.26,
        metalness: 0.52,
      });
      const inlay = new THREE.Mesh(inlayGeo, inlayMat);
      inlay.position.set(wx, -0.012, wz);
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
      trim.position.set(wx, 0.009, wz);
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
      const hasSubtleEmblem = tileSet === 'north_pole' || Boolean(epInfo);
      const emblemSize = hasSubtleEmblem ? (isCenter ? 0.86 : 0.42) : isCenter ? 1.2 : 0.56;
      const emblemGeo = new THREE.PlaneGeometry(emblemSize, emblemSize);
      emblemGeo.rotateX(-Math.PI / 2);
      const emblemMat = new THREE.MeshBasicMaterial({
        map: emblemTex,
        color: '#f59e0b',
        transparent: true,
        opacity: tileSet === 'north_pole' ? 0.85 : epInfo ? 0.78 : 0.92,
        depthWrite: false,
      });
      const emblem = new THREE.Mesh(emblemGeo, emblemMat);
      emblem.position.set(wx, 0.011, wz);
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
      pulseMesh.position.set(wx, 0.013, wz);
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
    biome: MapBiomeStyle,
    tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole'
  ): void {
    const isXmas = tileSet === 'christmas';
    const wallTex = this.resolveTileTexture('wall', tileSet);
    const height = enableV11 ? 0.52 : 0.28; // Clipped low cap so adjacent standees stay clear!
    const monolithGeo = new THREE.BoxGeometry(0.92, height, 0.92);
    const wallTint = isXmas
      ? isNight
        ? '#d4e2f2'
        : '#ffffff'
      : this.tintBlend(isNight ? '#d5e0ee' : '#eef2f7', biome.wallColor, 0.15);
    const monolithMat = new THREE.MeshStandardMaterial({
      color: wallTint,
      map: wallTex,
      roughness: 0.48,
      metalness: isXmas ? 0.18 : 0.34,
    });
    const capGeo = new THREE.BoxGeometry(0.96, 0.055, 0.96);
    const capMat = new THREE.MeshStandardMaterial({
      color: isXmas ? (isNight ? '#e4edf8' : '#ffffff') : '#eef2f7',
      map: wallTex,
      roughness: 0.36,
      metalness: isXmas ? 0.14 : 0.46,
    });
    const stripeGeo = new THREE.BoxGeometry(0.952, 0.044, 0.952);
    const stripeMat = new THREE.MeshBasicMaterial({
      color: this.atmosphere?.rimHighlight ?? biome.wallStripeColor,
      transparent: true,
      opacity: isNight ? 0.9 : 0.68,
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

  private buildMasterV3UprightTiles(
    entries: Array<{ x: number; y: number; assetId: string }>,
    isNight: boolean
  ): void {
    if (!this.propFactory) {
      this.propFactory = new ProceduralPropFactory();
    }
    const grouped = new Map<string, Array<{ x: number; y: number }>>();
    for (const e of entries) {
      let arr = grouped.get(e.assetId);
      if (!arr) {
        arr = [];
        grouped.set(e.assetId, arr);
      }
      arr.push({ x: e.x, y: e.y });
    }

    const topGeo = new THREE.PlaneGeometry(TILE_SIZE - 0.008, TILE_SIZE - 0.008);
    topGeo.rotateX(-Math.PI / 2);
    this.sharedResources.push(topGeo);

    const tint = isNight ? '#c8daf0' : '#ffffff';

    for (const [assetId, coords] of grouped.entries()) {
      const resolved = resolveCustomTileAsset(assetId);
      if (!resolved) continue;
      const { dir, spec: meta } = resolved;
      const use3d = hasProceduralProp3D(assetId);
      const spec = meta.iso;
      const topTexPath = `assets/tiles/${dir}/topdown/${assetId}.webp`;

      const topMat = new THREE.MeshBasicMaterial({
        color: tint,
        transparent: true,
        alphaTest: 0.06,
      });

      const sr = use3d
        ? this.propFactory.getShadowRadii(assetId)
        : { rx: spec.shadowRx, rz: spec.shadowRz };
      const shadowGeo = new THREE.PlaneGeometry(sr.rx * 2, sr.rz * 2);
      shadowGeo.rotateX(-Math.PI / 2);
      const shadowMat = new THREE.MeshBasicMaterial({
        map: this.getNpContactShadowTex(),
        transparent: true,
        opacity: isNight ? 0.36 : 0.28,
        depthWrite: false,
      });
      this.sharedResources.push(topMat, shadowGeo, shadowMat);

      if (use3d) {
        for (const p of coords) {
          const propGroup = this.propFactory.build(assetId, isNight);
          if (!propGroup) continue;
          const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
          const isoPivot = new THREE.Group();
          isoPivot.position.set(wx, 0.0, wz);
          isoPivot.rotation.set(0, 0, 0);
          const order = computeEntityRenderOrder(wx, wz, this.lastCameraYaw, 0);
          propGroup.traverse((o) => {
            if (o instanceof THREE.Mesh) {
              o.renderOrder = order;
            }
          });
          isoPivot.add(propGroup);
          this.terrainGroup.add(isoPivot);

          const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
          shadowMesh.position.set(wx, 0.004, wz);
          shadowMesh.renderOrder = 2;
          this.terrainGroup.add(shadowMesh);

          const topMesh = new THREE.Mesh(topGeo, topMat);
          topMesh.position.set(wx, 0.003, wz);
          topMesh.renderOrder = 2;
          topMesh.visible = false;
          this.terrainGroup.add(topMesh);

          this.uprightTileVisuals.push({
            gridX: p.x,
            gridY: p.y,
            worldX: wx,
            worldZ: wz,
            assetId,
            role: meta.role,
            isStationary3d: true,
            isoPivot,
            isoMesh: propGroup,
            topMesh,
            shadowMesh,
            topMat,
            topTexPath,
            topTexBound: false,
          });
        }
        continue;
      }

      const effSize = spec.targetWidthTiles / spec.opaqueWFrac;
      const isoGeo = new THREE.PlaneGeometry(effSize, effSize);
      isoGeo.translate((0.5 - spec.cx / 512) * effSize, (spec.bottomYFrac - 0.5) * effSize, 0);

      const isoTex = this.loadBlenderTileTexture(`assets/tiles/${dir}/iso_25d/${assetId}.webp`);
      const isoMat = new THREE.MeshBasicMaterial({
        map: isoTex,
        color: tint,
        alphaTest: 0.22,
        depthWrite: true,
        side: THREE.DoubleSide,
      });
      this.sharedResources.push(isoGeo, isoMat);

      for (const p of coords) {
        const { wx, wz } = tileToWorld(p.x, p.y, this.cols, this.rows);
        const isoPivot = new THREE.Group();
        isoPivot.position.set(wx, 0.0, wz);
        const isoMesh = new THREE.Mesh(isoGeo, isoMat);
        isoMesh.renderOrder = computeEntityRenderOrder(wx, wz, this.lastCameraYaw, 0);
        isoPivot.add(isoMesh);
        this.terrainGroup.add(isoPivot);

        const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
        shadowMesh.position.set(wx, 0.004, wz);
        shadowMesh.renderOrder = 2;
        this.terrainGroup.add(shadowMesh);

        const topMesh = new THREE.Mesh(topGeo, topMat);
        topMesh.position.set(wx, 0.003, wz);
        topMesh.renderOrder = 2;
        topMesh.visible = false;
        this.terrainGroup.add(topMesh);

        this.uprightTileVisuals.push({
          gridX: p.x,
          gridY: p.y,
          worldX: wx,
          worldZ: wz,
          assetId,
          role: meta.role,
          isStationary3d: false,
          isoPivot,
          isoMesh,
          topMesh,
          shadowMesh,
          topMat,
          topTexPath,
          topTexBound: false,
        });
      }
    }
  }

  private getHighGroundFolder(
    theme: HighGroundThemeId
  ): 'north_pole' | 'master_v3' | 'holiday_v1_1' | 'production' {
    if (theme.startsWith('hg_np_')) return 'north_pole';
    if (theme === 'cc_hg_brick_hall') return 'master_v3';
    if (theme === 'hg_cv_chalet' || theme === 'hg_pe_station') return 'holiday_v1_1';
    return 'production';
  }

  private getHighGroundWallTexture(
    theme: HighGroundThemeId,
    damageState: 'intact' | 'cracked',
    isNight: boolean
  ): THREE.CanvasTexture {
    const cacheKey = `${theme}|${damageState}|${isNight ? 'N' : 'D'}`;
    const existing = this.hgWallTexCache.get(cacheKey);
    if (existing) return existing;

    const palette: Record<
      HighGroundThemeId,
      { wallTop: string; wallBot: string; trim: string; win: string; winFrame: string; accent: string }
    > = {
      hg_np_workshop: {
        wallTop: isNight ? '#7f1d32' : '#a83249',
        wallBot: isNight ? '#5c1424' : '#852438',
        trim: isNight ? '#cbd5e1' : '#f1f5f9',
        win: isNight ? '#fde047' : '#fef08a',
        winFrame: '#451a03',
        accent: '#d97706',
      },
      hg_np_ice_tower: {
        wallTop: isNight ? '#38bdf8' : '#bae6fd',
        wallBot: isNight ? '#0369a1' : '#38bdf8',
        trim: isNight ? '#e0f2fe' : '#f8fafc',
        win: isNight ? '#67e8f9' : '#e0f2fe',
        winFrame: '#075985',
        accent: '#7dd3fc',
      },
      hg_cv_chalet: {
        wallTop: isNight ? '#5c341d' : '#7c4a2d',
        wallBot: isNight ? '#3f2213' : '#5e351e',
        trim: isNight ? '#cbd5e1' : '#f8fafc',
        win: isNight ? '#fcd34d' : '#fef08a',
        winFrame: '#2d160b',
        accent: '#b45309',
      },
      hg_pe_station: {
        wallTop: isNight ? '#57534e' : '#78716c',
        wallBot: isNight ? '#44403c' : '#57534e',
        trim: isNight ? '#94a3b8' : '#d6d3d1',
        win: isNight ? '#fde68a' : '#fef3c7',
        winFrame: '#292524',
        accent: '#f59e0b',
      },
      cc_hg_brick_hall: {
        wallTop: isNight ? '#7c2d23' : '#9a3c2f',
        wallBot: isNight ? '#581f18' : '#782c22',
        trim: isNight ? '#cbd5e1' : '#e7e5e4',
        win: isNight ? '#93c5fd' : '#bae6fd',
        winFrame: '#3b1d17',
        accent: '#d6d3d1',
      },
      hg_office: {
        wallTop: isNight ? '#475569' : '#64748b',
        wallBot: isNight ? '#334155' : '#475569',
        trim: isNight ? '#94a3b8' : '#cbd5e1',
        win: isNight ? '#67e8f9' : '#bae6fd',
        winFrame: '#1e293b',
        accent: '#38bdf8',
      },
      hg_datacenter: {
        wallTop: isNight ? '#1e293b' : '#334155',
        wallBot: isNight ? '#0f172a' : '#1e293b',
        trim: isNight ? '#475569' : '#64748b',
        win: isNight ? '#22d3ee' : '#38bdf8',
        winFrame: '#090d16',
        accent: '#10b981',
      },
      hg_retail: {
        wallTop: isNight ? '#6b5344' : '#9c7a62',
        wallBot: isNight ? '#4c3a30' : '#785c49',
        trim: isNight ? '#cbd5e1' : '#f5f0e6',
        win: isNight ? '#fde68a' : '#fef3c7',
        winFrame: '#2c1e16',
        accent: '#f59e0b',
      },
    };
    const pal = palette[theme] ?? palette.hg_office;

    const tex = this.createCanvasTexture(256, 96, (ctx, w, h) => {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, pal.wallTop);
      grad.addColorStop(1, pal.wallBot);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Horizontal cladding/masonry lines
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
      ctx.lineWidth = 2;
      for (let y = 24; y < h; y += 18) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Parapet / snow cornice band at top
      ctx.fillStyle = pal.trim;
      ctx.fillRect(0, 0, w, 12);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
      ctx.fillRect(0, 12, w, 3);

      // Base stone plinth
      ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
      ctx.fillRect(0, h - 14, w, 14);

      // Architectural windows / vents across facade
      const cols = theme === 'hg_datacenter' ? 5 : 4;
      const gap = w / cols;
      for (let i = 0; i < cols; i++) {
        const cx = i * gap + gap * 0.5;
        if (theme === 'hg_datacenter') {
          ctx.fillStyle = pal.winFrame;
          ctx.fillRect(cx - 18, 26, 36, 46);
          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          for (let ly = 32; ly <= 62; ly += 8) {
            ctx.fillRect(cx - 13, ly, 26, 3);
          }
          ctx.fillStyle = i % 2 === 0 ? pal.win : pal.accent;
          ctx.fillRect(cx - 12, 29, 8, 4);
        } else {
          const ww = theme === 'hg_office' || theme === 'cc_hg_brick_hall' ? 30 : 28;
          const wh = theme === 'hg_pe_station' ? 38 : 34;
          const wx0 = cx - ww * 0.5;
          const wy0 = 28;
          ctx.fillStyle = pal.winFrame;
          ctx.fillRect(wx0 - 3, wy0 - 3, ww + 6, wh + 6);
          ctx.fillStyle = pal.win;
          ctx.globalAlpha = isNight ? 0.92 : 0.72;
          ctx.fillRect(wx0, wy0, ww, wh);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = pal.winFrame;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(cx, wy0);
          ctx.lineTo(cx, wy0 + wh);
          ctx.moveTo(wx0, wy0 + wh * 0.5);
          ctx.lineTo(wx0 + ww, wy0 + wh * 0.5);
          ctx.stroke();
          // Window sill
          ctx.fillStyle = pal.trim;
          ctx.fillRect(wx0 - 4, wy0 + wh + 2, ww + 8, 4);
        }
      }

      // Corner pilasters for crisp 3D edge separation at 0°/90°/180°/270°
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.fillRect(0, 12, 8, h - 12);
      ctx.fillRect(w - 8, 12, 8, h - 12);

      // Cracked damage state fissures + glowing amber warning band
      if (damageState === 'cracked') {
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(0, 15, w, 5);
        ctx.strokeStyle = '#090d16';
        ctx.lineWidth = 6;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(46, 0);
        ctx.lineTo(62, 28);
        ctx.lineTo(48, 52);
        ctx.lineTo(70, 96);
        ctx.moveTo(192, 0);
        ctx.lineTo(176, 36);
        ctx.lineTo(198, 62);
        ctx.lineTo(182, 96);
        ctx.stroke();

        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(46, 0);
        ctx.lineTo(62, 28);
        ctx.lineTo(48, 52);
        ctx.lineTo(70, 96);
        ctx.moveTo(192, 0);
        ctx.lineTo(176, 36);
        ctx.lineTo(198, 62);
        ctx.lineTo(182, 96);
        ctx.stroke();
      }
    });
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    this.hgWallTexCache.set(cacheKey, tex);
    return tex;
  }

  private buildHighGroundStructures(
    entries: Array<{
      x: number;
      y: number;
      theme: HighGroundThemeId;
      damageState: HighGroundDamageState;
      footprintW?: number;
      footprintH?: number;
    }>,
    isNight: boolean,
    biome: MapBiomeStyle,
    tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole',
    skipFoundation = false,
    customPlainTex?: THREE.Texture
  ): void {
    const plainBaseTex = customPlainTex ?? this.resolveTileTexture('plain', tileSet);
    const foundationGeo = new THREE.BoxGeometry(TILE_SIZE - 0.014, 0.16, TILE_SIZE - 0.014);
    const foundationMat = new THREE.MeshStandardMaterial({
      color: this.tintBlend(
        isNight ? '#b8c7df' : '#eef2f7',
        isNight ? biome.highGroundDeck : '#cbd5e1',
        0.22
      ),
      map: plainBaseTex,
      roughness: biome.plainRoughness,
      metalness: biome.plainMetalness,
    });
    const collapsedBaseGeo = new THREE.BoxGeometry(TILE_SIZE - 0.014, 0.16, TILE_SIZE - 0.014);
    const collapsedBaseMat = new THREE.MeshStandardMaterial({
      color: this.tintBlend(
        isNight ? '#b8c7df' : '#eef2f7',
        isNight ? '#334155' : '#94a3b8',
        0.25
      ),
      map: plainBaseTex,
      roughness: 0.88,
      metalness: 0.1,
    });
    const basePlinthMat = new THREE.MeshStandardMaterial({
      color: isNight ? '#1e293b' : '#475569',
      roughness: 0.72,
      metalness: 0.18,
    });
    const corniceMat = new THREE.MeshStandardMaterial({
      color: isNight ? '#475569' : '#cbd5e1',
      roughness: 0.56,
      metalness: 0.15,
    });
    const crackCollarMat = new THREE.MeshBasicMaterial({
      color: '#f59e0b',
      toneMapped: false,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.getNpContactShadowTex(),
      transparent: true,
      opacity: isNight ? 0.36 : 0.26,
      depthWrite: false,
    });

    this.sharedResources.push(
      foundationGeo,
      foundationMat,
      collapsedBaseGeo,
      collapsedBaseMat,
      basePlinthMat,
      corniceMat,
      crackCollarMat,
      shadowMat
    );

    const roofTint = isNight ? '#c8daf0' : '#ffffff';

    for (const entry of entries) {
      const fw = Math.max(1, entry.footprintW ?? 1);
      const fh = Math.max(1, entry.footprintH ?? 1);
      const { wx, wz } = tileToWorld(
        entry.x + (fw - 1) * 0.5,
        entry.y + (fh - 1) * 0.5,
        this.cols,
        this.rows
      );
      const isCollapsed = entry.damageState === 'collapsed';
      const hgFolder = this.getHighGroundFolder(entry.theme);
      const topTex = this.loadBlenderTileTexture(
        `assets/tiles/${hgFolder}/topdown/${entry.theme}_${entry.damageState}.webp`
      );

      if (isCollapsed) {
        const base = new THREE.Mesh(collapsedBaseGeo, collapsedBaseMat);
        base.position.set(wx, -0.08, wz);
        base.receiveShadow = true;
        this.terrainGroup.add(base);

        // Strictly ground_flat rubble flush with board plane at every camera angle
        const rubbleGeo = new THREE.PlaneGeometry(fw * TILE_SIZE - 0.02, fh * TILE_SIZE - 0.02);
        rubbleGeo.rotateX(-Math.PI / 2);
        const rubbleMat = new THREE.MeshBasicMaterial({
          map: topTex,
          color: roofTint,
          transparent: true,
          alphaTest: 0.06,
          depthWrite: false,
        });
        const rubbleMesh = new THREE.Mesh(rubbleGeo, rubbleMat);
        rubbleMesh.position.set(wx, 0.012, wz);
        rubbleMesh.renderOrder = 3;
        this.terrainGroup.add(rubbleMesh);
        this.sharedResources.push(rubbleGeo, rubbleMat);

        this.highGroundVisuals.push({
          key: highGroundKey(entry.x, entry.y),
          gridX: entry.x,
          gridY: entry.y,
          worldX: wx,
          worldZ: wz,
          footprintW: fw,
          footprintH: fh,
          rubbleMesh,
          theme: entry.theme,
          damageState: entry.damageState,
        });
        continue;
      }

      if (tileSet !== 'north_pole' && !skipFoundation) {
        const foundation = new THREE.Mesh(foundationGeo, foundationMat);
        foundation.position.set(wx, -0.08, wz);
        foundation.receiveShadow = true;
        this.terrainGroup.add(foundation);
      }

      // Part C: Board-stationary 3D architectural tile-locked block (ZERO yaw billboarding!)
      const buildingGroup = new THREE.Group();
      buildingGroup.position.set(wx, 0, wz);
      buildingGroup.rotation.set(0, 0, 0);

      const boxW = fw * TILE_SIZE - 0.06;
      const boxD = fh * TILE_SIZE - 0.06;
      const bodyGeo = new THREE.BoxGeometry(boxW, HIGH_GROUND_HEIGHT, boxD);
      const wallTex = this.getHighGroundWallTexture(
        entry.theme,
        entry.damageState === 'cracked' ? 'cracked' : 'intact',
        isNight
      );
      const wallMat = new THREE.MeshStandardMaterial({
        map: wallTex,
        roughness: entry.theme === 'hg_np_ice_tower' ? 0.34 : 0.68,
        metalness: entry.theme === 'hg_datacenter' || entry.theme === 'hg_office' ? 0.28 : 0.1,
      });
      const roofMat = new THREE.MeshStandardMaterial({
        map: topTex,
        color: roofTint,
        roughness: 0.62,
        metalness: 0.08,
      });
      const bottomMat = new THREE.MeshStandardMaterial({
        color: '#0f172a',
        roughness: 0.9,
      });

      const bodyMesh = new THREE.Mesh(bodyGeo, [
        wallMat,
        wallMat,
        roofMat,
        bottomMat,
        wallMat,
        wallMat,
      ]);
      bodyMesh.position.set(0, HIGH_GROUND_HEIGHT * 0.5, 0);
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      bodyMesh.userData.tilePos = { x: entry.x, y: entry.y };
      buildingGroup.add(bodyMesh);
      this.highGroundPickMeshes.push(bodyMesh);

      // Subtle anchor plinth collar strictly inside tile footprint
      const plinthGeo = new THREE.BoxGeometry(fw * TILE_SIZE - 0.04, 0.036, fh * TILE_SIZE - 0.04);
      const plinthMesh = new THREE.Mesh(plinthGeo, basePlinthMat);
      plinthMesh.position.set(0, 0.018, 0);
      plinthMesh.receiveShadow = true;
      buildingGroup.add(plinthMesh);

      // Subtle rooftop parapet rim strictly inside footprint (< 1.0 tile, zero overhang)
      const rimH = 0.026;
      const rimT = 0.032;
      const rimOuterW = fw * TILE_SIZE - 0.036;
      const rimOuterD = fh * TILE_SIZE - 0.036;
      const rimNSGeo = new THREE.BoxGeometry(rimOuterW, rimH, rimT);
      const rimEWGeo = new THREE.BoxGeometry(rimT, rimH, rimOuterD - rimT * 2);
      const rimY = HIGH_GROUND_HEIGHT - rimH * 0.45;
      const rimN = new THREE.Mesh(rimNSGeo, entry.damageState === 'cracked' ? crackCollarMat : corniceMat);
      rimN.position.set(0, rimY, -(rimOuterD * 0.5 - rimT * 0.5));
      const rimS = new THREE.Mesh(rimNSGeo, entry.damageState === 'cracked' ? crackCollarMat : corniceMat);
      rimS.position.set(0, rimY, rimOuterD * 0.5 - rimT * 0.5);
      const rimW = new THREE.Mesh(rimEWGeo, entry.damageState === 'cracked' ? crackCollarMat : corniceMat);
      rimW.position.set(-(rimOuterW * 0.5 - rimT * 0.5), rimY, 0);
      const rimE = new THREE.Mesh(rimEWGeo, entry.damageState === 'cracked' ? crackCollarMat : corniceMat);
      rimE.position.set(rimOuterW * 0.5 - rimT * 0.5, rimY, 0);
      buildingGroup.add(rimN, rimS, rimW, rimE);

      // Ground contact AO shadow flush inside tile
      const aoGeo = new THREE.PlaneGeometry(fw * TILE_SIZE - 0.006, fh * TILE_SIZE - 0.006);
      aoGeo.rotateX(-Math.PI / 2);
      const aoMesh = new THREE.Mesh(aoGeo, shadowMat);
      aoMesh.position.set(0, 0.004, 0);
      aoMesh.renderOrder = 1;
      buildingGroup.add(aoMesh);

      this.terrainGroup.add(buildingGroup);
      this.sharedResources.push(
        bodyGeo,
        wallMat,
        roofMat,
        bottomMat,
        plinthGeo,
        rimNSGeo,
        rimEWGeo,
        aoGeo
      );

      this.highGroundVisuals.push({
        key: highGroundKey(entry.x, entry.y),
        gridX: entry.x,
        gridY: entry.y,
        worldX: wx,
        worldZ: wz,
        footprintW: fw,
        footprintH: fh,
        buildingGroup,
        roofMesh: bodyMesh,
        theme: entry.theme,
        damageState: entry.damageState,
      });
    }

    this.syncBoardCamera(this.lastCameraYaw, this.lastCameraPitch);
  }

  private getNpContactShadowTex(): THREE.CanvasTexture {
    if (this.npContactShadowTex) return this.npContactShadowTex;
    this.npContactShadowTex = this.createCanvasTexture(64, 64, (ctx, w, h) => {
      const grad = ctx.createRadialGradient(w / 2, h / 2, w * 0.08, w / 2, h / 2, w * 0.5);
      grad.addColorStop(0, 'rgba(10, 22, 42, 0.72)');
      grad.addColorStop(0.55, 'rgba(10, 22, 42, 0.34)');
      grad.addColorStop(1, 'rgba(10, 22, 42, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    });
    return this.npContactShadowTex;
  }

  private syncBoardCamera(cameraYaw: number, cameraPitch: number): void {
    const useTopDown = cameraPitch < 0.22;
    const tiltX = -Math.max(0, Math.PI / 2 - cameraPitch);

    // Part C: High-Ground structures NEVER billboard-rotate; they lock to board axes
    // and participate in the unified dynamic camera-space depth sort.
    for (const hg of this.highGroundVisuals) {
      if (hg.damageState === 'collapsed') {
        if (hg.rubbleMesh) {
          hg.rubbleMesh.visible = true;
          hg.rubbleMesh.renderOrder = 3;
        }
        continue;
      }
      if (hg.buildingGroup) {
        hg.buildingGroup.visible = true;
        hg.buildingGroup.rotation.set(0, 0, 0);
        const order = computeEntityRenderOrder(hg.worldX, hg.worldZ, cameraYaw, 0);
        for (const child of hg.buildingGroup.children) {
          if (child instanceof THREE.Mesh && child.renderOrder !== 1) {
            child.renderOrder = order;
          }
        }
      }
    }

    // Upright terrain props: stationary 3D models stay board-locked; clean billboards face camera
    for (const u of this.uprightTileVisuals) {
      u.isoPivot.visible = !useTopDown;
      u.topMesh.visible = useTopDown;
      if (u.shadowMesh) {
        u.shadowMesh.visible = !useTopDown;
      }
      const order = computeEntityRenderOrder(u.worldX, u.worldZ, cameraYaw, 0);
      if (u.isStationary3d) {
        u.isoPivot.rotation.set(0, 0, 0);
        u.isoPivot.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.renderOrder = order;
          }
        });
      } else {
        u.isoMesh.renderOrder = order;
        if (!useTopDown) {
          u.isoPivot.rotation.order = 'YXZ';
          u.isoPivot.rotation.y = cameraYaw;
          u.isoPivot.rotation.x = tiltX;
        }
      }
      if (useTopDown && !u.topTexBound) {
        u.topTexBound = true;
        if (!u.topMat.map) {
          u.topMat.map = this.loadBlenderTileTexture(u.topTexPath);
          u.topMat.needsUpdate = true;
        }
      }
    }

    for (const obj of this.northPoleBridge3dMeshes) {
      obj.visible = !useTopDown;
    }
  }

  private addNorthPoleLightPools(
    hgEntries: Array<{
      x: number;
      y: number;
      theme: HighGroundThemeId;
      damageState: HighGroundDamageState;
    }>,
    eps: Array<{ id: string; tiles: GridPos[] }>,
    vents: GridPos[],
    isNight: boolean
  ): void {
    const glowTex = this.createCanvasTexture(128, 128, (ctx, w, h) => {
      const grad = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      grad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
      grad.addColorStop(0.42, 'rgba(255, 255, 255, 0.45)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    });

    const addPool = (wx: number, wz: number, color: string, radius: number, opacity: number) => {
      const clampedOpacity = Math.min(0.22, Math.max(0, opacity));
      const geo = new THREE.PlaneGeometry(radius * 2, radius * 2);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        map: glowTex,
        color,
        transparent: true,
        opacity: clampedOpacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(wx, 0.004, wz);
      mesh.renderOrder = 1;
      this.terrainGroup.add(mesh);
      this.sharedResources.push(geo, mat);
    };

    for (const hg of hgEntries) {
      if (hg.damageState === 'collapsed') continue;
      const { wx, wz } = tileToWorld(hg.x, hg.y, this.cols, this.rows);
      if (hg.theme === 'hg_np_workshop') {
        addPool(wx, wz, '#fbbf24', 2.1, isNight ? 0.22 : 0.14);
      } else if (hg.theme === 'hg_np_ice_tower') {
        addPool(wx, wz, '#38bdf8', 1.9, isNight ? 0.18 : 0.11);
      } else if (hg.theme === 'hg_cv_chalet') {
        addPool(wx, wz, '#fbbf24', 2.0, isNight ? 0.2 : 0.12);
      } else if (hg.theme === 'hg_pe_station') {
        addPool(wx, wz, '#fbbf24', 2.1, isNight ? 0.22 : 0.13);
      }
    }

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
      const { wx, wz } = tileToWorld(
        (minX + maxX) * 0.5,
        (minY + maxY) * 0.5,
        this.cols,
        this.rows
      );
      addPool(wx, wz, '#fde68a', isCenter ? 2.5 : 1.8, isNight ? 0.18 : 0.11);
    }

    for (const v of vents) {
      const { wx, wz } = tileToWorld(v.x, v.y, this.cols, this.rows);
      addPool(wx, wz, '#fb923c', 1.3, isNight ? 0.14 : 0.1);
    }
  }

  private buildCablePits(
    tiles: GridPos[],
    isNight: boolean,
    tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole'
  ): void {
    const tex = this.resolveTileTexture('hazard_cable_pit', tileSet);
    const geo = new THREE.BoxGeometry(TILE_SIZE - 0.015, 0.14, TILE_SIZE - 0.015);
    const mat = new THREE.MeshStandardMaterial({
      color: isNight ? '#d0deef' : '#ffffff',
      map: tex,
      roughness: 0.44,
      metalness: 0.42,
    });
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
      pit.position.set(wx, -0.07, wz);
      this.terrainGroup.add(pit);

      // Multi-segment jagged electric arc spark assembly (skipped for North Pole Thin Ice)
      if (tileSet !== 'north_pole') {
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
      }
    });
  }

  private buildServerVents(
    tiles: GridPos[],
    vixRegime: VixRegime,
    biome: MapBiomeStyle,
    tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole'
  ): void {
    const elevated = vixRegime === 'elevated' || vixRegime === 'panic' || biome.moltenVents;
    const tex = this.resolveTileTexture('hazard_server_vent', tileSet);
    const geo = new THREE.BoxGeometry(TILE_SIZE - 0.015, 0.16, TILE_SIZE - 0.015);
    const mat = new THREE.MeshStandardMaterial({
      color: biome.moltenVents ? '#ffd8be' : '#edf4fc',
      map: tex,
      roughness: 0.42,
      metalness: 0.48,
      ...(biome.moltenVents ? { emissive: new THREE.Color('#ea580c') } : {}),
      emissiveIntensity: biome.moltenVents ? 0.5 : 0,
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

  private buildLitigationTiles(
    tiles: GridPos[],
    isNight: boolean,
    tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole'
  ): void {
    const tex = this.resolveTileTexture('hazard_litigation', tileSet);
    const geo = new THREE.BoxGeometry(TILE_SIZE - 0.015, 0.16, TILE_SIZE - 0.015);
    const mat = new THREE.MeshStandardMaterial({
      color: isNight ? '#c8d4e6' : '#ffffff',
      map: tex,
      roughness: 0.86,
    });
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

  private buildConstructionTiles(
    tiles: GridPos[],
    isNight: boolean,
    tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole'
  ): void {
    const tex = this.resolveTileTexture('hazard_construction', tileSet);
    const geo = new THREE.BoxGeometry(TILE_SIZE - 0.015, 0.16, TILE_SIZE - 0.015);
    const mat = new THREE.MeshStandardMaterial({
      color: isNight ? '#c8d4e6' : '#ffffff',
      map: tex,
      roughness: 0.9,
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

  private buildVolatilityRifts(
    tiles: GridPos[],
    active: boolean,
    tileSet: 'production' | 'christmas' | 'newyears' | 'north_pole'
  ): void {
    const tex = this.resolveTileTexture('hazard_volatility_rift', tileSet);
    const geo = new THREE.BoxGeometry(TILE_SIZE - 0.015, 0.16, TILE_SIZE - 0.015);
    const mat = new THREE.MeshStandardMaterial({
      color: active ? '#ffffff' : '#8b95b2',
      map: tex,
      roughness: 0.52,
      metalness: 0.35,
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
    const occupiedKeys = new Set<string>();
    for (const u of Object.values(gameState.units)) {
      if (!isUnitActiveOnBoard(u)) continue;
      const span = u.footprint === '2x2' ? 1 : 0;
      for (let dy = 0; dy <= span; dy++) {
        for (let dx = 0; dx <= span; dx++) {
          occupiedKeys.add(`${u.x + dx},${u.y + dy}`);
        }
      }
    }
    for (const ep of gameState.exchangePoints) {
      const vis = this.exchangeVisuals.get(ep.id);
      if (!vis) continue;
      const isOccupied = ep.tiles.some((t) => occupiedKeys.has(`${t.x},${t.y}`));
      vis.beaconGroup.visible = !isOccupied;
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
    demolishableTiles?: readonly GridPos[];
    deployZones: readonly GridPos[];
    hoveredTile: GridPos | null;
    previewPath: readonly GridPos[];
    pendingDeployUnit: PendingDeployUnit | null;
    viewerPlayer: PlayerId | 'spectator';
    activeFaction?: FactionKey | null;
    activeOwner?: PlayerId | null;
  }): void {
    const {
      reachableTiles,
      attackableTiles,
      demolishableTiles = [],
      deployZones,
      hoveredTile,
      previewPath,
      pendingDeployUnit,
      viewerPlayer,
      activeFaction = null,
      activeOwner = null,
    } = params;

    // 1. Tile highlight pads (deploy / reachable / attackable / demolish) — only rebuild when these change!
    let tileSig = `${this.builtKey}|${viewerPlayer}|F:${activeFaction ?? 'none'}:${activeOwner ?? 'p1'}|D:${deployZones.length}`;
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
    tileSig += `|DM:${demolishableTiles.length}`;
    for (let i = 0; i < demolishableTiles.length; i++) {
      tileSig += `;${demolishableTiles[i].x},${demolishableTiles[i].y}`;
    }

    if (tileSig !== this.lastTileOverlaysSig) {
      this.lastTileOverlaysSig = tileSig;
      this.clearGroupMeshes(this.tileOverlaysGroup);
      this.reachableOverlayMats = [];

      const addInteriorPad = (
        x: number,
        y: number,
        mat: THREE.MeshBasicMaterial,
        scale: number,
        yBias: number,
        renderOrder: number
      ) => {
        const mesh = new THREE.Mesh(this.overlayPadGeo, mat);
        mesh.scale.set(scale, 1, scale);
        const { wx, wz } = tileToWorld(x, y, this.cols, this.rows);
        mesh.position.set(wx, this.getTileElevation(x, y) + yBias, wz);
        mesh.renderOrder = renderOrder;
        this.tileOverlaysGroup.add(mesh);
      };

      const deployMat =
        viewerPlayer === 'p2' ? this.overlayDeployP2Mat : this.overlayDeployP1Mat;
      for (const dt of deployZones) {
        addInteriorPad(dt.x, dt.y, deployMat, 0.82, 0.02, 9);
      }

      // Part A: Continuous faction-outlined movement perimeter grouped by elevation tier
      if (reachableTiles.length > 0 && typeof document !== 'undefined') {
        const buckets = new Map<
          number,
          Array<GridPos & { crossesFlank?: boolean }>
        >();
        for (const rt of reachableTiles) {
          const elev = Math.round(this.getTileElevation(rt.x, rt.y) * 100) / 100;
          let list = buckets.get(elev);
          if (!list) {
            list = [];
            buckets.set(elev, list);
          }
          list.push({
            x: rt.x,
            y: rt.y,
            crossesFlank: 'crossesFlank' in rt && Boolean(rt.crossesFlank),
          });
        }

        const factionColor = resolveMovementHighlightColor(activeFaction, activeOwner);
        const PX_PER_TILE = 64;

        for (const [elev, bucketTiles] of buckets.entries()) {
          const geom = computeReachablePerimeterEdges(bucketTiles);
          const spanCols = geom.maxX - geom.minX + 3; // 1-tile outer margin each side for rounded stroke/glow
          const spanRows = geom.maxY - geom.minY + 3;
          const canvas = document.createElement('canvas');
          canvas.width = spanCols * PX_PER_TILE;
          canvas.height = spanRows * PX_PER_TILE;
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          drawReachablePerimeterToContext(ctx, {
            tiles: bucketTiles,
            geometry: geom,
            factionColor,
            originX: (1 - geom.minX) * PX_PER_TILE,
            originY: (1 - geom.minY) * PX_PER_TILE,
            tileW: PX_PER_TILE,
            tileH: PX_PER_TILE,
            canvasW: canvas.width,
            canvasH: canvas.height,
          });

          const tex = new THREE.CanvasTexture(canvas);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.generateMipmaps = false;
          tex.needsUpdate = true;

          const geo = new THREE.PlaneGeometry(spanCols * TILE_SIZE, spanRows * TILE_SIZE);
          geo.rotateX(-Math.PI / 2);
          const mat = new THREE.MeshBasicMaterial({
            map: tex,
            transparent: true,
            opacity: this.reducedMotion ? 0.96 : 0.9,
            depthWrite: false,
            depthTest: true,
          });
          const mesh = new THREE.Mesh(geo, mat);
          const centerGridX = (geom.minX + geom.maxX) * 0.5;
          const centerGridY = (geom.minY + geom.maxY) * 0.5;
          const { wx, wz } = tileToWorld(centerGridX, centerGridY, this.cols, this.rows);
          mesh.position.set(wx, elev + 0.026, wz);
          mesh.renderOrder = 10;
          mesh.userData.disposeGeo = true;
          mesh.userData.disposeMat = true;
          mesh.userData.disposeMap = true;
          this.tileOverlaysGroup.add(mesh);
          this.reachableOverlayMats.push(mat);
        }
      }

      for (const at of attackableTiles) {
        addInteriorPad(at.x, at.y, this.overlayAttackMat, 0.8, 0.032, 11);
      }

      for (const dm of demolishableTiles) {
        addInteriorPad(dm.x, dm.y, this.overlayDemolishMat, 0.82, 0.036, 12);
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
          let maxElev = tileElev;
          for (let dy = 0; dy <= 1; dy++) {
            for (let dx = 0; dx <= 1; dx++) {
              const tx = hoveredTile.x + dx;
              const ty = hoveredTile.y + dy;
              if (tx >= 0 && tx < this.cols && ty >= 0 && ty < this.rows) {
                maxElev = Math.max(maxElev, this.getTileElevation(tx, ty));
              }
            }
          }
          this.deployGhost2x2Mesh.position.set(gwx, maxElev + 0.07, gwz);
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

  public update(elapsed: number, cameraYaw?: number, cameraPitch?: number): void {
    if (cameraYaw !== undefined && cameraPitch !== undefined) {
      this.lastCameraYaw = cameraYaw;
      this.lastCameraPitch = cameraPitch;
      this.syncBoardCamera(cameraYaw, cameraPitch);
    }
    const t = this.reducedMotion ? 0 : elapsed;

    if (this.reachableOverlayMats.length > 0) {
      // Subtle ~2.0s sine pulse on the continuous movement perimeter highlight
      const pulse = this.reducedMotion
        ? 0.96
        : 0.78 + 0.22 * (0.5 + 0.5 * Math.sin(elapsed * Math.PI));
      for (const m of this.reachableOverlayMats) {
        m.opacity = pulse;
      }
    }

    const riverFx = getTileAmbientFx('river', this.atmosphere);
    for (const mat of this.riverShaderMats) {
      mat.uniforms.uTime.value = t;
      if (mat.uniforms.uShimmerSpeed) {
        mat.uniforms.uShimmerSpeed.value = riverFx ? riverFx.speed : 0;
      }
      if (mat.uniforms.uShimmerOpacity) {
        mat.uniforms.uShimmerOpacity.value = riverFx ? riverFx.opacity : 0;
      }
    }

    const epFx = getTileAmbientFx('exchange_point', this.atmosphere);
    for (const ev of this.exchangeVisuals.values()) {
      if (this.reducedMotion || !epFx) {
        ev.pulseMesh.scale.setScalar(1);
        ev.pulseMat.opacity = epFx ? epFx.opacity * 0.85 : 0.16;
        ev.beaconGroup.position.y = ev.beaconBaseY;
      } else {
        const wave = 0.5 + 0.5 * Math.sin(elapsed * 2.2 * epFx.speed);
        ev.pulseMesh.scale.setScalar(0.92 + wave * 0.16);
        ev.pulseMat.opacity = 0.16 + wave * epFx.opacity;
        ev.holoRing.rotation.y = elapsed * 0.48 * epFx.speed;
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

    const steamFx = getTileAmbientFx('hazard_server_vent', this.atmosphere);
    for (const vp of this.ventParticles) {
      if (!steamFx || (vp.isExtra && this.lowFx)) {
        vp.mesh.visible = false;
        continue;
      }
      vp.mesh.visible = true;
      const effectiveSpeed = vp.speed * (steamFx.speed / 0.75);
      const cycle = this.reducedMotion ? 0.35 : (elapsed * effectiveSpeed + vp.phase) % 1;
      vp.mesh.position.set(
        vp.baseX + vp.driftX * cycle,
        0.05 + cycle * 0.68,
        vp.baseZ + vp.driftZ * cycle
      );
      vp.mesh.scale.setScalar(0.58 + cycle * 1.05);
      const m = vp.mesh.material as THREE.MeshBasicMaterial;
      m.opacity = Math.sin(cycle * Math.PI) * Math.min(0.4, steamFx.opacity * 1.25);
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
    this.reachableOverlayMats = [];
    if (this.hoverBracketMesh) this.hoverBracketMesh.visible = false;
    this.deployGhost1x1Mesh.visible = false;
    this.deployGhost2x2Mesh.visible = false;
    this.lastTileOverlaysSig = '';
    this.lastPathOverlaySig = '';
  }

  private clearTerrain(): void {
    this.clearOverlays();
    const clearGrp = (g: THREE.Group) => {
      g.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh) {
          obj.dispose();
        }
      });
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
    this.activeRiverBedGeo = null;
    this.activeRiverBedMat = null;
    this.activeRiverWaterGeo = null;
    this.activeRiverWaterMat = null;
    this.exchangeVisuals.clear();
    this.flankStrips = [];
    this.ventParticles = [];
    this.cableSparks = [];
    this.candleBars = [];
    this.riftRings = [];
    this.swayTrees = [];
    this.rubbleLeds = [];
    this.highGroundVisuals = [];
    this.highGroundPickMeshes = [];
    this.uprightTileVisuals = [];
    this.propFactory?.dispose();
    this.propFactory = null;
    this.northPoleBridge3dMeshes = [];
    this.npContactShadowTex = null;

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
    this.overlayDemolishMat.dispose();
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
    for (const tex of this.hgWallTexCache.values()) {
      tex.dispose();
    }
    this.hgWallTexCache.clear();
    for (const tex of this.textureCache.values()) {
      tex.dispose();
    }
    this.textureCache.clear();
  }
}
