/**
 * Nasdaqia Tactics Online v1 — Three.js / WebGL 2.5D-3D Tabletop Diorama Orchestrator
 *
 * Combines:
 * - Full-bleed CSS-`cover` diorama backdrop quad (zero black letterboxing across
 *   all 4 target viewports!)
 * - Horizon parallax band behind row 0 sampling the backdrop upper third +
 *   atmospheric fog gradient (zero empty void in Eye-Level mode)
 * - Sculpted `TerrainBuilder`, rimless `StandeeManager`, `FogOverlay`,
 *   `WeatherShaders`, and 4-corner `fitBounds` `CameraController`.
 */

import * as THREE from 'three';
import { assetUrl } from '../core/dataLoader';
import type { GridPos, VixRegime } from '../core/types';
import { CameraController } from './CameraController';
import { FogOverlay } from './FogOverlay';
import { PropsBuilder } from './PropsBuilder';
import { StandeeManager } from './StandeeManager';
import { TerrainBuilder, tileToWorld } from './TerrainBuilder';
import {
  type BoardSceneCallbacks,
  type BoardSceneState,
  type CameraPreset,
  type MapThemeEntry,
  type ScreenPoint,
} from './types';
import { WeatherShaders } from './WeatherShaders';

export class BoardScene {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly bgScene = new THREE.Scene();
  private readonly bgCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  private readonly cameraController: CameraController;
  private readonly terrainBuilder: TerrainBuilder;
  private readonly propsBuilder: PropsBuilder;
  private readonly standeeManager: StandeeManager;
  private readonly fogOverlay: FogOverlay;
  private readonly weatherShaders: WeatherShaders;

  private readonly callbacks: BoardSceneCallbacks;
  private readonly texLoader = new THREE.TextureLoader();
  private readonly backdropCache = new Map<string, THREE.Texture>();
  private readonly resizeObserver: ResizeObserver;

  // Full-bleed backdrop quad
  private readonly bgMat: THREE.ShaderMaterial;
  private readonly bgMesh: THREE.Mesh;
  private currentBackdropUrl = '';
  private currentBackdropAspect = 16 / 9;

  // Horizon parallax plane behind row 0 (visible especially in Eye-Level mode!)
  private horizonGroup = new THREE.Group();
  private horizonMat: THREE.ShaderMaterial;
  private horizonMesh: THREE.Mesh | null = null;
  private horizonCols = 0;
  private horizonRows = 0;

  // Lights
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly flashOverlayMat: THREE.ShaderMaterial;
  private readonly flashMesh: THREE.Mesh;

  private state: BoardSceneState;
  private rafId = 0;
  private disposed = false;
  private lastTime = 0;
  private elapsed = 0;
  private viewportW = 1280;
  private viewportH = 720;
  private isNight = true;
  private lastPreset: CameraPreset;
  private lastHoveredKey = '';
  private contextLostHandler: (e: Event) => void;
  private readyFired = false;

  constructor(
    container: HTMLElement,
    initialState: BoardSceneState,
    callbacks: BoardSceneCallbacks
  ) {
    this.container = container;
    this.state = initialState;
    this.callbacks = callbacks;
    this.lastPreset = initialState.cameraPreset;

    this.canvas = document.createElement('canvas');
    this.canvas.style.display = 'block';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.touchAction = 'none';
    this.container.appendChild(this.canvas);

    this.contextLostHandler = (e: Event) => {
      e.preventDefault();
      this.callbacks.onWebGLError?.('WebGL context lost — switching to 2D fallback.');
    };
    this.canvas.addEventListener('webglcontextlost', this.contextLostHandler, false);

    // Initialize WebGLRenderer (caller wraps constructor in try/catch for graceful headless fallback)
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.autoClear = false;

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy?.() ?? 4;

    // 1. Seamless Full-Bleed Diorama Backdrop Shader Quad
    this.bgMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uTex: { value: this.makeFallbackBackdropTex('#18243b', '#0d1526') },
        uHasTex: { value: 0.0 },
        uViewportAspect: { value: 16 / 9 },
        uTexAspect: { value: 16 / 9 },
        uTopColor: { value: new THREE.Color('#22324f') },
        uBottomColor: { value: new THREE.Color('#0f172a') },
        uDimAmount: { value: 0.16 },
        uParallaxX: { value: 0.0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uTex;
        uniform float uHasTex;
        uniform float uViewportAspect;
        uniform float uTexAspect;
        uniform vec3 uTopColor;
        uniform vec3 uBottomColor;
        uniform float uDimAmount;
        uniform float uParallaxX;
        varying vec2 vUv;

        void main() {
          vec3 grad = mix(uBottomColor, uTopColor, smoothstep(0.0, 1.0, vUv.y));
          if (uHasTex < 0.5) {
            gl_FragColor = vec4(grad, 1.0);
            return;
          }
          // CSS background-size: cover UV mapping -> ZERO letterboxing across all viewports
          vec2 uv = vUv - 0.5;
          if (uViewportAspect > uTexAspect) {
            uv.y *= uTexAspect / uViewportAspect;
          } else {
            uv.x *= uViewportAspect / uTexAspect;
          }
          // Slight scale-up margin for subtle yaw parallax without revealing seam edges
          uv *= 0.94;
          uv.x += clamp(uParallaxX * 0.03, -0.025, 0.025);
          uv += 0.5;

          vec3 img = texture2D(uTex, clamp(uv, 0.0, 1.0)).rgb;
          // Gently blend extreme edges toward theme fog tone so UI rails & canvas unite seamlessly
          float vignette = smoothstep(0.32, 0.92, length((vUv - 0.5) * vec2(1.15, 1.05)));
          vec3 col = mix(img, grad, clamp(uDimAmount + vignette * 0.24, 0.0, 0.72));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const bgGeo = new THREE.PlaneGeometry(2, 2);
    this.bgMesh = new THREE.Mesh(bgGeo, this.bgMat);
    this.bgMesh.frustumCulled = false;
    this.bgScene.add(this.bgMesh);

    // Subtle lightning / elevated-VIX reflection overlay
    this.flashOverlayMat = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uColor: { value: new THREE.Color('#f59e0b') },
        uOpacity: { value: 0.0 },
      },
      vertexShader: /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        void main() { gl_FragColor = vec4(uColor, uOpacity); }
      `,
    });
    this.flashMesh = new THREE.Mesh(bgGeo, this.flashOverlayMat);
    this.flashMesh.renderOrder = 999;

    // 2. Horizon Parallax Backdrop Wall behind Row 0 (zero empty dark void in Eye-Level!)
    this.horizonMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTex: { value: this.makeFallbackBackdropTex('#22324f', '#0d1526') },
        uHasTex: { value: 0.0 },
        uHorizonColor: { value: new THREE.Color('#22324f') },
        uFogColor: { value: new THREE.Color('#18243b') },
        uOpacity: { value: 0.0 },
        uParallaxX: { value: 0.0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uTex;
        uniform float uHasTex;
        uniform vec3 uHorizonColor;
        uniform vec3 uFogColor;
        uniform float uOpacity;
        uniform float uParallaxX;
        varying vec2 vUv;
        void main() {
          if (uOpacity <= 0.01) discard;
          // Sample upper third of map backdrop for dramatic skyline silhouette behind Row 0
          vec2 sampleUv = vec2(clamp(vUv.x * 0.9 + 0.05 + uParallaxX * 0.04, 0.0, 1.0), 0.56 + vUv.y * 0.42);
          vec3 sky = uHasTex > 0.5 ? texture2D(uTex, sampleUv).rgb : mix(uFogColor, uHorizonColor, vUv.y);
          vec3 fogged = mix(uFogColor, sky, smoothstep(0.0, 0.55, vUv.y));
          float edgeFade = smoothstep(0.0, 0.14, vUv.x) * (1.0 - smoothstep(0.86, 1.0, vUv.x));
          float vFade = smoothstep(0.0, 0.2, vUv.y) * (1.0 - smoothstep(0.84, 1.0, vUv.y));
          gl_FragColor = vec4(fogged, uOpacity * edgeFade * vFade * 0.88);
        }
      `,
    });
    this.scene.add(this.horizonGroup);

    // 3. Lights (tuned cleanly for Open Market day & Forecast of War night)
    this.hemiLight = new THREE.HemisphereLight('#dce7f5', '#1e293b', 1.15);
    this.keyLight = new THREE.DirectionalLight('#fff9f0', 1.25);
    this.keyLight.position.set(10, 22, 14);
    this.rimLight = new THREE.DirectionalLight('#67e8f9', 0.45);
    this.rimLight.position.set(-14, 9, -16);
    this.scene.add(this.hemiLight, this.keyLight, this.rimLight);

    // 4. Modules
    this.cameraController = new CameraController(this.canvas, {
      onTap: (cx, cy) => this.handleTap(cx, cy),
      onPointerMove: (cx, cy, isDragging) => this.handleHover(cx, cy, isDragging),
      onPointerLeave: () => {
        if (this.lastHoveredKey !== '') {
          this.lastHoveredKey = '';
          this.callbacks.onTileHover?.(null, null);
        }
      },
    });
    this.terrainBuilder = new TerrainBuilder(maxAniso);
    this.propsBuilder = new PropsBuilder(maxAniso);
    this.standeeManager = new StandeeManager(
      maxAniso,
      (x, y) => this.terrainBuilder.getTileElevation(x, y),
      (intensity, duration) => this.cameraController.addShake(intensity, duration)
    );
    this.fogOverlay = new FogOverlay();
    this.weatherShaders = new WeatherShaders();

    this.scene.add(
      this.propsBuilder.group,
      this.terrainBuilder.group,
      this.standeeManager.group,
      this.fogOverlay.group,
      this.weatherShaders.group
    );

    // Initial sizing & state sync
    const rect = this.container.getBoundingClientRect();
    this.viewportW = Math.max(1, rect.width || window.innerWidth);
    this.viewportH = Math.max(1, rect.height || window.innerHeight);
    this.renderer.setSize(this.viewportW, this.viewportH, false);
    this.cameraController.resize(this.viewportW, this.viewportH);
    this.applyState(initialState, true);

    this.resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(1, Math.floor(entry.contentRect.width));
      const h = Math.max(1, Math.floor(entry.contentRect.height));
      if (w === this.viewportW && h === this.viewportH) return;
      this.viewportW = w;
      this.viewportH = h;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(w, h, false);
      this.cameraController.resize(w, h);
      this.bgMat.uniforms.uViewportAspect.value = w / h;
    });
    this.resizeObserver.observe(this.container);

    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private resolveIsNight(s: BoardSceneState): boolean {
    if (s.dayNightMode === 'night') return true;
    if (s.dayNightMode === 'day') return false;
    return Boolean(
      s.gameState?.rules.fogOfWarActive ??
        s.visibilityView?.fogOfWarActive ??
        s.gameState?.lockedMarketState?.fog_of_war_active ??
        false
    );
  }

  private resolveVixRegime(s: BoardSceneState): VixRegime {
    return s.vixRegimeOverride ?? s.gameState?.lockedMarketState?.vix?.regime ?? 'normal';
  }

  public applyState(next: BoardSceneState, snapCamera = false): void {
    this.state = next;
    const cols = next.map?.def.cols ?? next.gameState?.cols ?? 12;
    const rows = next.map?.def.rows ?? next.gameState?.rows ?? 14;
    this.isNight = this.resolveIsNight(next);
    const vixRegime = this.resolveVixRegime(next);
    const enableV11 = next.enableV11Terrain ?? next.gameState?.rules.enableV11Terrain ?? true;

    this.cameraController.setReducedMotion(next.reducedMotion);
    this.terrainBuilder.setReducedMotion(next.reducedMotion);
    this.terrainBuilder.setLowFx(next.lowFx);
    this.propsBuilder.setReducedMotion(next.reducedMotion);
    this.propsBuilder.setLowFx(next.lowFx);
    this.standeeManager.setReducedMotion(next.reducedMotion);
    this.fogOverlay.setReducedMotion(next.reducedMotion);
    this.weatherShaders.setReducedMotion(next.reducedMotion);

    this.cameraController.setGridSize(cols, rows, snapCamera);
    if (snapCamera || next.cameraPreset !== this.lastPreset) {
      this.lastPreset = next.cameraPreset;
      this.cameraController.setPreset(next.cameraPreset, snapCamera);
    }

    this.applyLightingAndTheme(next.mapTheme, this.isNight, vixRegime);
    this.rebuildHorizonIfNeeded(cols, rows);

    const resolvedMapId =
      next.mapTheme?.mapId ?? next.map?.def.map_id ?? next.gameState?.mapId ?? 'small_silicon_strip';
    this.propsBuilder.rebuildIfNeeded({
      mapId: resolvedMapId,
      cols,
      rows,
      isNight: this.isNight,
      lowFx: next.lowFx,
    });

    this.terrainBuilder.rebuildIfNeeded({
      map: next.map,
      mapTheme: next.mapTheme,
      gameState: next.gameState,
      isNight: this.isNight,
      enableV11Terrain: enableV11,
      vixRegime,
      showCoords: next.showCoords,
      showFlankDividers: next.showFlankDividers,
    });

    this.terrainBuilder.updateOverlays({
      reachableTiles: next.reachableTiles,
      attackableTiles: next.attackableTiles,
      deployZones: next.deployZones,
      hoveredTile: next.hoveredTile,
      previewPath: next.previewPath,
      pendingDeployUnit: next.pendingDeployUnit,
      viewerPlayer: next.viewerPlayer,
    });

    this.standeeManager.setSpriteIndex(next.spriteIndex);
    const visibleUnitSet = next.visibilityView?.fogOfWarActive
      ? new Set(next.visibilityView.visibleUnitIds)
      : null;
    this.standeeManager.syncUnits({
      gameState: next.gameState,
      cols,
      rows,
      viewerPlayer: next.viewerPlayer,
      selectedUnitId: next.selectedUnitId,
      visibleUnitIds: visibleUnitSet,
    });

    this.fogOverlay.configure(cols, rows);
    this.fogOverlay.updateVisibility(next.visibilityView);

    this.weatherShaders.configure(cols, rows);
    this.weatherShaders.setState(
      vixRegime,
      this.isNight,
      next.mapTheme?.weatherAccent ?? 'dust_motes'
    );

    if (!this.readyFired) {
      this.readyFired = true;
      this.callbacks.onReady?.();
    }
  }

  private applyLightingAndTheme(
    theme: MapThemeEntry | null,
    isNight: boolean,
    vixRegime: VixRegime
  ): void {
    const horizonHex = isNight
      ? theme?.horizonColorNight ?? theme?.horizonColor ?? '#1a2846'
      : theme?.horizonColorDay ?? theme?.horizonColor ?? '#b9cde0';
    const fogHex = isNight
      ? theme?.fogColorNight ?? theme?.fogColor ?? '#111a2c'
      : theme?.fogColorDay ?? theme?.fogColor ?? '#c6d4e0';

    this.bgMat.uniforms.uTopColor.value.set(horizonHex);
    this.bgMat.uniforms.uBottomColor.value.set(isNight ? '#0d1526' : fogHex);
    this.bgMat.uniforms.uDimAmount.value = isNight ? 0.14 : 0.1;
    this.bgMat.uniforms.uViewportAspect.value = this.viewportW / Math.max(1, this.viewportH);

    this.horizonMat.uniforms.uHorizonColor.value.set(horizonHex);
    this.horizonMat.uniforms.uFogColor.value.set(fogHex);

    if (isNight) {
      this.renderer.toneMappingExposure = 1.14;
      this.hemiLight.color.set('#b8d0f2');
      this.hemiLight.groundColor.set('#334766');
      this.hemiLight.intensity = 1.55;
      this.keyLight.color.set('#eef4ff');
      this.keyLight.intensity = 2.05;
      this.rimLight.color.set(vixRegime === 'panic' ? '#fb7185' : '#67e8f9');
      this.rimLight.intensity = vixRegime === 'panic' ? 0.92 : 0.72;
    } else {
      this.renderer.toneMappingExposure = 1.02;
      this.hemiLight.color.set('#f8fafc');
      this.hemiLight.groundColor.set('#64748b');
      this.hemiLight.intensity = 1.42;
      this.keyLight.color.set('#fff9ec');
      this.keyLight.intensity = 2.35;
      this.rimLight.color.set(vixRegime === 'elevated' ? '#fbbf24' : '#bae6fd');
      this.rimLight.intensity = 0.52;
    }

    this.flashOverlayMat.uniforms.uColor.value.set(
      vixRegime === 'panic' ? '#ff5277' : '#f59e0b'
    );

    // Load map backdrop WebP (`dayBackdrop` or `nightBackdrop`) via `assetUrl(...)`
    const relPath = theme ? (isNight ? theme.nightBackdrop : theme.dayBackdrop) : '';
    const targetUrl = relPath ? assetUrl(relPath) : '';
    if (targetUrl !== this.currentBackdropUrl) {
      this.currentBackdropUrl = targetUrl;
      if (!targetUrl) {
        this.bgMat.uniforms.uHasTex.value = 0.0;
        this.horizonMat.uniforms.uHasTex.value = 0.0;
        return;
      }
      const cached = this.backdropCache.get(targetUrl);
      if (cached) {
        this.bindBackdropTexture(cached);
        return;
      }
      this.texLoader.load(
        targetUrl,
        (tex) => {
          if (this.disposed) {
            tex.dispose();
            return;
          }
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          this.backdropCache.set(targetUrl, tex);
          if (this.currentBackdropUrl === targetUrl) {
            this.bindBackdropTexture(tex);
          }
        },
        undefined,
        () => {
          if (this.currentBackdropUrl === targetUrl) {
            this.bgMat.uniforms.uHasTex.value = 0.0;
            this.horizonMat.uniforms.uHasTex.value = 0.0;
          }
        }
      );
    }
  }

  private bindBackdropTexture(tex: THREE.Texture): void {
    const img = tex.image as { width?: number; height?: number } | undefined;
    if (img && img.width && img.height) {
      this.currentBackdropAspect = img.width / img.height;
    }
    this.bgMat.uniforms.uTex.value = tex;
    this.bgMat.uniforms.uTexAspect.value = this.currentBackdropAspect;
    this.bgMat.uniforms.uHasTex.value = 1.0;

    this.horizonMat.uniforms.uTex.value = tex;
    this.horizonMat.uniforms.uHasTex.value = 1.0;
  }

  private rebuildHorizonIfNeeded(cols: number, rows: number): void {
    if (this.horizonCols === cols && this.horizonRows === rows && this.horizonMesh) return;
    this.horizonCols = cols;
    this.horizonRows = rows;
    if (this.horizonMesh) {
      this.horizonGroup.remove(this.horizonMesh);
      this.horizonMesh.geometry.dispose();
    }
    const w = Math.max(36, cols * 3.2);
    const h = Math.max(12, rows * 0.9);
    const geo = new THREE.PlaneGeometry(w, h);
    this.horizonMesh = new THREE.Mesh(geo, this.horizonMat);
    this.horizonMesh.position.set(0, h * 0.36 - 0.8, -rows / 2 - 4.2);
    this.horizonGroup.add(this.horizonMesh);
  }

  private pickTarget(clientX: number, clientY: number): { unitId: string | null; pos: GridPos | null } {
    const ray = this.cameraController.getRaycaster(clientX, clientY);
    const cols = this.state.map?.def.cols ?? this.state.gameState?.cols ?? 12;
    const rows = this.state.map?.def.rows ?? this.state.gameState?.rows ?? 14;

    // 1. Check standee colliders first for crisp unit selection
    const unitHits = ray.intersectObjects(this.standeeManager.getPickMeshes(), false);
    if (unitHits.length > 0) {
      const uid = unitHits[0].object.userData?.unitId as string | undefined;
      if (uid && this.state.gameState?.units[uid]) {
        const u = this.state.gameState.units[uid];
        return { unitId: uid, pos: { x: u.x, y: u.y } };
      }
    }

    // 2. Fallback to terrain grid plane
    const planeHits = ray.intersectObjects(this.terrainBuilder.getPickMeshes(), false);
    if (planeHits.length > 0) {
      const pt = planeHits[0].point;
      const gx = Math.floor(pt.x + cols / 2);
      const gy = Math.floor(pt.z + rows / 2);
      if (gx >= 0 && gy >= 0 && gx < cols && gy < rows) {
        return { unitId: null, pos: { x: gx, y: gy } };
      }
    }

    return { unitId: null, pos: null };
  }

  private handleTap(clientX: number, clientY: number): void {
    const hit = this.pickTarget(clientX, clientY);
    if (!hit.pos) return;
    if (hit.unitId && this.callbacks.onUnitClick) {
      this.callbacks.onUnitClick(hit.unitId, hit.pos);
    } else {
      this.callbacks.onTileClick?.(hit.pos);
    }
  }

  private handleHover(clientX: number, clientY: number, isDragging: boolean): void {
    if (isDragging) return;
    const hit = this.pickTarget(clientX, clientY);
    const key = hit.pos ? `${hit.pos.x},${hit.pos.y}` : '';
    if (key === this.lastHoveredKey) return;
    this.lastHoveredKey = key;
    if (!hit.pos) {
      this.callbacks.onTileHover?.(null, null);
      return;
    }
    const screen = this.projectTileToScreen(hit.pos.x, hit.pos.y);
    this.callbacks.onTileHover?.(hit.pos, screen);
  }

  public resetCamera(): void {
    this.cameraController.resetCamera();
  }

  public focusTile(x: number, y: number): void {
    this.cameraController.focusTile(x, y);
  }

  public triggerAttackAnim(
    from: GridPos,
    to: GridPos,
    isCrit = false,
    isMissile = false
  ): void {
    this.standeeManager.triggerAttackAnim(from, to, isCrit, isMissile);
  }

  public triggerHitPopup(x: number, y: number, text: string, color = '#f3f6fb'): void {
    this.standeeManager.triggerHitPopup(x, y, text, color);
  }

  public triggerMoveAnim(unitId: string, path: readonly GridPos[]): void {
    this.standeeManager.triggerMoveAnim(unitId, path);
  }

  public projectTileToScreen(x: number, y: number): ScreenPoint | null {
    const cols = this.state.map?.def.cols ?? this.state.gameState?.cols ?? 12;
    const rows = this.state.map?.def.rows ?? this.state.gameState?.rows ?? 14;
    const { wx, wz } = tileToWorld(x, y, cols, rows);
    const wy = this.terrainBuilder.getTileElevation(x, y) + 0.35;
    return this.cameraController.projectWorldToScreen(new THREE.Vector3(wx, wy, wz));
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const dt = Math.min(0.1, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.elapsed += dt;

    this.cameraController.update(dt);
    const yaw = this.cameraController.getYaw();
    const pitch = this.cameraController.getPitch();

    this.bgMat.uniforms.uParallaxX.value = yaw;
    this.horizonMat.uniforms.uParallaxX.value = yaw;
    // Smoothly fade in the Eye-Level horizon parallax wall above Row 0 as pitch tilts low
    const horizonAlpha = THREE.MathUtils.smoothstep(pitch, 0.58, 0.96);
    this.horizonMat.uniforms.uOpacity.value = horizonAlpha;
    if (this.horizonMesh) {
      this.horizonMesh.visible = horizonAlpha > 0.01;
    }

    this.propsBuilder.update(dt, this.elapsed);
    this.terrainBuilder.update(this.elapsed);
    this.standeeManager.update(dt, this.elapsed, yaw, pitch);
    this.fogOverlay.update(dt, this.elapsed);
    this.weatherShaders.update(dt, this.elapsed);

    const flash = this.weatherShaders.getFlashIntensity();
    this.flashOverlayMat.uniforms.uOpacity.value = flash;

    // Render pass 1: seamless full-bleed backdrop
    this.renderer.clear(true, true, true);
    this.renderer.render(this.bgScene, this.bgCamera);

    // Render pass 2: 3D diorama scene on top (depth cleared, color preserved)
    this.renderer.clearDepth();
    this.renderer.render(this.scene, this.cameraController.camera);

    // Render pass 3: subtle weather flash reflection if active
    if (flash > 0.004) {
      this.renderer.render(this.flashMesh, this.bgCamera);
    }
  };

  private makeFallbackBackdropTex(topHex: string, botHex: string): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 64;
    const ctx = c.getContext('2d');
    if (ctx) {
      const g = ctx.createLinearGradient(0, 0, 0, 64);
      g.addColorStop(0, topHex);
      g.addColorStop(1, botHex);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 4, 64);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.contextLostHandler);

    this.cameraController.dispose();
    this.propsBuilder.dispose();
    this.terrainBuilder.dispose();
    this.standeeManager.dispose();
    this.fogOverlay.dispose();
    this.weatherShaders.dispose();

    this.bgMesh.geometry.dispose();
    this.bgMat.dispose();
    this.flashOverlayMat.dispose();
    this.horizonMesh?.geometry.dispose();
    this.horizonMat.dispose();

    for (const tex of this.backdropCache.values()) {
      tex.dispose();
    }
    this.backdropCache.clear();

    this.renderer.dispose();
    if (this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }
}
