/**
 * Nasdaqia Tactics Online v1.20.1 — Board-Stationary 3D Procedural Props Factory
 *
 * Replaces baked 45° isometric diamond-plinth Blender sprites for master_v3 and
 * holiday_v1_1 static props (walls, groves, covers, statues, and diamond-padded
 * perimeter landmarks) with crisp, stylized low-poly 3D diorama meshes.
 *
 * Invariants:
 * - Zero baked ground slabs (renders strictly the building/tree/prop itself).
 * - Anchored flush at y = 0.0 (zero floating gap, zero ground sinking).
 * - Base footprint fits strictly inside [-0.46, +0.46] × [-0.46, +0.46] (1×1 tile).
 * - Fully board-stationary (never billboard-rotates when cameraYaw spins 0–360°).
 * - Every geometry, material, and CanvasTexture is pooled and freed in dispose().
 */

import * as THREE from 'three';

type Disposable = { dispose: () => void };

export const PROCEDURAL_PROP_3D_IDS: ReadonlySet<string> = new Set([
  // Cloud Campus
  'cc_grove_campus_oak',
  'cc_grove_atrium_trees',
  'cc_cover_quad_bench',
  'cc_cover_solar_bench',
  'cc_wall_brick_dorm',
  'cc_wall_clock_tower',
  'cc_prop_clock_tower',
  // Holiday Maps (Christmas Village & Polar Express Depot)
  'cv_grove_wreath_pine',
  'cv_cover_gifts_wreath',
  'cv_wall_market_stall',
  'cv_prop_lamppost_arch',
  'pe_grove_snow_pine',
  'pe_cover_luggage_cart',
  'pe_wall_railcar',
  'pe_prop_victorian_lamp',
  // Antitrust Canyon
  'ac_wall_canyon_cliff',
  'ac_wall_canyon_cliff_v3',
  'ac_cover_marble_pillars',
  'ac_statue_gavel_scales',
  'ac_prop_courthouse_facade',
  // Wall Street Corridor
  'ws_wall_bank_block',
  'ws_cover_taxi_barricade',
  'ws_cover_lamp_planter',
  'ws_statue_bull',
  'ws_prop_charging_bull',
  'ws_statue_obelisk',
  'ws_statue_subway_kiosk',
  // Data Center Bridges
  'dc_wall_server_rack',
  'dc_cover_rack_pod',
  'dc_prop_cooling_tower',
  // Fab Foundry
  'ff_wall_lit_bay',
  'ff_cover_wafer_cart',
  'ff_cover_robot_arm',
  'ff_statue_litho_tower',
  'ff_prop_foundry_chimney',
  // Garage Startup
  'gs_wall_mini_garage',
  'gs_grove_planter',
  'gs_cover_workbench',
  'gs_cover_whiteboard_table',
  'gs_prop_string_pergola',
  'gs_prop_garage_bay',
  // IPO Trading Floor
  'ipo_wall_booth',
  'ipo_cover_ticker_desk',
  'ipo_statue_bell_pillar',
  'ipo_prop_bell_podium',
  // Metaverse Plaza
  'mp_grove_neon_tree',
  'mp_cover_holo_kiosk',
  'mp_statue_cyber_monolith',
  'mp_statue_voxel_avatar',
  // Silicon Strip
  'ss_grove_palm_planter',
  'ss_grove_street_tree',
  'ss_cover_bus_stop',
  'ss_prop_neon_billboard',
  'ss_prop_strip_sign',
]);

export function hasProceduralProp3D(assetId: string): boolean {
  return PROCEDURAL_PROP_3D_IDS.has(assetId);
}

const SHADOW_RADII: Readonly<Record<string, { rx: number; rz: number }>> = {
  // Cloud Campus
  cc_grove_campus_oak: { rx: 0.44, rz: 0.38 },
  cc_grove_atrium_trees: { rx: 0.42, rz: 0.38 },
  cc_cover_quad_bench: { rx: 0.38, rz: 0.30 },
  cc_cover_solar_bench: { rx: 0.40, rz: 0.28 },
  cc_wall_brick_dorm: { rx: 0.48, rz: 0.46 },
  cc_wall_clock_tower: { rx: 0.44, rz: 0.44 },
  cc_prop_clock_tower: { rx: 0.44, rz: 0.44 },
  // Holiday
  cv_grove_wreath_pine: { rx: 0.44, rz: 0.40 },
  pe_grove_snow_pine: { rx: 0.44, rz: 0.40 },
  cv_cover_gifts_wreath: { rx: 0.38, rz: 0.34 },
  pe_cover_luggage_cart: { rx: 0.40, rz: 0.32 },
  cv_wall_market_stall: { rx: 0.48, rz: 0.44 },
  pe_wall_railcar: { rx: 0.48, rz: 0.40 },
  cv_prop_lamppost_arch: { rx: 0.22, rz: 0.20 },
  pe_prop_victorian_lamp: { rx: 0.22, rz: 0.20 },
  // Antitrust
  ac_wall_canyon_cliff: { rx: 0.48, rz: 0.48 },
  ac_wall_canyon_cliff_v3: { rx: 0.48, rz: 0.48 },
  ac_cover_marble_pillars: { rx: 0.42, rz: 0.28 },
  ac_statue_gavel_scales: { rx: 0.34, rz: 0.32 },
  ac_prop_courthouse_facade: { rx: 0.46, rz: 0.38 },
  // Wall Street
  ws_wall_bank_block: { rx: 0.48, rz: 0.48 },
  ws_cover_taxi_barricade: { rx: 0.38, rz: 0.24 },
  ws_cover_lamp_planter: { rx: 0.36, rz: 0.32 },
  ws_statue_bull: { rx: 0.36, rz: 0.26 },
  ws_prop_charging_bull: { rx: 0.36, rz: 0.26 },
  ws_statue_obelisk: { rx: 0.34, rz: 0.34 },
  ws_statue_subway_kiosk: { rx: 0.44, rz: 0.38 },
  // Data Center
  dc_wall_server_rack: { rx: 0.46, rz: 0.44 },
  dc_cover_rack_pod: { rx: 0.40, rz: 0.36 },
  dc_prop_cooling_tower: { rx: 0.44, rz: 0.38 },
  // Fab Foundry
  ff_wall_lit_bay: { rx: 0.48, rz: 0.48 },
  ff_cover_wafer_cart: { rx: 0.38, rz: 0.28 },
  ff_cover_robot_arm: { rx: 0.36, rz: 0.32 },
  ff_statue_litho_tower: { rx: 0.36, rz: 0.36 },
  ff_prop_foundry_chimney: { rx: 0.44, rz: 0.38 },
  // Garage Startup
  gs_wall_mini_garage: { rx: 0.48, rz: 0.44 },
  gs_grove_planter: { rx: 0.42, rz: 0.34 },
  gs_cover_workbench: { rx: 0.38, rz: 0.32 },
  gs_cover_whiteboard_table: { rx: 0.42, rz: 0.34 },
  gs_prop_string_pergola: { rx: 0.44, rz: 0.40 },
  gs_prop_garage_bay: { rx: 0.46, rz: 0.42 },
  // IPO
  ipo_wall_booth: { rx: 0.46, rz: 0.44 },
  ipo_cover_ticker_desk: { rx: 0.40, rz: 0.32 },
  ipo_statue_bell_pillar: { rx: 0.32, rz: 0.32 },
  ipo_prop_bell_podium: { rx: 0.40, rz: 0.34 },
  // Metaverse
  mp_grove_neon_tree: { rx: 0.34, rz: 0.34 },
  mp_cover_holo_kiosk: { rx: 0.40, rz: 0.34 },
  mp_statue_cyber_monolith: { rx: 0.32, rz: 0.32 },
  mp_statue_voxel_avatar: { rx: 0.30, rz: 0.28 },
  // Silicon Strip
  ss_grove_palm_planter: { rx: 0.36, rz: 0.34 },
  ss_grove_street_tree: { rx: 0.38, rz: 0.36 },
  ss_cover_bus_stop: { rx: 0.42, rz: 0.30 },
  ss_prop_neon_billboard: { rx: 0.32, rz: 0.26 },
  ss_prop_strip_sign: { rx: 0.42, rz: 0.24 },
};

/**
 * Pooled factory building stylized board-stationary 3D diorama meshes for
 * master_v3 and holiday_v1_1 assets. Every returned group is anchored at y=0.
 */
export class ProceduralPropFactory {
  private resources: Disposable[] = [];
  private matCache = new Map<string, THREE.Material>();
  private texCache = new Map<string, THREE.CanvasTexture>();
  private geoCache = new Map<string, THREE.BufferGeometry>();

  public getShadowRadii(assetId: string): { rx: number; rz: number } {
    return SHADOW_RADII[assetId] ?? { rx: 0.38, rz: 0.32 };
  }

  private trackGeo<T extends THREE.BufferGeometry>(key: string, create: () => T): T {
    const existing = this.geoCache.get(key);
    if (existing) return existing as T;
    const geo = create();
    this.geoCache.set(key, geo);
    this.resources.push(geo);
    return geo;
  }

  private box(w: number, h: number, d: number): THREE.BoxGeometry {
    return this.trackGeo(`box:${w.toFixed(3)}:${h.toFixed(3)}:${d.toFixed(3)}`, () => new THREE.BoxGeometry(w, h, d));
  }

  private cyl(rt: number, rb: number, h: number, seg = 8): THREE.CylinderGeometry {
    return this.trackGeo(
      `cyl:${rt.toFixed(3)}:${rb.toFixed(3)}:${h.toFixed(3)}:${seg}`,
      () => new THREE.CylinderGeometry(rt, rb, h, seg)
    );
  }

  private cone(r: number, h: number, seg = 6): THREE.ConeGeometry {
    return this.trackGeo(`cone:${r.toFixed(3)}:${h.toFixed(3)}:${seg}`, () => new THREE.ConeGeometry(r, h, seg));
  }

  private ico(r: number, detail = 1): THREE.IcosahedronGeometry {
    return this.trackGeo(`ico:${r.toFixed(3)}:${detail}`, () => new THREE.IcosahedronGeometry(r, detail));
  }

  private torus(r: number, tube: number, radial = 6, tubular = 18): THREE.TorusGeometry {
    return this.trackGeo(
      `tor:${r.toFixed(3)}:${tube.toFixed(3)}:${radial}:${tubular}`,
      () => new THREE.TorusGeometry(r, tube, radial, tubular)
    );
  }

  private stdMat(
    color: string,
    opts?: {
      roughness?: number;
      metalness?: number;
      flatShading?: boolean;
      emissive?: string;
      emissiveIntensity?: number;
      map?: THREE.Texture;
      mapKey?: string;
      side?: THREE.Side;
    }
  ): THREE.MeshStandardMaterial {
    const k = `std:${color}:${opts?.roughness ?? 0.72}:${opts?.metalness ?? 0.1}:${opts?.flatShading ? 1 : 0}:${opts?.emissive ?? ''}:${opts?.emissiveIntensity ?? 0}:${opts?.mapKey ?? ''}:${opts?.side ?? 0}`;
    const existing = this.matCache.get(k);
    if (existing) return existing as THREE.MeshStandardMaterial;
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: opts?.roughness ?? 0.72,
      metalness: opts?.metalness ?? 0.1,
      flatShading: opts?.flatShading ?? false,
      ...(opts?.emissive ? { emissive: new THREE.Color(opts.emissive) } : {}),
      emissiveIntensity: opts?.emissiveIntensity ?? 0,
      ...(opts?.map ? { map: opts.map } : {}),
      ...(opts?.side !== undefined ? { side: opts.side } : {}),
    });
    this.matCache.set(k, mat);
    this.resources.push(mat);
    return mat;
  }

  private glowMat(color: string): THREE.MeshBasicMaterial {
    const k = `glow:${color}`;
    const existing = this.matCache.get(k);
    if (existing) return existing as THREE.MeshBasicMaterial;
    const mat = new THREE.MeshBasicMaterial({ color, toneMapped: false });
    this.matCache.set(k, mat);
    this.resources.push(mat);
    return mat;
  }

  /** Creates a CanvasTexture using only basic methods present in Vitest fakeCtx mocks. */
  private getCanvasTex(
    key: string,
    w: number,
    h: number,
    draw: (ctx: CanvasRenderingContext2D, cw: number, ch: number) => void
  ): THREE.CanvasTexture | undefined {
    const existing = this.texCache.get(key);
    if (existing) return existing;
    if (typeof document === 'undefined') return undefined;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (ctx) {
      draw(ctx, w, h);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.texCache.set(key, tex);
    this.resources.push(tex);
    return tex;
  }

  private addBox(
    grp: THREE.Group,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material | THREE.Material[],
    x: number,
    yBase: number,
    z: number,
    ry = 0
  ): THREE.Mesh {
    const m = new THREE.Mesh(this.box(w, h, d), mat);
    m.position.set(x, yBase + h * 0.5, z);
    if (ry !== 0) m.rotation.y = ry;
    m.castShadow = true;
    m.receiveShadow = true;
    grp.add(m);
    return m;
  }

  public build(assetId: string, isNight: boolean): THREE.Group | null {
    if (!PROCEDURAL_PROP_3D_IDS.has(assetId)) return null;
    const grp = new THREE.Group();
    grp.name = `prop3d_${assetId}`;

    switch (assetId) {
      // -----------------------------------------------------------------------
      // CLOUD CAMPUS
      // -----------------------------------------------------------------------
      case 'cc_grove_campus_oak':
        this.buildCampusOaks(grp, isNight);
        break;
      case 'cc_grove_atrium_trees':
        this.buildAtriumTrees(grp, isNight);
        break;
      case 'cc_cover_quad_bench':
        this.buildQuadBench(grp, isNight);
        break;
      case 'cc_cover_solar_bench':
        this.buildSolarBench(grp, isNight);
        break;
      case 'cc_wall_brick_dorm':
        this.buildBrickDorm(grp, isNight);
        break;
      case 'cc_wall_clock_tower':
      case 'cc_prop_clock_tower':
        this.buildClockTower(grp, isNight);
        break;

      // -----------------------------------------------------------------------
      // HOLIDAY MAPS (Christmas Village & Polar Express Depot)
      // -----------------------------------------------------------------------
      case 'cv_grove_wreath_pine':
        this.buildPineCluster(grp, isNight, true);
        break;
      case 'pe_grove_snow_pine':
        this.buildPineCluster(grp, isNight, false);
        break;
      case 'cv_cover_gifts_wreath':
        this.buildGiftStack(grp, isNight);
        break;
      case 'pe_cover_luggage_cart':
        this.buildLuggageCart(grp, isNight);
        break;
      case 'cv_wall_market_stall':
        this.buildMarketStall(grp, isNight);
        break;
      case 'pe_wall_railcar':
        this.buildRailcar(grp, isNight);
        break;
      case 'cv_prop_lamppost_arch':
        this.buildVictorianLamp(grp, isNight, true);
        break;
      case 'pe_prop_victorian_lamp':
        this.buildVictorianLamp(grp, isNight, false);
        break;

      // -----------------------------------------------------------------------
      // ANTITRUST CANYON
      // -----------------------------------------------------------------------
      case 'ac_wall_canyon_cliff':
      case 'ac_wall_canyon_cliff_v3':
        this.buildCanyonCliff(grp, isNight, assetId === 'ac_wall_canyon_cliff_v3');
        break;
      case 'ac_cover_marble_pillars':
        this.buildMarblePillars(grp, isNight);
        break;
      case 'ac_statue_gavel_scales':
        this.buildGavelScales(grp, isNight);
        break;
      case 'ac_prop_courthouse_facade':
        this.buildCourthouseFacade(grp, isNight);
        break;

      // -----------------------------------------------------------------------
      // WALL STREET CORRIDOR
      // -----------------------------------------------------------------------
      case 'ws_wall_bank_block':
        this.buildBankBlock(grp, isNight);
        break;
      case 'ws_cover_taxi_barricade':
        this.buildTaxiBarricade(grp, isNight);
        break;
      case 'ws_cover_lamp_planter':
        this.buildLampPlanter(grp, isNight);
        break;
      case 'ws_statue_bull':
      case 'ws_prop_charging_bull':
        this.buildChargingBull(grp, isNight);
        break;
      case 'ws_statue_obelisk':
        this.buildObelisk(grp, isNight);
        break;
      case 'ws_statue_subway_kiosk':
        this.buildSubwayKiosk(grp, isNight);
        break;

      // -----------------------------------------------------------------------
      // DATA CENTER BRIDGES
      // -----------------------------------------------------------------------
      case 'dc_wall_server_rack':
        this.buildServerRackWall(grp, isNight);
        break;
      case 'dc_cover_rack_pod':
        this.buildRackPod(grp, isNight);
        break;
      case 'dc_prop_cooling_tower':
        this.buildCoolingTower(grp, isNight);
        break;

      // -----------------------------------------------------------------------
      // FAB FOUNDRY
      // -----------------------------------------------------------------------
      case 'ff_wall_lit_bay':
        this.buildLitBay(grp, isNight);
        break;
      case 'ff_cover_wafer_cart':
        this.buildWaferCart(grp, isNight);
        break;
      case 'ff_cover_robot_arm':
        this.buildRobotArm(grp, isNight);
        break;
      case 'ff_statue_litho_tower':
        this.buildLithoTower(grp, isNight);
        break;
      case 'ff_prop_foundry_chimney':
        this.buildFoundryChimney(grp, isNight);
        break;

      // -----------------------------------------------------------------------
      // GARAGE STARTUP
      // -----------------------------------------------------------------------
      case 'gs_wall_mini_garage':
        this.buildMiniGarage(grp, isNight);
        break;
      case 'gs_grove_planter':
        this.buildGrovePlanter(grp, isNight);
        break;
      case 'gs_cover_workbench':
        this.buildWorkbench(grp, isNight);
        break;
      case 'gs_cover_whiteboard_table':
        this.buildWhiteboardTable(grp, isNight);
        break;
      case 'gs_prop_string_pergola':
        this.buildStringPergola(grp, isNight);
        break;
      case 'gs_prop_garage_bay':
        this.buildGarageBay(grp, isNight);
        break;

      // -----------------------------------------------------------------------
      // IPO TRADING FLOOR
      // -----------------------------------------------------------------------
      case 'ipo_wall_booth':
        this.buildIpoBooth(grp, isNight);
        break;
      case 'ipo_cover_ticker_desk':
        this.buildTickerDesk(grp, isNight);
        break;
      case 'ipo_statue_bell_pillar':
        this.buildBellPillar(grp, isNight);
        break;
      case 'ipo_prop_bell_podium':
        this.buildBellPodium(grp, isNight);
        break;

      // -----------------------------------------------------------------------
      // METAVERSE PLAZA
      // -----------------------------------------------------------------------
      case 'mp_grove_neon_tree':
        this.buildNeonTree(grp, isNight);
        break;
      case 'mp_cover_holo_kiosk':
        this.buildHoloKiosk(grp, isNight);
        break;
      case 'mp_statue_cyber_monolith':
        this.buildCyberMonolith(grp, isNight);
        break;
      case 'mp_statue_voxel_avatar':
        this.buildVoxelAvatar(grp, isNight);
        break;

      // -----------------------------------------------------------------------
      // SILICON STRIP
      // -----------------------------------------------------------------------
      case 'ss_grove_palm_planter':
        this.buildPalmPlanter(grp, isNight);
        break;
      case 'ss_grove_street_tree':
        this.buildStreetTree(grp, isNight);
        break;
      case 'ss_cover_bus_stop':
        this.buildBusStop(grp, isNight);
        break;
      case 'ss_prop_neon_billboard':
        this.buildNeonBillboard(grp, isNight);
        break;
      case 'ss_prop_strip_sign':
        this.buildStripSign(grp, isNight);
        break;

      default:
        return null;
    }

    return grp;
  }

  // ===========================================================================
  // CLOUD CAMPUS
  // ===========================================================================

  private buildCampusOaks(grp: THREE.Group, isNight: boolean): void {
    const trunkMat = this.stdMat(isNight ? '#563c2a' : '#7a5438', { roughness: 0.9, flatShading: true });
    const specs: Array<{ x: number; z: number; h: number; r: number; col: string }> = [
      { x: -0.15, z: -0.12, h: 0.36, r: 0.24, col: isNight ? '#3d7050' : '#6ca87d' },
      { x: 0.19, z: 0.08, h: 0.28, r: 0.20, col: isNight ? '#8a663e' : '#cf9c62' },
      { x: -0.02, z: 0.20, h: 0.22, r: 0.15, col: isNight ? '#8f7d44' : '#d8be6e' },
    ];
    for (const s of specs) {
      const trunk = new THREE.Mesh(this.cyl(0.036, 0.052, s.h, 6), trunkMat);
      trunk.position.set(s.x, s.h * 0.5, s.z);
      trunk.castShadow = true;
      grp.add(trunk);

      const crownMat = this.stdMat(s.col, { roughness: 0.84, flatShading: true });
      const crown = new THREE.Mesh(this.ico(s.r, 1), crownMat);
      crown.scale.set(1.0, 0.88, 1.0);
      crown.position.set(s.x, s.h + s.r * 0.62, s.z);
      crown.castShadow = true;
      crown.receiveShadow = true;
      grp.add(crown);
    }
    // Small dark-green accent shrub tucked behind
    const shrub = new THREE.Mesh(
      this.ico(0.11, 1),
      this.stdMat(isNight ? '#2f5c41' : '#538c64', { roughness: 0.86, flatShading: true })
    );
    shrub.scale.set(1.1, 0.72, 1.0);
    shrub.position.set(0.17, 0.08, -0.20);
    grp.add(shrub);
  }

  private buildAtriumTrees(grp: THREE.Group, isNight: boolean): void {
    const basinMat = this.stdMat(isNight ? '#475569' : '#cbd5e1', { roughness: 0.55 });
    const waterMat = this.stdMat(isNight ? '#0e7490' : '#38bdf8', {
      roughness: 0.18,
      metalness: 0.35,
      emissive: '#0284c7',
      emissiveIntensity: isNight ? 0.38 : 0.12,
    });
    const rim = new THREE.Mesh(this.cyl(0.36, 0.38, 0.10, 12), basinMat);
    rim.position.y = 0.05;
    const pool = new THREE.Mesh(this.cyl(0.31, 0.31, 0.02, 12), waterMat);
    pool.position.y = 0.10;
    grp.add(rim, pool);
    const trunkMat = this.stdMat(isNight ? '#4e3a2d' : '#7c593c', { roughness: 0.88 });
    const leafMat = this.stdMat(isNight ? '#356b53' : '#5fa37e', { roughness: 0.82, flatShading: true });
    for (const [tx, tz, th, r] of [[-0.12, -0.05, 0.32, 0.16], [0.13, 0.08, 0.24, 0.13]]) {
      const tr = new THREE.Mesh(this.cyl(0.028, 0.038, th, 6), trunkMat);
      tr.position.set(tx, 0.08 + th * 0.5, tz);
      const cr = new THREE.Mesh(this.ico(r, 1), leafMat);
      cr.position.set(tx, 0.08 + th + r * 0.55, tz);
      grp.add(tr, cr);
    }
  }

  private buildQuadBench(grp: THREE.Group, isNight: boolean): void {
    const woodMat = this.stdMat(isNight ? '#826442' : '#c9a06c', { roughness: 0.78 });
    const legMat = this.stdMat(isNight ? '#1e293b' : '#334155', { roughness: 0.62, metalness: 0.45 });
    const terraMat = this.stdMat(isNight ? '#7a4b3c' : '#c27d63', { roughness: 0.82 });
    const bushMat = this.stdMat(isNight ? '#346b47' : '#62a876', { roughness: 0.84, flatShading: true });

    // Wooden campus bench (flush legs y = 0..0.11, seat y = 0.11..0.15, backrest y = 0.15..0.28)
    for (const lx of [-0.18, 0.18]) {
      this.addBox(grp, 0.04, 0.11, 0.18, legMat, lx, 0, 0.13);
    }
    this.addBox(grp, 0.52, 0.04, 0.21, woodMat, 0.02, 0.11, 0.13);
    const back = this.addBox(grp, 0.52, 0.13, 0.035, woodMat, 0.02, 0.15, 0.22);
    back.rotation.x = 0.16;

    // Terracotta planter + lush rounded hedge bush behind bench
    this.addBox(grp, 0.34, 0.16, 0.22, terraMat, -0.16, 0, -0.15);
    const bush = new THREE.Mesh(this.ico(0.14, 1), bushMat);
    bush.scale.set(1.22, 0.76, 0.88);
    bush.position.set(-0.16, 0.20, -0.15);
    bush.castShadow = true;
    grp.add(bush);
  }

  private buildSolarBench(grp: THREE.Group, isNight: boolean): void {
    const steelMat = this.stdMat(isNight ? '#475569' : '#cbd5e1', { roughness: 0.4, metalness: 0.55 });
    const seatMat = this.stdMat(isNight ? '#334155' : '#94a3b8', { roughness: 0.6 });
    const panelMat = this.stdMat(isNight ? '#0c4a6e' : '#38bdf8', {
      roughness: 0.22,
      metalness: 0.45,
      emissive: '#38bdf8',
      emissiveIntensity: isNight ? 0.52 : 0.18,
    });
    this.addBox(grp, 0.56, 0.12, 0.24, seatMat, 0, 0, 0.08);
    for (const px of [-0.22, 0.22]) {
      this.addBox(grp, 0.045, 0.56, 0.05, steelMat, px, 0, -0.12);
    }
    const canopy = this.addBox(grp, 0.68, 0.04, 0.46, panelMat, 0, 0.56, 0.02);
    canopy.rotation.x = 0.14;
  }

  private getDormFacadeTex(isNight: boolean): THREE.CanvasTexture | undefined {
    const k = `dorm:${isNight ? 'N' : 'D'}`;
    return this.getCanvasTex(k, 128, 96, (ctx, w, h) => {
      ctx.fillStyle = isNight ? '#75382e' : '#a85143';
      ctx.fillRect(0, 0, w, h);
      // Subtle brick horizontal lines
      ctx.strokeStyle = 'rgba(0,0,0,0.12)';
      ctx.lineWidth = 1;
      for (let y = 8; y < h; y += 8) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      // Cream stone corner quoins & floor belt
      ctx.fillStyle = isNight ? '#94a3b8' : '#dfd7c8';
      ctx.fillRect(0, 0, 8, h);
      ctx.fillRect(w - 8, 0, 8, h);
      ctx.fillRect(0, 46, w, 4);
      ctx.fillRect(0, 0, w, 6);
      // 2-story warm paned windows
      for (const rowY of [14, 56]) {
        for (const colX of [20, 54, 88]) {
          ctx.fillStyle = isNight ? '#cbd5e1' : '#f1ebe0';
          ctx.fillRect(colX - 2, rowY - 2, 24, 24);
          ctx.fillStyle = isNight ? '#fde047' : '#d6eaf2';
          ctx.fillRect(colX, rowY, 20, 20);
          ctx.strokeStyle = '#5c4b3c';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(colX + 10, rowY);
          ctx.lineTo(colX + 10, rowY + 20);
          ctx.moveTo(colX, rowY + 10);
          ctx.lineTo(colX + 20, rowY + 10);
          ctx.stroke();
        }
      }
    });
  }

  private buildBrickDorm(grp: THREE.Group, isNight: boolean): void {
    const stoneMat = this.stdMat(isNight ? '#475569' : '#c9c2b6', { roughness: 0.8 });
    const facadeTex = this.getDormFacadeTex(isNight);
    const brickWallMat = this.stdMat('#ffffff', {
      roughness: 0.78,
      map: facadeTex,
      mapKey: `dorm:${isNight ? 'N' : 'D'}`,
    });
    const brickEndMat = this.stdMat(isNight ? '#6e342b' : '#9c4b3e', { roughness: 0.8 });
    const roofMat = this.stdMat(isNight ? '#28313e' : '#4a5568', { roughness: 0.76, flatShading: true });
    const capMat = this.stdMat(isNight ? '#64748b' : '#94a3b8', { roughness: 0.65 });

    // Stone foundation plinth flush at y = 0
    this.addBox(grp, 0.86, 0.06, 0.78, stoneMat, 0, 0, 0);
    // Main 2-story colonial brick body
    this.addBox(
      grp,
      0.82,
      0.56,
      0.72,
      [brickWallMat, brickWallMat, brickEndMat, stoneMat, brickWallMat, brickWallMat],
      0,
      0.06,
      0
    );
    // Cream cornice rim
    this.addBox(grp, 0.86, 0.035, 0.76, capMat, 0, 0.62, 0);
    // Pitched hip slate roof strictly inside tile footprint
    const roof = new THREE.Mesh(this.cone(0.58, 0.30, 4), roofMat);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(1.06, 1.0, 0.94);
    roof.position.set(0, 0.655 + 0.15, 0);
    roof.castShadow = true;
    grp.add(roof);
    // Twin brick chimneys
    for (const cx of [-0.22, 0.22]) {
      this.addBox(grp, 0.10, 0.24, 0.10, brickEndMat, cx, 0.70, 0);
      this.addBox(grp, 0.12, 0.03, 0.12, stoneMat, cx, 0.94, 0);
    }
  }

  private getClockFaceTex(isNight: boolean): THREE.CanvasTexture | undefined {
    const k = `clock:${isNight ? 'N' : 'D'}`;
    return this.getCanvasTex(k, 96, 96, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const cx = w / 2;
      const cy = h / 2;
      // Outer brass/stone rim
      ctx.strokeStyle = isNight ? '#fbbf24' : '#cbd5e1';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(cx, cy, 42, 0, Math.PI * 2);
      ctx.stroke();
      // Glowing dial face
      ctx.fillStyle = isNight ? '#fef3c7' : '#f8fafc';
      ctx.beginPath();
      ctx.arc(cx, cy, 38, 0, Math.PI * 2);
      if (typeof ctx.fill === 'function') ctx.fill();
      else {
        ctx.fillRect(cx - 26, cy - 26, 52, 52);
      }
      // Clock ticks
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 3;
      for (let i = 0; i < 4; i++) {
        const ang = (i * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * 28, cy + Math.sin(ang) * 28);
        ctx.lineTo(cx + Math.cos(ang) * 35, cy + Math.sin(ang) * 35);
        ctx.stroke();
      }
      // Hands (~10:10 iconic silhouette)
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx - 16, cy - 12);
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + 18, cy - 18);
      ctx.stroke();
    });
  }

  private getClockTowerWallTex(isNight: boolean): THREE.CanvasTexture | undefined {
    const k = `ctwall:${isNight ? 'N' : 'D'}`;
    return this.getCanvasTex(k, 96, 128, (ctx, w, h) => {
      ctx.fillStyle = isNight ? '#75382e' : '#a85143';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = isNight ? '#94a3b8' : '#dfd7c8';
      ctx.fillRect(0, 0, 8, h);
      ctx.fillRect(w - 8, 0, 8, h);
      ctx.fillRect(0, h - 18, w, 6);
      // Tall arched window
      ctx.fillStyle = isNight ? '#fde047' : '#d6eaf2';
      ctx.fillRect(w / 2 - 12, h - 68, 24, 38);
      ctx.strokeStyle = isNight ? '#cbd5e1' : '#f1ebe0';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(w / 2 - 12, h - 30);
      ctx.lineTo(w / 2 - 12, h - 68);
      ctx.lineTo(w / 2 + 12, h - 68);
      ctx.lineTo(w / 2 + 12, h - 30);
      ctx.stroke();
    });
  }

  private buildClockTower(grp: THREE.Group, isNight: boolean): void {
    const stoneMat = this.stdMat(isNight ? '#64748b' : '#ddd6c7', { roughness: 0.72 });
    const brickMat = this.stdMat(isNight ? '#6e342b' : '#9c4b3e', { roughness: 0.78 });
    const shaftTex = this.getClockTowerWallTex(isNight);
    const shaftMat = this.stdMat('#ffffff', {
      roughness: 0.76,
      map: shaftTex,
      mapKey: `ctwall:${isNight ? 'N' : 'D'}`,
    });
    const spireMat = this.stdMat(isNight ? '#243040' : '#4a5568', { roughness: 0.68, flatShading: true });
    const goldMat = this.stdMat('#f59e0b', { roughness: 0.3, metalness: 0.78 });
    const clockTex = this.getClockFaceTex(isNight);
    const dialMat = new THREE.MeshBasicMaterial({
      map: clockTex,
      transparent: true,
      alphaTest: 0.1,
      toneMapped: false,
    });
    this.resources.push(dialMat);

    // Base plinth flush at y = 0
    this.addBox(grp, 0.76, 0.09, 0.76, stoneMat, 0, 0, 0);
    // Main shaft
    this.addBox(grp, 0.60, 0.56, 0.60, [shaftMat, shaftMat, brickMat, stoneMat, shaftMat, shaftMat], 0, 0.09, 0);
    // Cornice ledge
    this.addBox(grp, 0.68, 0.05, 0.68, stoneMat, 0, 0.65, 0);
    // Clock chamber cube
    this.addBox(grp, 0.62, 0.36, 0.62, brickMat, 0, 0.70, 0);
    // Upper belfry cornice
    this.addBox(grp, 0.70, 0.05, 0.70, stoneMat, 0, 1.06, 0);

    // 4 clock faces (readable at 0°, 90°, 180°, 270°)
    const faceGeo = this.trackGeo('plane:0.28', () => new THREE.PlaneGeometry(0.28, 0.28));
    const facePositions: Array<[number, number, number, number]> = [
      [0, 0.88, 0.318, 0],
      [0, 0.88, -0.318, Math.PI],
      [0.318, 0.88, 0, Math.PI / 2],
      [-0.318, 0.88, 0, -Math.PI / 2],
    ];
    for (const [fx, fy, fz, ry] of facePositions) {
      const f = new THREE.Mesh(faceGeo, dialMat);
      f.position.set(fx, fy, fz);
      f.rotation.y = ry;
      grp.add(f);
    }

    // Steep slate pyramid spire + gold finial
    const spire = new THREE.Mesh(this.cone(0.46, 0.44, 4), spireMat);
    spire.rotation.y = Math.PI / 4;
    spire.position.set(0, 1.11 + 0.22, 0);
    spire.castShadow = true;
    grp.add(spire);
    const finial = new THREE.Mesh(this.ico(0.05, 0), goldMat);
    finial.position.set(0, 1.56, 0);
    grp.add(finial);
  }

  // ===========================================================================
  // HOLIDAY MAPS (Christmas Village & Polar Express Depot)
  // ===========================================================================

  private buildPineCluster(grp: THREE.Group, isNight: boolean, festive: boolean): void {
    const trunkMat = this.stdMat(isNight ? '#422c1d' : '#6b4730', { roughness: 0.9 });
    const pineMat = this.stdMat(isNight ? '#2b5e40' : '#4a8a5e', { roughness: 0.84, flatShading: true });
    const snowMat = this.stdMat(isNight ? '#b5c8db' : '#edf4fa', { roughness: 0.78, flatShading: true });
    const goldMat = this.glowMat('#fde047');

    const trees = [
      { x: -0.14, z: -0.10, s: 1.0, star: festive },
      { x: 0.16, z: -0.06, s: 0.86, star: false },
      { x: 0.04, z: 0.17, s: 0.90, star: false },
      { x: -0.20, z: 0.14, s: 0.72, star: false },
    ];
    for (const t of trees) {
      const tr = new THREE.Mesh(this.cyl(0.028 * t.s, 0.036 * t.s, 0.12 * t.s, 6), trunkMat);
      tr.position.set(t.x, 0.06 * t.s, t.z);
      grp.add(tr);

      const c1 = new THREE.Mesh(this.cone(0.16 * t.s, 0.34 * t.s, 7), pineMat);
      c1.position.set(t.x, 0.09 * t.s + 0.17 * t.s, t.z);
      c1.castShadow = true;
      grp.add(c1);

      const c2 = new THREE.Mesh(this.cone(0.12 * t.s, 0.28 * t.s, 7), pineMat);
      c2.position.set(t.x, 0.29 * t.s + 0.14 * t.s, t.z);
      grp.add(c2);

      const cap = new THREE.Mesh(this.cone(0.075 * t.s, 0.17 * t.s, 7), snowMat);
      cap.position.set(t.x, 0.44 * t.s + 0.085 * t.s, t.z);
      grp.add(cap);

      if (t.star) {
        const star = new THREE.Mesh(this.ico(0.045, 0), goldMat);
        star.position.set(t.x, 0.64 * t.s, t.z);
        grp.add(star);
      }
      if (festive) {
        for (let b = 0; b < 3; b++) {
          const ang = b * 2.1 + t.x * 8;
          const bulb = new THREE.Mesh(this.ico(0.022 * t.s, 0), b === 0 ? goldMat : this.stdMat('#ef4444', { emissive: '#ef4444', emissiveIntensity: isNight ? 0.7 : 0.2 }));
          bulb.position.set(t.x + Math.cos(ang) * 0.11 * t.s, 0.22 * t.s, t.z + Math.sin(ang) * 0.11 * t.s);
          grp.add(bulb);
        }
      }
    }
  }

  private buildGiftStack(grp: THREE.Group, isNight: boolean): void {
    const dim = (hex: string) => this.stdMat(hex, { roughness: isNight ? 0.7 : 0.62 });
    const redMat = dim(isNight ? '#8e383d' : '#c94d54');
    const grnMat = dim(isNight ? '#3c6e4d' : '#569c6d');
    const kraftMat = dim(isNight ? '#7c5d3f' : '#b88c5e');
    const creamMat = dim(isNight ? '#a39d92' : '#ebe2d0');
    const goldMat = this.stdMat('#eab308', { roughness: 0.35, metalness: 0.65 });

    // Large crimson gift with gold ribbon
    this.addBox(grp, 0.28, 0.22, 0.28, redMat, 0.10, 0, -0.06);
    this.addBox(grp, 0.295, 0.225, 0.045, goldMat, 0.10, 0, -0.06);
    this.addBox(grp, 0.045, 0.225, 0.295, goldMat, 0.10, 0, -0.06);
    // Kraft box behind-left
    this.addBox(grp, 0.22, 0.28, 0.22, kraftMat, -0.14, 0, -0.12);
    // Emerald front-left gift
    this.addBox(grp, 0.24, 0.16, 0.18, grnMat, -0.14, 0, 0.14);
    this.addBox(grp, 0.04, 0.165, 0.19, redMat, -0.14, 0, 0.14);
    // Cream front-right gift
    this.addBox(grp, 0.18, 0.18, 0.18, creamMat, 0.10, 0, 0.17);
    this.addBox(grp, 0.19, 0.185, 0.036, redMat, 0.10, 0, 0.17);
  }

  private buildLuggageCart(grp: THREE.Group, isNight: boolean): void {
    const brassMat = this.stdMat(isNight ? '#9a7b32' : '#c9a24b', { roughness: 0.35, metalness: 0.72 });
    const oakMat = this.stdMat(isNight ? '#6e4e34' : '#9c704c', { roughness: 0.78 });
    const redMat = this.stdMat(isNight ? '#8e383d' : '#bf4950', { roughness: 0.65 });
    const grnMat = this.stdMat(isNight ? '#3c6e4d' : '#528e67', { roughness: 0.65 });

    // Wheels flush at y = 0 (radius 0.04)
    const wheelMat = this.stdMat('#1f2937', { roughness: 0.8 });
    for (const wx of [-0.22, 0.22]) {
      for (const wz of [-0.14, 0.14]) {
        const wh = new THREE.Mesh(this.cyl(0.04, 0.04, 0.03, 8), wheelMat);
        wh.rotation.z = Math.PI / 2;
        wh.position.set(wx, 0.04, wz);
        grp.add(wh);
      }
    }
    // Cart deck
    this.addBox(grp, 0.64, 0.06, 0.38, oakMat, 0, 0.06, 0);
    // Brass side rails
    for (const rx of [-0.30, 0.30]) {
      this.addBox(grp, 0.04, 0.32, 0.38, brassMat, rx, 0.12, 0);
    }
    // Leather trunk + parcels
    this.addBox(grp, 0.28, 0.28, 0.30, oakMat, -0.12, 0.12, 0);
    this.addBox(grp, 0.20, 0.20, 0.14, redMat, 0.16, 0.12, -0.07);
    this.addBox(grp, 0.20, 0.16, 0.14, grnMat, 0.16, 0.12, 0.08);
  }

  private getAwningTex(isNight: boolean): THREE.CanvasTexture | undefined {
    const k = `awning:${isNight ? 'N' : 'D'}`;
    return this.getCanvasTex(k, 128, 64, (ctx, w, h) => {
      const stripes = 8;
      const sw = w / stripes;
      for (let i = 0; i < stripes; i++) {
        ctx.fillStyle = i % 2 === 0 ? (isNight ? '#8e383d' : '#c2494f') : (isNight ? '#adb5bd' : '#efeae0');
        ctx.fillRect(i * sw, 0, sw + 1, h);
      }
    });
  }

  private buildMarketStall(grp: THREE.Group, isNight: boolean): void {
    const timberMat = this.stdMat(isNight ? '#694a31' : '#a87c54', { roughness: 0.82 });
    const darkMat = this.stdMat(isNight ? '#1f1916' : '#3a2d24', { roughness: 0.85 });
    const glowWin = this.stdMat(isNight ? '#fde047' : '#fef3c7', {
      emissive: '#fbbf24',
      emissiveIntensity: isNight ? 0.78 : 0.28,
      roughness: 0.4,
    });
    const awnTex = this.getAwningTex(isNight);
    const awningMat = this.stdMat('#ffffff', {
      roughness: 0.74,
      map: awnTex,
      mapKey: `awning:${isNight ? 'N' : 'D'}`,
    });

    // Base wooden stall counter
    this.addBox(grp, 0.80, 0.34, 0.68, timberMat, 0, 0, 0);
    // Warm recessed shop interior glow + corner posts
    this.addBox(grp, 0.68, 0.24, 0.56, glowWin, 0, 0.34, 0);
    for (const px of [-0.36, 0.36]) {
      for (const pz of [-0.30, 0.30]) {
        this.addBox(grp, 0.06, 0.34, 0.06, darkMat, px, 0.34, pz);
      }
    }
    // Pitched striped awning roof
    const roof = this.addBox(grp, 0.88, 0.08, 0.80, awningMat, 0, 0.68, 0);
    roof.rotation.x = 0.22;
    // Little warm corner bulbs
    const bulbMat = this.glowMat('#fde68a');
    for (const bx of [-0.32, 0, 0.32]) {
      const b = new THREE.Mesh(this.ico(0.03, 0), bulbMat);
      b.position.set(bx, 0.62, 0.35);
      grp.add(b);
    }
  }

  private getRailcarSideTex(isNight: boolean): THREE.CanvasTexture | undefined {
    const k = `railcar:${isNight ? 'N' : 'D'}`;
    return this.getCanvasTex(k, 128, 64, (ctx, w, h) => {
      ctx.fillStyle = isNight ? '#7f2431' : '#b23b4c';
      ctx.fillRect(0, 0, w, h);
      // Brass beltline trim
      ctx.fillStyle = '#d4af37';
      ctx.fillRect(0, h - 18, w, 5);
      ctx.fillRect(0, 8, w, 3);
      // 3 warm arched carriage windows
      for (const cx of [14, 52, 90]) {
        ctx.fillStyle = '#4a1b22';
        ctx.fillRect(cx - 2, 16, 28, 24);
        ctx.fillStyle = isNight ? '#fde047' : '#fef3c7';
        ctx.fillRect(cx, 18, 24, 20);
      }
    });
  }

  private buildRailcar(grp: THREE.Group, isNight: boolean): void {
    const tieMat = this.stdMat(isNight ? '#3d2a1d' : '#5e432e', { roughness: 0.9 });
    const steelMat = this.stdMat(isNight ? '#64748b' : '#94a3b8', { roughness: 0.45, metalness: 0.65 });
    const sideTex = this.getRailcarSideTex(isNight);
    const sideMat = this.stdMat('#ffffff', {
      roughness: 0.48,
      metalness: 0.25,
      map: sideTex,
      mapKey: `railcar:${isNight ? 'N' : 'D'}`,
    });
    const endMat = this.stdMat(isNight ? '#75212d' : '#a33545', { roughness: 0.55 });
    const roofMat = this.stdMat(isNight ? '#64748b' : '#b5bcc4', { roughness: 0.5, metalness: 0.35 });

    // Timber rail ties flush at y = 0
    for (const tx of [-0.30, -0.10, 0.10, 0.30]) {
      this.addBox(grp, 0.08, 0.04, 0.72, tieMat, tx, 0, 0);
    }
    // Steel rails
    for (const rz of [-0.24, 0.24]) {
      this.addBox(grp, 0.88, 0.035, 0.04, steelMat, 0, 0.04, rz);
    }
    // Chassis + wheels
    this.addBox(grp, 0.82, 0.08, 0.54, steelMat, 0, 0.075, 0);
    // Crimson passenger body with glowing windows
    this.addBox(grp, 0.84, 0.48, 0.58, [endMat, endMat, roofMat, steelMat, sideMat, sideMat], 0, 0.155, 0);
    // Clerestory roof cap
    this.addBox(grp, 0.86, 0.08, 0.60, roofMat, 0, 0.635, 0);
    this.addBox(grp, 0.76, 0.05, 0.40, roofMat, 0, 0.715, 0);
  }

  private buildVictorianLamp(grp: THREE.Group, isNight: boolean, withWreath: boolean): void {
    const ironMat = this.stdMat(isNight ? '#1f2937' : '#3a4046', { roughness: 0.48, metalness: 0.7 });
    const bulbMat = this.glowMat(isNight ? '#fef08a' : '#fcd34d');

    // Pedestal base flush at y = 0
    const base = new THREE.Mesh(this.cyl(0.09, 0.13, 0.12, 8), ironMat);
    base.position.y = 0.06;
    const pole = new THREE.Mesh(this.cyl(0.04, 0.056, 0.88, 8), ironMat);
    pole.position.y = 0.12 + 0.44;
    grp.add(base, pole);

    // Crossbar & twin warm frosted globes
    this.addBox(grp, 0.48, 0.045, 0.045, ironMat, 0, 0.82, 0);
    for (const gx of [-0.22, 0.22]) {
      const globe = new THREE.Mesh(this.ico(0.115, 1), bulbMat);
      globe.position.set(gx, 0.845, 0);
      grp.add(globe);
    }

    if (withWreath) {
      const wreath = new THREE.Mesh(
        this.torus(0.11, 0.038, 6, 12),
        this.stdMat(isNight ? '#245e3e' : '#3d8759', { roughness: 0.82 })
      );
      wreath.position.set(0, 0.68, 0.045);
      grp.add(wreath);
      const bow = new THREE.Mesh(this.ico(0.038, 0), this.stdMat('#ef4444', { roughness: 0.5 }));
      bow.position.set(0, 0.78, 0.06);
      grp.add(bow);
    }
  }

  // ===========================================================================
  // ANTITRUST CANYON
  // ===========================================================================

  private buildCanyonCliff(grp: THREE.Group, isNight: boolean, warmSand: boolean): void {
    const c1 = warmSand ? (isNight ? '#6e5642' : '#b89474') : (isNight ? '#475569' : '#8a94a0');
    const c2 = warmSand ? (isNight ? '#7d624b' : '#c7a483') : (isNight ? '#586578' : '#a0aab5');
    const c3 = warmSand ? (isNight ? '#8f7259' : '#d6b696') : (isNight ? '#6c7a8c' : '#cbd5e1');

    this.addBox(grp, 0.90, 0.28, 0.90, this.stdMat(c1, { roughness: 0.9, flatShading: true }), 0, 0, 0);
    this.addBox(grp, 0.76, 0.28, 0.76, this.stdMat(c2, { roughness: 0.88, flatShading: true }), 0, 0.28, 0);
    this.addBox(grp, 0.60, 0.22, 0.60, this.stdMat(c3, { roughness: 0.86, flatShading: true }), 0, 0.56, 0);
  }

  private buildMarblePillars(grp: THREE.Group, isNight: boolean): void {
    const marbleMat = this.stdMat(isNight ? '#8b939e' : '#e5e0d5', { roughness: 0.62 });
    const goldMat = this.stdMat('#d4af37', { roughness: 0.34, metalness: 0.72 });
    this.addBox(grp, 0.74, 0.14, 0.24, marbleMat, 0, 0, 0);
    for (const px of [-0.28, 0.28]) {
      const col = new THREE.Mesh(this.cyl(0.068, 0.08, 0.38, 8), marbleMat);
      col.position.set(px, 0.14 + 0.19, 0);
      grp.add(col);
      this.addBox(grp, 0.16, 0.045, 0.16, goldMat, px, 0.52, 0);
    }
    this.addBox(grp, 0.42, 0.06, 0.12, goldMat, 0, 0.14, 0);
  }

  private buildGavelScales(grp: THREE.Group, isNight: boolean): void {
    const stoneMat = this.stdMat(isNight ? '#5c5852' : '#aba294', { roughness: 0.8 });
    const goldMat = this.stdMat('#eab308', { roughness: 0.28, metalness: 0.82 });
    this.addBox(grp, 0.60, 0.12, 0.56, stoneMat, 0, 0, 0);
    this.addBox(grp, 0.44, 0.10, 0.40, stoneMat, 0, 0.12, 0);
    const mast = new THREE.Mesh(this.cyl(0.032, 0.048, 0.62, 8), goldMat);
    mast.position.y = 0.22 + 0.31;
    grp.add(mast);
    this.addBox(grp, 0.58, 0.038, 0.038, goldMat, 0, 0.72, 0);
    for (const px of [-0.25, 0.25]) {
      const chain = new THREE.Mesh(this.cyl(0.008, 0.008, 0.22, 4), goldMat);
      chain.position.set(px, 0.61, 0);
      const pan = new THREE.Mesh(this.cyl(0.11, 0.06, 0.04, 10), goldMat);
      pan.position.set(px, 0.49, 0);
      grp.add(chain, pan);
    }
  }

  private buildCourthouseFacade(grp: THREE.Group, isNight: boolean): void {
    const marbleMat = this.stdMat(isNight ? '#828b96' : '#dedcd6', { roughness: 0.65 });
    const goldMat = this.stdMat('#d4af37', { roughness: 0.32, metalness: 0.72 });
    this.addBox(grp, 0.88, 0.10, 0.68, marbleMat, 0, 0, 0);
    this.addBox(grp, 0.80, 0.54, 0.42, this.stdMat(isNight ? '#586270' : '#c8c5bc', { roughness: 0.72 }), 0, 0.10, -0.10);
    for (const cx of [-0.30, -0.10, 0.10, 0.30]) {
      const col = new THREE.Mesh(this.cyl(0.052, 0.06, 0.50, 8), marbleMat);
      col.position.set(cx, 0.10 + 0.25, 0.20);
      grp.add(col);
    }
    this.addBox(grp, 0.86, 0.08, 0.64, marbleMat, 0, 0.60, 0);
    const ped = new THREE.Mesh(this.cone(0.56, 0.24, 4), marbleMat);
    ped.rotation.y = Math.PI / 4;
    ped.scale.set(1.08, 1.0, 0.78);
    ped.position.set(0, 0.68 + 0.12, 0);
    grp.add(ped);
    this.addBox(grp, 0.72, 0.03, 0.04, goldMat, 0, 0.64, 0.31);
  }

  // ===========================================================================
  // WALL STREET CORRIDOR
  // ===========================================================================

  private buildBankBlock(grp: THREE.Group, isNight: boolean): void {
    const baseMat = this.stdMat(isNight ? '#334155' : '#64748b', { roughness: 0.72 });
    const stoneMat = this.stdMat(isNight ? '#6e7682' : '#d8d6cf', { roughness: 0.62 });
    const goldMat = this.stdMat('#d4af37', { roughness: 0.32, metalness: 0.76 });
    const winMat = this.stdMat(isNight ? '#fde047' : '#cbd5e1', {
      emissive: isNight ? '#fbbf24' : '#000000',
      emissiveIntensity: isNight ? 0.45 : 0,
      roughness: 0.35,
    });
    this.addBox(grp, 0.90, 0.12, 0.90, baseMat, 0, 0, 0);
    this.addBox(grp, 0.82, 0.56, 0.82, stoneMat, 0, 0.12, 0);
    // Subtle corner pilasters & arched window strips on all sides
    for (const sx of [-0.36, 0.36]) {
      for (const sz of [-0.36, 0.36]) {
        this.addBox(grp, 0.12, 0.58, 0.12, stoneMat, sx, 0.12, sz);
      }
    }
    this.addBox(grp, 0.84, 0.24, 0.84, winMat, 0, 0.26, 0);
    this.addBox(grp, 0.88, 0.06, 0.88, goldMat, 0, 0.68, 0);
    this.addBox(grp, 0.66, 0.16, 0.66, baseMat, 0, 0.74, 0);
  }

  private buildTaxiBarricade(grp: THREE.Group, isNight: boolean): void {
    const yellowMat = this.stdMat(isNight ? '#b59224' : '#f0c441', { roughness: 0.56 });
    const darkMat = this.stdMat('#1f2937', { roughness: 0.72, metalness: 0.4 });
    for (const lx of [-0.26, 0.26]) {
      this.addBox(grp, 0.06, 0.28, 0.20, darkMat, lx, 0, 0);
    }
    this.addBox(grp, 0.68, 0.14, 0.14, yellowMat, 0, 0.16, 0);
    this.addBox(grp, 0.68, 0.05, 0.16, darkMat, 0, 0.30, 0);
  }

  private buildLampPlanter(grp: THREE.Group, isNight: boolean): void {
    const stoneMat = this.stdMat(isNight ? '#475569' : '#94a3b8', { roughness: 0.72 });
    const hedgeMat = this.stdMat(isNight ? '#2e6142' : '#589e6b', { roughness: 0.85, flatShading: true });
    const ironMat = this.stdMat('#1e293b', { roughness: 0.48, metalness: 0.7 });
    const glow = this.glowMat(isNight ? '#fef08a' : '#fff8dc');

    this.addBox(grp, 0.56, 0.12, 0.42, stoneMat, 0, 0, 0);
    for (const bx of [-0.14, 0.14]) {
      const h = new THREE.Mesh(this.ico(0.14, 1), hedgeMat);
      h.scale.set(1.0, 0.78, 1.0);
      h.position.set(bx, 0.18, 0);
      grp.add(h);
    }
    const pole = new THREE.Mesh(this.cyl(0.025, 0.036, 0.80, 6), ironMat);
    pole.position.y = 0.12 + 0.40;
    grp.add(pole);
    this.addBox(grp, 0.30, 0.035, 0.035, ironMat, 0, 0.90, 0);
    for (const gx of [-0.14, 0.14]) {
      const b = new THREE.Mesh(this.ico(0.068, 1), glow);
      b.position.set(gx, 0.94, 0);
      grp.add(b);
    }
  }

  private buildChargingBull(grp: THREE.Group, isNight: boolean): void {
    const plinthMat = this.stdMat(isNight ? '#334155' : '#64748b', { roughness: 0.72 });
    const bronzeMat = this.stdMat(isNight ? '#8c6932' : '#c99b44', { roughness: 0.32, metalness: 0.78 });
    this.addBox(grp, 0.62, 0.10, 0.34, plinthMat, 0, 0, 0);
    // Stylized sculpted charging bull silhouette
    this.addBox(grp, 0.36, 0.19, 0.19, bronzeMat, 0, 0.22, 0); // torso
    this.addBox(grp, 0.15, 0.15, 0.15, bronzeMat, 0.21, 0.23, 0); // head
    // 4 legs
    for (const lx of [-0.13, 0.13]) {
      for (const lz of [-0.06, 0.06]) {
        this.addBox(grp, 0.055, 0.14, 0.055, bronzeMat, lx, 0.10, lz);
      }
    }
    // Sweeping horns
    for (const hz of [-0.08, 0.08]) {
      const horn = new THREE.Mesh(this.cone(0.025, 0.14, 5), bronzeMat);
      horn.rotation.z = -1.1;
      horn.position.set(0.28, 0.39, hz);
      grp.add(horn);
    }
  }

  private buildObelisk(grp: THREE.Group, isNight: boolean): void {
    const stoneMat = this.stdMat(isNight ? '#7c8491' : '#e2e6ec', { roughness: 0.58 });
    const goldMat = this.stdMat('#d4af37', { roughness: 0.3, metalness: 0.78 });
    this.addBox(grp, 0.56, 0.12, 0.56, stoneMat, 0, 0, 0);
    this.addBox(grp, 0.42, 0.14, 0.42, goldMat, 0, 0.12, 0);
    const shaft = new THREE.Mesh(this.cyl(0.08, 0.15, 0.88, 4), stoneMat);
    shaft.rotation.y = Math.PI / 4;
    shaft.position.y = 0.26 + 0.44;
    grp.add(shaft);
    const cap = new THREE.Mesh(this.cone(0.085, 0.18, 4), goldMat);
    cap.rotation.y = Math.PI / 4;
    cap.position.y = 1.14 + 0.09;
    grp.add(cap);
  }

  private buildSubwayKiosk(grp: THREE.Group, isNight: boolean): void {
    const railMat = this.stdMat(isNight ? '#214234' : '#356b53', { roughness: 0.55, metalness: 0.45 });
    const darkMat = this.stdMat('#0f172a', { roughness: 0.9 });
    const globeMat = this.glowMat(isNight ? '#a7f3d0' : '#f0fdf4');
    // Stairwell opening recessed look
    this.addBox(grp, 0.76, 0.06, 0.62, darkMat, 0, 0, 0);
    // Side walls + back hood
    this.addBox(grp, 0.06, 0.42, 0.62, railMat, -0.35, 0.06, 0);
    this.addBox(grp, 0.06, 0.42, 0.62, railMat, 0.35, 0.06, 0);
    this.addBox(grp, 0.76, 0.42, 0.06, railMat, 0, 0.06, -0.28);
    // Canopy roof
    this.addBox(grp, 0.80, 0.06, 0.66, railMat, 0, 0.48, 0);
    // Twin NYC subway entrance globes
    for (const gx of [-0.35, 0.35]) {
      const post = new THREE.Mesh(this.cyl(0.025, 0.03, 0.24, 6), railMat);
      post.position.set(gx, 0.54 + 0.12, 0.28);
      const gl = new THREE.Mesh(this.ico(0.068, 1), globeMat);
      gl.position.set(gx, 0.78, 0.28);
      grp.add(post, gl);
    }
  }

  // ===========================================================================
  // DATA CENTER BRIDGES
  // ===========================================================================

  private buildServerRackWall(grp: THREE.Group, isNight: boolean): void {
    const baseMat = this.stdMat('#1e293b', { roughness: 0.55, metalness: 0.6 });
    const cabMat = this.stdMat(isNight ? '#0f172a' : '#243244', { roughness: 0.42, metalness: 0.65 });
    const cyanLed = this.glowMat('#38bdf8');
    const grnLed = this.glowMat('#34d399');

    this.addBox(grp, 0.84, 0.05, 0.78, baseMat, 0, 0, 0);
    for (const cx of [-0.21, 0.21]) {
      this.addBox(grp, 0.34, 0.86, 0.70, cabMat, cx, 0.05, 0);
      for (let i = 0; i < 4; i++) {
        const y = 0.20 + i * 0.18;
        const m = i % 2 === 0 ? cyanLed : grnLed;
        this.addBox(grp, 0.24, 0.03, 0.72, m, cx, y, 0);
      }
    }
  }

  private buildRackPod(grp: THREE.Group, isNight: boolean): void {
    const slateMat = this.stdMat(isNight ? '#1e293b' : '#3d4f63', { roughness: 0.48, metalness: 0.58 });
    const cyanGlow = this.glowMat('#38bdf8');
    this.addBox(grp, 0.68, 0.36, 0.62, slateMat, 0, 0, 0);
    const core = new THREE.Mesh(this.cyl(0.22, 0.22, 0.04, 14), cyanGlow);
    core.position.y = 0.36 + 0.02;
    grp.add(core);
  }

  private buildCoolingTower(grp: THREE.Group, isNight: boolean): void {
    const steelMat = this.stdMat(isNight ? '#475569' : '#94a3b8', { roughness: 0.44, metalness: 0.56 });
    const darkMat = this.stdMat('#1e293b', { roughness: 0.6 });
    const cyanGlow = this.glowMat('#38bdf8');
    this.addBox(grp, 0.82, 0.08, 0.66, darkMat, 0, 0, 0);
    for (const tx of [-0.21, 0.21]) {
      this.addBox(grp, 0.34, 0.64, 0.54, steelMat, tx, 0.08, 0);
      this.addBox(grp, 0.36, 0.035, 0.56, cyanGlow, tx, 0.54, 0);
      const fan = new THREE.Mesh(this.cyl(0.11, 0.11, 0.06, 10), darkMat);
      fan.position.set(tx, 0.72 + 0.03, 0);
      grp.add(fan);
    }
  }

  // ===========================================================================
  // FAB FOUNDRY
  // ===========================================================================

  private buildLitBay(grp: THREE.Group, isNight: boolean): void {
    const metalMat = this.stdMat(isNight ? '#64748b' : '#cbd5e1', { roughness: 0.34, metalness: 0.48 });
    const darkMat = this.stdMat(isNight ? '#334155' : '#64748b', { roughness: 0.5, metalness: 0.5 });
    const glowBand = this.glowMat(isNight ? '#fde68a' : '#fef3c7');
    this.addBox(grp, 0.88, 0.24, 0.88, darkMat, 0, 0, 0);
    this.addBox(grp, 0.90, 0.12, 0.90, glowBand, 0, 0.24, 0);
    this.addBox(grp, 0.86, 0.26, 0.86, metalMat, 0, 0.36, 0);
    this.addBox(grp, 0.62, 0.08, 0.62, darkMat, 0, 0.62, 0);
  }

  private buildWaferCart(grp: THREE.Group, isNight: boolean): void {
    const cartMat = this.stdMat(isNight ? '#64748b' : '#d8dee6', { roughness: 0.36, metalness: 0.52 });
    const podMat = this.stdMat(isNight ? '#0e7490' : '#38bdf8', {
      roughness: 0.2,
      metalness: 0.38,
      emissive: '#38bdf8',
      emissiveIntensity: isNight ? 0.55 : 0.2,
    });
    this.addBox(grp, 0.64, 0.24, 0.40, cartMat, 0, 0.04, 0);
    this.addBox(grp, 0.66, 0.04, 0.42, this.stdMat('#334155'), 0, 0, 0);
    for (const px of [-0.16, 0.16]) {
      const pod = new THREE.Mesh(this.cyl(0.11, 0.11, 0.12, 10), podMat);
      pod.position.set(px, 0.28 + 0.06, 0);
      grp.add(pod);
    }
  }

  private buildRobotArm(grp: THREE.Group, isNight: boolean): void {
    const yellowMat = this.stdMat(isNight ? '#b58b24' : '#eab308', { roughness: 0.45, metalness: 0.35 });
    const steelMat = this.stdMat('#475569', { roughness: 0.42, metalness: 0.62 });
    const discMat = this.stdMat('#38bdf8', { emissive: '#38bdf8', emissiveIntensity: isNight ? 0.6 : 0.2, roughness: 0.25 });
    const base = new THREE.Mesh(this.cyl(0.20, 0.22, 0.14, 10), steelMat);
    base.position.y = 0.07;
    const turret = new THREE.Mesh(this.cyl(0.14, 0.16, 0.28, 10), yellowMat);
    turret.position.set(-0.08, 0.14 + 0.14, 0);
    grp.add(base, turret);
    this.addBox(grp, 0.44, 0.07, 0.09, yellowMat, 0.08, 0.36, 0);
    const wafer = new THREE.Mesh(this.cyl(0.16, 0.16, 0.025, 12), discMat);
    wafer.position.set(0.24, 0.40, 0);
    grp.add(wafer);
  }

  private buildLithoTower(grp: THREE.Group, isNight: boolean): void {
    const steelMat = this.stdMat(isNight ? '#475569' : '#94a3b8', { roughness: 0.38, metalness: 0.6 });
    const amber = this.glowMat('#fbbf24');
    const cyan = this.glowMat('#38bdf8');
    const b1 = new THREE.Mesh(this.cyl(0.32, 0.36, 0.20, 12), steelMat);
    b1.position.y = 0.10;
    const b2 = new THREE.Mesh(this.cyl(0.20, 0.22, 0.44, 12), steelMat);
    b2.position.y = 0.42;
    const r1 = new THREE.Mesh(this.cyl(0.25, 0.25, 0.06, 12), amber);
    r1.position.y = 0.36;
    const r2 = new THREE.Mesh(this.cyl(0.26, 0.26, 0.08, 12), cyan);
    r2.position.y = 0.68;
    grp.add(b1, b2, r1, r2);
  }

  private buildFoundryChimney(grp: THREE.Group, isNight: boolean): void {
    const steelMat = this.stdMat(isNight ? '#475569' : '#94a3b8', { roughness: 0.44, metalness: 0.56 });
    const whiteMat = this.stdMat(isNight ? '#7c8a99' : '#e2e8f0', { roughness: 0.48 });
    const glow = this.glowMat('#fb923c');
    this.addBox(grp, 0.80, 0.16, 0.62, steelMat, 0, 0, 0);
    for (const sx of [-0.20, 0.20]) {
      const stack = new THREE.Mesh(this.cyl(0.11, 0.14, 0.66, 10), whiteMat);
      stack.position.set(sx, 0.16 + 0.33, 0);
      const collar = new THREE.Mesh(this.cyl(0.13, 0.13, 0.05, 10), glow);
      collar.position.set(sx, 0.78, 0);
      grp.add(stack, collar);
    }
  }

  // ===========================================================================
  // GARAGE STARTUP
  // ===========================================================================

  private buildMiniGarage(grp: THREE.Group, isNight: boolean): void {
    const stuccoMat = this.stdMat(isNight ? '#5c5247' : '#a8967e', { roughness: 0.86 });
    const doorMat = this.stdMat(isNight ? '#fde047' : '#d6cfc2', {
      roughness: 0.5,
      emissive: isNight ? '#fbbf24' : '#000000',
      emissiveIntensity: isNight ? 0.55 : 0,
    });
    const roofMat = this.stdMat(isNight ? '#2c323b' : '#525b66', { roughness: 0.74 });
    this.addBox(grp, 0.84, 0.54, 0.76, stuccoMat, 0, 0, 0);
    this.addBox(grp, 0.56, 0.38, 0.04, doorMat, 0, 0, 0.38);
    const roof = this.addBox(grp, 0.90, 0.08, 0.84, roofMat, 0, 0.54, 0);
    roof.rotation.x = 0.16;
  }

  private buildGrovePlanter(grp: THREE.Group, isNight: boolean): void {
    const woodMat = this.stdMat(isNight ? '#5e4532' : '#9c7858', { roughness: 0.85 });
    const leafA = this.stdMat(isNight ? '#2e6141' : '#5fa370', { roughness: 0.84, flatShading: true });
    const leafB = this.stdMat(isNight ? '#3d7049' : '#78b884', { roughness: 0.82, flatShading: true });
    this.addBox(grp, 0.72, 0.18, 0.52, woodMat, 0, 0, 0);
    for (const [bx, bz, r, m] of [[-0.16, -0.06, 0.19, leafA], [0.16, 0.04, 0.16, leafB], [0.02, -0.10, 0.14, leafB]] as const) {
      const b = new THREE.Mesh(this.ico(r, 1), m);
      b.scale.set(1.05, 0.82, 1.0);
      b.position.set(bx, 0.22 + r * 0.42, bz);
      grp.add(b);
    }
  }

  private buildWorkbench(grp: THREE.Group, isNight: boolean): void {
    const boxMat = this.stdMat(isNight ? '#7a6752' : '#c7b296', { roughness: 0.86 });
    const boxDark = this.stdMat(isNight ? '#635342' : '#ad967a', { roughness: 0.86 });
    const laptopGlow = this.glowMat('#67e8f9');
    this.addBox(grp, 0.34, 0.22, 0.26, boxMat, -0.12, 0, 0.06);
    this.addBox(grp, 0.24, 0.28, 0.24, boxDark, 0.16, 0, -0.06);
    this.addBox(grp, 0.18, 0.16, 0.18, boxMat, -0.08, 0.22, -0.06);
    // Glowing startup laptop screen on top crate
    this.addBox(grp, 0.12, 0.08, 0.02, laptopGlow, -0.08, 0.38, -0.10);
  }

  private buildWhiteboardTable(grp: THREE.Group, isNight: boolean): void {
    const tableMat = this.stdMat(isNight ? '#216159' : '#3a9c8f', { roughness: 0.56 });
    const legMat = this.stdMat('#334155', { roughness: 0.6 });
    const boardMat = this.stdMat(isNight ? '#94a3b8' : '#f1f5f9', { roughness: 0.5 });
    // Ping-pong table
    this.addBox(grp, 0.44, 0.18, 0.28, legMat, -0.08, 0, 0.08);
    this.addBox(grp, 0.56, 0.04, 0.36, tableMat, -0.08, 0.18, 0.08);
    this.addBox(grp, 0.02, 0.06, 0.36, boardMat, -0.08, 0.22, 0.08);
    // Standing startup whiteboard
    this.addBox(grp, 0.48, 0.34, 0.04, boardMat, 0.04, 0.22, -0.22);
    for (const lx of [-0.14, 0.22]) {
      this.addBox(grp, 0.04, 0.22, 0.04, legMat, lx, 0, -0.22);
    }
  }

  private buildStringPergola(grp: THREE.Group, isNight: boolean): void {
    const woodMat = this.stdMat(isNight ? '#5c412c' : '#966d4a', { roughness: 0.85 });
    const bulbMat = this.glowMat('#fde68a');
    for (const px of [-0.34, 0.34]) {
      for (const pz of [-0.30, 0.30]) {
        this.addBox(grp, 0.065, 0.68, 0.065, woodMat, px, 0, pz);
      }
    }
    for (const rx of [-0.26, -0.08, 0.10, 0.28]) {
      this.addBox(grp, 0.05, 0.06, 0.72, woodMat, rx, 0.68, 0);
    }
    for (const rz of [-0.30, 0.30]) {
      this.addBox(grp, 0.78, 0.06, 0.05, woodMat, 0, 0.68, rz);
    }
    for (const bx of [-0.20, 0, 0.20]) {
      for (const bz of [-0.16, 0.16]) {
        const b = new THREE.Mesh(this.ico(0.028, 0), bulbMat);
        b.position.set(bx, 0.65, bz);
        grp.add(b);
      }
    }
  }

  private buildGarageBay(grp: THREE.Group, isNight: boolean): void {
    this.buildMiniGarage(grp, isNight);
    // Side startup workbench crate
    const crateMat = this.stdMat(isNight ? '#7a523c' : '#b87d5a', { roughness: 0.82 });
    this.addBox(grp, 0.22, 0.24, 0.24, crateMat, 0.34, 0, 0.24);
  }

  // ===========================================================================
  // IPO TRADING FLOOR
  // ===========================================================================

  private buildIpoBooth(grp: THREE.Group, isNight: boolean): void {
    const navyMat = this.stdMat(isNight ? '#1e2c44' : '#314569', { roughness: 0.62 });
    const goldMat = this.stdMat('#d4af37', { roughness: 0.34, metalness: 0.74 });
    const scrGlow = this.glowMat('#38bdf8');
    this.addBox(grp, 0.82, 0.26, 0.44, navyMat, 0, 0, 0);
    this.addBox(grp, 0.84, 0.04, 0.46, goldMat, 0, 0.26, 0);
    for (const sx of [-0.21, 0.21]) {
      this.addBox(grp, 0.34, 0.32, 0.14, navyMat, sx, 0.30, -0.06);
      this.addBox(grp, 0.28, 0.22, 0.16, scrGlow, sx, 0.35, -0.06);
    }
  }

  private buildTickerDesk(grp: THREE.Group, isNight: boolean): void {
    const deskMat = this.stdMat(isNight ? '#24344d' : '#3b5378', { roughness: 0.56 });
    const goldMat = this.stdMat('#eab308', { roughness: 0.32, metalness: 0.74 });
    const scr = this.glowMat('#67e8f9');
    this.addBox(grp, 0.70, 0.22, 0.28, deskMat, 0, 0, 0);
    this.addBox(grp, 0.72, 0.03, 0.30, goldMat, 0, 0.22, 0);
    for (const mx of [-0.18, 0.18]) {
      this.addBox(grp, 0.22, 0.16, 0.04, scr, mx, 0.25, -0.04);
      const stool = new THREE.Mesh(this.cyl(0.08, 0.07, 0.16, 8), goldMat);
      stool.position.set(mx, 0.08, 0.22);
      grp.add(stool);
    }
  }

  private buildBellPillar(grp: THREE.Group, isNight: boolean): void {
    const stoneMat = this.stdMat(isNight ? '#58606b' : '#a8a296', { roughness: 0.68 });
    const goldMat = this.stdMat('#eab308', { roughness: 0.26, metalness: 0.82 });
    const cyanGlow = this.glowMat('#67e8f9');
    const col = new THREE.Mesh(this.cyl(0.18, 0.22, 0.52, 10), stoneMat);
    col.position.y = 0.26;
    const ring = new THREE.Mesh(this.cyl(0.22, 0.22, 0.06, 10), cyanGlow);
    ring.position.y = 0.54;
    const bell = new THREE.Mesh(this.cone(0.16, 0.28, 10), goldMat);
    bell.position.y = 0.57 + 0.14;
    grp.add(col, ring, bell);
  }

  private buildBellPodium(grp: THREE.Group, isNight: boolean): void {
    const goldMat = this.stdMat('#eab308', { roughness: 0.28, metalness: 0.8 });
    const navyMat = this.stdMat(isNight ? '#1e293b' : '#2d4060', { roughness: 0.62 });
    const glow = this.glowMat('#67e8f9');
    this.addBox(grp, 0.72, 0.56, 0.12, navyMat, 0, 0, -0.20);
    this.addBox(grp, 0.64, 0.40, 0.14, glow, 0, 0.08, -0.20);
    this.addBox(grp, 0.34, 0.34, 0.28, navyMat, 0, 0, 0.12);
    const bell = new THREE.Mesh(this.cyl(0.12, 0.14, 0.18, 10), goldMat);
    bell.position.set(0, 0.34 + 0.09, 0.12);
    grp.add(bell);
  }

  // ===========================================================================
  // METAVERSE PLAZA
  // ===========================================================================

  private buildNeonTree(grp: THREE.Group, isNight: boolean): void {
    const trunkMat = this.stdMat('#1f1a33', { roughness: 0.58, metalness: 0.45 });
    const cyan = this.stdMat('#38bdf8', { emissive: '#22d3ee', emissiveIntensity: isNight ? 0.82 : 0.38, roughness: 0.3, flatShading: true });
    const mag = this.stdMat('#e879f9', { emissive: '#d946ef', emissiveIntensity: isNight ? 0.82 : 0.38, roughness: 0.3, flatShading: true });
    const tr = new THREE.Mesh(this.cyl(0.04, 0.06, 0.48, 6), trunkMat);
    tr.position.y = 0.24;
    const c1 = new THREE.Mesh(this.ico(0.22, 1), cyan);
    c1.position.set(-0.04, 0.64, 0);
    const c2 = new THREE.Mesh(this.ico(0.16, 1), mag);
    c2.position.set(0.12, 0.56, 0.08);
    grp.add(tr, c1, c2);
  }

  private buildHoloKiosk(grp: THREE.Group, isNight: boolean): void {
    const bodyMat = this.stdMat('#2e1a4a', { roughness: 0.45, metalness: 0.55 });
    const roofGlow = this.stdMat('#f0abfc', { emissive: '#e879f9', emissiveIntensity: isNight ? 0.78 : 0.32, roughness: 0.25 });
    const cyanBand = this.glowMat('#38bdf8');
    this.addBox(grp, 0.66, 0.28, 0.46, bodyMat, 0, 0, 0);
    this.addBox(grp, 0.68, 0.04, 0.48, cyanBand, 0, 0.14, 0);
    this.addBox(grp, 0.72, 0.07, 0.52, roofGlow, 0, 0.28, 0);
  }

  private buildCyberMonolith(grp: THREE.Group, isNight: boolean): void {
    const obsMat = this.stdMat('#111827', { roughness: 0.2, metalness: 0.85, flatShading: true });
    const cyan = this.glowMat('#38bdf8');
    const mag = this.glowMat('#e879f9');
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), obsMat);
    crystal.scale.set(0.85, 1.35, 0.85);
    crystal.position.y = 0.44;
    this.resources.push(crystal.geometry);
    const r1 = new THREE.Mesh(this.torus(0.32, 0.025, 6, 20), cyan);
    r1.position.y = 0.44;
    r1.rotation.set(0.7, 0.4, 0);
    const r2 = new THREE.Mesh(this.torus(0.32, 0.025, 6, 20), mag);
    r2.position.y = 0.44;
    r2.rotation.set(-0.6, -0.5, 0.4);
    grp.add(crystal, r1, r2);
    void isNight;
  }

  private buildVoxelAvatar(grp: THREE.Group, isNight: boolean): void {
    const dark = this.stdMat('#1e1b4b', { roughness: 0.45, metalness: 0.55 });
    const cyan = this.stdMat('#38bdf8', { emissive: '#0ea5e9', emissiveIntensity: isNight ? 0.75 : 0.3, roughness: 0.28 });
    const pink = this.stdMat('#f472b6', { emissive: '#ec4899', emissiveIntensity: isNight ? 0.75 : 0.3, roughness: 0.28 });
    this.addBox(grp, 0.24, 0.26, 0.22, dark, 0, 0, 0);
    this.addBox(grp, 0.28, 0.30, 0.24, cyan, 0, 0.26, 0);
    this.addBox(grp, 0.24, 0.24, 0.24, pink, 0, 0.56, 0);
  }

  // ===========================================================================
  // SILICON STRIP
  // ===========================================================================

  private buildPalmPlanter(grp: THREE.Group, isNight: boolean): void {
    const woodMat = this.stdMat(isNight ? '#5c432d' : '#9c7858', { roughness: 0.85 });
    const trunkMat = this.stdMat(isNight ? '#4f3a28' : '#7a593c', { roughness: 0.88 });
    const frondMat = this.stdMat(isNight ? '#2e6e48' : '#58a86b', { roughness: 0.8, flatShading: true, side: THREE.DoubleSide });
    this.addBox(grp, 0.54, 0.16, 0.54, woodMat, 0, 0, 0);
    const trunk = new THREE.Mesh(this.cyl(0.036, 0.056, 0.66, 6), trunkMat);
    trunk.position.y = 0.16 + 0.33;
    grp.add(trunk);
    const frondGeo = this.trackGeo('frond:0.38', () => {
      const g = new THREE.ConeGeometry(0.09, 0.38, 4);
      g.scale(1, 1, 0.22);
      g.translate(0, 0.18, 0);
      return g;
    });
    for (let i = 0; i < 6; i++) {
      const f = new THREE.Mesh(frondGeo, frondMat);
      f.position.y = 0.80;
      f.rotation.order = 'YXZ';
      f.rotation.y = (i / 6) * Math.PI * 2;
      f.rotation.x = 1.15;
      grp.add(f);
    }
  }

  private buildStreetTree(grp: THREE.Group, isNight: boolean): void {
    const curbMat = this.stdMat(isNight ? '#64748b' : '#e2e6ec', { roughness: 0.65 });
    const goldMat = this.stdMat('#d4af37', { roughness: 0.35, metalness: 0.7 });
    const trunkMat = this.stdMat(isNight ? '#4e392a' : '#7a5438', { roughness: 0.88 });
    const leafMat = this.stdMat(isNight ? '#3d7050' : '#74b082', { roughness: 0.84, flatShading: true });
    this.addBox(grp, 0.56, 0.10, 0.56, curbMat, 0, 0, 0);
    this.addBox(grp, 0.58, 0.03, 0.58, goldMat, 0, 0.10, 0);
    const tr = new THREE.Mesh(this.cyl(0.04, 0.052, 0.34, 6), trunkMat);
    tr.position.y = 0.13 + 0.17;
    const cr = new THREE.Mesh(this.ico(0.24, 1), leafMat);
    cr.position.y = 0.60;
    grp.add(tr, cr);
  }

  private buildBusStop(grp: THREE.Group, isNight: boolean): void {
    const darkMat = this.stdMat(isNight ? '#1e293b' : '#3d454f', { roughness: 0.55, metalness: 0.45 });
    const benchMat = this.stdMat(isNight ? '#7a5c3c' : '#b88d5c', { roughness: 0.78 });
    const glow = this.glowMat('#fde68a');
    this.addBox(grp, 0.74, 0.52, 0.08, darkMat, 0, 0, -0.18);
    this.addBox(grp, 0.78, 0.06, 0.46, darkMat, 0, 0.52, 0.02);
    this.addBox(grp, 0.70, 0.025, 0.06, glow, 0, 0.50, 0.20);
    this.addBox(grp, 0.52, 0.14, 0.18, benchMat, 0, 0, -0.02);
  }

  private buildNeonBillboard(grp: THREE.Group, isNight: boolean): void {
    const steelMat = this.stdMat(isNight ? '#334155' : '#64748b', { roughness: 0.45, metalness: 0.65 });
    const screenMat = this.stdMat('#38bdf8', { emissive: '#38bdf8', emissiveIntensity: isNight ? 0.7 : 0.28, roughness: 0.25 });
    const trimMat = this.glowMat('#fde047');
    this.addBox(grp, 0.14, 0.62, 0.14, steelMat, 0, 0, 0);
    this.addBox(grp, 0.74, 0.30, 0.14, steelMat, 0, 0.62, 0);
    this.addBox(grp, 0.66, 0.22, 0.16, screenMat, 0, 0.66, 0);
    this.addBox(grp, 0.74, 0.03, 0.16, trimMat, 0, 0.91, 0);
  }

  private buildStripSign(grp: THREE.Group, isNight: boolean): void {
    const stoneMat = this.stdMat(isNight ? '#334155' : '#64748b', { roughness: 0.62 });
    const glow = this.glowMat('#fbbf24');
    this.addBox(grp, 0.76, 0.14, 0.24, stoneMat, 0, 0, 0);
    this.addBox(grp, 0.68, 0.42, 0.16, stoneMat, 0, 0.14, 0);
    this.addBox(grp, 0.60, 0.16, 0.18, glow, 0, 0.32, 0);
  }

  public dispose(): void {
    for (const res of this.resources) {
      res.dispose();
    }
    this.resources = [];
    this.matCache.clear();
    this.texCache.clear();
    this.geoCache.clear();
  }
}
