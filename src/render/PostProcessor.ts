/**
 * Nasdaqia Tactics Online v1.2 — Real-Time WebGL Post-Processing Pipeline
 *
 * Composes:
 * 1. Full-bleed diorama backdrop RenderPass (`clear = true`)
 * 2. 3D Tabletop Diorama RenderPass (`clear = false, clearDepth = true`)
 * 3. Selective `UnrealBloomPass` tuned per map biome & day/night state
 * 4. Custom GLSL `AtmosphereGradeShader` (color temperature, micro-contrast,
 *    subtle saturation lift, gentle vignette, animated diagonal light-shafts,
 *    and VIX lightning flash)
 * 5. `OutputPass` (ACESFilmic tone mapping + sRGB output)
 *
 * Automatically degrades cleanly if WebGL render targets are unsupported or
 * `lowFx` is enabled.
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { VixRegime } from '../core/types';

export interface PostFxBiomePreset {
  bloomStrengthDay: number;
  bloomStrengthNight: number;
  bloomRadius: number;
  bloomThresholdDay: number;
  bloomThresholdNight: number;
  tintDay: string;
  tintNight: string;
  tintStrength: number;
  saturation: number;
  contrast: number;
  vignette: number;
  shaftColorDay: string;
  shaftColorNight: string;
  shaftStrength: number;
}

const AtmosphereGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uTintColor: { value: new THREE.Color('#ffffff') },
    uTintStrength: { value: 0.06 },
    uSaturation: { value: 1.1 },
    uContrast: { value: 1.05 },
    uVignette: { value: 0.22 },
    uShaftColor: { value: new THREE.Color('#fef3c7') },
    uShaftStrength: { value: 0.05 },
    uFlashColor: { value: new THREE.Color('#f59e0b') },
    uFlashOpacity: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec3 uTintColor;
    uniform float uTintStrength;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uVignette;
    uniform vec3 uShaftColor;
    uniform float uShaftStrength;
    uniform vec3 uFlashColor;
    uniform float uFlashOpacity;
    varying vec2 vUv;

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 col = base.rgb;

      // 1. Subtle per-biome color temperature grade
      col = mix(col, col * uTintColor, uTintStrength);

      // 2. Micro-contrast around neutral midtone (preserves standee readability)
      col = (col - 0.5) * uContrast + 0.5;
      col = max(col, vec3(0.0));

      // 3. Gentle saturation lift
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);

      // 4. Subtle animated diagonal atmospheric light shafts (upper-left to lower-right)
      if (uShaftStrength > 0.001) {
        float diag = vUv.x * 0.75 + (1.0 - vUv.y) * 0.55;
        float band1 = 0.5 + 0.5 * sin(diag * 11.0 - uTime * 0.35);
        float band2 = 0.5 + 0.5 * sin(diag * 19.0 + uTime * 0.22 + 1.7);
        float shaft = pow(band1 * 0.65 + band2 * 0.35, 3.0);
        // Stronger near top corners, minimal directly over center tactical grid
        float topMask = smoothstep(0.18, 0.96, vUv.y);
        col += uShaftColor * shaft * topMask * uShaftStrength;
      }

      // 5. Gentle cinematic edge vignette framing the diorama
      vec2 centered = (vUv - 0.5) * vec2(1.12, 1.04);
      float dist = length(centered);
      float vig = smoothstep(0.42, 0.96, dist);
      col *= (1.0 - vig * uVignette);

      // 6. Dynamic VIX flash reflection
      if (uFlashOpacity > 0.001) {
        col = mix(col, uFlashColor, clamp(uFlashOpacity, 0.0, 0.5));
      }

      gl_FragColor = vec4(max(col, vec3(0.0)), base.a);
    }
  `,
};

export class PostProcessor {
  private readonly composer: EffectComposer;
  private readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly bgPass: RenderPass;
  private readonly scenePass: RenderPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly gradePass: ShaderPass;
  private readonly outputPass: OutputPass;
  private shaftBaseStrength = 0.05;
  private disposed = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    bgScene: THREE.Scene,
    bgCamera: THREE.Camera,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number
  ) {
    const safeW = Math.max(2, Math.floor(width));
    const safeH = Math.max(2, Math.floor(height));

    const isWebGL2 = renderer.capabilities.isWebGL2;
    const targetType = isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.renderTarget = new THREE.WebGLRenderTarget(safeW, safeH, {
      type: targetType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true,
      stencilBuffer: false,
    });

    this.composer = new EffectComposer(renderer, this.renderTarget);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.composer.setSize(safeW, safeH);

    this.bgPass = new RenderPass(bgScene, bgCamera);
    this.bgPass.clear = true;
    this.bgPass.clearDepth = true;

    this.scenePass = new RenderPass(scene, camera);
    this.scenePass.clear = false;
    this.scenePass.clearDepth = true;

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(safeW, safeH),
      0.34,
      0.56,
      0.78
    );

    this.gradePass = new ShaderPass(AtmosphereGradeShader);
    this.outputPass = new OutputPass();

    this.composer.addPass(this.bgPass);
    this.composer.addPass(this.scenePass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);
    this.composer.addPass(this.gradePass);
  }

  public configure(
    preset: PostFxBiomePreset,
    isNight: boolean,
    vixRegime: VixRegime
  ): void {
    const panicBoost = vixRegime === 'panic' ? 0.12 : vixRegime === 'elevated' ? 0.05 : 0;
    this.bloomPass.strength =
      (isNight ? preset.bloomStrengthNight : preset.bloomStrengthDay) + panicBoost;
    this.bloomPass.radius = preset.bloomRadius;
    this.bloomPass.threshold = isNight
      ? preset.bloomThresholdNight
      : preset.bloomThresholdDay;

    const u = this.gradePass.uniforms;
    u.uTintColor.value.set(isNight ? preset.tintNight : preset.tintDay);
    u.uTintStrength.value = preset.tintStrength;
    u.uSaturation.value = preset.saturation;
    u.uContrast.value = preset.contrast;
    u.uVignette.value = isNight ? preset.vignette + 0.05 : preset.vignette;
    u.uShaftColor.value.set(isNight ? preset.shaftColorNight : preset.shaftColorDay);
    this.shaftBaseStrength = preset.shaftStrength;
    u.uFlashColor.value.set(vixRegime === 'panic' ? '#ff5277' : '#f59e0b');
  }

  public resize(width: number, height: number, pixelRatio: number): void {
    if (this.disposed) return;
    const safeW = Math.max(2, Math.floor(width));
    const safeH = Math.max(2, Math.floor(height));
    this.composer.setPixelRatio(Math.min(pixelRatio || 1, 2));
    this.composer.setSize(safeW, safeH);
    this.bloomPass.resolution.set(safeW, safeH);
  }

  public render(elapsed: number, flashIntensity: number, reducedMotion: boolean): boolean {
    if (this.disposed) return false;
    try {
      const u = this.gradePass.uniforms;
      u.uTime.value = reducedMotion ? 0 : elapsed;
      u.uShaftStrength.value = reducedMotion ? 0 : this.shaftBaseStrength;
      u.uFlashOpacity.value = flashIntensity;
      this.composer.render();
      return true;
    } catch {
      return false;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.bloomPass.dispose();
    this.gradePass.dispose();
    this.outputPass.dispose();
    this.renderTarget.dispose();
    this.composer.dispose();
  }
}
