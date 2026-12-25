/**
 * Nasdaqia Tactics Online v1 — 4-Corner Projected `fitBounds` Camera Controller
 *
 * Implements the three locked UX v2 camera presets (`top_down`, `orbit_2_5d`,
 * `eye_level`), exact 4-corner bounding projection to guarantee zero clipping
 * across all target viewports (1280x720, 1440x900, 390x844, 844x390), DPR cap 2,
 * mouse pan/orbit/wheel zoom, mobile 1-finger pan / 2-finger pinch zoom, and
 * an 8–10px tap-slop deadzone so drags never accidentally fire tile clicks.
 */

import * as THREE from 'three';
import { normalizeYawDegrees, shortestAngularDelta } from './depthSort';
import { CAMERA_PRESETS, type CameraPreset, type ScreenPoint } from './types';

export interface CameraInputCallbacks {
  onTap: (clientX: number, clientY: number) => void;
  onPointerMove: (clientX: number, clientY: number, isDragging: boolean) => void;
  onPointerLeave: () => void;
  onOrbitDelta?: () => void;
}

const TAP_SLOP_PX = 9;
const MIN_TILT_PITCH = 0.34;
const MAX_TILT_PITCH = 1.15;
const MIN_ZOOM = 0.62;
const MAX_ZOOM = 2.8;
const SLAB_MARGIN = 0.42;
const KEY_ROTATE_SPEED = 1.75; // rad/s
const YAW_DAMPING_RATE = 9.5;
const TWIST_ACTIVATION_RAD = 0.035;

export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;

  private readonly domElement: HTMLElement;
  private readonly callbacks: CameraInputCallbacks;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();

  private cols = 12;
  private rows = 14;
  private viewportW = 1280;
  private viewportH = 720;

  private preset: CameraPreset = 'orbit_2_5d';
  private yaw = CAMERA_PRESETS.orbit_2_5d.yaw;
  private pitch = CAMERA_PRESETS.orbit_2_5d.pitch;
  private zoom = CAMERA_PRESETS.orbit_2_5d.zoom;
  private target = new THREE.Vector3(0, 0, 0);

  private desiredYaw = this.yaw;
  private desiredPitch = this.pitch;
  private desiredZoom = this.zoom;
  private desiredTarget = new THREE.Vector3(0, 0, 0);

  private yawVelocity = 0;
  private keyRotateDir: -1 | 0 | 1 = 0;
  private lastOrbitTime = 0;
  private onYawChange?: (yawDeg: number) => void;
  private lastReportedYawDeg = Number.NaN;

  private baseFitDistance = 18;
  private shakeIntensity = 0;
  private shakeTimer = 0;
  private shakeDuration = 0;
  private reducedMotion = false;

  // Cached fitBounds state + zero-allocation scratch objects
  private readonly fitTestCam: THREE.PerspectiveCamera;
  private readonly fitCorners: THREE.Vector3[] = Array.from(
    { length: 8 },
    () => new THREE.Vector3()
  );
  private readonly fitProjected = new THREE.Vector3();
  private lastFitYaw = Number.NaN;
  private lastFitPitch = Number.NaN;
  private lastFitCols = -1;
  private lastFitRows = -1;
  private lastFitW = -1;
  private lastFitH = -1;
  private lastFitPreset: CameraPreset | null = null;
  private transformDirty = true;

  // Pointer & multi-touch state
  private activePointers = new Map<number, { x: number; y: number; startX: number; startY: number }>();
  private dragMode: 'none' | 'pan' | 'orbit' | 'pinch' = 'none';
  private hasMovedPastSlop = false;
  private primaryPointerId: number | null = null;
  private lastPinchDist = 0;
  private lastPinchCenter: ScreenPoint | null = null;
  private lastPinchAngle: number | null = null;
  private pinchTwistAccum = 0;
  private userGestureCancelledTap = false;
  private wasHoveringDomElement = false;

  private readonly boundPointerDown: (e: PointerEvent) => void;
  private readonly boundPointerMove: (e: PointerEvent) => void;
  private readonly boundPointerUp: (e: PointerEvent) => void;
  private readonly boundPointerCancel: (e: PointerEvent) => void;
  private readonly boundPointerLeave: () => void;
  private readonly boundWheel: (e: WheelEvent) => void;
  private readonly boundContextMenu: (e: MouseEvent) => void;

  constructor(domElement: HTMLElement, callbacks: CameraInputCallbacks) {
    this.domElement = domElement;
    this.callbacks = callbacks;
    this.camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.25, 220);
    this.fitTestCam = this.camera.clone();

    this.boundPointerDown = this.handlePointerDown.bind(this);
    this.boundPointerMove = this.handlePointerMove.bind(this);
    this.boundPointerUp = this.handlePointerUp.bind(this);
    this.boundPointerCancel = this.handlePointerCancel.bind(this);
    this.boundPointerLeave = this.handlePointerLeave.bind(this);
    this.boundWheel = this.handleWheel.bind(this);
    this.boundContextMenu = (e: MouseEvent) => e.preventDefault();

    this.domElement.addEventListener('pointerdown', this.boundPointerDown);
    window.addEventListener('pointermove', this.boundPointerMove);
    window.addEventListener('pointerup', this.boundPointerUp);
    window.addEventListener('pointercancel', this.boundPointerCancel);
    this.domElement.addEventListener('pointerleave', this.boundPointerLeave);
    this.domElement.addEventListener('wheel', this.boundWheel, { passive: false });
    this.domElement.addEventListener('contextmenu', this.boundContextMenu);

    this.syncCameraTransform(false);
  }

  public setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    if (reduced) {
      this.shakeTimer = 0;
      this.shakeIntensity = 0;
    }
  }

  public setGridSize(cols: number, rows: number, snap = false): void {
    const changed = this.cols !== cols || this.rows !== rows;
    this.cols = Math.max(1, cols);
    this.rows = Math.max(1, rows);
    if (changed || snap) {
      this.recomputeFitDistance(this.desiredYaw, this.desiredPitch);
      if (snap) {
        this.yaw = this.desiredYaw;
        this.pitch = this.desiredPitch;
        this.zoom = this.desiredZoom;
        this.target.copy(this.desiredTarget);
        this.syncCameraTransform(false);
      } else {
        this.transformDirty = true;
      }
    }
  }

  public resize(width: number, height: number): void {
    this.viewportW = Math.max(1, width);
    this.viewportH = Math.max(1, height);
    this.camera.aspect = this.viewportW / this.viewportH;
    this.camera.updateProjectionMatrix();
    this.fitTestCam.aspect = this.camera.aspect;
    this.fitTestCam.updateProjectionMatrix();
    this.recomputeFitDistance(this.desiredYaw, this.desiredPitch);
    this.syncCameraTransform(true);
  }

  public isYawRotationAllowed(): boolean {
    return this.preset !== 'top_down';
  }

  public setOnYawChange(cb: ((yawDeg: number) => void) | undefined): void {
    this.onYawChange = cb;
    if (cb) {
      const deg = Math.round(normalizeYawDegrees(this.yaw)) % 360;
      this.lastReportedYawDeg = deg;
      cb(deg);
    }
  }

  public setKeyRotateDir(dir: -1 | 0 | 1): void {
    this.keyRotateDir = this.isYawRotationAllowed() ? dir : 0;
  }

  public resetYaw(targetRad = 0): void {
    this.yawVelocity = 0;
    this.keyRotateDir = 0;
    this.desiredYaw = this.yaw + shortestAngularDelta(this.yaw, targetRad);
    if (this.reducedMotion) {
      this.yaw = this.desiredYaw;
      this.syncCameraTransform(false);
      this.emitYawChangeIfNeeded();
    } else {
      this.transformDirty = true;
    }
  }

  public setYawDegrees(deg: number, immediate = false): void {
    if (!this.isYawRotationAllowed()) return;
    const targetRad = (deg * Math.PI) / 180;
    this.yawVelocity = 0;
    if (immediate || this.reducedMotion) {
      this.yaw = targetRad;
      this.desiredYaw = targetRad;
      this.recomputeFitDistance(this.yaw, this.pitch);
      this.syncCameraTransform(false);
      this.emitYawChangeIfNeeded();
    } else {
      this.desiredYaw = this.yaw + shortestAngularDelta(this.yaw, targetRad);
      this.transformDirty = true;
    }
  }

  public getYawDegrees(): number {
    return normalizeYawDegrees(this.yaw);
  }

  public setPreset(preset: CameraPreset, snap = false): void {
    this.preset = preset;
    const cfg = CAMERA_PRESETS[preset];
    this.yawVelocity = 0;
    this.keyRotateDir = 0;
    this.desiredYaw =
      snap || this.reducedMotion
        ? cfg.yaw
        : this.yaw + shortestAngularDelta(this.yaw, cfg.yaw);
    this.desiredPitch = cfg.pitch;
    this.desiredZoom = cfg.zoom;
    // Slight North shift on eye_level so towering silhouettes frame nicely
    this.desiredTarget.set(0, 0, preset === 'eye_level' ? -this.rows * 0.04 : 0);
    this.recomputeFitDistance(this.desiredYaw, this.desiredPitch);
    if (snap || this.reducedMotion) {
      this.yaw = this.desiredYaw;
      this.pitch = this.desiredPitch;
      this.zoom = this.desiredZoom;
      this.target.copy(this.desiredTarget);
      this.syncCameraTransform(false);
      this.emitYawChangeIfNeeded();
    } else {
      this.transformDirty = true;
    }
  }

  public resetCamera(): void {
    this.setPreset(this.preset, this.reducedMotion);
  }

  public focusTile(x: number, y: number): void {
    const wx = x + 0.5 - this.cols / 2;
    const wz = y + 0.5 - this.rows / 2;
    this.desiredTarget.x = THREE.MathUtils.clamp(wx, -this.cols * 0.48, this.cols * 0.48);
    this.desiredTarget.z = THREE.MathUtils.clamp(wz, -this.rows * 0.48, this.rows * 0.48);
    if (this.desiredZoom < 1.25) {
      this.desiredZoom = 1.25;
    }
    if (this.reducedMotion) {
      this.target.copy(this.desiredTarget);
      this.zoom = this.desiredZoom;
      this.syncCameraTransform(false);
    } else {
      this.transformDirty = true;
    }
  }

  public addShake(intensity: number, durationSec: number): void {
    if (this.reducedMotion) return;
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeDuration = Math.max(0.05, durationSec);
    this.shakeTimer = this.shakeDuration;
    this.transformDirty = true;
  }

  public getYaw(): number {
    return this.yaw;
  }

  public getPitch(): number {
    return this.pitch;
  }

  public getPreset(): CameraPreset {
    return this.preset;
  }

  public getZoom(): number {
    return this.zoom;
  }

  public getDistance(): number {
    return this.baseFitDistance / Math.max(MIN_ZOOM, this.zoom);
  }

  private emitYawChangeIfNeeded(): void {
    if (!this.onYawChange) return;
    const deg = Math.round(normalizeYawDegrees(this.yaw)) % 360;
    if (deg !== this.lastReportedYawDeg) {
      this.lastReportedYawDeg = deg;
      this.onYawChange(deg);
    }
  }

  public update(dt: number): void {
    const clampedDt = Math.min(Math.max(dt, 0), 0.1);
    const eps = 1e-5;
    let moved = false;

    if (this.preset === 'top_down') {
      this.yawVelocity = 0;
      this.keyRotateDir = 0;
      this.desiredYaw = this.yaw + shortestAngularDelta(this.yaw, 0);
    } else if (this.keyRotateDir !== 0) {
      this.desiredYaw += this.keyRotateDir * KEY_ROTATE_SPEED * clampedDt;
      this.yawVelocity = this.reducedMotion ? 0 : this.keyRotateDir * 0.9;
      moved = true;
    } else if (
      this.dragMode !== 'orbit' &&
      this.dragMode !== 'pinch' &&
      Math.abs(this.yawVelocity) > 0.002
    ) {
      if (this.reducedMotion) {
        this.yawVelocity = 0;
      } else {
        this.desiredYaw += this.yawVelocity * clampedDt;
        this.yawVelocity *= Math.exp(-YAW_DAMPING_RATE * clampedDt);
        if (Math.abs(this.yawVelocity) <= 0.002) {
          this.yawVelocity = 0;
        }
        moved = true;
      }
    }

    if (this.reducedMotion) {
      if (
        this.yaw !== this.desiredYaw ||
        this.pitch !== this.desiredPitch ||
        this.zoom !== this.desiredZoom ||
        !this.target.equals(this.desiredTarget)
      ) {
        this.yaw = this.desiredYaw;
        this.pitch = this.desiredPitch;
        this.zoom = this.desiredZoom;
        this.target.copy(this.desiredTarget);
        moved = true;
      }
    } else {
      const alpha = 1 - Math.exp(-9.5 * clampedDt);
      if (Math.abs(this.yaw - this.desiredYaw) > eps) {
        this.yaw = THREE.MathUtils.lerp(this.yaw, this.desiredYaw, alpha);
        if (Math.abs(this.yaw - this.desiredYaw) <= eps) this.yaw = this.desiredYaw;
        moved = true;
      }
      if (Math.abs(this.pitch - this.desiredPitch) > eps) {
        this.pitch = THREE.MathUtils.lerp(this.pitch, this.desiredPitch, alpha);
        if (Math.abs(this.pitch - this.desiredPitch) <= eps) this.pitch = this.desiredPitch;
        moved = true;
      }
      if (Math.abs(this.zoom - this.desiredZoom) > eps) {
        this.zoom = THREE.MathUtils.lerp(this.zoom, this.desiredZoom, alpha);
        if (Math.abs(this.zoom - this.desiredZoom) <= eps) this.zoom = this.desiredZoom;
        moved = true;
      }
      if (this.target.distanceToSquared(this.desiredTarget) > eps * eps) {
        this.target.lerp(this.desiredTarget, alpha);
        if (this.target.distanceToSquared(this.desiredTarget) <= eps * eps) {
          this.target.copy(this.desiredTarget);
        }
        moved = true;
      }
    }

    // Recompute fit distance only when yaw/pitch/grid/viewport/preset actually changed
    if (moved || this.transformDirty) {
      this.recomputeFitDistance(this.yaw, this.pitch);
    }

    const wasShaking = this.shakeTimer > 0;
    if (wasShaking) {
      this.shakeTimer = Math.max(0, this.shakeTimer - clampedDt);
    }

    if (moved || wasShaking || this.transformDirty) {
      this.syncCameraTransform(true);
    }
    this.emitYawChangeIfNeeded();
  }

  /**
   * Symmetric 4-corner projected bounding-box `fitBounds`: binary-searches exact distance
   * so all 4 tabletop slab edges (with balanced headroom/bevel on every side) stay
   * completely inside `paddingFactor` of NDC [-1, 1] across any 0-360° yaw angle.
   */
  private recomputeFitDistance(yaw: number, pitch: number): void {
    if (
      this.lastFitCols === this.cols &&
      this.lastFitRows === this.rows &&
      this.lastFitW === this.viewportW &&
      this.lastFitH === this.viewportH &&
      this.lastFitPreset === this.preset &&
      Math.abs(this.lastFitYaw - yaw) < 1e-4 &&
      Math.abs(this.lastFitPitch - pitch) < 1e-4
    ) {
      return;
    }

    this.lastFitCols = this.cols;
    this.lastFitRows = this.rows;
    this.lastFitW = this.viewportW;
    this.lastFitH = this.viewportH;
    this.lastFitPreset = this.preset;
    this.lastFitYaw = yaw;
    this.lastFitPitch = pitch;
    this.transformDirty = true;

    const cfg = CAMERA_PRESETS[this.preset];
    const halfW = this.cols / 2 + SLAB_MARGIN + 0.13;
    const halfH = this.rows / 2 + SLAB_MARGIN + 0.13;
    const isEye = pitch > 0.85;
    const pad = this.viewportW < 520 ? Math.min(cfg.paddingFactor, 0.94) : cfg.paddingFactor;
    const headroom = isEye ? 1.05 : 0.48;

    const corners = this.fitCorners;
    // Symmetric bottom bevel + top standee headroom across all 4 corners for smooth 360° spin
    corners[0].set(-halfW, -0.42, -halfH);
    corners[1].set(halfW, -0.42, -halfH);
    corners[2].set(-halfW, -0.42, halfH);
    corners[3].set(halfW, -0.42, halfH);
    corners[4].set(-halfW, headroom, -halfH);
    corners[5].set(halfW, headroom, -halfH);
    corners[6].set(-halfW, headroom, halfH);
    corners[7].set(halfW, headroom, halfH);

    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const sinP = Math.sin(pitch);
    const cosP = Math.cos(pitch);
    const targetZ = this.preset === 'eye_level' ? -this.rows * 0.04 : 0;

    const testCam = this.fitTestCam;
    const projected = this.fitProjected;

    const fitsAt = (dist: number): boolean => {
      testCam.position.set(
        sinY * sinP * dist,
        cosP * dist,
        targetZ + cosY * sinP * dist
      );
      testCam.lookAt(0, 0, targetZ);
      testCam.updateMatrixWorld(true);
      for (let i = 0; i < corners.length; i++) {
        projected.copy(corners[i]).project(testCam);
        if (
          projected.z < -1 ||
          projected.z > 1 ||
          Math.abs(projected.x) > pad ||
          Math.abs(projected.y) > pad
        ) {
          return false;
        }
      }
      return true;
    };

    let lo = 4;
    let hi = Math.max(this.cols, this.rows) * 5.2;
    for (let iter = 0; iter < 18; iter++) {
      const mid = (lo + hi) * 0.5;
      if (fitsAt(mid)) {
        hi = mid;
      } else {
        lo = mid;
      }
    }
    this.baseFitDistance = hi;
  }

  private syncCameraTransform(allowShake: boolean): void {
    this.transformDirty = false;
    const dist = this.baseFitDistance / Math.max(MIN_ZOOM, this.zoom);
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const sinP = Math.sin(this.pitch);
    const cosP = Math.cos(this.pitch);

    let sx = 0;
    let sy = 0;
    if (allowShake && !this.reducedMotion && this.shakeTimer > 0 && this.shakeDuration > 0) {
      const decay = this.shakeTimer / this.shakeDuration;
      const amp = this.shakeIntensity * decay;
      sx = (Math.sin(performance.now() * 0.09) + Math.cos(performance.now() * 0.17)) * 0.5 * amp;
      sy = (Math.cos(performance.now() * 0.11) - Math.sin(performance.now() * 0.13)) * 0.5 * amp;
    }

    this.camera.position.set(
      this.target.x + sinY * sinP * dist + sx,
      this.target.y + cosP * dist + sy,
      this.target.z + cosY * sinP * dist
    );
    this.camera.lookAt(this.target.x + sx * 0.4, this.target.y + sy * 0.4, this.target.z);
    this.camera.updateMatrixWorld(true);
  }

  public getRaycaster(clientX: number, clientY: number): THREE.Raycaster {
    const rect = this.domElement.getBoundingClientRect();
    const nx = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    this.ndc.set(nx, ny);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.raycaster;
  }

  public projectWorldToScreen(worldPos: THREE.Vector3): ScreenPoint | null {
    const p = worldPos.clone().project(this.camera);
    if (p.z < -1 || p.z > 1) return null;
    const rect = this.domElement.getBoundingClientRect();
    return {
      x: (p.x * 0.5 + 0.5) * rect.width,
      y: (-p.y * 0.5 + 0.5) * rect.height,
    };
  }

  private panByScreenDelta(dx: number, dy: number): void {
    const dist = this.getDistance();
    const panSpeed = dist * 0.00145;
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    // Right vector projected onto XZ plane
    const moveX = (-dx * cosY - dy * sinY) * panSpeed;
    const moveZ = (dx * sinY - dy * cosY) * panSpeed;
    const maxPanX = this.cols * 0.56;
    const maxPanZ = this.rows * 0.56;
    this.desiredTarget.x = THREE.MathUtils.clamp(this.desiredTarget.x + moveX, -maxPanX, maxPanX);
    this.desiredTarget.z = THREE.MathUtils.clamp(this.desiredTarget.z + moveZ, -maxPanZ, maxPanZ);
  }

  private orbitByScreenDelta(dx: number, dy: number): void {
    if (!this.isYawRotationAllowed()) return;
    const dYaw = -dx * 0.0075;
    this.desiredYaw += dYaw;
    this.desiredPitch = THREE.MathUtils.clamp(
      this.desiredPitch - dy * 0.0055,
      MIN_TILT_PITCH,
      MAX_TILT_PITCH
    );
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dt = Math.max(0.008, Math.min(0.08, (now - this.lastOrbitTime) / 1000 || 0.016));
    this.lastOrbitTime = now;
    if (!this.reducedMotion) {
      this.yawVelocity = THREE.MathUtils.clamp(dYaw / dt, -5, 5);
    }
    this.callbacks.onOrbitDelta?.();
  }

  private handlePointerDown(e: PointerEvent): void {
    this.activePointers.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
    });

    if (this.activePointers.size === 1) {
      this.primaryPointerId = e.pointerId;
      this.hasMovedPastSlop = false;
      this.userGestureCancelledTap = false;
      if (e.button === 2 || e.button === 1 || e.shiftKey || e.altKey) {
        this.dragMode = 'orbit';
        this.yawVelocity = 0;
        this.lastOrbitTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
      } else {
        this.dragMode = 'pan';
      }
    } else if (this.activePointers.size === 2) {
      this.dragMode = 'pinch';
      this.userGestureCancelledTap = true;
      this.hasMovedPastSlop = true;
      this.yawVelocity = 0;
      const pts = Array.from(this.activePointers.values());
      this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      this.lastPinchCenter = {
        x: (pts[0].x + pts[1].x) * 0.5,
        y: (pts[0].y + pts[1].y) * 0.5,
      };
      this.lastPinchAngle = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
      this.pinchTwistAccum = 0;
      this.lastOrbitTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    const entry = this.activePointers.get(e.pointerId);
    if (!entry) {
      // Hover update when no drag active; ignore events over HUD/modals
      if (this.activePointers.size === 0) {
        if (e.target !== this.domElement) {
          if (this.wasHoveringDomElement) {
            this.wasHoveringDomElement = false;
            this.callbacks.onPointerLeave();
          }
          return;
        }
        this.wasHoveringDomElement = true;
        this.callbacks.onPointerMove(e.clientX, e.clientY, false);
      }
      return;
    }

    const dx = e.clientX - entry.x;
    const dy = e.clientY - entry.y;
    entry.x = e.clientX;
    entry.y = e.clientY;

    if (this.dragMode === 'pinch' && this.activePointers.size >= 2) {
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const center = {
        x: (pts[0].x + pts[1].x) * 0.5,
        y: (pts[0].y + pts[1].y) * 0.5,
      };
      const angle = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
      if (this.lastPinchDist > 1) {
        const scale = dist / this.lastPinchDist;
        this.desiredZoom = THREE.MathUtils.clamp(this.desiredZoom * scale, MIN_ZOOM, MAX_ZOOM);
      }
      if (this.lastPinchCenter) {
        this.panByScreenDelta(center.x - this.lastPinchCenter.x, center.y - this.lastPinchCenter.y);
      }
      if (this.isYawRotationAllowed() && this.lastPinchAngle !== null) {
        const dAngle = shortestAngularDelta(this.lastPinchAngle, angle);
        this.pinchTwistAccum += Math.abs(dAngle);
        if (this.pinchTwistAccum > TWIST_ACTIVATION_RAD) {
          this.desiredYaw -= dAngle;
          const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
          const dt = Math.max(0.008, Math.min(0.08, (now - this.lastOrbitTime) / 1000 || 0.016));
          this.lastOrbitTime = now;
          if (!this.reducedMotion) {
            this.yawVelocity = THREE.MathUtils.clamp(-dAngle / dt, -5, 5);
          }
          this.callbacks.onOrbitDelta?.();
        }
      }
      this.lastPinchDist = dist;
      this.lastPinchCenter = center;
      this.lastPinchAngle = angle;
      this.callbacks.onPointerMove(e.clientX, e.clientY, true);
      return;
    }

    if (e.pointerId === this.primaryPointerId) {
      const totalDist = Math.hypot(e.clientX - entry.startX, e.clientY - entry.startY);
      if (totalDist >= TAP_SLOP_PX) {
        this.hasMovedPastSlop = true;
      }
      if (this.hasMovedPastSlop) {
        if (this.dragMode === 'orbit') {
          this.orbitByScreenDelta(dx, dy);
        } else if (this.dragMode === 'pan') {
          this.panByScreenDelta(dx, dy);
        }
        this.callbacks.onPointerMove(e.clientX, e.clientY, true);
      }
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    const wasPrimary = e.pointerId === this.primaryPointerId;
    const entry = this.activePointers.get(e.pointerId);
    this.activePointers.delete(e.pointerId);

    if (
      wasPrimary &&
      entry &&
      !this.hasMovedPastSlop &&
      !this.userGestureCancelledTap &&
      e.button === 0 &&
      this.activePointers.size === 0
    ) {
      this.callbacks.onTap(e.clientX, e.clientY);
    }

    if (this.activePointers.size === 0) {
      this.dragMode = 'none';
      this.primaryPointerId = null;
      this.lastPinchCenter = null;
      this.lastPinchDist = 0;
      this.lastPinchAngle = null;
      this.pinchTwistAccum = 0;
      this.hasMovedPastSlop = false;
      this.userGestureCancelledTap = false;
    } else if (this.activePointers.size === 1) {
      const remaining = Array.from(this.activePointers.entries())[0];
      this.primaryPointerId = remaining[0];
      this.dragMode = 'pan';
      this.lastPinchCenter = null;
      this.lastPinchDist = 0;
      this.lastPinchAngle = null;
      this.pinchTwistAccum = 0;
    }
  }

  private handlePointerCancel(e: PointerEvent): void {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size === 0) {
      this.dragMode = 'none';
      this.primaryPointerId = null;
      this.lastPinchCenter = null;
      this.lastPinchDist = 0;
      this.lastPinchAngle = null;
      this.pinchTwistAccum = 0;
      this.hasMovedPastSlop = false;
      this.userGestureCancelledTap = false;
    } else if (this.activePointers.size === 1) {
      const remaining = Array.from(this.activePointers.entries())[0];
      this.primaryPointerId = remaining[0];
      this.dragMode = 'pan';
      this.lastPinchCenter = null;
      this.lastPinchDist = 0;
      this.lastPinchAngle = null;
      this.pinchTwistAccum = 0;
    }
  }

  private handlePointerLeave(): void {
    this.wasHoveringDomElement = false;
    if (this.activePointers.size === 0) {
      this.callbacks.onPointerLeave();
    }
  }

  private handleWheel(e: WheelEvent): void {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.91 : 1.095;
    this.desiredZoom = THREE.MathUtils.clamp(this.desiredZoom * factor, MIN_ZOOM, MAX_ZOOM);
  }

  public dispose(): void {
    this.domElement.removeEventListener('pointerdown', this.boundPointerDown);
    window.removeEventListener('pointermove', this.boundPointerMove);
    window.removeEventListener('pointerup', this.boundPointerUp);
    window.removeEventListener('pointercancel', this.boundPointerCancel);
    this.domElement.removeEventListener('pointerleave', this.boundPointerLeave);
    this.domElement.removeEventListener('wheel', this.boundWheel);
    this.domElement.removeEventListener('contextmenu', this.boundContextMenu);
  }
}
