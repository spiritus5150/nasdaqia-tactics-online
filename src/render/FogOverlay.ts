/**
 * Nasdaqia Tactics Online v1 — Feathered Forecast of War Veil (`FogOverlay.ts`)
 *
 * Uses a custom GLSL ShaderMaterial driven by a bilinear `DataTexture` matching
 * the `cols × rows` visibility matrix so spotted tiles punch crisp feathered
 * daylight cutouts through the translucent slate-indigo veil (`rgba(8,13,28,0.62)`),
 * with faint animated diagonal ticker/scanline grain.
 */

import * as THREE from 'three';
import type { VisibilityView } from '../core/types';

export class FogOverlay {
  public readonly group = new THREE.Group();

  private mesh: THREE.Mesh | null = null;
  private material: THREE.ShaderMaterial | null = null;
  private visTexture: THREE.DataTexture | null = null;
  private visData: Uint8Array | null = null;
  private currentData: Float32Array | null = null;
  private targetData: Float32Array | null = null;
  private cols = 0;
  private rows = 0;
  private active = false;
  private reducedMotion = false;
  private lastVisibilityRef: VisibilityView | null | undefined = undefined;
  private lastReducedMotion = false;

  public configure(cols: number, rows: number): void {
    if (this.cols === cols && this.rows === rows && this.mesh) {
      return;
    }
    this.disposeMesh();
    this.lastVisibilityRef = undefined;
    this.cols = Math.max(1, cols);
    this.rows = Math.max(1, rows);

    const size = this.cols * this.rows;
    this.visData = new Uint8Array(size * 4);
    this.currentData = new Float32Array(size);
    this.targetData = new Float32Array(size);
    for (let i = 0; i < size; i++) {
      this.currentData[i] = 1.0;
      this.targetData[i] = 1.0;
      this.visData[i * 4] = 255;
      this.visData[i * 4 + 1] = 0;
      this.visData[i * 4 + 2] = 0;
      this.visData[i * 4 + 3] = 255;
    }

    this.visTexture = new THREE.DataTexture(
      this.visData,
      this.cols,
      this.rows,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.visTexture.magFilter = THREE.LinearFilter;
    this.visTexture.minFilter = THREE.LinearFilter;
    this.visTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.visTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.visTexture.flipY = false;
    this.visTexture.needsUpdate = true;

    const geom = new THREE.PlaneGeometry(this.cols + 0.08, this.rows + 0.08, 1, 1);
    geom.rotateX(-Math.PI / 2);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uVisMap: { value: this.visTexture },
        uTime: { value: 0 },
        uOpacityScale: { value: 0 },
        uGridSize: { value: new THREE.Vector2(this.cols, this.rows) },
        uVeilColor: { value: new THREE.Color('#101b33') },
        uScanColor: { value: new THREE.Color('#385580') },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uVisMap;
        uniform float uTime;
        uniform float uOpacityScale;
        uniform vec2 uGridSize;
        uniform vec3 uVeilColor;
        uniform vec3 uScanColor;
        varying vec2 vUv;

        void main() {
          // PlaneGeometry UV has v=1 at north (-Z), whereas DataTexture flipY=false has v=0 at row 0 (north).
          vec2 sampleUv = vec2(vUv.x, 1.0 - vUv.y);
          // Slight multi-tap feathering for soft daylight cutouts
          vec2 texel = vec2(0.32) / max(uGridSize, vec2(1.0));
          float vis = texture2D(uVisMap, sampleUv).r * 0.44;
          vis += texture2D(uVisMap, clamp(sampleUv + vec2(texel.x, 0.0), 0.0, 1.0)).r * 0.14;
          vis += texture2D(uVisMap, clamp(sampleUv - vec2(texel.x, 0.0), 0.0, 1.0)).r * 0.14;
          vis += texture2D(uVisMap, clamp(sampleUv + vec2(0.0, texel.y), 0.0, 1.0)).r * 0.14;
          vis += texture2D(uVisMap, clamp(sampleUv - vec2(0.0, texel.y), 0.0, 1.0)).r * 0.14;

          float fogFactor = smoothstep(0.16, 0.86, 1.0 - vis);
          float alpha = fogFactor * 0.46 * uOpacityScale;
          if (alpha < 0.008) discard;

          // Subtle diagonal scanline / ticker mist grain strictly inside fogged veil
          float diag = sin((vUv.x * 46.0 + vUv.y * 38.0) - uTime * 1.15);
          float scan = smoothstep(0.75, 1.0, diag) * 0.09;
          // Slight cool shimmer edge right at the boundary of daylight cutouts
          float edgeGlow = smoothstep(0.08, 0.48, fogFactor) * (1.0 - smoothstep(0.48, 0.92, fogFactor));
          vec3 col = mix(uVeilColor, uScanColor, scan + edgeGlow * 0.36);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.mesh = new THREE.Mesh(geom, this.material);
    // Elevate above walls, trees, and High Ground while keeping below standee sprites (renderOrder 25)
    this.mesh.position.y = 0.56;
    this.mesh.renderOrder = 24;
    this.mesh.visible = false;
    this.group.add(this.mesh);
  }

  public setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  public updateVisibility(view: VisibilityView | null): void {
    if (!this.mesh || !this.targetData || !this.currentData || !this.visData || !this.visTexture) {
      return;
    }
    if (view === this.lastVisibilityRef && this.reducedMotion === this.lastReducedMotion) {
      return;
    }
    this.lastVisibilityRef = view;
    this.lastReducedMotion = this.reducedMotion;
    if (!view || !view.fogOfWarActive) {
      this.active = false;
      if (this.reducedMotion) {
        this.mesh.visible = false;
        if (this.material) this.material.uniforms.uOpacityScale.value = 0;
      }
      return;
    }

    this.active = true;
    this.mesh.visible = true;

    for (let y = 0; y < this.rows; y++) {
      const row = view.visibleTiles[y];
      for (let x = 0; x < this.cols; x++) {
        const visible = row ? Boolean(row[x]) : true;
        const idx = y * this.cols + x;
        const target = visible ? 1.0 : 0.0;
        this.targetData[idx] = target;
        if (this.reducedMotion) {
          this.currentData[idx] = target;
          this.visData[idx * 4] = visible ? 255 : 0;
        }
      }
    }
    if (this.reducedMotion) {
      this.visTexture.needsUpdate = true;
    }
  }

  public update(dt: number, elapsed: number): void {
    if (
      !this.mesh ||
      !this.material ||
      !this.visData ||
      !this.currentData ||
      !this.targetData ||
      !this.visTexture
    ) {
      return;
    }

    this.material.uniforms.uTime.value = this.reducedMotion ? 0 : elapsed;

    const targetOpacity = this.active ? 1.0 : 0.0;
    const currentOpacity = this.material.uniforms.uOpacityScale.value as number;
    const nextOpacity = this.reducedMotion
      ? targetOpacity
      : THREE.MathUtils.lerp(currentOpacity, targetOpacity, 1 - Math.exp(-8 * Math.min(dt, 0.1)));
    this.material.uniforms.uOpacityScale.value = nextOpacity;
    this.mesh.visible = nextOpacity > 0.01;

    if (!this.mesh.visible) return;

    let dirty = false;
    const lerpRate = this.reducedMotion ? 1 : 1 - Math.exp(-10 * Math.min(dt, 0.1));
    for (let i = 0; i < this.targetData.length; i++) {
      const cur = this.currentData[i];
      const tgt = this.targetData[i];
      const diff = tgt - cur;
      if (Math.abs(diff) <= 0.004) {
        if (cur !== tgt) {
          this.currentData[i] = tgt;
          const val = tgt >= 0.5 ? 255 : 0;
          if (val !== this.visData[i * 4]) {
            this.visData[i * 4] = val;
            dirty = true;
          }
        }
      } else {
        const next = THREE.MathUtils.clamp(cur + diff * lerpRate, 0, 1);
        this.currentData[i] = next;
        const val = Math.round(next * 255);
        if (val !== this.visData[i * 4]) {
          this.visData[i * 4] = val;
          dirty = true;
        }
      }
    }
    if (dirty) {
      this.visTexture.needsUpdate = true;
    }
  }

  private disposeMesh(): void {
    if (this.mesh) {
      this.group.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh = null;
    }
    if (this.material) {
      this.material.dispose();
      this.material = null;
    }
    if (this.visTexture) {
      this.visTexture.dispose();
      this.visTexture = null;
    }
    this.visData = null;
    this.currentData = null;
    this.targetData = null;
  }

  public dispose(): void {
    this.disposeMesh();
  }
}
