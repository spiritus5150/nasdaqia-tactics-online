/**
 * Nasdaqia Tactics Online v1.1 — 2.5D Living Perimeter Diorama Props Builder
 *
 * Frames the floating 3D tabletop slab with rich, animated, stylized 2.5D
 * perimeter props & iconic landmark silhouettes tailored to ALL 9 canonical
 * boards. Enforces strict standee sightline & contrast guardrails:
 * - South rim props stay low (`y <= 0.68`) so front-row standees never clip.
 * - Structural bases/facades stay desaturated cool/warm neutral slate/stone/
 *   marble so all 11 locked rimless standee colors retain maximum chroma pop.
 * - Saturated accents stay contained to crisp small diegetic details (tickers,
 *   LEDs, cleanroom glass bays, bronze/gold monuments, wireframe arches).
 * - Full `reducedMotion` & `lowFx` tier support with zero-leak `dispose()`.
 */

import * as THREE from 'three';
import { assetUrl } from '../core/dataLoader';
import { normalizeMapId } from '../core/seasonal';
import { computeEntityRenderOrder } from './depthSort';
import { HOLIDAY_V11_HERO_IDS } from './holidayV11Assets';
import { ProceduralPropFactory, hasProceduralProp3D } from './ProceduralProps3D';

type Disposable = { dispose: () => void };

export type MasterV3HeroId =
  | 'dc_prop_cooling_tower'
  | 'gs_prop_garage_bay'
  | 'ss_prop_strip_sign'
  | 'ac_prop_courthouse_facade'
  | 'cc_prop_clock_tower'
  | 'ipo_prop_bell_podium'
  | 'ff_prop_foundry_chimney'
  | 'mp_prop_holo_arch'
  | 'ws_prop_charging_bull';

const MASTER_V3_HERO_IDS: ReadonlySet<string> = new Set<MasterV3HeroId>([
  'dc_prop_cooling_tower',
  'gs_prop_garage_bay',
  'ss_prop_strip_sign',
  'ac_prop_courthouse_facade',
  'cc_prop_clock_tower',
  'ipo_prop_bell_podium',
  'ff_prop_foundry_chimney',
  'mp_prop_holo_arch',
  'ws_prop_charging_bull',
]);

export type HolidayV11HeroId = 'cv_prop_lamppost_arch' | 'pe_prop_victorian_lamp';

export type BlenderPerimeterAssetId =
  | HolidayV11HeroId
  | 'prop_hq_tower_a'
  | 'prop_hq_tower_b'
  | 'prop_ticker_pylon'
  | 'prop_streetlight'
  | 'prop_retaining_wall'
  | 'prop_hedge_bench'
  | 'prop_ev_shuttle'
  | 'prop_ev_charger'
  | 'xmas_prop_plaza_tree'
  | 'xmas_prop_hq_tower'
  | 'xmas_prop_streetlight'
  | 'xmas_prop_snowbank'
  | 'xmas_prop_arch_gate'
  | 'nye_prop_countdown_tower'
  | 'nye_prop_light_arch'
  | 'nye_prop_champagne_table'
  | 'nye_prop_firework_burst'
  | 'nye_prop_marquee_2027'
  | 'np_prop_aurora_tree'
  | 'np_prop_igloo_vault'
  | 'np_prop_north_pole_sign'
  | 'np_prop_sleigh_dock'
  | 'np_prop_snowman_trader'
  | MasterV3HeroId;

interface BlenderPropSpec {
  /** Normalized top opaque Y in 512x512 iso_25d cutout (0 = top) */
  topY: number;
  /** Normalized bottom opaque Y in 512x512 iso_25d cutout (1 = bottom) */
  bottomY: number;
  /** Ground footprint center Y from perimeter_manifest.json */
  anchorY: number;
  /** Contact shadow half-width multiplier relative to card size */
  shadowRx: number;
  /** Contact shadow half-depth multiplier relative to card size */
  shadowRz: number;
  /** Optional subtle Night-mode bloom glow node in normalized cutout coords */
  nightGlow?: {
    nx: number;
    ny: number;
    color: string;
    radius: number;
    opacity: number;
  };
}

const BLENDER_PERIMETER_SPECS: Readonly<Record<BlenderPerimeterAssetId, BlenderPropSpec>> = {
  prop_hq_tower_a: { topY: 34 / 512, bottomY: 455 / 512, anchorY: 0.72, shadowRx: 0.34, shadowRz: 0.28 },
  prop_hq_tower_b: { topY: 98 / 512, bottomY: 446 / 512, anchorY: 0.7, shadowRx: 0.34, shadowRz: 0.28 },
  prop_ticker_pylon: {
    topY: 99 / 512,
    bottomY: 429 / 512,
    anchorY: 0.74,
    shadowRx: 0.2,
    shadowRz: 0.16,
    nightGlow: { nx: 0.48, ny: 0.41, color: '#38bdf8', radius: 0.14, opacity: 0.34 },
  },
  prop_streetlight: {
    topY: 119 / 512,
    bottomY: 418 / 512,
    anchorY: 0.78,
    shadowRx: 0.16,
    shadowRz: 0.16,
    nightGlow: { nx: 0.61, ny: 0.29, color: '#fef08a', radius: 0.14, opacity: 0.44 },
  },
  prop_retaining_wall: { topY: 125 / 512, bottomY: 393 / 512, anchorY: 0.62, shadowRx: 0.36, shadowRz: 0.2 },
  prop_hedge_bench: { topY: 133 / 512, bottomY: 400 / 512, anchorY: 0.6, shadowRx: 0.38, shadowRz: 0.22 },
  prop_ev_shuttle: { topY: 121 / 512, bottomY: 388 / 512, anchorY: 0.62, shadowRx: 0.36, shadowRz: 0.22 },
  prop_ev_charger: {
    topY: 125 / 512,
    bottomY: 419 / 512,
    anchorY: 0.64,
    shadowRx: 0.34,
    shadowRz: 0.22,
    nightGlow: { nx: 0.5, ny: 0.46, color: '#38bdf8', radius: 0.16, opacity: 0.24 },
  },
  xmas_prop_plaza_tree: {
    topY: 114 / 512,
    bottomY: 453 / 512,
    anchorY: 0.74,
    shadowRx: 0.32,
    shadowRz: 0.28,
    nightGlow: { nx: 0.5, ny: 0.25, color: '#fef08a', radius: 0.13, opacity: 0.52 },
  },
  xmas_prop_hq_tower: { topY: 34 / 512, bottomY: 455 / 512, anchorY: 0.72, shadowRx: 0.34, shadowRz: 0.28 },
  xmas_prop_streetlight: {
    topY: 119 / 512,
    bottomY: 418 / 512,
    anchorY: 0.78,
    shadowRx: 0.16,
    shadowRz: 0.16,
    nightGlow: { nx: 0.61, ny: 0.29, color: '#fef08a', radius: 0.15, opacity: 0.48 },
  },
  xmas_prop_snowbank: { topY: 169 / 512, bottomY: 376 / 512, anchorY: 0.56, shadowRx: 0.34, shadowRz: 0.22 },
  xmas_prop_arch_gate: { topY: 81 / 512, bottomY: 428 / 512, anchorY: 0.68, shadowRx: 0.32, shadowRz: 0.18 },
  nye_prop_countdown_tower: {
    topY: 111 / 512,
    bottomY: 439 / 512,
    anchorY: 0.78,
    shadowRx: 0.28,
    shadowRz: 0.24,
    nightGlow: { nx: 0.5, ny: 0.27, color: '#f7c468', radius: 0.16, opacity: 0.55 },
  },
  nye_prop_light_arch: {
    topY: 81 / 512,
    bottomY: 431 / 512,
    anchorY: 0.72,
    shadowRx: 0.34,
    shadowRz: 0.2,
    nightGlow: { nx: 0.5, ny: 0.28, color: '#fbbf24', radius: 0.18, opacity: 0.44 },
  },
  nye_prop_champagne_table: {
    topY: 84 / 512,
    bottomY: 427 / 512,
    anchorY: 0.74,
    shadowRx: 0.26,
    shadowRz: 0.24,
  },
  nye_prop_firework_burst: {
    topY: 111 / 512,
    bottomY: 450 / 512,
    anchorY: 0.78,
    shadowRx: 0.26,
    shadowRz: 0.24,
    nightGlow: { nx: 0.5, ny: 0.32, color: '#fde047', radius: 0.2, opacity: 0.58 },
  },
  nye_prop_marquee_2027: {
    topY: 113 / 512,
    bottomY: 415 / 512,
    anchorY: 0.7,
    shadowRx: 0.36,
    shadowRz: 0.2,
    nightGlow: { nx: 0.5, ny: 0.44, color: '#f7c468', radius: 0.2, opacity: 0.48 },
  },
  np_prop_aurora_tree: {
    topY: 45 / 512,
    bottomY: 334 / 512,
    anchorY: 0.61,
    shadowRx: 0.28,
    shadowRz: 0.24,
    nightGlow: { nx: 0.5, ny: 0.26, color: '#2dd4bf', radius: 0.16, opacity: 0.52 },
  },
  np_prop_igloo_vault: {
    topY: 151 / 512,
    bottomY: 371 / 512,
    anchorY: 0.67,
    shadowRx: 0.34,
    shadowRz: 0.24,
    nightGlow: { nx: 0.5, ny: 0.54, color: '#f59e0b', radius: 0.14, opacity: 0.36 },
  },
  np_prop_north_pole_sign: {
    topY: 86 / 512,
    bottomY: 323 / 512,
    anchorY: 0.59,
    shadowRx: 0.2,
    shadowRz: 0.16,
    nightGlow: { nx: 0.5, ny: 0.26, color: '#f59e0b', radius: 0.13, opacity: 0.46 },
  },
  np_prop_sleigh_dock: {
    topY: 148 / 512,
    bottomY: 366 / 512,
    anchorY: 0.66,
    shadowRx: 0.38,
    shadowRz: 0.22,
    nightGlow: { nx: 0.5, ny: 0.45, color: '#fbbf24', radius: 0.16, opacity: 0.32 },
  },
  np_prop_snowman_trader: {
    topY: 52 / 512,
    bottomY: 322 / 512,
    anchorY: 0.59,
    shadowRx: 0.22,
    shadowRz: 0.18,
  },
  ac_prop_courthouse_facade: { topY: 60 / 512, bottomY: 385 / 512, anchorY: 0.6123, shadowRx: 0.306, shadowRz: 0.223 },
  cc_prop_clock_tower: { topY: 0, bottomY: 397 / 512, anchorY: 0.6048, shadowRx: 0.345, shadowRz: 0.251 },
  dc_prop_cooling_tower: { topY: 73 / 512, bottomY: 396 / 512, anchorY: 0.6346, shadowRx: 0.345, shadowRz: 0.251 },
  ff_prop_foundry_chimney: { topY: 64 / 512, bottomY: 397 / 512, anchorY: 0.6323, shadowRx: 0.345, shadowRz: 0.251 },
  gs_prop_garage_bay: { topY: 66 / 512, bottomY: 399 / 512, anchorY: 0.6362, shadowRx: 0.352, shadowRz: 0.256 },
  ipo_prop_bell_podium: { topY: 75 / 512, bottomY: 382 / 512, anchorY: 0.6142, shadowRx: 0.296, shadowRz: 0.215 },
  mp_prop_holo_arch: { topY: 61 / 512, bottomY: 376 / 512, anchorY: 0.599, shadowRx: 0.273, shadowRz: 0.199 },
  ss_prop_strip_sign: { topY: 85 / 512, bottomY: 371 / 512, anchorY: 0.6017, shadowRx: 0.256, shadowRz: 0.186 },
  ws_prop_charging_bull: { topY: 169 / 512, bottomY: 370 / 512, anchorY: 0.6363, shadowRx: 0.261, shadowRz: 0.19 },
  cv_prop_lamppost_arch: {
    topY: 137 / 512,
    bottomY: 429 / 512,
    anchorY: 0.5527,
    shadowRx: 0.28,
    shadowRz: 0.2,
    nightGlow: { nx: 0.5, ny: 0.34, color: '#fbbf24', radius: 0.18, opacity: 0.44 },
  },
  pe_prop_victorian_lamp: {
    topY: 133 / 512,
    bottomY: 427 / 512,
    anchorY: 0.5469,
    shadowRx: 0.28,
    shadowRz: 0.2,
    nightGlow: { nx: 0.5, ny: 0.34, color: '#fbbf24', radius: 0.18, opacity: 0.46 },
  },
};

interface BlenderPropVisual {
  assetId: BlenderPerimeterAssetId;
  worldX: number;
  worldZ: number;
  isStationary3d?: boolean;
  isoPivot: THREE.Group;
  isoMesh: THREE.Object3D;
  haloMesh?: THREE.Mesh;
  topMesh: THREE.Mesh;
  topMat: THREE.MeshBasicMaterial;
  topTexBound: boolean;
}

interface TrackMover {
  obj: THREE.Object3D;
  path: Array<{ x: number; z: number }>;
  progress: number;
  speed: number;
  y: number;
}

interface LinearShuttle {
  obj: THREE.Object3D;
  axis: 'x' | 'z';
  min: number;
  max: number;
  baseY: number;
  phase: number;
  speed: number;
}

interface SwayItem {
  obj: THREE.Object3D;
  phase: number;
  amp: number;
  speed: number;
}

interface BlinkLed {
  mat: THREE.MeshBasicMaterial;
  phase: number;
  speed: number;
  baseColor: THREE.Color;
  dimColor: THREE.Color;
  duty: number;
}

interface ScrollTexture {
  tex: THREE.CanvasTexture;
  speedX: number;
  speedY?: number;
}

interface BobRotator {
  obj: THREE.Object3D;
  baseY: number;
  bobAmp: number;
  bobSpeed: number;
  rotSpeedY: number;
  rotSpeedX: number;
  phase: number;
}

interface DriftMote {
  mesh: THREE.Mesh;
  baseX: number;
  baseY: number;
  baseZ: number;
  phase: number;
  speed: number;
  radius: number;
  riseHeight: number;
}

interface SteamPlume {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  baseX: number;
  baseY: number;
  baseZ: number;
  phase: number;
  speed: number;
  riseHeight: number;
  baseScale: number;
}

interface PulseMat {
  mat: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
  phase: number;
  speed: number;
  min: number;
  max: number;
  isEmissive: boolean;
}

export class PropsBuilder {
  public readonly group = new THREE.Group();
  private readonly maxAnisotropy: number;
  private readonly onTextureReady?: (tex: THREE.Texture) => void;
  private readonly texLoader = new THREE.TextureLoader();
  private readonly perimeterTexCache = new Map<string, THREE.Texture>();

  private builtKey = '';
  private reducedMotion = false;
  private lowFx = false;
  private disposed = false;
  private lastCameraYaw = -0.22;
  private lastCameraPitch = 0.56;

  private resources: Disposable[] = [];
  private fxOnlyObjects: THREE.Object3D[] = [];
  private blenderProps: BlenderPropVisual[] = [];
  private propFactory = new ProceduralPropFactory();
  private movers: TrackMover[] = [];
  private shuttles: LinearShuttle[] = [];
  private sways: SwayItem[] = [];
  private leds: BlinkLed[] = [];
  private scrollTexes: ScrollTexture[] = [];
  private bobRotators: BobRotator[] = [];
  private motes: DriftMote[] = [];
  private steamPlumes: SteamPlume[] = [];
  private pulseMats: PulseMat[] = [];
  private shaderMats: THREE.ShaderMaterial[] = [];
  private swingBellPivot: THREE.Object3D | null = null;
  private ringPulses: Array<{ mesh: THREE.Mesh; baseY: number; span: number; phase: number; speed: number }> = [];

  constructor(maxAnisotropy = 4, onTextureReady?: (tex: THREE.Texture) => void) {
    this.maxAnisotropy = Math.min(Math.max(1, maxAnisotropy), 8);
    this.onTextureReady = onTextureReady;
  }

  public setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  public setLowFx(lowFx: boolean): void {
    if (this.lowFx === lowFx) return;
    this.lowFx = lowFx;
    for (const obj of this.fxOnlyObjects) {
      obj.visible = !lowFx;
    }
  }

  public rebuildIfNeeded(params: {
    mapId: string;
    cols: number;
    rows: number;
    isNight: boolean;
    lowFx: boolean;
  }): void {
    const { cols, rows, isNight, lowFx } = params;
    const mapId = normalizeMapId(params.mapId);
    const key = `${mapId}|${cols}x${rows}|${isNight ? 'N' : 'D'}`;
    if (key === this.builtKey) {
      this.setLowFx(lowFx);
      return;
    }
    this.lowFx = lowFx;
    this.builtKey = key;

    this.clear();

    const halfW = cols / 2;
    const halfD = rows / 2;

    switch (mapId) {
      case 'small_silicon_strip':
        this.buildSiliconStrip(halfW, halfD, isNight);
        break;
      case 'small_data_center_bridges':
        this.buildDataCenterBridges(halfW, halfD, isNight);
        break;
      case 'small_garage_startup':
        this.buildGarageStartup(halfW, halfD, isNight);
        break;
      case 'small_christmas_village':
        this.buildChristmasVillage(halfW, halfD, isNight);
        break;
      case 'medium_ipo_trading_floor':
        this.buildIpoTradingFloor(halfW, halfD, isNight);
        break;
      case 'medium_antitrust_canyon':
        this.buildAntitrustCanyon(halfW, halfD, isNight);
        break;
      case 'medium_cloud_campus':
        this.buildCloudCampus(halfW, halfD, isNight);
        break;
      case 'medium_polar_express_depot':
        this.buildPolarExpressDepot(halfW, halfD, isNight);
        break;
      case 'medium_new_years_2027':
        this.buildNewYearsPlaza(halfW, halfD, isNight);
        break;
      case 'large_wall_street_corridor':
        this.buildWallStreetCorridor(halfW, halfD, isNight);
        break;
      case 'large_fab_foundry':
        this.buildFabFoundry(halfW, halfD, isNight);
        break;
      case 'large_metaverse_plaza':
        this.buildMetaversePlaza(halfW, halfD, isNight);
        break;
      case 'large_north_pole':
        this.buildNorthPoleArena(halfW, halfD, isNight);
        break;
      default:
        this.buildSiliconStrip(halfW, halfD, isNight);
        break;
    }

    this.addHeroShowcase(mapId, halfW, halfD, isNight);
    this.syncBlenderPropCamera(this.lastCameraYaw, this.lastCameraPitch);

    for (const obj of this.fxOnlyObjects) {
      obj.visible = !this.lowFx;
    }
  }

  public update(
    dt: number,
    elapsed: number,
    cameraYaw = this.lastCameraYaw,
    cameraPitch = this.lastCameraPitch
  ): void {
    const clampedDt = Math.min(Math.max(dt, 0), 0.1);
    const anim = !this.reducedMotion;
    const t = anim ? elapsed : 0;

    this.lastCameraYaw = cameraYaw;
    this.lastCameraPitch = cameraPitch;
    this.syncBlenderPropCamera(cameraYaw, cameraPitch);

    for (const sm of this.shaderMats) {
      sm.uniforms.uTime.value = t;
    }

    if (anim) {
      for (const st of this.scrollTexes) {
        st.tex.offset.x = (st.tex.offset.x + st.speedX * clampedDt) % 1;
        if (st.speedY) st.tex.offset.y = (st.tex.offset.y + st.speedY * clampedDt) % 1;
      }

      for (const mv of this.movers) {
        if (mv.path.length < 2) continue;
        mv.progress = (mv.progress + mv.speed * clampedDt) % 1;
        const n = mv.path.length;
        const scaled = mv.progress * n;
        const idx = Math.floor(scaled) % n;
        const next = (idx + 1) % n;
        const f = scaled - Math.floor(scaled);
        const a = mv.path[idx];
        const b = mv.path[next];
        const px = a.x + (b.x - a.x) * f;
        const pz = a.z + (b.z - a.z) * f;
        mv.obj.position.set(px, mv.y, pz);
        mv.obj.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
      }

      for (const sh of this.shuttles) {
        const wave = 0.5 + 0.5 * Math.sin(elapsed * sh.speed + sh.phase);
        const val = sh.min + (sh.max - sh.min) * wave;
        if (sh.axis === 'x') {
          sh.obj.position.set(val, sh.baseY, sh.obj.position.z);
        } else {
          sh.obj.position.set(sh.obj.position.x, sh.baseY, val);
        }
      }

      for (const sw of this.sways) {
        sw.obj.rotation.z = Math.sin(elapsed * sw.speed + sw.phase) * sw.amp;
        sw.obj.rotation.x = Math.cos(elapsed * sw.speed * 0.78 + sw.phase) * (sw.amp * 0.55);
      }

      for (const led of this.leds) {
        const on = Math.sin(elapsed * led.speed + led.phase) > 1 - led.duty * 2;
        led.mat.color.copy(on ? led.baseColor : led.dimColor);
      }

      for (const br of this.bobRotators) {
        br.obj.position.y = br.baseY + Math.sin(elapsed * br.bobSpeed + br.phase) * br.bobAmp;
        br.obj.rotation.y = elapsed * br.rotSpeedY + br.phase;
        if (br.rotSpeedX !== 0) {
          br.obj.rotation.x = elapsed * br.rotSpeedX + br.phase * 0.7;
        }
      }

      if (this.swingBellPivot) {
        this.swingBellPivot.rotation.z = Math.sin(elapsed * 1.65) * 0.16;
      }

      if (!this.lowFx) {
        for (const m of this.motes) {
          const ang = elapsed * m.speed + m.phase;
          const cyc = (elapsed * m.speed * 0.35 + m.phase * 0.17) % 1;
          m.mesh.position.set(
            m.baseX + Math.cos(ang) * m.radius,
            m.baseY + cyc * m.riseHeight,
            m.baseZ + Math.sin(ang * 0.85) * m.radius
          );
          m.mesh.rotation.x = ang * 1.4;
          m.mesh.rotation.z = ang * 0.9;
        }

        for (const sp of this.steamPlumes) {
          const cyc = (elapsed * sp.speed + sp.phase) % 1;
          sp.mesh.position.set(
            sp.baseX + Math.sin(elapsed * 0.9 + sp.phase * 6) * 0.16,
            sp.baseY + cyc * sp.riseHeight,
            sp.baseZ + Math.cos(elapsed * 0.7 + sp.phase * 4) * 0.12
          );
          sp.mesh.scale.setScalar(sp.baseScale * (0.65 + cyc * 1.45));
          sp.mat.opacity = Math.sin(cyc * Math.PI) * 0.24;
        }
      }

      for (const pm of this.pulseMats) {
        const w = 0.5 + 0.5 * Math.sin(elapsed * pm.speed + pm.phase);
        const v = pm.min + (pm.max - pm.min) * w;
        if (pm.isEmissive && pm.mat instanceof THREE.MeshStandardMaterial) {
          pm.mat.emissiveIntensity = v;
        } else {
          pm.mat.opacity = v;
        }
      }

      for (const rp of this.ringPulses) {
        const cyc = (elapsed * rp.speed + rp.phase) % 1;
        rp.mesh.position.y = rp.baseY + cyc * rp.span;
        const mat = rp.mesh.material as THREE.MeshBasicMaterial;
        mat.opacity = Math.sin(cyc * Math.PI) * 0.55;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Shared Helpers
  // ---------------------------------------------------------------------------

  private track<T extends Disposable>(res: T): T {
    this.resources.push(res);
    return res;
  }

  private addFxOnly<T extends THREE.Object3D>(obj: T): T {
    this.fxOnlyObjects.push(obj);
    obj.visible = !this.lowFx;
    return obj;
  }

  private makeStdMat(
    color: string,
    opts?: {
      roughness?: number;
      metalness?: number;
      emissive?: string;
      emissiveIntensity?: number;
      transparent?: boolean;
      opacity?: number;
      flatShading?: boolean;
      side?: THREE.Side;
      map?: THREE.Texture;
    }
  ): THREE.MeshStandardMaterial {
    return this.track(
      new THREE.MeshStandardMaterial({
        color,
        roughness: opts?.roughness ?? 0.68,
        metalness: opts?.metalness ?? 0.16,
        ...(opts?.emissive ? { emissive: new THREE.Color(opts.emissive) } : {}),
        emissiveIntensity: opts?.emissiveIntensity ?? 0,
        transparent: opts?.transparent ?? false,
        opacity: opts?.opacity ?? 1,
        flatShading: opts?.flatShading ?? false,
        side: opts?.side ?? THREE.FrontSide,
        ...(opts?.map ? { map: opts.map } : {}),
      })
    );
  }

  private makeBasicMat(
    color: string,
    opts?: {
      transparent?: boolean;
      opacity?: number;
      map?: THREE.Texture;
      depthWrite?: boolean;
      blending?: THREE.Blending;
      side?: THREE.Side;
      toneMapped?: boolean;
    }
  ): THREE.MeshBasicMaterial {
    return this.track(
      new THREE.MeshBasicMaterial({
        color,
        transparent: opts?.transparent ?? false,
        opacity: opts?.opacity ?? 1,
        ...(opts?.map ? { map: opts.map } : {}),
        depthWrite: opts?.depthWrite ?? true,
        blending: opts?.blending ?? THREE.NormalBlending,
        side: opts?.side ?? THREE.FrontSide,
        toneMapped: opts?.toneMapped ?? true,
      })
    );
  }

  /** Bloom-ready emissive basic material for neon trims, illuminated windows, and beacons */
  private makeGlowMat(
    color: string,
    opacity = 0.95,
    opts?: { additive?: boolean; side?: THREE.Side }
  ): THREE.MeshBasicMaterial {
    return this.makeBasicMat(color, {
      transparent: opacity < 1 || Boolean(opts?.additive),
      opacity,
      depthWrite: !opts?.additive && opacity >= 0.99,
      blending: opts?.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: opts?.side ?? THREE.FrontSide,
      toneMapped: false,
    });
  }

  private contactShadowTex: THREE.CanvasTexture | null = null;

  /** Soft dark grounding ellipse beneath hero 2.5D props so silhouettes pop cleanly off the apron */
  private addContactShadow(
    x: number,
    y: number,
    z: number,
    rx: number,
    rz: number,
    opacity = 0.42
  ): void {
    if (!this.contactShadowTex) {
      this.contactShadowTex = this.makeCanvasTex(64, 64, (ctx, w, h) => {
        const g = ctx.createRadialGradient(w / 2, h / 2, w * 0.08, w / 2, h / 2, w * 0.5);
        g.addColorStop(0, 'rgba(2, 6, 14, 0.88)');
        g.addColorStop(0.58, 'rgba(2, 6, 14, 0.45)');
        g.addColorStop(1, 'rgba(2, 6, 14, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      });
    }
    const geo = this.track(new THREE.PlaneGeometry(rx * 2, rz * 2));
    geo.rotateX(-Math.PI / 2);
    const mat = this.makeBasicMat('#000000', {
      map: this.contactShadowTex,
      transparent: true,
      opacity,
      depthWrite: false,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y + 0.008, z);
    this.group.add(m);
  }

  private glowHaloTex: THREE.CanvasTexture | null = null;

  private getGlowHaloTex(): THREE.CanvasTexture {
    if (!this.glowHaloTex) {
      this.glowHaloTex = this.makeCanvasTex(64, 64, (ctx, w, h) => {
        const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w * 0.5);
        g.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
        g.addColorStop(0.35, 'rgba(255, 255, 255, 0.55)');
        g.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      });
    }
    return this.glowHaloTex;
  }

  private loadPerimeterTex(
    view: 'iso_25d' | 'topdown',
    assetId: BlenderPerimeterAssetId
  ): THREE.Texture {
    const cacheKey = `${view}|${assetId}`;
    const cached = this.perimeterTexCache.get(cacheKey);
    if (cached) return cached;

    const relDir = MASTER_V3_HERO_IDS.has(assetId)
      ? 'assets/tiles/master_v3'
      : HOLIDAY_V11_HERO_IDS.has(assetId)
        ? 'assets/tiles/holiday_v1_1'
        : 'assets/perimeter';
    const tex = this.texLoader.load(
      assetUrl(`${relDir}/${view}/${assetId}.webp`),
      (loaded) => {
        if (this.disposed) {
          loaded.dispose();
          return;
        }
        loaded.needsUpdate = true;
        this.onTextureReady?.(loaded);
      }
    );
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = this.maxAnisotropy;
    this.perimeterTexCache.set(cacheKey, tex);
    return tex;
  }

  /**
   * Places a Blender Cycles 2.5D perimeter prop cutout (`public/assets/perimeter/iso_25d/*.webp`)
   * with exact manifest bottom-pixel grounding, soft contact shadow, Day/Night tinting,
   * optional Night bloom halo, South-rim height safety clamp (`y <= 0.68`), and automatic
   * lazy Top-Down overhead swap when the camera enters `top_down` mode.
   */
  private addBlenderProp(opts: {
    assetId: BlenderPerimeterAssetId;
    x: number;
    z: number;
    size: number;
    isNight: boolean;
    yBase?: number;
    flipX?: boolean;
    topRotY?: number;
    dayTint?: string;
    nightTint?: string;
    southCapY?: number;
    topSize?: number;
  }): void {
    const yBase = opts.yBase ?? -0.075;
    // Board-stationary 3D model for diamond-padded master_v3 & holiday_v1_1 hero props
    if (hasProceduralProp3D(opts.assetId)) {
      const prop3d = this.propFactory.build(opts.assetId, opts.isNight);
      if (prop3d) {
        const sr = this.propFactory.getShadowRadii(opts.assetId);
        let scale3d = opts.size * 0.62;
        if (opts.southCapY !== undefined) {
          const maxH = Math.max(0.45, opts.southCapY - yBase);
          scale3d = Math.min(scale3d, maxH);
        }
        prop3d.scale.setScalar(scale3d);

        this.addContactShadow(
          opts.x,
          yBase,
          opts.z,
          sr.rx * scale3d * 1.15,
          sr.rz * scale3d * 1.15,
          opts.isNight ? 0.44 : 0.32
        );

        const drawOrder = Math.min(13, Math.max(2, Math.round(7 + opts.z * 0.25)));
        prop3d.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.renderOrder = drawOrder;
          }
        });

        const isoPivot = new THREE.Group();
        isoPivot.position.set(opts.x, yBase, opts.z);
        isoPivot.rotation.set(0, opts.flipX ? Math.PI : 0, 0);
        isoPivot.add(prop3d);
        this.group.add(isoPivot);

        const topSize = opts.topSize ?? Math.min(opts.size * 0.62, 2.4);
        const topGeo = this.track(new THREE.PlaneGeometry(topSize, topSize));
        topGeo.rotateX(-Math.PI / 2);
        const topTint = opts.isNight ? opts.nightTint ?? '#5f7596' : opts.dayTint ?? '#ffffff';
        const topMat = this.track(
          new THREE.MeshBasicMaterial({
            color: topTint,
            transparent: true,
            alphaTest: 0.14,
            depthWrite: true,
          })
        );
        const topMesh = new THREE.Mesh(topGeo, topMat);
        topMesh.position.set(opts.x, yBase + 0.028, opts.z);
        topMesh.rotation.y = opts.topRotY ?? (opts.flipX ? Math.PI : 0);
        topMesh.renderOrder = drawOrder;
        topMesh.visible = false;
        this.group.add(topMesh);

        this.blenderProps.push({
          assetId: opts.assetId,
          worldX: opts.x,
          worldZ: opts.z,
          isStationary3d: true,
          isoPivot,
          isoMesh: prop3d,
          topMesh,
          topMat,
          topTexBound: false,
        });
        return;
      }
    }

    const spec = BLENDER_PERIMETER_SPECS[opts.assetId];
    let effSize = opts.size;

    // Enforce South-rim height guardrail (worst-case eye_level pitch=1.02 -> sin(1.02) ≈ 0.855)
    if (opts.southCapY !== undefined) {
      const opaqueFrac = Math.max(0.15, spec.bottomY - spec.topY);
      const maxAllowed = (opts.southCapY - yBase) / (opaqueFrac * 0.855);
      effSize = Math.min(effSize, Math.max(0.45, maxAllowed));
    }

    // Soft grounding ellipse directly under the footprint center (x, yBase, z)
    this.addContactShadow(
      opts.x,
      yBase,
      opts.z,
      spec.shadowRx * effSize,
      spec.shadowRz * effSize,
      opts.isNight ? 0.48 : 0.36
    );

    const tint = opts.isNight
      ? opts.nightTint ?? '#5f7596'
      : opts.dayTint ?? '#ffffff';

    // 1. Camera-facing 2.5D Cycles cutout (`iso_25d`)
    const isoTex = this.loadPerimeterTex('iso_25d', opts.assetId);
    const isoGeo = this.track(new THREE.PlaneGeometry(effSize, effSize));
    // Shift geometry up so bottommost opaque pixel sits at y_local = 0 (ZERO apron clipping!)
    isoGeo.translate(0, (spec.bottomY - 0.5) * effSize, 0);

    const isoMat = this.track(
      new THREE.MeshBasicMaterial({
        map: isoTex,
        color: tint,
        transparent: true,
        alphaTest: 0.14,
        depthWrite: true,
        side: THREE.DoubleSide,
      })
    );
    const isoMesh = new THREE.Mesh(isoGeo, isoMat);
    if (opts.flipX) {
      isoMesh.scale.x = -1;
    }
    const drawOrder = Math.min(13, Math.max(2, Math.round(7 + opts.z * 0.25)));
    isoMesh.renderOrder = drawOrder;

    const isoPivot = new THREE.Group();
    isoPivot.position.set(opts.x, yBase + 0.002, opts.z);
    isoPivot.add(isoMesh);

    // Subtle Night-mode bloom accent glow (lamp head / ticker screen / star topper; hidden in lowFx)
    let haloMesh: THREE.Mesh | undefined;
    if (opts.isNight && spec.nightGlow) {
      const ng = spec.nightGlow;
      const haloGeo = this.track(new THREE.PlaneGeometry(effSize * ng.radius * 2, effSize * ng.radius * 2));
      const haloMat = this.makeBasicMat(ng.color, {
        map: this.getGlowHaloTex(),
        transparent: true,
        opacity: ng.opacity,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const halo = new THREE.Mesh(haloGeo, haloMat);
      const localX = (ng.nx - 0.5) * effSize * (opts.flipX ? -1 : 1);
      const localY = (spec.bottomY - ng.ny) * effSize;
      halo.position.set(localX, localY, 0.03);
      halo.renderOrder = drawOrder + 1;
      haloMesh = halo;
      this.addFxOnly(halo);
      isoPivot.add(halo);
    }

    this.group.add(isoPivot);

    // 2. Overhead Top-Down Cycles cutout (`topdown`, lazily bound only when camera enters Top-Down!)
    const topSize = opts.topSize ?? Math.min(effSize * 0.62, 2.4);
    const topGeo = this.track(new THREE.PlaneGeometry(topSize, topSize));
    topGeo.rotateX(-Math.PI / 2);
    const topMat = this.track(
      new THREE.MeshBasicMaterial({
        color: tint,
        transparent: true,
        alphaTest: 0.14,
        depthWrite: true,
      })
    );
    const topMesh = new THREE.Mesh(topGeo, topMat);
    topMesh.position.set(opts.x, yBase + 0.028, opts.z);
    topMesh.rotation.y = opts.topRotY ?? (opts.flipX ? Math.PI : 0);
    topMesh.renderOrder = drawOrder;
    topMesh.visible = false;
    this.group.add(topMesh);

    this.blenderProps.push({
      assetId: opts.assetId,
      worldX: opts.x,
      worldZ: opts.z,
      isStationary3d: false,
      isoPivot,
      isoMesh,
      haloMesh,
      topMesh,
      topMat,
      topTexBound: false,
    });
  }

  private syncBlenderPropCamera(cameraYaw: number, cameraPitch: number): void {
    if (this.blenderProps.length === 0) return;
    const useTopDown = cameraPitch < 0.22;
    const tiltX = -Math.max(0, Math.PI / 2 - cameraPitch);

    for (const bp of this.blenderProps) {
      bp.isoPivot.visible = !useTopDown;
      bp.topMesh.visible = useTopDown;
      const dynOrder = computeEntityRenderOrder(bp.worldX, bp.worldZ, cameraYaw, -1);
      if (bp.isStationary3d) {
        bp.isoPivot.traverse((o) => {
          if (o instanceof THREE.Mesh) o.renderOrder = dynOrder;
        });
      } else {
        bp.isoMesh.renderOrder = dynOrder;
        if (bp.haloMesh) {
          bp.haloMesh.renderOrder = dynOrder + 1;
        }
        if (!useTopDown) {
          bp.isoPivot.rotation.order = 'YXZ';
          bp.isoPivot.rotation.y = cameraYaw;
          bp.isoPivot.rotation.x = tiltX;
        }
      }
      bp.topMesh.renderOrder = dynOrder;
      if (useTopDown && !bp.topTexBound) {
        bp.topTexBound = true;
        bp.topMat.map = this.loadPerimeterTex('topdown', bp.assetId);
        bp.topMat.needsUpdate = true;
      }
    }
  }

  private makeCanvasTex(
    w: number,
    h: number,
    draw: (ctx: CanvasRenderingContext2D, cw: number, ch: number) => void,
    repeatX = 1,
    repeatY = 1
  ): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (ctx) draw(ctx, w, h);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    if (repeatX !== 1 || repeatY !== 1) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
    }
    tex.needsUpdate = true;
    return this.track(tex);
  }

  /** Stepped architectural terrace apron wrapping outside the slab collar with glowing biome rim */
  private addPerimeterApron(
    halfW: number,
    halfD: number,
    marginSide: number,
    marginNorth: number,
    marginSouth: number,
    topColor: string,
    skirtColor: string,
    yTop = -0.075,
    thickness = 0.42,
    rimAccentHex?: string
  ): void {
    const outerW = halfW * 2 + marginSide * 2;
    const outerD = halfD * 2 + marginNorth + marginSouth;
    const centerZ = (marginSouth - marginNorth) * 0.5;
    const innerW = halfW * 2 + 0.68;
    const innerD = halfD * 2 + 0.68;

    const topMat = this.makeStdMat(topColor, { roughness: 0.74, metalness: 0.18 });
    const skirtMat = this.makeStdMat(skirtColor, { roughness: 0.84, metalness: 0.14 });

    // North strip
    const nDepth = marginNorth - 0.34;
    if (nDepth > 0.05) {
      const nGeo = this.track(new THREE.BoxGeometry(outerW, thickness, nDepth));
      const nMesh = new THREE.Mesh(nGeo, topMat);
      nMesh.position.set(0, yTop - thickness * 0.5, -halfD - 0.34 - nDepth * 0.5);
      nMesh.receiveShadow = true;
      this.group.add(nMesh);
    }
    // South strip
    const sDepth = marginSouth - 0.34;
    if (sDepth > 0.05) {
      const sGeo = this.track(new THREE.BoxGeometry(outerW, thickness, sDepth));
      const sMesh = new THREE.Mesh(sGeo, topMat);
      sMesh.position.set(0, yTop - thickness * 0.5, halfD + 0.34 + sDepth * 0.5);
      sMesh.receiveShadow = true;
      this.group.add(sMesh);
    }
    // West & East strips
    const sWidth = marginSide - 0.34;
    if (sWidth > 0.05) {
      const weGeo = this.track(new THREE.BoxGeometry(sWidth, thickness, innerD + 0.04));
      const wMesh = new THREE.Mesh(weGeo, topMat);
      wMesh.position.set(-halfW - 0.34 - sWidth * 0.5, yTop - thickness * 0.5, 0);
      wMesh.receiveShadow = true;
      const eMesh = new THREE.Mesh(weGeo, topMat);
      eMesh.position.set(halfW + 0.34 + sWidth * 0.5, yTop - thickness * 0.5, 0);
      eMesh.receiveShadow = true;
      this.group.add(wMesh, eMesh);
    }
    // Lower grounding bezel skirt connecting whole apron together
    const subGeo = this.track(new THREE.BoxGeometry(outerW + 0.36, 0.24, outerD + 0.36));
    const sub = new THREE.Mesh(subGeo, skirtMat);
    sub.position.set(0, yTop - thickness - 0.09, centerZ);
    this.group.add(sub);

    // Crisp inner lip frame separating playable slab collar from outer apron
    const lipGeo = this.track(new THREE.BoxGeometry(innerW + 0.1, 0.032, innerD + 0.1));
    const lipMat = this.makeStdMat(skirtColor, { roughness: 0.45, metalness: 0.45 });
    const lip = new THREE.Mesh(lipGeo, lipMat);
    lip.position.set(0, yTop - 0.01, 0);
    this.group.add(lip);

    // Glowing outer diorama rim rail for strong figure-ground pop off the backdrop
    if (rimAccentHex) {
      const rimMat = this.makeGlowMat(rimAccentHex, 0.78);
      const railHGeo = this.track(new THREE.BoxGeometry(outerW + 0.08, 0.035, 0.065));
      const railVGeo = this.track(new THREE.BoxGeometry(0.065, 0.035, outerD + 0.08));
      const rN = new THREE.Mesh(railHGeo, rimMat);
      rN.position.set(0, yTop + 0.016, -halfD - marginNorth);
      const rS = new THREE.Mesh(railHGeo, rimMat);
      rS.position.set(0, yTop + 0.016, halfD + marginSouth);
      const rW = new THREE.Mesh(railVGeo, rimMat);
      rW.position.set(-halfW - marginSide, yTop + 0.016, centerZ);
      const rE = new THREE.Mesh(railVGeo, rimMat);
      rE.position.set(halfW + marginSide, yTop + 0.016, centerZ);
      this.group.add(rN, rS, rW, rE);
    }
  }

  private addPalmTree(x: number, y: number, z: number, height: number, isNight: boolean, phase: number): void {
    this.addContactShadow(x, y, z, 0.48, 0.48, 0.42);
    const grp = new THREE.Group();
    grp.position.set(x, y, z);

    const swayPivot = new THREE.Group();
    const h = height * 1.2;
    const trunkMat = this.makeStdMat('#7c5e47', { roughness: 0.88 });
    const segCount = 4;
    let curY = 0;
    let curX = 0;
    for (let i = 0; i < segCount; i++) {
      const sh = h / segCount;
      const rTop = 0.05 - i * 0.006;
      const rBot = 0.068 - i * 0.007;
      const segGeo = this.track(new THREE.CylinderGeometry(rTop, rBot, sh + 0.03, 6));
      const seg = new THREE.Mesh(segGeo, trunkMat);
      seg.position.set(curX, curY + sh * 0.5, 0);
      seg.rotation.z = -0.06 * i;
      swayPivot.add(seg);
      curX += 0.032 * i;
      curY += sh;
    }

    const frondMat = this.makeStdMat(isNight ? '#2f7a5a' : '#45966f', {
      roughness: 0.8,
      flatShading: true,
      side: THREE.DoubleSide,
    });
    const frondGeo = this.track(new THREE.ConeGeometry(0.14, 0.72, 4));
    frondGeo.scale(1, 1, 0.25);
    frondGeo.translate(0, 0.34, 0);
    for (let f = 0; f < 6; f++) {
      const fr = new THREE.Mesh(frondGeo, frondMat);
      fr.position.set(curX, curY - 0.02, 0);
      fr.rotation.order = 'YXZ';
      fr.rotation.y = (f / 6) * Math.PI * 2 + phase * 0.3;
      fr.rotation.x = 1.08;
      swayPivot.add(fr);
    }

    grp.add(swayPivot);
    this.group.add(grp);
    this.sways.push({ obj: swayPivot, phase, amp: 0.055, speed: 1.15 });
  }

  private makeTickerTex(items: string[], accentBg = '#0b1222'): THREE.CanvasTexture {
    const tex = this.makeCanvasTex(
      1024,
      96,
      (ctx, w, h) => {
        ctx.fillStyle = accentBg;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = 'rgba(245,158,11,0.35)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(0, 4);
        ctx.lineTo(w, 4);
        ctx.moveTo(0, h - 4);
        ctx.lineTo(w, h - 4);
        ctx.stroke();

        ctx.font = '700 38px "JetBrains Mono", monospace';
        ctx.textBaseline = 'middle';
        let cursor = 24;
        for (const item of items) {
          const isUp = item.includes('+');
          const isDown = item.includes('-');
          ctx.fillStyle = isUp ? '#00e5a0' : isDown ? '#ff5277' : '#e2e8f0';
          ctx.fillText(item, cursor, h / 2 + 2);
          cursor += ctx.measureText(item).width + 44;
          if (cursor > w - 40) break;
        }
      },
      1,
      1
    );
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  // ---------------------------------------------------------------------------
  // 1. small_silicon_strip — El Camino ticker billboards, shuttle buses, palms, lamps
  // ---------------------------------------------------------------------------
  private buildSiliconStrip(halfW: number, halfD: number, isNight: boolean): void {
    this.addPerimeterApron(
      halfW,
      halfD,
      2.65,
      2.85,
      1.55,
      isNight ? '#1d2738' : '#7b8594',
      isNight ? '#0e1524' : '#4a5568'
    );

    // Subtle El Camino asphalt curb loop around slab
    const laneMat = this.makeBasicMat('#e2e8f0', { transparent: true, opacity: isNight ? 0.25 : 0.38 });
    const laneGeoH = this.track(new THREE.PlaneGeometry(0.55, 0.06));
    laneGeoH.rotateX(-Math.PI / 2);
    const laneGeoV = this.track(new THREE.PlaneGeometry(0.06, 0.55));
    laneGeoV.rotateX(-Math.PI / 2);
    const loopX = halfW + 0.68;
    const loopNorth = -halfD - 0.96;
    const loopSouth = halfD + 0.88;
    for (let x = -halfW; x <= halfW; x += 1.6) {
      const n = new THREE.Mesh(laneGeoH, laneMat);
      n.position.set(x, -0.068, loopNorth);
      const s = new THREE.Mesh(laneGeoH, laneMat);
      s.position.set(x, -0.068, loopSouth);
      this.group.add(n, s);
    }
    for (let z = -halfD; z <= halfD; z += 1.6) {
      const w = new THREE.Mesh(laneGeoV, laneMat);
      w.position.set(-loopX, -0.068, z);
      const e = new THREE.Mesh(laneGeoV, laneMat);
      e.position.set(loopX, -0.068, z);
      this.group.add(w, e);
    }

    // Glowing mini Silicon Valley ticker billboards (North flanks)
    const tickerTex = this.makeTickerTex([
      'AAPL +1.10%',
      'NVDA +3.67%',
      'GOOGL +0.84%',
      'MSFT -0.26%',
      'META +1.92%',
    ]);
    this.scrollTexes.push({ tex: tickerTex, speedX: 0.075 });
    const boardMat = this.makeBasicMat('#ffffff', { map: tickerTex });
    const frameMat = this.makeStdMat('#263244', { roughness: 0.45, metalness: 0.65 });

    const buildBillboard = (bx: number, bz: number, rotY: number, bw = 2.6, bh = 0.72, postH = 1.05) => {
      const grp = new THREE.Group();
      grp.position.set(bx, -0.075, bz);
      grp.rotation.y = rotY;
      const postGeo = this.track(new THREE.CylinderGeometry(0.06, 0.08, postH, 8));
      for (const sx of [-bw * 0.34, bw * 0.34]) {
        const post = new THREE.Mesh(postGeo, frameMat);
        post.position.set(sx, postH * 0.5, 0);
        grp.add(post);
      }
      const housingGeo = this.track(new THREE.BoxGeometry(bw + 0.16, bh + 0.16, 0.14));
      const housing = new THREE.Mesh(housingGeo, frameMat);
      housing.position.y = postH + bh * 0.5;
      grp.add(housing);
      const screenGeo = this.track(new THREE.PlaneGeometry(bw, bh));
      const screen = new THREE.Mesh(screenGeo, boardMat);
      screen.position.set(0, postH + bh * 0.5, 0.075);
      grp.add(screen);
      this.group.add(grp);
    };
    buildBillboard(-halfW * 0.5, -halfD - 1.78, 0.12, 2.75, 0.74, 1.12);
    buildBillboard(halfW * 0.5, -halfD - 1.78, -0.12, 2.75, 0.74, 1.12);

    // 3 miniature cruising shuttle buses along outer road loop (low y <= 0.36!)
    const loopPath = [
      { x: -loopX, z: loopSouth },
      { x: -loopX, z: loopNorth },
      { x: loopX, z: loopNorth },
      { x: loopX, z: loopSouth },
    ];
    const busBodyMat = this.makeStdMat('#dce3ec', { roughness: 0.35, metalness: 0.28 });
    const busGlassMat = this.makeStdMat('#1e293b', { roughness: 0.18, metalness: 0.65 });
    const busStripeMat = this.makeStdMat('#14b8a6', { roughness: 0.5 });
    const wheelMat = this.makeStdMat('#111827', { roughness: 0.85 });
    const headMat = this.makeBasicMat('#fef08a');
    const tailMat = this.makeBasicMat('#ff5277');

    for (let i = 0; i < 3; i++) {
      const bus = new THREE.Group();
      const body = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.32, 0.22, 0.78)), busBodyMat);
      body.position.y = 0.16;
      const win = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.33, 0.08, 0.64)), busGlassMat);
      win.position.y = 0.21;
      const stripe = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.335, 0.036, 0.76)), busStripeMat);
      stripe.position.y = 0.12;
      const ac = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.18, 0.045, 0.28)), busBodyMat);
      ac.position.y = 0.29;
      bus.add(body, win, stripe, ac);

      const whGeo = this.track(new THREE.CylinderGeometry(0.055, 0.055, 0.05, 8));
      whGeo.rotateZ(Math.PI / 2);
      for (const [wx, wz] of [[-0.15, -0.22], [0.15, -0.22], [-0.15, 0.22], [0.15, 0.22]]) {
        const w = new THREE.Mesh(whGeo, wheelMat);
        w.position.set(wx, 0.055, wz);
        bus.add(w);
      }
      const lightGeo = this.track(new THREE.BoxGeometry(0.06, 0.04, 0.02));
      for (const lx of [-0.09, 0.09]) {
        const hl = new THREE.Mesh(lightGeo, headMat);
        hl.position.set(lx, 0.11, 0.395);
        const tl = new THREE.Mesh(lightGeo, tailMat);
        tl.position.set(lx, 0.11, -0.395);
        bus.add(hl, tl);
      }
      this.group.add(bus);
      this.movers.push({ obj: bus, path: loopPath, progress: i / 3, speed: 0.036, y: -0.07 });
    }

    // Swaying Silicon Valley palms flanking upper boulevard (dwarfed cleanly by NW/NE HQ towers!)
    this.addPalmTree(-halfW - 1.72, -0.07, -halfD + 1.4, 1.45, isNight, 0.2);
    this.addPalmTree(halfW + 1.72, -0.07, -halfD + 1.4, 1.5, isNight, 1.4);

    // Blender Cycles Perimeter Pack — Silicon Strip Tech Boulevard (Round 2 scaled & grounded)
    const nt = '#5f7694';
    // Towering NW & NE Modern Corporate HQ Skyline
    this.addBlenderProp({ assetId: 'prop_hq_tower_b', x: -halfW - 1.25, z: -halfD - 1.72, size: 5.05, isNight, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hq_tower_a', x: halfW + 1.25, z: -halfD - 1.72, size: 5.25, isNight, flipX: true, nightTint: nt });
    // North-Center Nasdaqia Digital Ticker Pylon
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: 0, z: -halfD - 1.82, size: 2.85, isNight, nightTint: nt });
    // West & East EV Shuttle + Charger Transit Bays (pulled comfortably inside 2.65 apron)
    this.addBlenderProp({ assetId: 'prop_ev_shuttle', x: -halfW - 1.62, z: -3.2, size: 2.15, isNight, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ev_charger', x: -halfW - 1.62, z: -0.6, size: 2.02, isNight, flipX: true, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ev_shuttle', x: halfW + 1.62, z: -3.2, size: 2.15, isNight, flipX: true, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ev_charger', x: halfW + 1.62, z: -0.6, size: 2.02, isNight, nightTint: nt });
    // Courtyard Hedge & Benches, Retaining Flank Walls & Tall Readable Avenue Streetlights
    this.addBlenderProp({ assetId: 'prop_hedge_bench', x: -halfW - 1.62, z: 3.1, size: 2.05, isNight, flipX: true, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hedge_bench', x: halfW + 1.62, z: 3.1, size: 2.05, isNight, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_retaining_wall', x: -halfW - 1.62, z: 5.8, size: 1.95, isNight, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_retaining_wall', x: halfW + 1.62, z: 5.8, size: 1.95, isNight, flipX: true, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW - 1.52, z: 1.35, size: 2.55, isNight, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: halfW + 1.52, z: 1.35, size: 2.55, isNight, flipX: true, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW - 1.52, z: -5.1, size: 2.6, isNight, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: halfW + 1.52, z: -5.1, size: 2.6, isNight, flipX: true, nightTint: nt });
  }

  // ---------------------------------------------------------------------------
  // 2. small_data_center_bridges — liquid-cooled server towers, conduit arches, cable trays
  // ---------------------------------------------------------------------------
  private buildDataCenterBridges(halfW: number, halfD: number, isNight: boolean): void {
    this.addPerimeterApron(
      halfW,
      halfD,
      2.85,
      2.75,
      1.35,
      isNight ? '#152132' : '#6f7c8d',
      isNight ? '#0c1421' : '#3d4a5c'
    );

    // Sculpted gunmetal slate server racks (avoids pitch-black unlit look in Day)
    const chassisMat = this.makeStdMat(isNight ? '#364963' : '#566b85', { roughness: 0.54, metalness: 0.32 });
    const trimMat = this.makeStdMat(isNight ? '#587191' : '#7b92ad', { roughness: 0.4, metalness: 0.45 });
    const ledPalette = ['#38bdf8', '#00e5a0', '#fbbf24'];

    const addRackTower = (rx: number, rz: number, h: number, rotY: number, seed: number) => {
      const grp = new THREE.Group();
      grp.position.set(rx, -0.075, rz);
      grp.rotation.y = rotY;
      const bodyGeo = this.track(new THREE.BoxGeometry(0.62, h, 0.46));
      const body = new THREE.Mesh(bodyGeo, chassisMat);
      body.position.y = h * 0.5;
      grp.add(body);
      const capGeo = this.track(new THREE.BoxGeometry(0.68, 0.07, 0.52));
      const cap = new THREE.Mesh(capGeo, trimMat);
      cap.position.y = h + 0.02;
      grp.add(cap);

      // Blinking LED strips on front face
      const stripGeo = this.track(new THREE.BoxGeometry(0.46, 0.036, 0.022));
      const rows = Math.max(2, Math.floor(h / 0.32));
      for (let r = 0; r < rows; r++) {
        const colHex = ledPalette[(seed + r) % ledPalette.length];
        const lMat = this.makeBasicMat(colHex);
        const strip = new THREE.Mesh(stripGeo, lMat);
        strip.position.set(0, 0.22 + r * 0.28, 0.236);
        grp.add(strip);
        this.leds.push({
          mat: lMat,
          phase: seed * 1.13 + r * 0.9,
          speed: 2.2 + ((seed + r) % 4) * 0.85,
          baseColor: new THREE.Color(colHex),
          dimColor: new THREE.Color('#273549'),
          duty: 0.58,
        });
      }
      this.group.add(grp);
    };

    // North server aisle row (centered between flanking Blender cryo-UPS pods & telemetry monoliths)
    let seed = 1;
    for (const x of [-2.3, 0, 2.3]) {
      addRackTower(x, -halfD - 1.48, 1.55 + ((seed % 2) * 0.28), 0, seed++);
    }
    // Flanking outer West & East server rack bays — strictly OUTSIDE the blue coolant conduits!
    for (const z of [-halfD + 1.8, halfD - 2.0]) {
      const h = z > 0 ? 0.98 : 1.32;
      addRackTower(-halfW - 1.92, z, h, Math.PI / 2, seed++);
      addRackTower(halfW + 1.92, z, h, -Math.PI / 2, seed++);
    }

    // Overhead blue chilled-coolant conduit arches hugging inner flank corridor (ZERO prop collision!)
    const pipeMat = this.makeStdMat('#0284c7', {
      roughness: 0.28,
      metalness: 0.45,
      emissive: '#0ea5e9',
      emissiveIntensity: isNight ? 0.45 : 0.2,
      transparent: true,
      opacity: 0.82,
    });
    const ringMat = this.makeBasicMat('#7dd3fc', { transparent: true, opacity: 0.85 });
    const ringGeo = this.track(new THREE.TorusGeometry(0.14, 0.024, 6, 12));

    const buildCoolantArch = (ax: number, zStart: number, zEnd: number, height: number, phase: number) => {
      const midZ = (zStart + zEnd) * 0.5;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(ax, -0.07, zStart),
        new THREE.Vector3(ax, height * 0.92, zStart + 0.35),
        new THREE.Vector3(ax, height, midZ),
        new THREE.Vector3(ax, height * 0.92, zEnd - 0.35),
        new THREE.Vector3(ax, -0.07, zEnd),
      ]);
      const tGeo = this.track(new THREE.TubeGeometry(curve, 20, 0.1, 8, false));
      const tube = new THREE.Mesh(tGeo, pipeMat);
      this.group.add(tube);

      const pulse = new THREE.Mesh(ringGeo, ringMat);
      pulse.position.set(ax, height, midZ);
      this.group.add(pulse);
      this.shuttles.push({
        obj: pulse,
        axis: 'z',
        min: zStart + 0.6,
        max: zEnd - 0.6,
        baseY: height,
        phase,
        speed: 0.95,
      });
    };
    buildCoolantArch(-halfW - 0.72, -halfD + 0.8, halfD - 2.0, 1.72, 0);
    buildCoolantArch(halfW + 0.72, -halfD + 0.8, halfD - 2.0, 1.72, Math.PI);

    // Pulsing cable trays running along North & South low rims
    const trayGeoH = this.track(new THREE.BoxGeometry(halfW * 2 + 2.4, 0.12, 0.34));
    const trayMat = this.makeStdMat('#334155', { roughness: 0.55, metalness: 0.65 });
    const cableTex = this.makeCanvasTex(
      512,
      32,
      (ctx, w, h) => {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(0, 5, w * 0.6, 6);
        ctx.fillStyle = '#b45309';
        ctx.fillRect(w * 0.25, 14, w * 0.5, 5);
        ctx.fillStyle = '#818cf8';
        ctx.fillRect(0, 22, w * 0.72, 5);
      },
      3,
      1
    );
    this.scrollTexes.push({ tex: cableTex, speedX: 0.22 });
    const bundleMat = this.makeBasicMat('#ffffff', { map: cableTex });
    const bundleGeoH = this.track(new THREE.PlaneGeometry(halfW * 2 + 2.3, 0.26));
    bundleGeoH.rotateX(-Math.PI / 2);

    for (const tz of [-halfD - 0.72, halfD + 0.72]) {
      const tray = new THREE.Mesh(trayGeoH, trayMat);
      tray.position.set(0, -0.02, tz);
      const bundle = new THREE.Mesh(bundleGeoH, bundleMat);
      bundle.position.set(0, 0.045, tz);
      this.group.add(tray, bundle);
    }

    // Subtle rising cooling mist wisps along side heat exchangers (FX only)
    const steamGeo = this.track(new THREE.SphereGeometry(0.18, 7, 7));
    for (let i = 0; i < 6; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const pz = -halfD + 2.2 + Math.floor(i / 2) * 3.8;
      const sMat = this.makeBasicMat(isNight ? '#7dd3fc' : '#e0f2fe', {
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
      });
      const puff = new THREE.Mesh(steamGeo, sMat);
      this.addFxOnly(puff);
      this.group.add(puff);
      this.steamPlumes.push({
        mesh: puff,
        mat: sMat,
        baseX: side * (halfW + 1.4),
        baseY: 0.25,
        baseZ: pz,
        phase: i * 0.37,
        speed: 0.32,
        riseHeight: 1.5,
        baseScale: 0.85,
      });
    }

    // Blender Cycles Perimeter Pack — Indoor Hyperscale Server Hall (ZERO outdoor skyscrapers!)
    const nt = '#577094';
    const dt = '#f2f7fc';
    // Tall NW & NE Indoor Telemetry Monoliths
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: -halfW - 1.35, z: -halfD - 1.65, size: 3.65, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: halfW + 1.35, z: -halfD - 1.65, size: 3.65, isNight, dayTint: dt, nightTint: nt });
    // North Cryo-UPS Power Consoles flanking the central server rack row
    this.addBlenderProp({ assetId: 'prop_ev_charger', x: -halfW * 0.64, z: -halfD - 1.68, size: 2.15, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ev_charger', x: halfW * 0.64, z: -halfD - 1.68, size: 2.15, isNight, dayTint: dt, nightTint: nt });
    // Outer West & East Safety Barriers & Worklights (side bay at z=-3.0 reserved for dc_prop_cooling_tower hero!)
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW - 1.85, z: 0.4, size: 2.55, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: halfW + 1.85, z: 0.4, size: 2.55, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_retaining_wall', x: -halfW - 1.9, z: 3.0, size: 2.0, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_retaining_wall', x: halfW + 1.9, z: 3.0, size: 2.0, isNight, flipX: true, dayTint: dt, nightTint: nt });
  }

  // ---------------------------------------------------------------------------
  // 3. small_garage_startup — pizza boxes, hockey-stick whiteboards, desk monitors, spools
  // ---------------------------------------------------------------------------
  private buildGarageStartup(halfW: number, halfD: number, isNight: boolean): void {
    this.addPerimeterApron(
      halfW,
      halfD,
      2.65,
      2.65,
      1.35,
      isNight ? '#212636' : '#8c867a',
      isNight ? '#121622' : '#575249'
    );

    // Pizza box stack helper
    const pizzaTopTex = this.makeCanvasTex(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#c49b6c';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#991b1b';
      ctx.lineWidth = 10;
      ctx.strokeRect(14, 14, w - 28, h - 28);
      ctx.fillStyle = '#991b1b';
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fde68a';
      ctx.beginPath();
      ctx.moveTo(w / 2, h / 2 - 14);
      ctx.lineTo(w / 2 + 12, h / 2 + 12);
      ctx.lineTo(w / 2 - 12, h / 2 + 12);
      ctx.closePath();
      ctx.fill();
    });
    const boxSideMat = this.makeStdMat('#b0895c', { roughness: 0.92 });
    const boxTopMat = this.makeStdMat('#ffffff', { map: pizzaTopTex, roughness: 0.9 });
    const pGeo = this.track(new THREE.BoxGeometry(0.42, 0.068, 0.42));
    const addPizzaStack = (px: number, pz: number, count: number, seed: number) => {
      for (let i = 0; i < count; i++) {
        const b = new THREE.Mesh(pGeo, [
          boxSideMat,
          boxSideMat,
          boxTopMat,
          boxSideMat,
          boxSideMat,
          boxSideMat,
        ]);
        b.position.set(
          px + Math.sin(seed + i * 1.4) * 0.025,
          -0.04 + i * 0.07,
          pz + Math.cos(seed + i * 1.1) * 0.025
        );
        b.rotation.y = (seed + i * 0.35) % Math.PI;
        this.group.add(b);
      }
    };
    addPizzaStack(-halfW - 1.08, -halfD + 1.2, 5, 0.4);
    addPizzaStack(-halfW - 1.48, -halfD + 1.68, 3, 1.8);
    addPizzaStack(halfW + 1.15, halfD * 0.25, 4, 2.3);
    addPizzaStack(halfW * 0.58, halfD + 0.88, 2, 0.9); // low on South!

    // Glowing hockey-stick chart whiteboards
    const wbTex = this.makeCanvasTex(512, 256, (ctx, w, h) => {
      ctx.fillStyle = isNight ? '#1e293b' : '#f1f5f9';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = isNight ? '#334155' : '#cbd5e1';
      ctx.lineWidth = 3;
      for (let i = 64; i < w; i += 64) {
        ctx.beginPath();
        ctx.moveTo(i, 20);
        ctx.lineTo(i, h - 24);
        ctx.stroke();
      }
      // Hockey-stick ARR line!
      ctx.strokeStyle = '#00e5a0';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(36, h - 42);
      ctx.quadraticCurveTo(w * 0.58, h - 50, w - 42, 34);
      ctx.stroke();
      ctx.fillStyle = isNight ? '#fde68a' : '#0f172a';
      ctx.font = '700 32px "Chakra Petch", sans-serif';
      ctx.fillText('MRR: $1B?!', 36, 48);
      // Sticky notes
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(w - 135, h - 98, 44, 44);
      ctx.fillStyle = '#fb7185';
      ctx.fillRect(w - 82, h - 92, 44, 44);
    });
    const wbScreenMat = this.makeBasicMat('#ffffff', { map: wbTex });
    const aluMat = this.makeStdMat('#94a3b8', { roughness: 0.35, metalness: 0.7 });
    const addWhiteboard = (bx: number, bz: number, rotY: number) => {
      const grp = new THREE.Group();
      grp.position.set(bx, -0.075, bz);
      grp.rotation.y = rotY;
      const legGeo = this.track(new THREE.BoxGeometry(0.06, 1.38, 0.06));
      for (const sx of [-0.95, 0.95]) {
        const leg = new THREE.Mesh(legGeo, aluMat);
        leg.position.set(sx, 0.69, 0);
        const foot = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.08, 0.06, 0.42)), aluMat);
        foot.position.set(sx, 0.03, 0);
        grp.add(leg, foot);
      }
      const frame = new THREE.Mesh(this.track(new THREE.BoxGeometry(2.02, 1.06, 0.08)), aluMat);
      frame.position.y = 1.04;
      const panel = new THREE.Mesh(this.track(new THREE.PlaneGeometry(1.88, 0.94)), wbScreenMat);
      panel.position.set(0, 1.04, 0.045);
      grp.add(frame, panel);
      this.group.add(grp);
    };
    addWhiteboard(-halfW * 0.52, -halfD - 1.38, 0.12);
    addWhiteboard(halfW * 0.52, -halfD - 1.38, -0.12);

    // Hackathon workbench desks with glowing dual monitors
    const woodMat = this.makeStdMat('#7c5c3e', { roughness: 0.85 });
    const monBodyMat = this.makeStdMat('#1e293b', { roughness: 0.4, metalness: 0.45 });
    const codeTex = this.makeCanvasTex(256, 128, (ctx, w, h) => {
      ctx.fillStyle = '#090f1d';
      ctx.fillRect(0, 0, w, h);
      const cols = ['#38bdf8', '#00e5a0', '#fbbf24', '#c084fc'];
      for (let i = 0; i < 8; i++) {
        ctx.fillStyle = cols[i % cols.length];
        ctx.fillRect(14 + (i % 3) * 14, 14 + i * 13, 60 + ((i * 37) % 120), 6);
      }
    });
    const screenMat = this.makeBasicMat('#ffffff', { map: codeTex });
    const addDesk = (dx: number, dz: number, rotY: number) => {
      const g = new THREE.Group();
      g.position.set(dx, -0.075, dz);
      g.rotation.y = rotY;
      const top = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.5, 0.08, 0.72)), woodMat);
      top.position.y = 0.48;
      g.add(top);
      const legGeo = this.track(new THREE.BoxGeometry(0.06, 0.48, 0.06));
      for (const [lx, lz] of [[-0.66, -0.28], [0.66, -0.28], [-0.66, 0.28], [0.66, 0.28]]) {
        const leg = new THREE.Mesh(legGeo, monBodyMat);
        leg.position.set(lx, 0.24, lz);
        g.add(leg);
      }
      for (const mx of [-0.34, 0.34]) {
        const mFrame = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.56, 0.34, 0.04)), monBodyMat);
        mFrame.position.set(mx, 0.74, -0.14);
        mFrame.rotation.y = mx < 0 ? 0.14 : -0.14;
        const mScr = new THREE.Mesh(this.track(new THREE.PlaneGeometry(0.5, 0.28)), screenMat);
        mScr.position.set(0, 0, 0.025);
        mFrame.add(mScr);
        const stand = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.08, 0.16, 0.06)), monBodyMat);
        stand.position.set(mx, 0.56, -0.16);
        g.add(mFrame, stand);
      }
      this.group.add(g);
    };
    addDesk(-halfW - 1.32, 0.65, Math.PI / 2);
    addDesk(0, -halfD - 1.05, 0);

    // Cable spools & coiled extension cords along the edge
    const spoolWoodMat = this.makeStdMat('#926d47', { roughness: 0.9 });
    const coilOrangeMat = this.makeStdMat('#c2410c', { roughness: 0.68 });
    const addSpool = (sx: number, sz: number, r = 0.28) => {
      const g = new THREE.Group();
      g.position.set(sx, -0.075, sz);
      const flangeGeo = this.track(new THREE.CylinderGeometry(r, r, 0.04, 14));
      const f1 = new THREE.Mesh(flangeGeo, spoolWoodMat);
      f1.position.y = 0.02;
      const f2 = new THREE.Mesh(flangeGeo, spoolWoodMat);
      f2.position.y = 0.32;
      const core = new THREE.Mesh(
        this.track(new THREE.CylinderGeometry(r * 0.72, r * 0.72, 0.28, 14)),
        coilOrangeMat
      );
      core.position.y = 0.17;
      g.add(f1, f2, core);
      this.group.add(g);
    };
    addSpool(halfW + 1.18, halfD - 1.2, 0.28);
    addSpool(halfW + 1.56, halfD - 0.52, 0.22);
    addSpool(-halfW * 0.78, halfD + 0.92, 0.22);

    // Snaking perimeter extension cord tube (100% unobstructed along South!)
    const cordCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-halfW - 0.72, -0.03, halfD * 0.7),
      new THREE.Vector3(-halfW * 0.4, -0.03, halfD + 0.82),
      new THREE.Vector3(halfW * 0.25, -0.03, halfD + 0.76),
      new THREE.Vector3(halfW + 0.74, -0.03, halfD * 0.55),
    ]);
    const cord = new THREE.Mesh(
      this.track(new THREE.TubeGeometry(cordCurve, 24, 0.035, 6, false)),
      coilOrangeMat
    );
    this.group.add(cord);

    // Blender Cycles Perimeter Pack — Suburban Garage Startup (ZERO skyscrapers, ZERO cord clipping!)
    const dt = '#fff8ee';
    const nt = '#6e5e52';
    // NE Founder Driveway EV Shuttle + Home EV Wallbox Charger (properly scaled > pizza boxes!)
    this.addBlenderProp({ assetId: 'prop_ev_shuttle', x: halfW + 1.48, z: -halfD - 1.38, size: 2.48, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ev_charger', x: halfW + 1.68, z: -4.2, size: 1.98, isNight, dayTint: dt, nightTint: nt });
    // NW Garage Wall Power Charger & Tool Partition
    this.addBlenderProp({ assetId: 'prop_ev_charger', x: -halfW - 1.48, z: -halfD - 1.32, size: 1.98, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_retaining_wall', x: -halfW - 1.65, z: -3.2, size: 1.88, isNight, dayTint: dt, nightTint: nt });
    // Outer Yard Hedge Benches & Warm Cul-de-Sac Streetlights (clear of desks, pizza stacks & cord)
    this.addBlenderProp({ assetId: 'prop_hedge_bench', x: -halfW - 1.68, z: 3.9, size: 2.02, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hedge_bench', x: halfW + 1.68, z: -0.9, size: 2.02, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_retaining_wall', x: halfW + 1.68, z: 3.8, size: 1.86, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW - 1.55, z: -5.8, size: 2.52, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: halfW + 1.55, z: -6.2, size: 2.52, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW - 1.55, z: 6.2, size: 2.38, isNight, dayTint: dt, nightTint: nt });
  }

  // ---------------------------------------------------------------------------
  // 4. medium_ipo_trading_floor — curved ticker ribbons, golden Opening Bell gantry, brass stanchions
  // ---------------------------------------------------------------------------
  private buildIpoTradingFloor(halfW: number, halfD: number, isNight: boolean): void {
    this.addPerimeterApron(
      halfW,
      halfD,
      2.85,
      2.95,
      1.45,
      isNight ? '#1b2233' : '#807e78',
      isNight ? '#0e1320' : '#4a4843'
    );

    const brassMat = this.makeStdMat('#d4a02c', { roughness: 0.26, metalness: 0.84 });
    const marbleMat = this.makeStdMat(isNight ? '#333b4d' : '#c7c5be', { roughness: 0.42, metalness: 0.14 });

    // Ornate gently-swinging golden OPENING BELL GANTRY overhanging North rim (STRICTLY outside R00!)
    const bellZ = -halfD - 1.28;
    const gantry = new THREE.Group();
    gantry.position.set(0, -0.075, bellZ);

    const colH = 3.25;
    const colGeo = this.track(new THREE.CylinderGeometry(0.24, 0.3, colH, 12));
    const baseGeo = this.track(new THREE.BoxGeometry(0.82, 0.32, 0.82));
    for (const sx of [-2.45, 2.45]) {
      const col = new THREE.Mesh(colGeo, marbleMat);
      col.position.set(sx, colH * 0.5 + 0.16, 0);
      const base = new THREE.Mesh(baseGeo, marbleMat);
      base.position.set(sx, 0.16, 0);
      const cap = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.76, 0.22, 0.76)), brassMat);
      cap.position.set(sx, colH + 0.22, 0);
      gantry.add(base, col, cap);
    }

    // Gilded crossbeam pediment arch
    const beam = new THREE.Mesh(this.track(new THREE.BoxGeometry(5.9, 0.36, 0.62)), brassMat);
    beam.position.set(0, colH + 0.46, 0);
    gantry.add(beam);

    const bannerTex = this.makeCanvasTex(512, 96, (ctx, w, h) => {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 6;
      ctx.strokeRect(4, 4, w - 8, h - 8);
      ctx.fillStyle = '#fde68a';
      ctx.font = '800 40px "Chakra Petch", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('OPENING BELL', w / 2, h / 2 + 2);
    });
    const banner = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(3.8, 0.56)),
      this.makeBasicMat('#ffffff', { map: bannerTex })
    );
    banner.position.set(0, colH + 0.92, 0.12);
    const bannerFrame = new THREE.Mesh(this.track(new THREE.BoxGeometry(4.0, 0.68, 0.18)), brassMat);
    bannerFrame.position.set(0, colH + 0.92, 0);
    gantry.add(bannerFrame, banner);

    // Sculpted lathed golden Opening Bell hanging from pivot!
    const bellPivot = new THREE.Group();
    bellPivot.position.set(0, colH + 0.28, 0.08);
    const bellProfile = [
      new THREE.Vector2(0.01, 0),
      new THREE.Vector2(0.22, -0.05),
      new THREE.Vector2(0.32, -0.25),
      new THREE.Vector2(0.42, -0.68),
      new THREE.Vector2(0.62, -1.04),
      new THREE.Vector2(0.68, -1.12),
      new THREE.Vector2(0.56, -1.12),
    ];
    const bellGeo = this.track(new THREE.LatheGeometry(bellProfile, 24));
    const goldBellMat = this.makeStdMat('#f59e0b', {
      roughness: 0.2,
      metalness: 0.88,
      emissive: '#b45309',
      emissiveIntensity: 0.28,
    });
    const bellMesh = new THREE.Mesh(bellGeo, goldBellMat);
    const clapper = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.14, 10, 10)), brassMat);
    clapper.position.y = -1.14;
    const bellHalo = new THREE.Mesh(
      this.track(new THREE.RingGeometry(0.62, 0.82, 24)),
      this.makeBasicMat('#fef08a', { transparent: true, opacity: 0.34, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    bellHalo.position.set(0, -0.78, 0.05);
    this.addFxOnly(bellHalo);
    bellPivot.add(bellMesh, clapper, bellHalo);
    gantry.add(bellPivot);
    this.swingBellPivot = bellPivot;
    this.group.add(gantry);

    // Curved perimeter stock ticker ribbons wrapping North, West, and East galleries
    const tickerTex = this.makeTickerTex([
      'IPO LIVE ▲',
      'AAPL +1.10%',
      'MSFT -0.26%',
      'NVDA +3.67%',
      'GOOGL +0.84%',
      'META +1.92%',
      '^VIX 16.4',
    ]);
    this.scrollTexes.push({ tex: tickerTex, speedX: 0.068 });
    const ribbonMat = this.makeBasicMat('#ffffff', { map: tickerTex, side: THREE.DoubleSide });
    const ribbonH = 0.62;
    const ribbonGeoN = this.track(new THREE.PlaneGeometry(halfW * 0.52, ribbonH));
    for (const sx of [-1, 1]) {
      const rib = new THREE.Mesh(ribbonGeoN, ribbonMat);
      rib.position.set(sx * (halfW * 0.68), 1.48, -halfD - 1.32);
      rib.rotation.y = sx * -0.14;
      this.group.add(rib);
    }
    const sideCurveLen = halfD * 1.42;
    const sideRibGeo = this.track(new THREE.PlaneGeometry(sideCurveLen, ribbonH));
    const westRib = new THREE.Mesh(sideRibGeo, ribbonMat);
    westRib.position.set(-halfW - 1.04, 1.15, -halfD * 0.08);
    westRib.rotation.y = Math.PI / 2;
    const eastRib = new THREE.Mesh(sideRibGeo, ribbonMat);
    eastRib.position.set(halfW + 1.04, 1.15, -halfD * 0.08);
    eastRib.rotation.y = -Math.PI / 2;
    this.group.add(westRib, eastRib);

    // Brass trading-pit stanchions & velvet rope rails along low outer rim
    const postGeo = this.track(new THREE.CylinderGeometry(0.036, 0.048, 0.42, 8));
    const ropeMat = this.makeStdMat('#7f1d1d', { roughness: 0.85 });
    const addStanchionRow = (x1: number, z1: number, x2: number, z2: number, segs: number) => {
      for (let i = 0; i <= segs; i++) {
        const f = i / segs;
        const px = x1 + (x2 - x1) * f;
        const pz = z1 + (z2 - z1) * f;
        const post = new THREE.Mesh(postGeo, brassMat);
        post.position.set(px, 0.14, pz);
        this.group.add(post);
        if (i < segs) {
          const nx = x1 + (x2 - x1) * ((i + 1) / segs);
          const nz = z1 + (z2 - z1) * ((i + 1) / segs);
          const ropeCurve = new THREE.CatmullRomCurve3([
            new THREE.Vector3(px, 0.3, pz),
            new THREE.Vector3((px + nx) * 0.5, 0.22, (pz + nz) * 0.5),
            new THREE.Vector3(nx, 0.3, nz),
          ]);
          const rope = new THREE.Mesh(
            this.track(new THREE.TubeGeometry(ropeCurve, 8, 0.022, 6, false)),
            ropeMat
          );
          this.group.add(rope);
        }
      }
    };
    addStanchionRow(-halfW + 1.2, halfD + 0.88, halfW - 1.2, halfD + 0.88, 7);
    addStanchionRow(-halfW - 0.82, -halfD + 2, -halfW - 0.82, halfD - 1.5, 5);
    addStanchionRow(halfW + 0.82, -halfD + 2, halfW + 0.82, halfD - 1.5, 5);

    // Subtle floating gold/white ticker confetti motes (FX only)
    const moteGeo = this.track(new THREE.BoxGeometry(0.08, 0.016, 0.14));
    for (let i = 0; i < 18; i++) {
      const col = i % 3 === 0 ? '#fde68a' : i % 3 === 1 ? '#00e5a0' : '#f1f5f9';
      const mesh = new THREE.Mesh(moteGeo, this.makeBasicMat(col, { transparent: true, opacity: 0.7 }));
      this.addFxOnly(mesh);
      this.group.add(mesh);
      this.motes.push({
        mesh,
        baseX: (Math.sin(i * 4.1) * 0.9) * (halfW + 1.2),
        baseY: 0.8,
        baseZ: -halfD - 1.2 + (i % 5) * 2.2,
        phase: i * 0.73,
        speed: 0.45 + (i % 4) * 0.14,
        radius: 0.45,
        riseHeight: 2.2,
      });
    }

    // Blender Cycles Perimeter Pack — Indoor Grand IPO Exchange Hall (ZERO outdoor skyscrapers!)
    const dt = '#fffcf5';
    const nt = '#686685';
    // Monumental NW & NE Indoor Exchange Ticker Monoliths + Opening Bell Flanking Pylons
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: -halfW - 1.48, z: -halfD - 1.78, size: 4.15, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: halfW + 1.48, z: -halfD - 1.78, size: 4.15, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: -4.25, z: -halfD - 1.75, size: 3.05, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: 4.25, z: -halfD - 1.75, size: 3.05, isNight, dayTint: dt, nightTint: nt });
    // Outer Gallery Promenade (cleanly outside side LED ticker ribbons at ±(halfW+1.04)!)
    this.addBlenderProp({ assetId: 'prop_retaining_wall', x: -halfW - 1.92, z: -5.2, size: 2.08, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_retaining_wall', x: halfW + 1.92, z: -5.2, size: 2.08, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW - 1.88, z: -1.6, size: 2.85, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: halfW + 1.88, z: -1.6, size: 2.85, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: -halfW - 1.92, z: 2.0, size: 2.85, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: halfW + 1.92, z: 2.0, size: 2.85, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hedge_bench', x: -halfW - 1.92, z: 5.8, size: 2.12, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hedge_bench', x: halfW + 1.92, z: 5.8, size: 2.12, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW - 1.82, z: 8.6, size: 2.6, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: halfW + 1.82, z: 8.6, size: 2.6, isNight, flipX: true, dayTint: dt, nightTint: nt });
  }

  // ---------------------------------------------------------------------------
  // 5. medium_antitrust_canyon — fluted marble columns, holo-gavels, subpoena vaults, spotlights
  // ---------------------------------------------------------------------------
  private buildAntitrustCanyon(halfW: number, halfD: number, isNight: boolean): void {
    this.addPerimeterApron(
      halfW,
      halfD,
      2.75,
      2.95,
      1.4,
      isNight ? '#1b2030' : '#8d929c',
      isNight ? '#0e121c' : '#525761'
    );

    const marbleMat = this.makeStdMat(isNight ? '#6d7788' : '#cbd0d8', { roughness: 0.56, metalness: 0.08 });
    const trimMat = this.makeStdMat(isNight ? '#495264' : '#9ca3af', { roughness: 0.5, metalness: 0.15 });
    const addColumn = (cx: number, cz: number, h: number) => {
      const g = new THREE.Group();
      g.position.set(cx, -0.075, cz);
      const plinth = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.76, 0.24, 0.76)), trimMat);
      plinth.position.y = 0.12;
      const shaft = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.24, 0.28, h, 10)), marbleMat);
      shaft.position.y = 0.24 + h * 0.5;
      const cap = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.72, 0.18, 0.72)), trimMat);
      cap.position.y = 0.24 + h + 0.09;
      g.add(plinth, shaft, cap);
      this.group.add(g);

      // Soft night spotlight uplight cone
      if (isNight) {
        const coneGeo = this.track(new THREE.ConeGeometry(0.55, h * 0.9, 10, 1, true));
        const coneMat = this.makeBasicMat('#fde68a', {
          transparent: true,
          opacity: 0.07,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const cone = new THREE.Mesh(coneGeo, coneMat);
        cone.position.y = 0.28 + h * 0.45;
        cone.rotation.x = Math.PI;
        this.addFxOnly(cone);
        g.add(cone);
      }
    };

    // North neoclassical colonnade + cornice beam
    for (let x = -halfW + 1.4; x <= halfW - 1.4; x += 2.6) {
      addColumn(x, -halfD - 1.38, 2.35);
    }
    const cornice = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(halfW * 2 - 1.0, 0.34, 0.92)),
      trimMat
    );
    cornice.position.set(0, 2.68, -halfD - 1.38);
    this.group.add(cornice);

    // Side canyon colonnade anchors (spaced cleanly between Blender retaining walls & pylons)
    for (const [z, h] of [[-halfD + 2.5, 2.05], [-2.4, 1.65], [1.8, 1.25]] as const) {
      addColumn(-halfW - 1.12, z, h);
      addColumn(halfW + 1.12, z, h);
    }

    // Floating slowly-bobbing golden HOLOGRAPHIC GAVELS
    const holoGold = this.makeStdMat('#f59e0b', {
      emissive: '#fbbf24',
      emissiveIntensity: 0.65,
      transparent: true,
      opacity: 0.84,
      roughness: 0.2,
      metalness: 0.72,
    });
    const holoWireMat = this.makeBasicMat('#fde68a', { transparent: true, opacity: 0.42, depthWrite: false });
    const addHoloGavel = (gx: number, gy: number, gz: number, phase: number, scale = 1.0) => {
      const g = new THREE.Group();
      g.position.set(gx, gy, gz);
      g.scale.setScalar(scale);
      const mallet = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.24, 0.24, 0.72, 12)), holoGold);
      mallet.rotation.z = Math.PI / 2;
      const bandGeo = this.track(new THREE.TorusGeometry(0.245, 0.03, 6, 14));
      for (const sx of [-0.26, 0.26]) {
        const band = new THREE.Mesh(bandGeo, holoWireMat);
        band.position.x = sx;
        band.rotation.y = Math.PI / 2;
        g.add(band);
      }
      const handle = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.055, 0.072, 1.05, 8)), holoGold);
      handle.position.y = -0.56;
      const ring = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.55, 0.025, 6, 20)), holoWireMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = -0.82;
      g.add(mallet, handle, ring);
      g.rotation.z = 0.28;
      this.group.add(g);
      this.bobRotators.push({
        obj: g,
        baseY: gy,
        bobAmp: 0.22,
        bobSpeed: 1.5,
        rotSpeedY: 0.55,
        rotSpeedX: 0,
        phase,
      });
    };
    addHoloGavel(-halfW - 1.12, 2.85, -halfD + 2.5, 0.2, 0.88);
    addHoloGavel(halfW + 1.12, 2.85, -halfD + 2.5, 1.9, 0.88);
    addHoloGavel(0, 3.8, -halfD - 1.38, 3.1, 1.05);

    // Subpoena vault stacks along outer terraces
    const boxTex = this.makeCanvasTex(128, 64, (ctx, w, h) => {
      ctx.fillStyle = '#d6cfc2';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#78350f';
      ctx.fillRect(10, 12, w - 20, 18);
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 16px "JetBrains Mono", monospace';
      ctx.fillText('SUBPOENA', 22, 48);
    });
    const boxMat = this.makeStdMat('#ffffff', { map: boxTex, roughness: 0.88 });
    const boxGeo = this.track(new THREE.BoxGeometry(0.52, 0.26, 0.38));
    for (const [vx, vz, count] of [
      [-halfW - 1.25, halfD - 1.1, 3],
      [halfW + 1.25, halfD - 1.1, 3],
    ]) {
      for (let i = 0; i < count; i++) {
        const b = new THREE.Mesh(boxGeo, boxMat);
        b.position.set(vx + Math.sin(i * 2.1) * 0.04, 0.055 + i * 0.265, vz);
        b.rotation.y = (i % 2 === 0 ? 0.14 : -0.1) + vx * 0.05;
        this.group.add(b);
      }
    }

    // Blender Cycles Perimeter Pack — Monumental Federal Antitrust Canyon
    const dt = '#f8f5ef';
    const nt = '#636d85';
    // Monumental NW & NE Regulatory HQ Monoliths towering behind the marble colonnade
    this.addBlenderProp({ assetId: 'prop_hq_tower_a', x: -halfW - 1.38, z: -halfD - 1.82, size: 5.85, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hq_tower_b', x: halfW + 1.38, z: -halfD - 1.82, size: 5.65, isNight, flipX: true, dayTint: dt, nightTint: nt });
    // Canyon Retaining Balustrades, Regulatory Notice Pylons & Tall Courthouse Lamps (mid-upper bay z=-4.9 reserved for ac_prop_courthouse_facade hero!)
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: -halfW - 1.82, z: -0.2, size: 2.85, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: halfW + 1.82, z: -0.2, size: 2.85, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_retaining_wall', x: -halfW - 1.78, z: 4.4, size: 2.1, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_retaining_wall', x: halfW + 1.78, z: 4.4, size: 2.1, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW - 1.72, z: 6.8, size: 2.75, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: halfW + 1.72, z: 6.8, size: 2.75, isNight, flipX: true, dayTint: dt, nightTint: nt });
  }

  // ---------------------------------------------------------------------------
  // 6. medium_cloud_campus — frosted-glass atrium arcs, reflecting pools, campus bikes, cypresses
  // ---------------------------------------------------------------------------
  private buildCloudCampus(halfW: number, halfD: number, isNight: boolean): void {
    const yBase = -0.12;
    this.addPerimeterApron(
      halfW,
      halfD,
      2.85,
      2.95,
      1.35,
      isNight ? '#1b2638' : '#a8b3c0',
      isNight ? '#0e1726' : '#64748b',
      yBase
    );

    // Shimmering infinity reflecting pools wrapping all 4 sides around slab edge!
    const poolMat = this.track(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uBaseColor: { value: new THREE.Color(isNight ? '#122f4a' : '#5889a8') },
          uShimmerColor: { value: new THREE.Color(isNight ? '#38bdf8' : '#e0f2fe') },
        },
        vertexShader: /* glsl */ `
          varying vec3 vWp;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWp = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform vec3 uBaseColor;
          uniform vec3 uShimmerColor;
          varying vec3 vWp;
          void main() {
            float w = sin(vWp.x * 3.8 + uTime * 1.1) * cos(vWp.z * 3.6 - uTime * 0.9);
            float w2 = sin((vWp.x - vWp.z) * 5.2 + uTime * 1.4);
            float s = smoothstep(0.35, 0.95, w * 0.6 + w2 * 0.4);
            vec3 col = mix(uBaseColor, uShimmerColor, s * 0.35);
            gl_FragColor = vec4(col, 0.92);
          }
        `,
        transparent: true,
      })
    );
    this.shaderMats.push(poolMat);
    const makePoolStrip = (pw: number, pd: number, px: number, pz: number) => {
      const g = this.track(new THREE.PlaneGeometry(pw, pd));
      g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, poolMat);
      m.position.set(px, -0.105, pz);
      this.group.add(m);
    };
    makePoolStrip(halfW * 2 + 2.4, 0.88, 0, -halfD - 0.84);
    makePoolStrip(halfW * 2 + 2.4, 0.66, 0, halfD + 0.74);
    makePoolStrip(0.84, halfD * 2 + 0.85, -halfW - 0.84, 0);
    makePoolStrip(0.84, halfD * 2 + 0.85, halfW + 0.84, 0);

    // Curved frosted-glass atrium arc framing North skyline
    const glassMat = this.makeStdMat(isNight ? '#476b8a' : '#dbeafe', {
      roughness: 0.16,
      metalness: 0.32,
      transparent: true,
      opacity: isNight ? 0.42 : 0.6,
      side: THREE.DoubleSide,
    });
    const mullionMat = this.makeStdMat(isNight ? '#64748b' : '#cbd5e1', { roughness: 0.28, metalness: 0.68 });
    const glowBandMat = this.makeBasicMat(isNight ? '#bae6fd' : '#f8fafc', { transparent: true, opacity: isNight ? 0.42 : 0.55 });

    const buildAtriumArc = (radius: number, cx: number, cz: number, startAng: number, arcLen: number, h: number) => {
      const arcGeo = this.track(new THREE.CylinderGeometry(radius, radius, h, 24, 1, true, startAng, arcLen));
      const glass = new THREE.Mesh(arcGeo, glassMat);
      glass.position.set(cx, h * 0.5 - 0.1, cz);
      this.group.add(glass);

      const bandGeo = this.track(new THREE.CylinderGeometry(radius + 0.02, radius + 0.02, 0.08, 24, 1, true, startAng, arcLen));
      for (const frac of [0.35, 0.7, 0.98]) {
        const band = new THREE.Mesh(bandGeo, frac === 0.98 ? mullionMat : glowBandMat);
        band.position.set(cx, h * frac - 0.1, cz);
        this.group.add(band);
      }
      const postGeo = this.track(new THREE.BoxGeometry(0.08, h + 0.08, 0.08));
      for (let i = 0; i <= 6; i++) {
        const ang = startAng + (i / 6) * arcLen;
        const p = new THREE.Mesh(postGeo, mullionMat);
        p.position.set(cx + Math.sin(ang) * radius, h * 0.5 - 0.08, cz + Math.cos(ang) * radius);
        this.group.add(p);
      }
    };
    buildAtriumArc(4.8, 0, -halfD - 5.1, -Math.PI * 0.36, Math.PI * 0.72, 2.55);

    // Miniature campus bikes parked along East/West chrome racks (pulled cleanly inside 2.85 boardwalk)
    const bikeColors = ['#2dd4bf', '#f59e0b', '#818cf8', '#fb7185'];
    const wheelGeo = this.track(new THREE.TorusGeometry(0.11, 0.018, 6, 12));
    const tireMat = this.makeStdMat('#1f2937', { roughness: 0.8 });
    const addBike = (bx: number, bz: number, rotY: number, colorHex: string) => {
      const b = new THREE.Group();
      b.position.set(bx, -0.01, bz);
      b.rotation.y = rotY;
      const w1 = new THREE.Mesh(wheelGeo, tireMat);
      w1.position.set(-0.14, 0, 0);
      const w2 = new THREE.Mesh(wheelGeo, tireMat);
      w2.position.set(0.14, 0, 0);
      const frame = new THREE.Mesh(
        this.track(new THREE.BoxGeometry(0.28, 0.036, 0.03)),
        this.makeStdMat(colorHex, { roughness: 0.4, metalness: 0.5 })
      );
      frame.position.set(0, 0.11, 0);
      const post = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.028, 0.18, 0.028)), mullionMat);
      post.position.set(0.11, 0.11, 0);
      const bar = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.028, 0.028, 0.16)), mullionMat);
      bar.position.set(0.11, 0.2, 0);
      b.add(w1, w2, frame, post, bar);
      this.group.add(b);
    };
    for (let i = 0; i < 4; i++) {
      addBike(halfW + 1.72, -3.2 + i * 0.52, 0.12, bikeColors[i]);
      addBike(-halfW - 1.72, -3.2 + i * 0.52, -0.12, bikeColors[(i + 2) % 4]);
    }

    // Blender Cycles Perimeter Pack — Eco-Tech Cloud Campus Boardwalk (ZERO cliff overhangs!)
    const dt = '#f5fcf9';
    const nt = '#587482';
    // Towering NW & NE Modern Stepped Campus HQ Pavilions (dwarfing geodesic domes cleanly!)
    this.addBlenderProp({ assetId: 'prop_hq_tower_b', x: -halfW - 1.45, z: -halfD - 1.88, size: 5.65, isNight, yBase, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hq_tower_b', x: halfW + 1.45, z: -halfD - 1.88, size: 5.65, isNight, yBase, flipX: true, dayTint: dt, nightTint: nt });
    // Lush Eco-Boardwalk Hedge Benches (replacing crude cone cypresses), EV Shuttle & Charger Island
    this.addBlenderProp({ assetId: 'prop_hedge_bench', x: -halfW - 1.76, z: -6.2, size: 2.15, isNight, yBase, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hedge_bench', x: halfW + 1.76, z: -6.2, size: 2.15, isNight, yBase, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ev_shuttle', x: -halfW - 1.76, z: 0.4, size: 2.35, isNight, yBase, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ev_charger', x: halfW + 1.76, z: 0.4, size: 2.15, isNight, yBase, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hedge_bench', x: -halfW - 1.76, z: 4.1, size: 2.15, isNight, yBase, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hedge_bench', x: halfW + 1.76, z: 4.1, size: 2.15, isNight, yBase, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hedge_bench', x: -halfW - 1.76, z: 7.4, size: 2.05, isNight, yBase, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hedge_bench', x: halfW + 1.76, z: 7.4, size: 2.05, isNight, yBase, dayTint: dt, nightTint: nt });
    // Tall Campus Boardwalk Streetlights
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW * 0.85, z: -halfD - 1.88, size: 2.75, isNight, yBase, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: halfW * 0.85, z: -halfD - 1.88, size: 2.75, isNight, yBase, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW - 1.68, z: 2.3, size: 2.65, isNight, yBase, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: halfW + 1.68, z: 2.3, size: 2.65, isNight, yBase, flipX: true, dayTint: dt, nightTint: nt });
  }

  // ---------------------------------------------------------------------------
  // 7. large_wall_street_corridor — granite bank colonnades, bronze Charging Bull, town cars, lamps
  // ---------------------------------------------------------------------------
  private buildWallStreetCorridor(halfW: number, halfD: number, isNight: boolean): void {
    this.addPerimeterApron(
      halfW,
      halfD,
      3.15,
      3.35,
      1.55,
      isNight ? '#1c2230' : '#85888e',
      isNight ? '#0e121b' : '#4a4d54'
    );

    const graniteMat = this.makeStdMat(isNight ? '#3d4557' : '#9ca1aa', { roughness: 0.72, metalness: 0.1 });
    const trimMat = this.makeStdMat(isNight ? '#586278' : '#b8bec7', { roughness: 0.55, metalness: 0.18 });

    // Sculpted bronze CHARGING BULL monument on North-center plaza pedestal!
    const bullPlaza = new THREE.Group();
    bullPlaza.position.set(0, -0.075, -halfD - 2.05);
    const ped1 = new THREE.Mesh(this.track(new THREE.BoxGeometry(3.2, 0.24, 1.8)), trimMat);
    ped1.position.y = 0.12;
    const ped2 = new THREE.Mesh(this.track(new THREE.BoxGeometry(2.5, 0.28, 1.25)), graniteMat);
    ped2.position.y = 0.38;
    bullPlaza.add(ped1, ped2);

    const bronzeMat = this.makeStdMat('#9c6631', {
      roughness: 0.26,
      metalness: 0.86,
      emissive: '#593214',
      emissiveIntensity: isNight ? 0.22 : 0.08,
    });
    const bull = new THREE.Group();
    bull.position.set(0, 0.52, 0);
    // Muscular body & lowered shoulders
    const torso = new THREE.Mesh(this.track(new THREE.CapsuleGeometry(0.32, 0.72, 6, 12)), bronzeMat);
    torso.rotation.z = Math.PI / 2;
    torso.position.set(0.05, 0.58, 0);
    const hump = new THREE.Mesh(this.track(new THREE.DodecahedronGeometry(0.36, 0)), bronzeMat);
    hump.position.set(0.42, 0.68, 0);
    hump.scale.set(1.1, 0.96, 0.88);
    const head = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.46, 0.34, 0.32)), bronzeMat);
    head.position.set(0.82, 0.5, 0.06);
    head.rotation.z = -0.36;
    head.rotation.y = 0.22;
    // Sweeping horns
    const hornGeo = this.track(new THREE.ConeGeometry(0.055, 0.44, 6));
    for (const sz of [-1, 1]) {
      const horn = new THREE.Mesh(hornGeo, bronzeMat);
      horn.position.set(0.95, 0.72, 0.06 + sz * 0.2);
      horn.rotation.x = sz * 0.52;
      horn.rotation.z = -0.45;
      bull.add(horn);
    }
    // Legs
    const legGeo = this.track(new THREE.CylinderGeometry(0.085, 0.062, 0.56, 8));
    for (const [lx, lz, rz] of [[-0.36, -0.18, 0.22], [-0.32, 0.18, -0.12], [0.46, -0.2, -0.24], [0.42, 0.2, 0.16]]) {
      const leg = new THREE.Mesh(legGeo, bronzeMat);
      leg.position.set(lx, 0.28, lz);
      leg.rotation.z = rz;
      bull.add(leg);
    }
    // Sweeping tail
    const tail = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.032, 0.018, 0.52, 6)), bronzeMat);
    tail.position.set(-0.62, 0.64, 0.08);
    tail.rotation.z = 0.62;
    bull.add(torso, hump, head, tail);
    bull.scale.setScalar(1.38);
    bullPlaza.add(bull);
    if (isNight) {
      const spot = new THREE.Mesh(
        this.track(new THREE.ConeGeometry(1.6, 2.2, 12, 1, true)),
        this.makeBasicMat('#fde68a', { transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
      );
      spot.position.set(0, 1.5, 0);
      this.addFxOnly(spot);
      bullPlaza.add(spot);
    }
    this.group.add(bullPlaza);

    // Yellow town cars / NYC cabs cruising subtly along outer curb lanes!
    const cabMat = this.makeStdMat('#ca9a2e', { roughness: 0.38, metalness: 0.26 });
    const glassMat = this.makeStdMat('#1e293b', { roughness: 0.16, metalness: 0.62 });
    const wheelMat = this.makeStdMat('#111827', { roughness: 0.85 });
    const taxiLightMat = this.makeBasicMat('#fef08a');
    const cabLoop = [
      { x: -halfW - 0.92, z: halfD + 0.86 },
      { x: -halfW - 0.92, z: -halfD - 0.92 },
      { x: halfW + 0.92, z: -halfD - 0.92 },
      { x: halfW + 0.92, z: halfD + 0.86 },
    ];
    for (let i = 0; i < 4; i++) {
      const car = new THREE.Group();
      const chassis = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.32, 0.14, 0.64)), cabMat);
      chassis.position.y = 0.11;
      const cabin = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.28, 0.12, 0.34)), glassMat);
      cabin.position.set(0, 0.22, -0.02);
      const sign = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.12, 0.045, 0.06)), taxiLightMat);
      sign.position.set(0, 0.3, 0);
      car.add(chassis, cabin, sign);
      const whGeo = this.track(new THREE.CylinderGeometry(0.052, 0.052, 0.045, 8));
      whGeo.rotateZ(Math.PI / 2);
      for (const [wx, wz] of [[-0.15, -0.18], [0.15, -0.18], [-0.15, 0.18], [0.15, 0.18]]) {
        const w = new THREE.Mesh(whGeo, wheelMat);
        w.position.set(wx, 0.052, wz);
        car.add(w);
      }
      this.group.add(car);
      this.movers.push({ obj: car, path: cabLoop, progress: i / 4, speed: 0.028, y: -0.072 });
    }

    // Fluttering ticker-tape motes (FX only)
    const tapeGeo = this.track(new THREE.BoxGeometry(0.09, 0.012, 0.18));
    for (let i = 0; i < 20; i++) {
      const mesh = new THREE.Mesh(
        tapeGeo,
        this.makeBasicMat(i % 2 === 0 ? '#f1f5f9' : '#fde68a', { transparent: true, opacity: 0.62 })
      );
      this.addFxOnly(mesh);
      this.group.add(mesh);
      this.motes.push({
        mesh,
        baseX: Math.sin(i * 2.9) * (halfW + 0.8),
        baseY: 1.0,
        baseZ: Math.cos(i * 3.7) * (halfD * 0.75) - 1.4,
        phase: i * 0.61,
        speed: 0.38 + (i % 4) * 0.12,
        radius: 0.65,
        riseHeight: 2.6,
      });
    }

    // Blender Cycles Perimeter Pack — Towering Manhattan Wall Street Corridor
    const dt = '#faf8f2';
    const nt = '#5e6c88';
    // Monumental North & NW/NE Financial Skyscrapers towering over the yellow cabs!
    this.addBlenderProp({ assetId: 'prop_hq_tower_a', x: -halfW - 1.55, z: -halfD - 2.05, size: 7.45, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hq_tower_a', x: halfW + 1.55, z: -halfD - 2.05, size: 7.45, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hq_tower_b', x: -halfW * 0.62, z: -halfD - 2.15, size: 6.85, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hq_tower_b', x: halfW * 0.62, z: -halfD - 2.15, size: 6.85, isNight, flipX: true, dayTint: dt, nightTint: nt });
    // Upper West/East flanking mid-rise bank buildings (sized & positioned clear of brass frame & cliff!)
    this.addBlenderProp({ assetId: 'prop_hq_tower_a', x: -halfW - 2.08, z: -halfD * 0.48, size: 4.85, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hq_tower_a', x: halfW + 2.08, z: -halfD * 0.48, size: 4.85, isNight, flipX: true, dayTint: dt, nightTint: nt });
    // Exchange Ticker Pylons framing the Charging Bull & mid-avenue flanks
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: -3.75, z: -halfD - 1.95, size: 3.35, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: 3.75, z: -halfD - 1.95, size: 3.35, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: -halfW - 1.88, z: 1.5, size: 3.1, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: halfW + 1.88, z: 1.5, size: 3.1, isNight, dayTint: dt, nightTint: nt });
    // Granite Retaining Balustrades, Parked Executive Shuttles (pulled inward off cliff!) & Tall Lamps
    this.addBlenderProp({ assetId: 'prop_retaining_wall', x: -halfW - 1.88, z: -1.45, size: 2.35, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_retaining_wall', x: halfW + 1.88, z: -1.45, size: 2.35, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ev_shuttle', x: -halfW - 1.85, z: 6.0, size: 2.45, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ev_shuttle', x: halfW + 1.85, z: 6.0, size: 2.45, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW - 1.78, z: -8.8, size: 3.25, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: halfW + 1.78, z: -8.8, size: 3.25, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW - 1.78, z: 3.8, size: 3.15, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: halfW + 1.78, z: 3.8, size: 3.15, isNight, flipX: true, dayTint: dt, nightTint: nt });
  }

  // ---------------------------------------------------------------------------
  // 8. large_fab_foundry — amber EUV lithography towers, wafer monorails, basalt molten seams, steam
  // ---------------------------------------------------------------------------
  private buildFabFoundry(halfW: number, halfD: number, isNight: boolean): void {
    this.addPerimeterApron(
      halfW,
      halfD,
      3.25,
      3.2,
      1.45,
      isNight ? '#1b1d22' : '#6b6d70',
      isNight ? '#0e0f12' : '#3d3e42'
    );

    // Amber EUV lithography towers along North & upper flanks (sculpted gunmetal steel, never flat black!)
    const steelMat = this.makeStdMat(isNight ? '#444e5e' : '#6b7585', {
      roughness: 0.54,
      metalness: 0.28,
      emissive: isNight ? '#211814' : '#14171f',
      emissiveIntensity: isNight ? 0.36 : 0.08,
    });
    const steelTrimMat = this.makeStdMat(isNight ? '#606d80' : '#8591a3', {
      roughness: 0.42,
      metalness: 0.36,
    });
    const amberGlassMat = this.makeStdMat('#f59e0b', {
      emissive: '#d97706',
      emissiveIntensity: isNight ? 0.78 : 0.42,
      roughness: 0.2,
      metalness: 0.25,
      transparent: true,
      opacity: 0.86,
    });
    this.pulseMats.push({
      mat: amberGlassMat,
      phase: 0,
      speed: 1.4,
      min: isNight ? 0.55 : 0.28,
      max: isNight ? 0.95 : 0.52,
      isEmissive: true,
    });

    const addEuvTower = (tx: number, tz: number, h: number) => {
      const g = new THREE.Group();
      g.position.set(tx, -0.075, tz);
      const hull = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.45, h, 1.25)), steelMat);
      hull.position.y = h * 0.5;
      const bay = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.22, h * 0.56, 1.3)), amberGlassMat);
      bay.position.y = h * 0.46;
      const cap = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.62, 0.22, 1.42)), steelTrimMat);
      cap.position.y = h + 0.08;
      const stack = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.18, 0.22, 0.85, 8)), steelTrimMat);
      stack.position.set(0.4, h + 0.52, -0.2);
      g.add(hull, bay, cap, stack);
      this.group.add(g);
    };
    for (const x of [-4.8, 0, 4.8]) {
      addEuvTower(x, -halfD - 1.65, 2.35 + (Math.abs(x) < 1 ? 0.55 : 0));
    }
    // Side bays (z=-5.6) reserved for Master v3.0 ff_prop_foundry_chimney hero stacks

    // Gliding overhead miniature wafer-transport monorail pods along inner side rims!
    const railMat = this.makeStdMat('#64748b', { roughness: 0.32, metalness: 0.78 });
    const podMat = this.makeStdMat('#e2e8f0', { roughness: 0.25, metalness: 0.45 });
    const podGlowMat = this.makeBasicMat('#fbbf24');
    const railY = 2.65;
    for (const side of [-1, 1]) {
      const rx = side * (halfW + 0.96);
      const beam = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.18, 0.16, halfD * 2 - 1.6)), railMat);
      beam.position.set(rx, railY, -0.6);
      this.group.add(beam);
      // Support pylons
      for (const pz of [-halfD + 0.8, 0, halfD - 2.6]) {
        const pylon = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.18, railY + 0.1, 0.18)), steelMat);
        pylon.position.set(rx, railY * 0.5 - 0.05, pz);
        this.group.add(pylon);
      }
      // 2 gliding FOUP wafer pods per rail
      for (let p = 0; p < 2; p++) {
        const pod = new THREE.Group();
        const body = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.56, 0.36, 0.82)), podMat);
        body.position.y = -0.32;
        const hanger = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.12, 0.24, 0.24)), railMat);
        hanger.position.y = -0.06;
        const beacon = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.58, 0.06, 0.32)), podGlowMat);
        beacon.position.y = -0.34;
        pod.add(body, hanger, beacon);
        pod.position.set(rx, railY, 0);
        this.group.add(pod);
        this.shuttles.push({
          obj: pod,
          axis: 'z',
          min: -halfD + 1.4,
          max: halfD - 3.2,
          baseY: railY,
          phase: (side === 1 ? Math.PI : 0) + p * Math.PI * 0.85,
          speed: 0.42 + p * 0.14,
        });
      }
    }

    // Volcanic basalt outcrops w/ molten lava glow seams
    const basaltMat = this.makeStdMat('#2d313a', { roughness: 0.9, flatShading: true });
    const magmaMat = this.makeBasicMat('#ea580c', { transparent: true, opacity: 0.85 });
    this.pulseMats.push({ mat: magmaMat, phase: 0.8, speed: 2.1, min: 0.5, max: 1.0, isEmissive: false });
    const rockGeo = this.track(new THREE.DodecahedronGeometry(0.68, 0));
    const seamGeo = this.track(new THREE.BoxGeometry(1.4, 0.03, 0.14));
    for (const [bx, bz, sc] of [
      [-halfW - 2.05, halfD - 1.5, 1.05],
      [halfW + 2.05, halfD - 1.5, 1.05],
      [-halfW - 2.1, 2.8, 0.85],
      [halfW + 2.1, 2.8, 0.85],
    ]) {
      const rock = new THREE.Mesh(rockGeo, basaltMat);
      rock.position.set(bx, 0.12, bz);
      rock.scale.set(sc * 1.3, sc * 0.72, sc * 1.1);
      rock.rotation.set(bx * 0.2, bz * 0.3, 0.15);
      const seam = new THREE.Mesh(seamGeo, magmaMat);
      seam.position.set(bx * 0.98, -0.055, bz);
      seam.rotation.y = bx < 0 ? 0.5 : -0.5;
      this.group.add(rock, seam);
    }

    // Rising steam plumes from cooling stacks & volcanic basalt vents (FX only)
    const steamGeo = this.track(new THREE.SphereGeometry(0.28, 7, 7));
    const vents: Array<[number, number, number]> = [
      [-4.8, 2.7, -halfD - 1.85],
      [4.8, 2.7, -halfD - 1.85],
      [-halfW - 2.05, 0.38, halfD - 1.5],
      [halfW + 2.05, 0.38, halfD - 1.5],
      [0, 3.1, -halfD - 1.75],
    ];
    vents.forEach(([vx, vy, vz], vi) => {
      for (let p = 0; p < 2; p++) {
        const sMat = this.makeBasicMat(isNight ? '#fdba74' : '#e2e8f0', {
          transparent: true,
          opacity: 0.22,
          depthWrite: false,
        });
        const puff = new THREE.Mesh(steamGeo, sMat);
        this.addFxOnly(puff);
        this.group.add(puff);
        this.steamPlumes.push({
          mesh: puff,
          mat: sMat,
          baseX: vx,
          baseY: vy,
          baseZ: vz,
          phase: vi * 0.29 + p * 0.5,
          speed: 0.28 + (vi % 2) * 0.08,
          riseHeight: 2.1,
          baseScale: 0.9,
        });
      }
    });

    // Blender Cycles Perimeter Pack — Semiconductor Fab Foundry (Warm nocturnal dimming!)
    const dt = '#f5efe8';
    const nt = '#69564c';
    // Towering NW & NE Industrial Stepped Foundry Reactor Monoliths
    this.addBlenderProp({ assetId: 'prop_hq_tower_b', x: -halfW - 1.65, z: -halfD - 1.98, size: 7.2, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hq_tower_b', x: halfW + 1.65, z: -halfD - 1.98, size: 7.2, isNight, flipX: true, dayTint: dt, nightTint: nt });
    // North Foundry Telemetry Pylons
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: -halfW * 0.72, z: -halfD - 2.05, size: 3.35, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: halfW * 0.72, z: -halfD - 2.05, size: 3.35, isNight, dayTint: dt, nightTint: nt });
    // Outer Foundry Deck Power Consoles, Safety Barriers & Tall Floodlights (cleanly outside monorail!)
    this.addBlenderProp({ assetId: 'prop_ev_charger', x: -halfW - 2.15, z: -2.4, size: 2.38, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ev_charger', x: halfW + 2.15, z: -2.4, size: 2.38, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_retaining_wall', x: -halfW - 2.12, z: 5.8, size: 2.35, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_retaining_wall', x: halfW + 2.12, z: 5.8, size: 2.35, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW - 2.08, z: -8.8, size: 3.2, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: halfW + 2.08, z: -8.8, size: 3.2, isNight, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW - 2.08, z: 0.4, size: 3.1, isNight, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: halfW + 2.08, z: 0.4, size: 3.1, isNight, flipX: true, dayTint: dt, nightTint: nt });
  }

  // ---------------------------------------------------------------------------
  // 9. large_metaverse_plaza — cyan wireframe infinity arches, VR cubes, monoliths, grid pylons
  // ---------------------------------------------------------------------------
  private buildMetaversePlaza(halfW: number, halfD: number, isNight: boolean): void {
    const yBase = -0.08;
    this.addPerimeterApron(
      halfW,
      halfD,
      3.2,
      3.3,
      1.5,
      isNight ? '#111a33' : '#5f6f87',
      isNight ? '#080e1f' : '#354359',
      yBase
    );

    // Subtle perspective horizon grid shader plate wrapping outer apron
    const gridMat = this.track(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uLineColor: { value: new THREE.Color(isNight ? '#00d4ff' : '#bae6fd') },
        },
        vertexShader: /* glsl */ `
          varying vec3 vWp;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWp = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform vec3 uLineColor;
          varying vec3 vWp;
          void main() {
            vec2 g = abs(fract(vWp.xz * 1.0 - 0.5) - 0.5) / 0.04;
            float line = 1.0 - min(min(g.x, g.y), 1.0);
            float pulse = 0.6 + 0.4 * sin(vWp.z * 0.4 - uTime * 1.8);
            gl_FragColor = vec4(uLineColor, line * 0.36 * pulse);
          }
        `,
        transparent: true,
        depthWrite: false,
      })
    );
    this.shaderMats.push(gridMat);
    const makeGrid = (gw: number, gd: number, gx: number, gz: number) => {
      const geo = this.track(new THREE.PlaneGeometry(gw, gd));
      geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, gridMat);
      m.position.set(gx, -0.068, gz);
      this.group.add(m);
    };
    makeGrid(halfW * 2 + 6.2, 2.9, 0, -halfD - 1.82);
    makeGrid(halfW * 2 + 6.2, 1.15, 0, halfD + 0.92);
    makeGrid(2.8, halfD * 2 + 0.8, -halfW - 1.75, 0);
    makeGrid(2.8, halfD * 2 + 0.8, halfW + 1.75, 0);

    // Glowing cyan wireframe INFINITY ARCHES framing North skyline
    const wireMat = this.track(
      new THREE.LineBasicMaterial({ color: '#00d4ff', transparent: true, opacity: isNight ? 0.86 : 0.62 })
    );
    const tubeWireMat = this.makeBasicMat('#00d4ff', {
      transparent: true,
      opacity: isNight ? 0.68 : 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const addInfinityArch = (ax: number, ay: number, az: number, scale: number, rotY = 0) => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 48; i++) {
        const t = (i / 48) * Math.PI * 2;
        const denom = 1 + Math.sin(t) * Math.sin(t);
        const lx = (Math.cos(t) / denom) * 3.6;
        const ly = ((Math.sin(t) * Math.cos(t)) / denom) * 2.4;
        pts.push(new THREE.Vector3(lx, ly, 0));
      }
      const curve = new THREE.CatmullRomCurve3(pts, true);
      const archGeo = this.track(new THREE.TubeGeometry(curve, 52, 0.085, 6, true));
      const mesh = new THREE.Mesh(archGeo, tubeWireMat);
      mesh.position.set(ax, ay, az);
      mesh.scale.setScalar(scale);
      mesh.rotation.y = rotY;
      this.group.add(mesh);

      const edges = new THREE.LineSegments(this.track(new THREE.EdgesGeometry(archGeo, 25)), wireMat);
      edges.position.copy(mesh.position);
      edges.scale.copy(mesh.scale);
      edges.rotation.copy(mesh.rotation);
      this.group.add(edges);
    };
    addInfinityArch(0, 3.05, -halfD - 1.95, 1.35, 0);
    addInfinityArch(-halfW - 1.9, 1.95, -halfD * 0.42, 0.72, Math.PI / 2);
    addInfinityArch(halfW + 1.9, 1.95, -halfD * 0.42, 0.72, -Math.PI / 2);

    // Slowly rotating translucent VR cubes
    const vrGlassMat = this.makeStdMat('#38bdf8', {
      transparent: true,
      opacity: isNight ? 0.22 : 0.28,
      roughness: 0.1,
      metalness: 0.5,
      emissive: '#0284c7',
      emissiveIntensity: 0.35,
    });
    const monoMat = this.makeStdMat(isNight ? '#1c2640' : '#475569', { roughness: 0.38, metalness: 0.62 });
    const vrCubeGeo = this.track(new THREE.BoxGeometry(0.92, 0.92, 0.92));
    const vrEdgesGeo = this.track(new THREE.EdgesGeometry(vrCubeGeo));

    const cubeCoords: Array<[number, number, number, number]> = [
      [-halfW - 1.65, 1.95, -halfD - 1.45, 0.1],
      [halfW + 1.65, 1.95, -halfD - 1.45, 1.4],
      [-halfW - 1.75, 1.42, halfD * 0.48, 2.6],
      [halfW + 1.75, 1.42, halfD * 0.48, 3.8],
    ];
    for (const [cx, cy, cz, ph] of cubeCoords) {
      const grp = new THREE.Group();
      grp.position.set(cx, cy, cz);
      const box = new THREE.Mesh(vrCubeGeo, vrGlassMat);
      const edges = new THREE.LineSegments(vrEdgesGeo, wireMat);
      grp.add(box, edges);
      this.group.add(grp);
      this.bobRotators.push({
        obj: grp,
        baseY: cy,
        bobAmp: 0.26,
        bobSpeed: 1.25,
        rotSpeedY: 0.48,
        rotSpeedX: 0.32,
        phase: ph,
      });
    }

    // Horizon grid pylons with rising cyan scan rings
    const pylonGeo = this.track(new THREE.CylinderGeometry(0.09, 0.14, 2.8, 6));
    const ringGeo = this.track(new THREE.TorusGeometry(0.28, 0.024, 6, 16));
    ringGeo.rotateX(Math.PI / 2);
    const pylonCoords: Array<[number, number, number]> = [
      [-halfW - 1.48, -halfD + 2.0, 0.2],
      [halfW + 1.48, -halfD + 2.0, 0.7],
      [-halfW - 1.48, 0.6, 0.4],
      [halfW + 1.48, 0.6, 0.9],
    ];
    for (const [px, pz, ph] of pylonCoords) {
      const p = new THREE.Mesh(pylonGeo, monoMat);
      p.position.set(px, 1.32, pz);
      this.group.add(p);

      const rm = this.makeBasicMat('#22d3ee', { transparent: true, opacity: 0.5, depthWrite: false });
      const ring = new THREE.Mesh(ringGeo, rm);
      ring.position.set(px, 0.2, pz);
      this.group.add(ring);
      this.ringPulses.push({ mesh: ring, baseY: 0.18, span: 2.35, phase: ph, speed: 0.36 });
    }

    // Digital wire motes (FX only)
    const moteGeo = this.track(new THREE.OctahedronGeometry(0.06, 0));
    for (let i = 0; i < 18; i++) {
      const m = new THREE.Mesh(moteGeo, this.makeBasicMat(i % 2 === 0 ? '#00d4ff' : '#a78bfa', { transparent: true, opacity: 0.62 }));
      this.addFxOnly(m);
      this.group.add(m);
      this.motes.push({
        mesh: m,
        baseX: Math.sin(i * 3.1) * (halfW + 1.3),
        baseY: 0.6,
        baseZ: Math.cos(i * 2.5) * (halfD * 0.8) - 1.0,
        phase: i * 0.55,
        speed: 0.42 + (i % 3) * 0.15,
        radius: 0.55,
        riseHeight: 2.5,
      });
    }

    // Blender Cycles Perimeter Pack — Futuristic Cyber-Grid Metaverse Plaza (ZERO wooden hedges!)
    const dt = '#eef0ff';
    const nt = '#5b568a';
    // Towering Stepped Cyber-HQ Skyline Monoliths flanking the North Infinity Arches
    this.addBlenderProp({ assetId: 'prop_hq_tower_b', x: -halfW * 0.65, z: -halfD - 2.02, size: 6.95, isNight, yBase, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_hq_tower_b', x: halfW * 0.65, z: -halfD - 2.02, size: 6.95, isNight, yBase, flipX: true, dayTint: dt, nightTint: nt });
    // Tall Neon-Cyan Cyber Ticker Monoliths framing North & West/East grid deck
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: -halfW * 0.31, z: -halfD - 1.98, size: 3.55, isNight, yBase, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: halfW * 0.31, z: -halfD - 1.98, size: 3.55, isNight, yBase, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: -halfW - 1.95, z: 3.2, size: 3.25, isNight, yBase, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: halfW + 1.95, z: 3.2, size: 3.25, isNight, yBase, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: -halfW - 1.95, z: 8.8, size: 3.1, isNight, yBase, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ticker_pylon', x: halfW + 1.95, z: 8.8, size: 3.1, isNight, yBase, dayTint: dt, nightTint: nt });
    // Autonomous Futuristic EV Transit Pods & Tall Cyber Grid Streetlights
    this.addBlenderProp({ assetId: 'prop_ev_shuttle', x: -halfW - 1.95, z: -1.8, size: 2.55, isNight, yBase, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_ev_shuttle', x: halfW + 1.95, z: -1.8, size: 2.55, isNight, yBase, flipX: true, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: -halfW - 1.92, z: -7.6, size: 3.25, isNight, yBase, dayTint: dt, nightTint: nt });
    this.addBlenderProp({ assetId: 'prop_streetlight', x: halfW + 1.92, z: -7.6, size: 3.25, isNight, yBase, flipX: true, dayTint: dt, nightTint: nt });
  }

  /**
   * v1.13 Hero 2.5D Showcase Layer — frames all 10 boards with biome rim glows
   * and iconic animated North-horizon landmarks complementing the Blender Cycles
   * perimeter prop pack (keeping South rim strictly y <= 0.68).
   */
  private addHeroShowcase(mapId: string, halfW: number, halfD: number, isNight: boolean): void {
    const yBase = -0.075;

    // Helper: glowing outer diorama frame rim around apron
    const addRimGlow = (color: string, sideM: number, northM: number, southM: number, yRim = yBase) => {
      const outerW = halfW * 2 + sideM * 2;
      const outerD = halfD * 2 + northM + southM;
      const centerZ = (southM - northM) * 0.5;
      const rimMat = this.makeGlowMat(color, isNight ? 0.9 : 0.62);
      const hGeo = this.track(new THREE.BoxGeometry(outerW + 0.06, 0.04, 0.075));
      const vGeo = this.track(new THREE.BoxGeometry(0.075, 0.04, outerD + 0.06));
      const n = new THREE.Mesh(hGeo, rimMat);
      n.position.set(0, yRim + 0.02, -halfD - northM);
      const s = new THREE.Mesh(hGeo, rimMat);
      s.position.set(0, yRim + 0.02, halfD + southM);
      const w = new THREE.Mesh(vGeo, rimMat);
      w.position.set(-halfW - sideM, yRim + 0.02, centerZ);
      const e = new THREE.Mesh(vGeo, rimMat);
      e.position.set(halfW + sideM, yRim + 0.02, centerZ);
      this.group.add(n, s, w, e);
    };

    switch (mapId) {
      case 'small_silicon_strip': {
        addRimGlow('#2dd4bf', 2.65, 2.85, 1.55);
        // Glowing neon ticker frame halos behind North billboards
        const haloMat = this.makeGlowMat('#2dd4bf', isNight ? 0.85 : 0.55);
        const haloGeo = this.track(new THREE.BoxGeometry(2.95, 0.08, 0.18));
        for (const bx of [-halfW * 0.5, halfW * 0.5]) {
          this.addContactShadow(bx, yBase, -halfD - 1.78, 1.55, 0.62, 0.42);
          const barTop = new THREE.Mesh(haloGeo, haloMat);
          barTop.position.set(bx, 1.9, -halfD - 1.78);
          barTop.rotation.y = bx < 0 ? 0.12 : -0.12;
          this.group.add(barTop);
        }
        // Master v3.0 perimeter hero: Silicon Strip Marquee Sign
        this.addBlenderProp({ assetId: 'ss_prop_strip_sign', x: -halfW - 1.75, z: 2.6, size: 2.75, isNight, yBase, nightTint: '#9fb4cf' });
        this.addBlenderProp({ assetId: 'ss_prop_strip_sign', x: halfW + 1.75, z: 2.6, size: 2.75, isNight, yBase, flipX: true, nightTint: '#9fb4cf' });
        break;
      }

      case 'small_data_center_bridges': {
        addRimGlow('#38bdf8', 2.85, 2.75, 1.35);
        // Glowing liquid-coolant core beacon rings rising on North-Center
        const coreMat = this.makeGlowMat('#38bdf8', isNight ? 0.92 : 0.65);
        const coreGeo = this.track(new THREE.TorusGeometry(0.42, 0.045, 8, 20));
        coreGeo.rotateX(Math.PI / 2);
        for (const cx of [-2.3, 0, 2.3]) {
          this.addContactShadow(cx, yBase, -halfD - 1.48, 0.65, 0.65, 0.42);
          const ring = new THREE.Mesh(coreGeo, coreMat);
          ring.position.set(cx, 1.85, -halfD - 1.48);
          this.group.add(ring);
          this.ringPulses.push({ mesh: ring, baseY: 0.35, span: 1.75, phase: cx * 0.25 + 0.5, speed: 0.45 });
        }
        // Master v3.0 perimeter hero: Twin UPS Cooling Towers
        this.addBlenderProp({ assetId: 'dc_prop_cooling_tower', x: -halfW - 2.0, z: -3.0, size: 2.9, isNight, yBase, nightTint: '#8ba8c7' });
        this.addBlenderProp({ assetId: 'dc_prop_cooling_tower', x: halfW + 2.0, z: -3.0, size: 2.9, isNight, yBase, flipX: true, nightTint: '#8ba8c7' });
        break;
      }

      case 'small_garage_startup': {
        addRimGlow('#fbbf24', 2.65, 2.65, 1.35);
        // Glowing warm startup neon gantry sign above North garage ("SERIES A · LAUNCH" cleanly padded!)
        this.addContactShadow(0, yBase, -halfD - 1.72, 2.2, 0.75, 0.45);
        const signTex = this.makeCanvasTex(512, 128, (ctx, w, h) => {
          ctx.fillStyle = '#1c1512';
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 8;
          ctx.strokeRect(8, 8, w - 16, h - 16);
          ctx.fillStyle = '#fef08a';
          ctx.font = '700 40px "Chakra Petch", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('SERIES A · LAUNCH', w / 2, h / 2 + 2, w - 52);
        });
        const gantry = new THREE.Group();
        gantry.position.set(0, yBase, -halfD - 1.72);
        const postMat = this.makeStdMat('#44382f', { roughness: 0.55, metalness: 0.5 });
        const pGeo = this.track(new THREE.CylinderGeometry(0.07, 0.085, 1.95, 8));
        for (const px of [-1.85, 1.85]) {
          const p = new THREE.Mesh(pGeo, postMat);
          p.position.set(px, 0.975, 0);
          gantry.add(p);
        }
        const board = new THREE.Mesh(
          this.track(new THREE.BoxGeometry(3.95, 0.92, 0.16)),
          this.makeBasicMat('#ffffff', { map: signTex, toneMapped: false })
        );
        board.position.set(0, 1.95, 0);
        gantry.add(board);
        this.group.add(gantry);
        // Master v3.0 perimeter hero: Open-Door Garage Bay + Cart
        this.addBlenderProp({ assetId: 'gs_prop_garage_bay', x: -halfW + 1.6, z: -halfD - 1.75, size: 2.9, isNight, yBase, nightTint: '#9fb0c7' });
        this.addBlenderProp({ assetId: 'gs_prop_garage_bay', x: halfW - 1.6, z: -halfD - 1.75, size: 2.9, isNight, yBase, flipX: true, nightTint: '#9fb0c7' });
        break;
      }

      case 'medium_ipo_trading_floor': {
        addRimGlow('#fde047', 2.85, 2.95, 1.45);
        // Monumental gilded Opening Bell halo arch
        this.addContactShadow(0, yBase, -halfD - 1.55, 2.3, 1.1, 0.5);
        const archGeo = this.track(new THREE.TorusGeometry(1.75, 0.11, 10, 28, Math.PI));
        const archMat = this.makeGlowMat('#fde047', isNight ? 0.96 : 0.78);
        const arch = new THREE.Mesh(archGeo, archMat);
        arch.position.set(0, 1.05, -halfD - 1.65);
        this.group.add(arch);
        // Master v3.0 perimeter hero: IPO Opening Bell Podium
        this.addBlenderProp({ assetId: 'ipo_prop_bell_podium', x: -halfW - 1.85, z: -2.2, size: 2.85, isNight, yBase, nightTint: '#c2b99e' });
        this.addBlenderProp({ assetId: 'ipo_prop_bell_podium', x: halfW + 1.85, z: -2.2, size: 2.85, isNight, yBase, flipX: true, nightTint: '#c2b99e' });
        break;
      }

      case 'medium_antitrust_canyon': {
        addRimGlow('#f59e0b', 2.75, 2.95, 1.4);
        // Monumental glowing golden holographic Scales of Justice floating above North courthouse
        this.addContactShadow(0, yBase, -halfD - 1.65, 2.1, 0.95, 0.48);
        const holoGold = this.makeGlowMat('#fbbf24', isNight ? 0.92 : 0.72);
        const scalesGrp = new THREE.Group();
        scalesGrp.position.set(0, 3.2, -halfD - 1.65);
        const beam = new THREE.Mesh(this.track(new THREE.BoxGeometry(2.4, 0.08, 0.08)), holoGold);
        const mast = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.06, 0.1, 1.35, 8)), holoGold);
        mast.position.y = -0.52;
        const panGeo = this.track(new THREE.TorusGeometry(0.36, 0.045, 8, 16));
        panGeo.rotateX(Math.PI / 2);
        const panL = new THREE.Mesh(panGeo, holoGold);
        panL.position.set(-1.12, -0.45, 0);
        const panR = new THREE.Mesh(panGeo, holoGold);
        panR.position.set(1.12, -0.45, 0);
        scalesGrp.add(beam, mast, panL, panR);
        this.group.add(scalesGrp);
        this.bobRotators.push({
          obj: scalesGrp,
          baseY: 3.2,
          bobAmp: 0.14,
          bobSpeed: 1.5,
          rotSpeedY: 0.45,
          rotSpeedX: 0,
          phase: 0.3,
        });
        // Master v3.0 perimeter hero: Courthouse Facade + Scales
        this.addBlenderProp({ assetId: 'ac_prop_courthouse_facade', x: -halfW - 1.75, z: -4.9, size: 2.95, isNight, yBase, nightTint: '#b0aba0' });
        this.addBlenderProp({ assetId: 'ac_prop_courthouse_facade', x: halfW + 1.75, z: -4.9, size: 2.95, isNight, yBase, flipX: true, nightTint: '#b0aba0' });
        break;
      }

      case 'medium_cloud_campus': {
        addRimGlow('#34d399', 2.85, 2.95, 1.35, -0.12);
        // Gleaming architectural glass-atrium geodesic domes on North horizon
        const domeGeo = this.track(new THREE.SphereGeometry(1.45, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5));
        const domeGlassMat = this.makeStdMat(isNight ? '#164e63' : '#a7f3d0', {
          roughness: 0.14,
          metalness: 0.35,
          emissive: '#10b981',
          emissiveIntensity: isNight ? 0.45 : 0.18,
          transparent: true,
          opacity: 0.72,
        });
        const ribMat = this.makeGlowMat('#6ee7b7', isNight ? 0.9 : 0.6);
        const ribGeo = this.track(new THREE.TorusGeometry(1.46, 0.04, 6, 24, Math.PI));

        for (const dx of [-halfW * 0.48, halfW * 0.48]) {
          this.addContactShadow(dx, -0.12, -halfD - 1.72, 1.65, 1.25, 0.44);
          const dGrp = new THREE.Group();
          dGrp.position.set(dx, -0.12, -halfD - 1.72);
          dGrp.add(new THREE.Mesh(domeGeo, domeGlassMat));
          for (let r = 0; r < 3; r++) {
            const rib = new THREE.Mesh(ribGeo, ribMat);
            rib.rotation.y = (r / 3) * Math.PI;
            dGrp.add(rib);
          }
          this.group.add(dGrp);
        }
        // Master v3.0 perimeter hero: Red-Brick Clock Tower
        this.addBlenderProp({ assetId: 'cc_prop_clock_tower', x: -halfW - 1.85, z: -4.2, size: 3.45, isNight, yBase: -0.12, nightTint: '#9fb8ba' });
        this.addBlenderProp({ assetId: 'cc_prop_clock_tower', x: halfW + 1.85, z: -4.2, size: 3.45, isNight, yBase: -0.12, flipX: true, nightTint: '#9fb8ba' });
        break;
      }

      case 'large_wall_street_corridor': {
        addRimGlow('#fbbf24', 3.15, 3.35, 1.55);
        // Backlit golden halo ring framing the North-Center Charging Bull monument
        this.addContactShadow(0, yBase, -halfD - 1.55, 1.8, 1.2, 0.52);
        const bullHalo = new THREE.Mesh(
          this.track(new THREE.TorusGeometry(1.15, 0.06, 8, 28)),
          this.makeGlowMat('#fbbf24', isNight ? 0.92 : 0.65)
        );
        bullHalo.position.set(0, 1.25, -halfD - 1.75);
        this.group.add(bullHalo);
        // Master v3.0 perimeter hero: Bronze Charging Bull
        this.addBlenderProp({ assetId: 'ws_prop_charging_bull', x: -halfW * 0.45, z: -halfD - 2.05, size: 2.9, isNight, yBase, nightTint: '#c2b99e' });
        this.addBlenderProp({ assetId: 'ws_prop_charging_bull', x: halfW * 0.45, z: -halfD - 2.05, size: 2.9, isNight, yBase, flipX: true, nightTint: '#c2b99e' });
        break;
      }

      case 'large_fab_foundry': {
        addRimGlow('#f97316', 3.25, 3.2, 1.45);
        // Glowing vertical EUV amber-orange laser conduits along North horizon
        const laserMat = this.makeGlowMat('#fb923c', isNight ? 0.95 : 0.72);
        const laserGeo = this.track(new THREE.CylinderGeometry(0.14, 0.22, 3.0, 10));
        for (const lx of [-2.4, 2.4]) {
          this.addContactShadow(lx, yBase, -halfD - 1.85, 0.85, 0.85, 0.46);
          const col = new THREE.Mesh(laserGeo, laserMat);
          col.position.set(lx, 1.45, -halfD - 1.85);
          this.group.add(col);
        }
        // Master v3.0 perimeter hero: Cleanroom Exhaust Stacks
        this.addBlenderProp({ assetId: 'ff_prop_foundry_chimney', x: -halfW - 2.18, z: -5.6, size: 3.45, isNight, yBase, nightTint: '#9fb0ba' });
        this.addBlenderProp({ assetId: 'ff_prop_foundry_chimney', x: halfW + 2.18, z: -5.6, size: 3.45, isNight, yBase, flipX: true, nightTint: '#9fb0ba' });
        break;
      }

      case 'large_metaverse_plaza': {
        addRimGlow('#e879f9', 3.2, 3.3, 1.5, -0.08);
        // Soaring double neon Magenta & Cyan Infinity Arches framing the North skyline
        const archOuter = this.track(new THREE.TorusGeometry(3.4, 0.12, 10, 36, Math.PI));
        const archInner = this.track(new THREE.TorusGeometry(2.55, 0.09, 10, 32, Math.PI));
        const magMat = this.makeGlowMat('#e879f9', isNight ? 0.98 : 0.8);
        const cyaMat = this.makeGlowMat('#38bdf8', isNight ? 0.98 : 0.8);

        this.addContactShadow(0, -0.08, -halfD - 1.85, 3.8, 1.1, 0.48);
        const m1 = new THREE.Mesh(archOuter, magMat);
        m1.position.set(0, 0.02, -halfD - 1.9);
        const m2 = new THREE.Mesh(archInner, cyaMat);
        m2.position.set(0, 0.02, -halfD - 1.65);
        this.group.add(m1, m2);

        // Floating rotating neon crystal octahedrons on NW / NE corners
        const crysGeo = this.track(new THREE.OctahedronGeometry(0.68, 0));
        for (const [cx, col] of [[-halfW - 1.4, '#38bdf8'], [halfW + 1.4, '#e879f9']] as const) {
          this.addContactShadow(cx, -0.08, -halfD - 1.55, 0.95, 0.95, 0.45);
          const cr = new THREE.Mesh(crysGeo, this.makeGlowMat(col, isNight ? 0.92 : 0.72));
          cr.position.set(cx, 3.2, -halfD - 1.55);
          this.group.add(cr);
          this.bobRotators.push({
            obj: cr,
            baseY: 3.2,
            bobAmp: 0.22,
            bobSpeed: 1.6,
            rotSpeedY: 0.85,
            rotSpeedX: 0.35,
            phase: cx > 0 ? 1.5 : 0.2,
          });
        }
        // Master v3.0 perimeter hero: Neon Portal Arch
        this.addBlenderProp({ assetId: 'mp_prop_holo_arch', x: -halfW - 2.05, z: 0, size: 3.3, isNight, yBase: -0.08, nightTint: '#b0a8d8' });
        this.addBlenderProp({ assetId: 'mp_prop_holo_arch', x: halfW + 2.05, z: 0, size: 3.3, isNight, yBase: -0.08, flipX: true, nightTint: '#b0a8d8' });
        break;
      }

      case 'small_christmas_village': {
        addRimGlow('#fbbf24', 2.65, 2.65, 1.35);
        break;
      }

      case 'medium_polar_express_depot': {
        addRimGlow('#fbbf24', 2.85, 2.95, 1.45);
        break;
      }

      case 'medium_new_years_2027': {
        addRimGlow('#f7c468', 2.85, 2.95, 1.5);
        break;
      }

      case 'large_north_pole': {
        addRimGlow('#2dd4bf', 2.05, 2.15, 1.85);
        break;
      }

      default:
        break;
    }
  }

  private buildChristmasVillage(halfW: number, halfD: number, isNight: boolean): void {
    const yBase = -0.075;
    // Warm alpine cobblestone apron toned to blend cleanly with lamppost stone plinths
    this.addPerimeterApron(
      halfW,
      halfD,
      2.65,
      2.65,
      1.35,
      isNight ? '#2b241f' : '#beb6aa',
      isNight ? '#1b1511' : '#968c7f',
      yBase,
      0.42,
      '#fbbf24'
    );

    const snowMat = this.makeStdMat(isNight ? '#909fb5' : '#f4f7fb', { roughness: 0.8, metalness: 0.04 });
    const driftGeo = this.track(new THREE.SphereGeometry(0.9, 10, 6));
    for (const [dx, dz, sx, sy, sz] of [
      [-halfW - 1.55, -halfD - 1.35, 1.35, 0.36, 0.95],
      [halfW + 1.55, -halfD - 1.35, 1.35, 0.36, 0.95],
      [0, -halfD - 1.55, 1.85, 0.32, 0.75],
    ]) {
      const d = new THREE.Mesh(driftGeo, snowMat);
      d.position.set(dx, yBase + 0.06, dz);
      d.scale.set(sx, sy, sz);
      this.group.add(d);
    }

    // Holiday v1.1 bespoke alpine lamppost arches (North + flanking West/East, zero overlap!)
    const nt = '#d4c3b0';
    this.addBlenderProp({ assetId: 'cv_prop_lamppost_arch', x: -halfW * 0.52, z: -halfD - 1.55, size: 2.65, isNight, yBase, nightTint: nt });
    this.addBlenderProp({ assetId: 'cv_prop_lamppost_arch', x: halfW * 0.52, z: -halfD - 1.55, size: 2.65, isNight, yBase, flipX: true, nightTint: nt });
    this.addBlenderProp({ assetId: 'cv_prop_lamppost_arch', x: -halfW - 1.55, z: -3.6, size: 2.55, isNight, yBase, nightTint: nt });
    this.addBlenderProp({ assetId: 'cv_prop_lamppost_arch', x: halfW + 1.55, z: -3.6, size: 2.55, isNight, yBase, flipX: true, nightTint: nt });
    this.addBlenderProp({ assetId: 'cv_prop_lamppost_arch', x: -halfW - 1.55, z: 2.6, size: 2.55, isNight, yBase, nightTint: nt });
    this.addBlenderProp({ assetId: 'cv_prop_lamppost_arch', x: halfW + 1.55, z: 2.6, size: 2.55, isNight, yBase, flipX: true, nightTint: nt });

    // Gentle warm alpine snowfall particles (FX only)
    const flakeGeo = this.track(new THREE.OctahedronGeometry(0.055, 0));
    const flakeMat = this.makeBasicMat('#fff8eb', { transparent: true, opacity: 0.72, depthWrite: false });
    for (let i = 0; i < 28; i++) {
      const side = (i % 3) - 1;
      const fx = side === 0 ? ((i * 3.7) % (halfW * 2)) - halfW : side * (halfW + 1.2 + (i % 3) * 0.45);
      const fz = ((i * 2.9) % (halfD * 2 + 2.4)) - (halfD + 1.8);
      const m = new THREE.Mesh(flakeGeo, flakeMat);
      m.position.set(fx, 1.8 + (i % 5) * 0.55, fz);
      this.addFxOnly(m);
      this.group.add(m);
      this.bobRotators.push({
        obj: m,
        baseY: m.position.y,
        bobAmp: 0.55,
        bobSpeed: 0.55 + (i % 4) * 0.14,
        rotSpeedY: 0.6,
        rotSpeedX: 0.35,
        phase: i * 0.7,
      });
    }
  }

  private buildPolarExpressDepot(halfW: number, halfD: number, isNight: boolean): void {
    const yBase = -0.075;
    // Slate-stone Victorian depot apron toned to blend cleanly with lamp plinths
    this.addPerimeterApron(
      halfW,
      halfD,
      2.85,
      2.95,
      1.45,
      isNight ? '#212b38' : '#b7bec7',
      isNight ? '#131922' : '#8d96a1',
      yBase,
      0.42,
      '#fbbf24'
    );

    const ironMat = this.makeStdMat(isNight ? '#2d3a4f' : '#3a4658', { roughness: 0.46, metalness: 0.64 });
    const stoneMat = this.makeStdMat(isNight ? '#334155' : '#8b939e', { roughness: 0.72, metalness: 0.1 });
    const brassMat = this.makeStdMat('#d4a64a', {
      roughness: 0.28,
      metalness: 0.78,
      emissive: '#fbbf24',
      emissiveIntensity: isNight ? 0.42 : 0.14,
    });
    const bulbMat = this.makeGlowMat('#fef08a', isNight ? 0.96 : 0.68);

    // North grand Victorian iron-and-brass train shed portico framing the twin central tracks
    const archZ = -halfD - 1.55;
    this.addContactShadow(0, yBase, archZ, 3.1, 1.0, 0.46);
    const pierGeo = this.track(new THREE.BoxGeometry(0.52, 0.85, 0.56));
    const capGeo = this.track(new THREE.BoxGeometry(0.64, 0.12, 0.68));
    for (const px of [-2.45, 2.45]) {
      const pier = new THREE.Mesh(pierGeo, stoneMat);
      pier.position.set(px, yBase + 0.42, archZ);
      const cap = new THREE.Mesh(capGeo, brassMat);
      cap.position.set(px, yBase + 0.88, archZ);
      this.group.add(pier, cap);
    }
    const lintel = new THREE.Mesh(this.track(new THREE.BoxGeometry(5.5, 0.22, 0.5)), ironMat);
    lintel.position.set(0, yBase + 1.02, archZ);
    const lintelTrim = new THREE.Mesh(this.track(new THREE.BoxGeometry(5.56, 0.06, 0.56)), brassMat);
    lintelTrim.position.set(0, yBase + 1.16, archZ);
    const bulbGeo = this.track(new THREE.SphereGeometry(0.055, 6, 6));
    for (let i = -4; i <= 4; i++) {
      const b = new THREE.Mesh(bulbGeo, bulbMat);
      b.position.set(i * 0.58, yBase + 0.92, archZ + 0.28);
      this.group.add(b);
    }
    const archBeam = new THREE.Mesh(
      this.track(new THREE.TorusGeometry(2.2, 0.16, 10, 32, Math.PI)),
      ironMat
    );
    archBeam.position.set(0, yBase + 1.02, archZ);
    const archTrim = new THREE.Mesh(
      this.track(new THREE.TorusGeometry(2.2, 0.05, 8, 32, Math.PI)),
      brassMat
    );
    archTrim.position.set(0, yBase + 1.02, archZ + 0.14);
    this.group.add(lintel, lintelTrim, archBeam, archTrim);

    // Holiday v1.1 bespoke Victorian brass station lamps (North + flanking West/East, zero overlap!)
    const nt = '#c8d6e8';
    this.addBlenderProp({ assetId: 'pe_prop_victorian_lamp', x: -halfW * 0.56, z: -halfD - 1.75, size: 2.65, isNight, yBase, nightTint: nt });
    this.addBlenderProp({ assetId: 'pe_prop_victorian_lamp', x: halfW * 0.56, z: -halfD - 1.75, size: 2.65, isNight, yBase, flipX: true, nightTint: nt });
    this.addBlenderProp({ assetId: 'pe_prop_victorian_lamp', x: -halfW - 1.75, z: -5.2, size: 2.55, isNight, yBase, nightTint: nt });
    this.addBlenderProp({ assetId: 'pe_prop_victorian_lamp', x: halfW + 1.75, z: -5.2, size: 2.55, isNight, yBase, flipX: true, nightTint: nt });
    this.addBlenderProp({ assetId: 'pe_prop_victorian_lamp', x: -halfW - 1.75, z: 4.6, size: 2.55, isNight, yBase, nightTint: nt });
    this.addBlenderProp({ assetId: 'pe_prop_victorian_lamp', x: halfW + 1.75, z: 4.6, size: 2.55, isNight, yBase, flipX: true, nightTint: nt });

    // Gentle evening depot snowfall (FX only)
    const flakeGeo = this.track(new THREE.OctahedronGeometry(0.055, 0));
    const flakeMat = this.makeBasicMat('#e6f2ff', { transparent: true, opacity: 0.72, depthWrite: false });
    for (let i = 0; i < 32; i++) {
      const side = (i % 3) - 1;
      const fx = side === 0 ? ((i * 4.1) % (halfW * 2)) - halfW : side * (halfW + 1.2 + (i % 3) * 0.5);
      const fz = ((i * 3.1) % (halfD * 2 + 2.8)) - (halfD + 2.0);
      const m = new THREE.Mesh(flakeGeo, flakeMat);
      m.position.set(fx, 1.9 + (i % 5) * 0.58, fz);
      this.addFxOnly(m);
      this.group.add(m);
      this.bobRotators.push({
        obj: m,
        baseY: m.position.y,
        bobAmp: 0.58,
        bobSpeed: 0.52 + (i % 4) * 0.14,
        rotSpeedY: 0.55,
        rotSpeedX: 0.3,
        phase: i * 0.63,
      });
    }
  }

  private buildNewYearsPlaza(halfW: number, halfD: number, isNight: boolean): void {
    const yBase = -0.075;
    // Obsidian-gold luxury perimeter apron
    this.addPerimeterApron(
      halfW,
      halfD,
      2.85,
      2.95,
      1.5,
      isNight ? '#1d222e' : '#2e3545',
      isNight ? '#11151f' : '#1e2433',
      yBase,
      0.44,
      '#c9a24b'
    );

    // North scrolling Midnight Countdown ticker marquee
    const marqueeZ = -halfD - 1.25;
    const tickerTex = this.makeCanvasTex(512, 64, (ctx, w, h) => {
      ctx.fillStyle = '#121722';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#f7c468';
      ctx.font = '700 24px "JetBrains Mono", monospace';
      ctx.textBaseline = 'middle';
      ctx.fillText('MIDNIGHT COUNTDOWN PLAZA  ·  2027  ·  2X SHARES EVENT  ·  DEC 31 - JAN 1  ·  ', 10, h / 2);
    });
    tickerTex.wrapS = THREE.RepeatWrapping;
    const tickerFrame = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(5.6, 0.36, 0.14)),
      this.makeStdMat('#c9a24b', { roughness: 0.32, metalness: 0.72 })
    );
    tickerFrame.position.set(0, yBase + 0.24, marqueeZ);
    const tickerMat = this.makeBasicMat('#ffffff', { map: tickerTex, toneMapped: false });
    const tickerMesh = new THREE.Mesh(this.track(new THREE.PlaneGeometry(5.35, 0.24)), tickerMat);
    tickerMesh.position.set(0, yBase + 0.24, marqueeZ + 0.08);
    this.group.add(tickerFrame, tickerMesh);
    this.scrollTexes.push({ tex: tickerTex, speedX: 0.13 });

    // Blender Cycles New Year's Perimeter Pack — ALL 5 Hero Assets
    const dt = '#ffffff';
    const nt = '#d8d0be';
    const warmNt = '#e6dec8';

    // 1. North Centerpiece Illuminated "2027" Marquee Sign (`nye_prop_marquee_2027`)
    this.addBlenderProp({
      assetId: 'nye_prop_marquee_2027',
      x: 0,
      z: -halfD - 2.05,
      size: 4.5,
      isNight,
      yBase,
      dayTint: dt,
      nightTint: warmNt,
    });

    // 2. Twin Times-Square-style Countdown Ball Towers (`nye_prop_countdown_tower`) flanking North Plaza
    this.addBlenderProp({
      assetId: 'nye_prop_countdown_tower',
      x: -halfW * 0.62,
      z: -halfD - 1.92,
      size: 5.4,
      isNight,
      yBase,
      dayTint: dt,
      nightTint: warmNt,
    });
    this.addBlenderProp({
      assetId: 'nye_prop_countdown_tower',
      x: halfW * 0.62,
      z: -halfD - 1.92,
      size: 5.4,
      isNight,
      yBase,
      flipX: true,
      dayTint: dt,
      nightTint: warmNt,
    });

    // 3. Sculpted Golden Firework Starburst Pedestals (`nye_prop_firework_burst`) on NW & NE outer corners
    this.addBlenderProp({
      assetId: 'nye_prop_firework_burst',
      x: -halfW - 1.55,
      z: -halfD - 1.75,
      size: 4.1,
      isNight,
      yBase,
      dayTint: dt,
      nightTint: warmNt,
    });
    this.addBlenderProp({
      assetId: 'nye_prop_firework_burst',
      x: halfW + 1.55,
      z: -halfD - 1.75,
      size: 4.1,
      isNight,
      yBase,
      flipX: true,
      dayTint: dt,
      nightTint: warmNt,
    });

    // 4. Ceremonial Illuminated String-Light Arches (`nye_prop_light_arch`) along West & East mid-flanks
    this.addBlenderProp({
      assetId: 'nye_prop_light_arch',
      x: -halfW - 1.72,
      z: -3.2,
      size: 3.65,
      isNight,
      yBase,
      dayTint: dt,
      nightTint: warmNt,
    });
    this.addBlenderProp({
      assetId: 'nye_prop_light_arch',
      x: halfW + 1.72,
      z: -3.2,
      size: 3.65,
      isNight,
      yBase,
      flipX: true,
      dayTint: dt,
      nightTint: warmNt,
    });
    this.addBlenderProp({
      assetId: 'nye_prop_light_arch',
      x: -halfW - 1.72,
      z: 4.8,
      size: 3.55,
      isNight,
      yBase,
      dayTint: dt,
      nightTint: warmNt,
    });
    this.addBlenderProp({
      assetId: 'nye_prop_light_arch',
      x: halfW + 1.72,
      z: 4.8,
      size: 3.55,
      isNight,
      yBase,
      flipX: true,
      dayTint: dt,
      nightTint: warmNt,
    });

    // 5. VIP Champagne Cocktail Tables (`nye_prop_champagne_table`) along flanks + low South rim corners (y <= 0.65)
    this.addBlenderProp({
      assetId: 'nye_prop_champagne_table',
      x: -halfW - 1.55,
      z: 0.8,
      size: 2.05,
      isNight,
      yBase,
      dayTint: dt,
      nightTint: nt,
    });
    this.addBlenderProp({
      assetId: 'nye_prop_champagne_table',
      x: halfW + 1.55,
      z: 0.8,
      size: 2.05,
      isNight,
      yBase,
      flipX: true,
      dayTint: dt,
      nightTint: nt,
    });
    this.addBlenderProp({
      assetId: 'nye_prop_champagne_table',
      x: -halfW * 0.72,
      z: halfD + 1.05,
      size: 1.28,
      isNight,
      yBase,
      southCapY: 0.65,
      dayTint: dt,
      nightTint: nt,
    });
    this.addBlenderProp({
      assetId: 'nye_prop_champagne_table',
      x: halfW * 0.72,
      z: halfD + 1.05,
      size: 1.28,
      isNight,
      yBase,
      flipX: true,
      southCapY: 0.65,
      dayTint: dt,
      nightTint: nt,
    });
  }

  private buildNorthPoleArena(halfW: number, halfD: number, isNight: boolean): void {
    const yBase = -0.075;
    // Cozy border-hugging Arctic snow apron with aurora teal rim (v1.3)
    this.addPerimeterApron(
      halfW,
      halfD,
      2.05,
      2.15,
      1.85,
      isNight ? '#1b314c' : '#ddecf7',
      isNight ? '#0e1f33' : '#89a7bf',
      yBase,
      0.42,
      '#2dd4bf'
    );

    // v1.3 Blender Cycles North Pole Perimeter Layout — 12 border-hugging props (ALL 5 hero assets)
    const dt = '#ffffff';
    const nt = '#90b4d6';
    const warmNt = '#b7cee6';

    // North Rim (sign, center aurora tree, sleigh dock)
    this.addBlenderProp({
      assetId: 'np_prop_north_pole_sign',
      x: -10.8,
      z: -halfD - 1.05,
      size: 3.2,
      topSize: 1.45,
      isNight,
      yBase,
      dayTint: dt,
      nightTint: warmNt,
    });
    this.addBlenderProp({
      assetId: 'np_prop_aurora_tree',
      x: -0.1,
      z: -halfD - 1.15,
      size: 4.1,
      topSize: 1.65,
      isNight,
      yBase,
      dayTint: dt,
      nightTint: nt,
    });
    this.addBlenderProp({
      assetId: 'np_prop_sleigh_dock',
      x: 9.8,
      z: -halfD - 1.05,
      size: 3.8,
      topSize: 1.55,
      isNight,
      yBase,
      dayTint: dt,
      nightTint: warmNt,
    });

    // West Flank (igloo vault, snowman trader, aurora tree)
    this.addBlenderProp({
      assetId: 'np_prop_igloo_vault',
      x: -halfW - 1.08,
      z: -7.8,
      size: 3.5,
      topSize: 1.45,
      isNight,
      yBase,
      dayTint: dt,
      nightTint: warmNt,
    });
    this.addBlenderProp({
      assetId: 'np_prop_snowman_trader',
      x: -halfW - 1.08,
      z: -0.1,
      size: 3.0,
      topSize: 1.35,
      isNight,
      yBase,
      dayTint: dt,
      nightTint: nt,
    });
    this.addBlenderProp({
      assetId: 'np_prop_aurora_tree',
      x: -halfW - 1.08,
      z: 7.6,
      size: 3.8,
      topSize: 1.55,
      isNight,
      yBase,
      dayTint: dt,
      nightTint: nt,
    });

    // East Flank (mirrored aurora tree, snowman trader, igloo vault)
    this.addBlenderProp({
      assetId: 'np_prop_aurora_tree',
      x: halfW + 1.08,
      z: -7.8,
      size: 3.8,
      topSize: 1.55,
      isNight,
      yBase,
      flipX: true,
      dayTint: dt,
      nightTint: nt,
    });
    this.addBlenderProp({
      assetId: 'np_prop_snowman_trader',
      x: halfW + 1.08,
      z: -0.1,
      size: 3.0,
      topSize: 1.35,
      isNight,
      yBase,
      flipX: true,
      dayTint: dt,
      nightTint: nt,
    });
    this.addBlenderProp({
      assetId: 'np_prop_igloo_vault',
      x: halfW + 1.08,
      z: 7.6,
      size: 3.5,
      topSize: 1.45,
      isNight,
      yBase,
      flipX: true,
      dayTint: dt,
      nightTint: warmNt,
    });

    // South Rim (low sightline-safe sleigh dock, aurora tree, north pole sign — southCapY: 0.6!)
    this.addBlenderProp({
      assetId: 'np_prop_sleigh_dock',
      x: -9.9,
      z: halfD + 1.05,
      size: 1.5,
      topSize: 1.55,
      topRotY: Math.PI,
      isNight,
      yBase,
      southCapY: 0.6,
      dayTint: dt,
      nightTint: warmNt,
    });
    this.addBlenderProp({
      assetId: 'np_prop_aurora_tree',
      x: -0.1,
      z: halfD + 1.05,
      size: 1.5,
      topSize: 1.65,
      isNight,
      yBase,
      southCapY: 0.6,
      dayTint: dt,
      nightTint: nt,
    });
    this.addBlenderProp({
      assetId: 'np_prop_north_pole_sign',
      x: 10.6,
      z: halfD + 1.05,
      size: 1.4,
      topSize: 1.45,
      isNight,
      yBase,
      southCapY: 0.6,
      dayTint: dt,
      nightTint: warmNt,
    });
  }

  private clear(): void {
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    for (const r of this.resources) {
      r.dispose();
    }
    this.resources = [];
    this.contactShadowTex = null;
    this.glowHaloTex = null;
    this.fxOnlyObjects = [];
    this.blenderProps = [];
    this.movers = [];
    this.shuttles = [];
    this.sways = [];
    this.leds = [];
    this.scrollTexes = [];
    this.bobRotators = [];
    this.motes = [];
    this.steamPlumes = [];
    this.pulseMats = [];
    this.shaderMats = [];
    this.ringPulses = [];
    this.swingBellPivot = null;
  }

  public dispose(): void {
    this.disposed = true;
    this.clear();
    this.propFactory.dispose();
    for (const tex of this.perimeterTexCache.values()) {
      tex.dispose();
    }
    this.perimeterTexCache.clear();
  }
}
