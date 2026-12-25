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
import type { UnitCoverStatus } from '../core/fow';
import { normalizeMapId } from '../core/seasonal';
import type { GridPos, VixRegime } from '../core/types';
import type { ResolvedBoardAtmosphere } from './boardAtmosphere.js';
import { CameraController } from './CameraController';
import { FogOverlay } from './FogOverlay';
import { PostProcessor, type PostFxBiomePreset } from './PostProcessor';
import { PropsBuilder } from './PropsBuilder';
import { StandeeManager } from './StandeeManager';
import { TerrainBuilder, tileToWorld } from './TerrainBuilder';
import {
  type BoardSceneCallbacks,
  type BoardSceneState,
  type CameraPreset,
  type MapThemeEntry,
  type PrewarmStats,
  type ScreenPoint,
} from './types';
import { WeatherShaders } from './WeatherShaders';

interface MapAtmosphereProfile {
  keyDay: string;
  keyNight: string;
  rimDay: string;
  rimNight: string;
  hemiSkyDay: string;
  hemiSkyNight: string;
  accentColor: string;
  accentIntensityDay: number;
  accentIntensityNight: number;
  postFx: PostFxBiomePreset;
}

const DEFAULT_ATMOSPHERE: MapAtmosphereProfile = {
  keyDay: '#fff9ec',
  keyNight: '#eef4ff',
  rimDay: '#bae6fd',
  rimNight: '#67e8f9',
  hemiSkyDay: '#f8fafc',
  hemiSkyNight: '#b8d0f2',
  accentColor: '#38bdf8',
  accentIntensityDay: 0.45,
  accentIntensityNight: 1.15,
  postFx: {
    bloomStrengthDay: 0.22,
    bloomStrengthNight: 0.4,
    bloomRadius: 0.55,
    bloomThresholdDay: 0.86,
    bloomThresholdNight: 0.72,
    tintDay: '#fffdf8',
    tintNight: '#dbeafe',
    tintStrength: 0.06,
    saturation: 1.1,
    contrast: 1.04,
    vignette: 0.2,
    shaftColorDay: '#fef3c7',
    shaftColorNight: '#7dd3fc',
    shaftStrength: 0.045,
  },
};

const MAP_ATMOSPHERE_PROFILES: Readonly<Record<string, MapAtmosphereProfile>> = {
  small_silicon_strip: {
    keyDay: '#fff7e6',
    keyNight: '#dbeafe',
    rimDay: '#99f6e4',
    rimNight: '#2dd4bf',
    hemiSkyDay: '#f0f9ff',
    hemiSkyNight: '#a5c8e8',
    accentColor: '#14b8a6',
    accentIntensityDay: 0.55,
    accentIntensityNight: 1.35,
    postFx: {
      bloomStrengthDay: 0.22,
      bloomStrengthNight: 0.42,
      bloomRadius: 0.54,
      bloomThresholdDay: 0.85,
      bloomThresholdNight: 0.7,
      tintDay: '#fff8ec',
      tintNight: '#cfe8ff',
      tintStrength: 0.07,
      saturation: 1.12,
      contrast: 1.05,
      vignette: 0.19,
      shaftColorDay: '#fde68a',
      shaftColorNight: '#5eead4',
      shaftStrength: 0.055,
    },
  },
  small_data_center_bridges: {
    keyDay: '#e8f4ff',
    keyNight: '#c7e3ff',
    rimDay: '#7dd3fc',
    rimNight: '#38bdf8',
    hemiSkyDay: '#e0f2fe',
    hemiSkyNight: '#8fb8e6',
    accentColor: '#0ea5e9',
    accentIntensityDay: 0.7,
    accentIntensityNight: 1.65,
    postFx: {
      bloomStrengthDay: 0.28,
      bloomStrengthNight: 0.5,
      bloomRadius: 0.6,
      bloomThresholdDay: 0.8,
      bloomThresholdNight: 0.64,
      tintDay: '#e6f3ff',
      tintNight: '#bfe3ff',
      tintStrength: 0.09,
      saturation: 1.14,
      contrast: 1.06,
      vignette: 0.23,
      shaftColorDay: '#bae6fd',
      shaftColorNight: '#38bdf8',
      shaftStrength: 0.05,
    },
  },
  small_garage_startup: {
    keyDay: '#fff0d4',
    keyNight: '#ffedd5',
    rimDay: '#fcd34d',
    rimNight: '#fb923c',
    hemiSkyDay: '#fef7e6',
    hemiSkyNight: '#cbb49c',
    accentColor: '#f59e0b',
    accentIntensityDay: 0.6,
    accentIntensityNight: 1.55,
    postFx: {
      bloomStrengthDay: 0.24,
      bloomStrengthNight: 0.45,
      bloomRadius: 0.56,
      bloomThresholdDay: 0.84,
      bloomThresholdNight: 0.68,
      tintDay: '#fff3dc',
      tintNight: '#fde2c4',
      tintStrength: 0.1,
      saturation: 1.11,
      contrast: 1.05,
      vignette: 0.22,
      shaftColorDay: '#fde68a',
      shaftColorNight: '#fbbf24',
      shaftStrength: 0.06,
    },
  },
  medium_ipo_trading_floor: {
    keyDay: '#fff8e8',
    keyNight: '#fef3c7',
    rimDay: '#fde68a',
    rimNight: '#fbbf24',
    hemiSkyDay: '#faf6ee',
    hemiSkyNight: '#c4c9e2',
    accentColor: '#f59e0b',
    accentIntensityDay: 0.65,
    accentIntensityNight: 1.5,
    postFx: {
      bloomStrengthDay: 0.26,
      bloomStrengthNight: 0.46,
      bloomRadius: 0.58,
      bloomThresholdDay: 0.82,
      bloomThresholdNight: 0.68,
      tintDay: '#fff7e4',
      tintNight: '#e8e4ff',
      tintStrength: 0.08,
      saturation: 1.13,
      contrast: 1.06,
      vignette: 0.21,
      shaftColorDay: '#fef08a',
      shaftColorNight: '#fbbf24',
      shaftStrength: 0.055,
    },
  },
  medium_antitrust_canyon: {
    keyDay: '#f7f3eb',
    keyNight: '#d6def0',
    rimDay: '#d6c7a8',
    rimNight: '#f59e0b',
    hemiSkyDay: '#efeae0',
    hemiSkyNight: '#9fb0cc',
    accentColor: '#d97706',
    accentIntensityDay: 0.55,
    accentIntensityNight: 1.3,
    postFx: {
      bloomStrengthDay: 0.2,
      bloomStrengthNight: 0.38,
      bloomRadius: 0.52,
      bloomThresholdDay: 0.86,
      bloomThresholdNight: 0.72,
      tintDay: '#f8f2e6',
      tintNight: '#d4ddf2',
      tintStrength: 0.08,
      saturation: 1.06,
      contrast: 1.07,
      vignette: 0.25,
      shaftColorDay: '#f5e6c8',
      shaftColorNight: '#fcd34d',
      shaftStrength: 0.048,
    },
  },
  medium_cloud_campus: {
    keyDay: '#f6fbff',
    keyNight: '#d6f0ff',
    rimDay: '#a7f3d0',
    rimNight: '#34d399',
    hemiSkyDay: '#ecfeff',
    hemiSkyNight: '#99d5e4',
    accentColor: '#10b981',
    accentIntensityDay: 0.55,
    accentIntensityNight: 1.35,
    postFx: {
      bloomStrengthDay: 0.23,
      bloomStrengthNight: 0.42,
      bloomRadius: 0.56,
      bloomThresholdDay: 0.85,
      bloomThresholdNight: 0.7,
      tintDay: '#f0fdf8',
      tintNight: '#ccf2f4',
      tintStrength: 0.07,
      saturation: 1.14,
      contrast: 1.04,
      vignette: 0.17,
      shaftColorDay: '#d1fae5',
      shaftColorNight: '#5eead4',
      shaftStrength: 0.055,
    },
  },
  small_christmas_village: {
    keyDay: '#fff6e8',
    keyNight: '#fde8be',
    rimDay: '#fde68a',
    rimNight: '#fbbf24',
    hemiSkyDay: '#fff4e3',
    hemiSkyNight: '#8f7d72',
    accentColor: '#fbbf24',
    accentIntensityDay: 0.62,
    accentIntensityNight: 1.65,
    postFx: {
      bloomStrengthDay: 0.22,
      bloomStrengthNight: 0.44,
      bloomRadius: 0.56,
      bloomThresholdDay: 0.85,
      bloomThresholdNight: 0.66,
      tintDay: '#fff5e6',
      tintNight: '#ffe9c7',
      tintStrength: 0.08,
      saturation: 1.12,
      contrast: 1.05,
      vignette: 0.19,
      shaftColorDay: '#fef3c7',
      shaftColorNight: '#fbbf24',
      shaftStrength: 0.055,
    },
  },
  medium_polar_express_depot: {
    keyDay: '#f4f8ff',
    keyNight: '#fef0c7',
    rimDay: '#bae6fd',
    rimNight: '#fbbf24',
    hemiSkyDay: '#e8f1fc',
    hemiSkyNight: '#8ca8cc',
    accentColor: '#fbbf24',
    accentIntensityDay: 0.6,
    accentIntensityNight: 1.62,
    postFx: {
      bloomStrengthDay: 0.22,
      bloomStrengthNight: 0.46,
      bloomRadius: 0.58,
      bloomThresholdDay: 0.86,
      bloomThresholdNight: 0.66,
      tintDay: '#eef5ff',
      tintNight: '#dbeafe',
      tintStrength: 0.075,
      saturation: 1.11,
      contrast: 1.06,
      vignette: 0.21,
      shaftColorDay: '#e0f2fe',
      shaftColorNight: '#fde68a',
      shaftStrength: 0.055,
    },
  },
  medium_new_years_2027: {
    keyDay: '#fff8ec',
    keyNight: '#fde6b4',
    rimDay: '#f7c468',
    rimNight: '#eab308',
    hemiSkyDay: '#ede8de',
    hemiSkyNight: '#8fa3c4',
    accentColor: '#f7c468',
    accentIntensityDay: 0.62,
    accentIntensityNight: 1.6,
    postFx: {
      bloomStrengthDay: 0.24,
      bloomStrengthNight: 0.45,
      bloomRadius: 0.58,
      bloomThresholdDay: 0.84,
      bloomThresholdNight: 0.68,
      tintDay: '#fbf6ec',
      tintNight: '#e2d7be',
      tintStrength: 0.075,
      saturation: 1.15,
      contrast: 1.06,
      vignette: 0.22,
      shaftColorDay: '#fef3c7',
      shaftColorNight: '#f7c468',
      shaftStrength: 0.06,
    },
  },
  large_wall_street_corridor: {
    keyDay: '#fff6e5',
    keyNight: '#dbe4f5',
    rimDay: '#fcd34d',
    rimNight: '#f59e0b',
    hemiSkyDay: '#eef1f6',
    hemiSkyNight: '#8fa4c4',
    accentColor: '#f59e0b',
    accentIntensityDay: 0.65,
    accentIntensityNight: 1.55,
    postFx: {
      bloomStrengthDay: 0.24,
      bloomStrengthNight: 0.46,
      bloomRadius: 0.56,
      bloomThresholdDay: 0.84,
      bloomThresholdNight: 0.68,
      tintDay: '#faf4e8',
      tintNight: '#d0dcf5',
      tintStrength: 0.08,
      saturation: 1.09,
      contrast: 1.08,
      vignette: 0.25,
      shaftColorDay: '#fde68a',
      shaftColorNight: '#fbbf24',
      shaftStrength: 0.05,
    },
  },
  large_fab_foundry: {
    keyDay: '#ffecd9',
    keyNight: '#ffd6b0',
    rimDay: '#fb923c',
    rimNight: '#f97316',
    hemiSkyDay: '#f5ece4',
    hemiSkyNight: '#9e8878',
    accentColor: '#f97316',
    accentIntensityDay: 0.85,
    accentIntensityNight: 2.0,
    postFx: {
      bloomStrengthDay: 0.3,
      bloomStrengthNight: 0.56,
      bloomRadius: 0.64,
      bloomThresholdDay: 0.78,
      bloomThresholdNight: 0.6,
      tintDay: '#ffeedd',
      tintNight: '#ffd4b8',
      tintStrength: 0.11,
      saturation: 1.16,
      contrast: 1.08,
      vignette: 0.24,
      shaftColorDay: '#fdba74',
      shaftColorNight: '#fb923c',
      shaftStrength: 0.06,
    },
  },
  large_metaverse_plaza: {
    keyDay: '#f0e7ff',
    keyNight: '#e0d4ff',
    rimDay: '#f0abfc',
    rimNight: '#e879f9',
    hemiSkyDay: '#e8f4ff',
    hemiSkyNight: '#9a8ee8',
    accentColor: '#d946ef',
    accentIntensityDay: 0.8,
    accentIntensityNight: 1.95,
    postFx: {
      bloomStrengthDay: 0.32,
      bloomStrengthNight: 0.6,
      bloomRadius: 0.66,
      bloomThresholdDay: 0.76,
      bloomThresholdNight: 0.56,
      tintDay: '#f2eaff',
      tintNight: '#dfd2ff',
      tintStrength: 0.12,
      saturation: 1.18,
      contrast: 1.07,
      vignette: 0.22,
      shaftColorDay: '#e879f9',
      shaftColorNight: '#38bdf8',
      shaftStrength: 0.065,
    },
  },
  large_north_pole: {
    keyDay: '#f4faff',
    keyNight: '#dff3ff',
    rimDay: '#7dd3fc',
    rimNight: '#2dd4bf',
    hemiSkyDay: '#ecf7ff',
    hemiSkyNight: '#8ab8d9',
    accentColor: '#f59e0b',
    accentIntensityDay: 0.56,
    accentIntensityNight: 1.65,
    postFx: {
      bloomStrengthDay: 0.22,
      bloomStrengthNight: 0.48,
      bloomRadius: 0.6,
      bloomThresholdDay: 0.86,
      bloomThresholdNight: 0.64,
      tintDay: '#f0faff',
      tintNight: '#cceeff',
      tintStrength: 0.08,
      saturation: 1.12,
      contrast: 1.07,
      vignette: 0.2,
      shaftColorDay: '#bae6fd',
      shaftColorNight: '#2dd4bf',
      shaftStrength: 0,
    },
  },
};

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
  private readonly fallbackBgTex: THREE.CanvasTexture;
  private readonly bgMat: THREE.ShaderMaterial;
  private readonly bgMesh: THREE.Mesh;
  private currentBackdropUrl = '';
  private currentBackdropAspect = 16 / 9;

  // Horizon parallax plane behind row 0 (visible especially in Eye-Level mode!)
  private readonly fallbackHorizonTex: THREE.CanvasTexture;
  private horizonGroup = new THREE.Group();
  private horizonMat: THREE.ShaderMaterial;
  private horizonMesh: THREE.Mesh | null = null;
  private horizonCols = 0;
  private horizonRows = 0;

  // Lights & Post-Processing
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly accentLight: THREE.PointLight;
  private postProcessor: PostProcessor | null = null;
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
  private lastThemeKey = '';
  private lastStandeeGameState: BoardSceneState['gameState'] = null;
  private lastStandeeActionSeq: number | undefined = undefined;
  private lastStandeeStateHash: string | undefined = undefined;
  private lastStandeeCols = -1;
  private lastStandeeRows = -1;
  private lastStandeeViewer: BoardSceneState['viewerPlayer'] | null = null;
  private lastStandeeSelectedId: string | null | undefined = undefined;
  private lastStandeeVisView: BoardSceneState['visibilityView'] | undefined = undefined;
  private lastStandeeSpriteIndex: BoardSceneState['spriteIndex'] | undefined = undefined;
  private lastStandeeEnableV11: boolean | undefined = undefined;
  private readonly tempProjVec = new THREE.Vector3();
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
      this.disposed = true;
      cancelAnimationFrame(this.rafId);
      this.callbacks.onWebGLError?.('WebGL context lost — switching to 2D fallback.');
    };
    this.canvas.addEventListener('webglcontextlost', this.contextLostHandler, false);

    // Initialize WebGLRenderer (caller wraps constructor in try/catch for graceful headless fallback)
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      this.canvas.removeEventListener('webglcontextlost', this.contextLostHandler);
      if (this.canvas.parentElement === this.container) {
        this.container.removeChild(this.canvas);
      }
      throw err;
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.autoClear = false;

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy?.() ?? 4;

    // 1. Seamless Full-Bleed Diorama Backdrop Shader Quad
    this.fallbackBgTex = this.makeFallbackBackdropTex('#18243b', '#0d1526');
    this.bgMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uTex: { value: this.fallbackBgTex },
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
    this.fallbackHorizonTex = this.makeFallbackBackdropTex('#22324f', '#0d1526');
    this.horizonMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTex: { value: this.fallbackHorizonTex },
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

    // 3. Lights (tuned per map biome for Open Market day & Forecast of War night)
    this.hemiLight = new THREE.HemisphereLight('#dce7f5', '#1e293b', 1.15);
    this.keyLight = new THREE.DirectionalLight('#fff9f0', 1.25);
    this.keyLight.position.set(10, 22, 14);
    this.rimLight = new THREE.DirectionalLight('#67e8f9', 0.45);
    this.rimLight.position.set(-14, 9, -16);
    this.accentLight = new THREE.PointLight('#38bdf8', 0.85, 34, 1.4);
    this.accentLight.position.set(0, 6.2, -9.5);
    this.scene.add(this.hemiLight, this.keyLight, this.rimLight, this.accentLight);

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
    const initGpuTex = (tex: THREE.Texture) => {
      if (this.disposed) return;
      try {
        this.renderer.initTexture(tex);
      } catch {
        // Ignore headless/mock WebGL contexts where initTexture is unavailable
      }
    };
    this.terrainBuilder = new TerrainBuilder(maxAniso);
    this.propsBuilder = new PropsBuilder(maxAniso, initGpuTex);
    this.standeeManager = new StandeeManager(
      maxAniso,
      (x, y) => this.terrainBuilder.getTileElevation(x, y),
      (intensity, duration) => this.cameraController.addShake(intensity, duration),
      initGpuTex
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

    // 5. Real-time WebGL Post-Processing (Bloom + Atmosphere Grade + Vignette + OutputPass)
    try {
      this.postProcessor = new PostProcessor(
        this.renderer,
        this.bgScene,
        this.bgCamera,
        this.scene,
        this.cameraController.camera,
        this.viewportW,
        this.viewportH
      );
    } catch {
      this.postProcessor = null;
    }

    this.applyState(initialState, true);

    if (typeof window !== 'undefined') {
      (window as unknown as { __NASDAQIA_CAMERA__?: unknown }).__NASDAQIA_CAMERA__ = {
        getYawDeg: () => this.getCameraYawDegrees(),
        setYawDeg: (deg: number, immediate = true) => this.setCameraYawDegrees(deg, immediate),
        resetYaw: () => this.resetCameraYaw(),
        getPreset: () => this.cameraController.getPreset(),
        projectTileToClient: (x: number, y: number) => this.projectTileToClient(x, y),
        getHighGroundTelemetry: () => {
          const cols = this.state.map?.def.cols ?? this.state.gameState?.cols ?? 12;
          const rows = this.state.map?.def.rows ?? this.state.gameState?.rows ?? 14;
          const rect = this.container.getBoundingClientRect();
          const hg = this.terrainBuilder.getHighGroundTelemetry().map((entry) => {
            const roofPt = this.cameraController.projectWorldToScreen(
              new THREE.Vector3(entry.worldX, entry.roofY, entry.worldZ)
            );
            const basePt = this.cameraController.projectWorldToScreen(
              new THREE.Vector3(entry.worldX, 0, entry.worldZ)
            );
            return {
              ...entry,
              roofClient: roofPt ? { x: rect.left + roofPt.x, y: rect.top + roofPt.y } : null,
              baseClient: basePt ? { x: rect.left + basePt.x, y: rect.top + basePt.y } : null,
            };
          });
          const standeeStats = this.standeeManager.getStandeeStats();
          return { cols, rows, yawDeg: this.getCameraYawDegrees(), structures: hg, standeeCount: standeeStats.length };
        },
        getUnitTelemetry: () => {
          const rect = this.container.getBoundingClientRect();
          return this.standeeManager.getUnitTelemetry().map((u) => {
            const pt = this.cameraController.projectWorldToScreen(
              new THREE.Vector3(u.worldX, u.worldY, u.worldZ)
            );
            const hpBadgePt = this.cameraController.projectWorldToScreen(
              new THREE.Vector3(u.hpBadgeWorld.x, u.hpBadgeWorld.y, u.hpBadgeWorld.z)
            );
            const coverBadgePt = this.cameraController.projectWorldToScreen(
              new THREE.Vector3(u.coverBadgeWorld.x, u.coverBadgeWorld.y, u.coverBadgeWorld.z)
            );
            return {
              ...u,
              clientPos: pt ? { x: rect.left + pt.x, y: rect.top + pt.y } : null,
              hpBadgeClient: hpBadgePt ? { x: rect.left + hpBadgePt.x, y: rect.top + hpBadgePt.y } : null,
              coverBadgeClient: coverBadgePt
                ? { x: rect.left + coverBadgePt.x, y: rect.top + coverBadgePt.y }
                : null,
            };
          });
        },
        getPropGroundTelemetry: () => this.terrainBuilder.getPropGroundTelemetry(),
      };
    }

    this.resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(1, Math.floor(entry.contentRect.width));
      const h = Math.max(1, Math.floor(entry.contentRect.height));
      if (w === this.viewportW && h === this.viewportH) return;
      this.viewportW = w;
      this.viewportH = h;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
      this.cameraController.resize(w, h);
      this.postProcessor?.resize(w, h, dpr);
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

    const resolvedMapId = normalizeMapId(
      next.mapTheme?.mapId ?? next.map?.def.map_id ?? next.gameState?.mapId ?? 'small_silicon_strip'
    );
    this.applyLightingAndTheme(
      next.mapTheme,
      resolvedMapId,
      rows,
      this.isNight,
      vixRegime,
      next.boardAtmosphere ?? null
    );
    this.rebuildHorizonIfNeeded(cols, rows);
    this.propsBuilder.rebuildIfNeeded({
      mapId: resolvedMapId,
      cols,
      rows,
      isNight: this.isNight,
      lowFx: next.lowFx,
    });

    this.terrainBuilder.setAtmosphere(next.boardAtmosphere ?? null);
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
      demolishableTiles: next.demolishableTiles ?? [],
      deployZones: next.deployZones,
      hoveredTile: next.hoveredTile,
      previewPath: next.previewPath,
      pendingDeployUnit: next.pendingDeployUnit,
      viewerPlayer: next.viewerPlayer,
      activeFaction: next.activeFaction ?? null,
      activeOwner: next.activeOwner ?? null,
    });

    this.standeeManager.setSpriteIndex(next.spriteIndex);
    const standeeUnchanged =
      next.gameState === this.lastStandeeGameState &&
      next.gameState?.actionSeq === this.lastStandeeActionSeq &&
      next.gameState?.stateHash === this.lastStandeeStateHash &&
      cols === this.lastStandeeCols &&
      rows === this.lastStandeeRows &&
      next.viewerPlayer === this.lastStandeeViewer &&
      next.selectedUnitId === this.lastStandeeSelectedId &&
      next.visibilityView === this.lastStandeeVisView &&
      next.spriteIndex === this.lastStandeeSpriteIndex &&
      next.enableV11Terrain === this.lastStandeeEnableV11;

    if (!standeeUnchanged) {
      this.lastStandeeGameState = next.gameState;
      this.lastStandeeActionSeq = next.gameState?.actionSeq;
      this.lastStandeeStateHash = next.gameState?.stateHash;
      this.lastStandeeCols = cols;
      this.lastStandeeRows = rows;
      this.lastStandeeViewer = next.viewerPlayer;
      this.lastStandeeSelectedId = next.selectedUnitId;
      this.lastStandeeVisView = next.visibilityView;
      this.lastStandeeSpriteIndex = next.spriteIndex;
      this.lastStandeeEnableV11 = next.enableV11Terrain;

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
    }

    this.fogOverlay.configure(cols, rows);
    this.fogOverlay.updateVisibility(next.visibilityView);

    this.weatherShaders.configure(cols, rows);
    this.weatherShaders.setState(
      vixRegime,
      this.isNight,
      next.mapTheme?.weatherAccent ?? 'dust_motes',
      next.boardAtmosphere ?? null
    );

    if (!this.readyFired) {
      this.readyFired = true;
      this.callbacks.onReady?.();
    }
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
    return this.standeeManager.getStandeeStats();
  }

  public getPrewarmStats(): PrewarmStats {
    return this.standeeManager.getPrewarmStats();
  }

  private applyLightingAndTheme(
    theme: MapThemeEntry | null,
    mapId: string,
    rows: number,
    isNight: boolean,
    vixRegime: VixRegime,
    atmosphere: ResolvedBoardAtmosphere | null
  ): void {
    const relPath = theme ? (isNight ? theme.nightBackdrop : theme.dayBackdrop) : '';
    const horizonHex = isNight
      ? theme?.horizonColorNight ?? theme?.horizonColor ?? '#1a2846'
      : theme?.horizonColorDay ?? theme?.horizonColor ?? '#b9cde0';
    const fogHex = isNight
      ? theme?.fogColorNight ?? theme?.fogColor ?? '#111a2c'
      : theme?.fogColorDay ?? theme?.fogColor ?? '#c6d4e0';

    const themeKey = `${mapId}|${rows}|${isNight ? 'N' : 'D'}|${vixRegime}|${atmosphere?.mapId ?? ''}|${atmosphere?.vixRegime ?? ''}|${horizonHex}|${fogHex}|${relPath}`;
    if (themeKey === this.lastThemeKey) {
      return;
    }
    this.lastThemeKey = themeKey;

    const profile = MAP_ATMOSPHERE_PROFILES[mapId] ?? DEFAULT_ATMOSPHERE;
    const glossScale = atmosphere ? 0.85 + atmosphere.surfaceGloss * 0.45 : 1.0;

    this.bgMat.uniforms.uTopColor.value.set(horizonHex);
    this.bgMat.uniforms.uBottomColor.value.set(isNight ? '#0d1526' : fogHex);
    this.bgMat.uniforms.uDimAmount.value = isNight ? 0.14 : 0.1;
    this.bgMat.uniforms.uViewportAspect.value = this.viewportW / Math.max(1, this.viewportH);

    this.horizonMat.uniforms.uHorizonColor.value.set(horizonHex);
    this.horizonMat.uniforms.uFogColor.value.set(fogHex);

    if (isNight) {
      this.renderer.toneMappingExposure = 1.14;
      this.hemiLight.color.set(profile.hemiSkyNight);
      this.hemiLight.groundColor.set('#334766');
      this.hemiLight.intensity = 1.55;
      this.keyLight.color.set(profile.keyNight);
      this.keyLight.intensity = 2.08;
      this.rimLight.color.set(vixRegime === 'panic' ? '#fb7185' : profile.rimNight);
      this.rimLight.intensity = vixRegime === 'panic' ? 0.98 : 0.82;
    } else {
      this.renderer.toneMappingExposure = 1.03;
      this.hemiLight.color.set(profile.hemiSkyDay);
      this.hemiLight.groundColor.set('#64748b');
      this.hemiLight.intensity = 1.44;
      this.keyLight.color.set(profile.keyDay);
      this.keyLight.intensity = 2.38;
      this.rimLight.color.set(vixRegime === 'elevated' ? '#fbbf24' : profile.rimDay);
      this.rimLight.intensity = 0.62;
    }
    if (atmosphere?.rimHighlight && vixRegime !== 'panic') {
      this.rimLight.color.lerp(new THREE.Color(atmosphere.rimHighlight), 0.45);
    }

    this.accentLight.color.set(profile.accentColor);
    this.accentLight.intensity =
      (isNight ? profile.accentIntensityNight : profile.accentIntensityDay) * glossScale;
    this.accentLight.position.set(0, 6.2, -rows * 0.5 - 2.2);

    this.postProcessor?.configure(profile.postFx, isNight, vixRegime);

    this.flashOverlayMat.uniforms.uColor.value.set(
      vixRegime === 'panic' ? '#ff5277' : '#f59e0b'
    );

    // Load map backdrop WebP (`dayBackdrop` or `nightBackdrop`) via `assetUrl(...)`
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

    // 2. Check board-stationary 3D high-ground blocks so roof/wall clicks hit exact tile at any yaw
    const hgHits = ray.intersectObjects(this.terrainBuilder.getHighGroundPickMeshes(), false);
    if (hgHits.length > 0) {
      const tp = hgHits[0].object.userData?.tilePos as GridPos | undefined;
      if (tp && tp.x >= 0 && tp.y >= 0 && tp.x < cols && tp.y < rows) {
        return { unitId: null, pos: { x: tp.x, y: tp.y } };
      }
    }

    // 3. Fallback to terrain grid plane (exact 3D inverse projection at any camera yaw)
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

  public getCameraYawDegrees(): number {
    return this.cameraController.getYawDegrees();
  }

  public setCameraYawDegrees(deg: number, immediate = false): void {
    this.cameraController.setYawDegrees(deg, immediate);
  }

  public resetCameraYaw(): void {
    this.cameraController.resetYaw(0);
  }

  public setCameraRotateInput(dir: -1 | 0 | 1): void {
    this.cameraController.setKeyRotateDir(dir);
  }

  public setOnCameraYawChange(cb: ((deg: number) => void) | undefined): void {
    this.cameraController.setOnYawChange(cb);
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
    return this.cameraController.projectWorldToScreen(this.tempProjVec.set(wx, wy, wz));
  }

  public projectTileToClient(x: number, y: number): ScreenPoint | null {
    const cols = this.state.map?.def.cols ?? this.state.gameState?.cols ?? 12;
    const rows = this.state.map?.def.rows ?? this.state.gameState?.rows ?? 14;
    const { wx, wz } = tileToWorld(x, y, cols, rows);
    const wy = this.terrainBuilder.getTileElevation(x, y);
    const local = this.cameraController.projectWorldToScreen(this.tempProjVec.set(wx, wy, wz));
    if (!local) return null;
    const rect = this.container.getBoundingClientRect();
    return { x: rect.left + local.x, y: rect.top + local.y };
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

    const wrappedParallax = Math.sin(yaw);
    this.bgMat.uniforms.uParallaxX.value = wrappedParallax;
    this.horizonMat.uniforms.uParallaxX.value = wrappedParallax;
    // Keep Eye-Level horizon wall behind the far side of the board across all 360° yaw
    this.horizonGroup.rotation.y = yaw;
    const horizonAlpha = THREE.MathUtils.smoothstep(pitch, 0.58, 0.96);
    this.horizonMat.uniforms.uOpacity.value = horizonAlpha;
    if (this.horizonMesh) {
      this.horizonMesh.visible = horizonAlpha > 0.01;
    }

    this.propsBuilder.update(dt, this.elapsed, yaw, pitch);
    this.terrainBuilder.update(this.elapsed, yaw, pitch);
    this.standeeManager.update(dt, this.elapsed, yaw, pitch);
    this.fogOverlay.update(dt, this.elapsed);
    this.weatherShaders.update(dt, this.elapsed);

    const flash = this.weatherShaders.getFlashIntensity();
    this.flashOverlayMat.uniforms.uOpacity.value = flash;

    if (!this.state.lowFx && this.postProcessor) {
      const ok = this.postProcessor.render(this.elapsed, flash, this.state.reducedMotion);
      if (ok) return;
    }

    // Direct 3-pass fallback (Low-FX mode or unsupported WebGL render targets)
    this.renderer.clear(true, true, true);
    this.renderer.render(this.bgScene, this.bgCamera);

    this.renderer.clearDepth();
    this.renderer.render(this.scene, this.cameraController.camera);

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
    if (typeof window !== 'undefined') {
      delete (window as unknown as { __NASDAQIA_CAMERA__?: unknown }).__NASDAQIA_CAMERA__;
    }

    this.postProcessor?.dispose();
    this.postProcessor = null;

    this.cameraController.dispose();
    this.propsBuilder.dispose();
    this.terrainBuilder.dispose();
    this.standeeManager.dispose();
    this.fogOverlay.dispose();
    this.weatherShaders.dispose();

    this.bgMesh.geometry.dispose();
    this.bgMat.dispose();
    this.fallbackBgTex.dispose();
    this.flashOverlayMat.dispose();
    this.horizonMesh?.geometry.dispose();
    this.horizonMat.dispose();
    this.fallbackHorizonTex.dispose();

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
