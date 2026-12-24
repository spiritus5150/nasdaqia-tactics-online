/**
 * Nasdaqia Tactics Online v1 — VIX Volatility Weather & Perimeter Atmosphere
 *
 * Confines all ambient motes, haze flares, and panic storm rain streaks
 * strictly to the perimeter/sky shell outside the tactical grid so standee
 * silhouettes and rimless solid bases stay crystal clear at all times.
 */

import * as THREE from 'three';
import type { VixRegime } from '../core/types';
import type { ResolvedBoardAtmosphere } from './boardAtmosphere.js';

export class WeatherShaders {
  public readonly group = new THREE.Group();

  private cols = 12;
  private rows = 14;
  private regime: VixRegime = 'normal';
  private isNight = true;
  private weatherAccent = 'dust_motes';
  private atmosphere: ResolvedBoardAtmosphere | null = null;
  private reducedMotion = false;
  private readonly rainCount = 96;

  private motePoints: THREE.Points | null = null;
  private moteGeo: THREE.BufferGeometry | null = null;
  private moteMat: THREE.PointsMaterial | null = null;
  private moteSpeeds: Float32Array = new Float32Array(0);

  private rainLines: THREE.LineSegments | null = null;
  private rainGeo: THREE.BufferGeometry | null = null;
  private rainMat: THREE.LineBasicMaterial | null = null;
  private rainSeeds: Float32Array = new Float32Array(0);

  private panicRimMesh: THREE.Mesh | null = null;
  private panicRimMat: THREE.MeshBasicMaterial | null = null;
  private elevatedFlashOverlay = 0;

  public configure(cols: number, rows: number): void {
    if (this.cols === cols && this.rows === rows && this.motePoints) {
      return;
    }
    this.cols = Math.max(1, cols);
    this.rows = Math.max(1, rows);
    this.rebuild();
  }

  public setState(
    regime: VixRegime,
    isNight: boolean,
    weatherAccent: string,
    atmosphere: ResolvedBoardAtmosphere | null = null
  ): void {
    if (
      this.regime === regime &&
      this.isNight === isNight &&
      this.weatherAccent === weatherAccent &&
      this.atmosphere?.mapId === atmosphere?.mapId &&
      this.atmosphere?.vixRegime === atmosphere?.vixRegime &&
      this.atmosphere?.particles.weatherFx === atmosphere?.particles.weatherFx &&
      this.atmosphere?.particles.ambientMotes === atmosphere?.particles.ambientMotes &&
      this.atmosphere?.particles.rainDensity === atmosphere?.particles.rainDensity
    ) {
      return;
    }
    this.regime = regime;
    this.isNight = isNight;
    this.weatherAccent = weatherAccent;
    this.atmosphere = atmosphere;
    this.applyVisualStyling();
  }

  public setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  public getFlashIntensity(): number {
    return this.reducedMotion ? 0 : this.elevatedFlashOverlay;
  }

  private rebuild(): void {
    this.disposeChildren();

    const innerHalfW = this.cols * 0.5 + 0.9;
    const innerHalfH = this.rows * 0.5 + 0.9;
    const outerHalfW = this.cols * 0.5 + 7.5;
    const outerHalfH = this.rows * 0.5 + 7.5;

    // 1. Perimeter ambient motes / dust / ticker confetti / cooling mist
    const moteCount = 110;
    const motePositions = new Float32Array(moteCount * 3);
    this.moteSpeeds = new Float32Array(moteCount);

    for (let i = 0; i < moteCount; i++) {
      const p = this.randomPerimeterPoint(innerHalfW, innerHalfH, outerHalfW, outerHalfH, 0.2, 5.2);
      motePositions[i * 3] = p.x;
      motePositions[i * 3 + 1] = p.y;
      motePositions[i * 3 + 2] = p.z;
      this.moteSpeeds[i] = 0.25 + ((i * 73) % 100) / 100;
    }

    this.moteGeo = new THREE.BufferGeometry();
    this.moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
    this.moteMat = new THREE.PointsMaterial({
      color: '#cbd5e1',
      size: 0.16,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.motePoints = new THREE.Points(this.moteGeo, this.moteMat);
    this.group.add(this.motePoints);

    // 2. Panic/elevated-regime diagonal perimeter rain streaks (outside board grid!)
    const rainCount = this.rainCount;
    const rainPositions = new Float32Array(rainCount * 2 * 3);
    this.rainSeeds = new Float32Array(rainCount * 4);
    for (let i = 0; i < rainCount; i++) {
      const p = this.randomPerimeterPoint(
        innerHalfW + 0.6,
        innerHalfH + 0.6,
        outerHalfW + 1.5,
        outerHalfH + 1.5,
        0.5,
        9.5
      );
      this.rainSeeds[i * 4] = p.x;
      this.rainSeeds[i * 4 + 1] = p.y;
      this.rainSeeds[i * 4 + 2] = p.z;
      this.rainSeeds[i * 4 + 3] = 5.5 + (i % 7) * 0.7;
      rainPositions[i * 6] = p.x;
      rainPositions[i * 6 + 1] = p.y;
      rainPositions[i * 6 + 2] = p.z;
      rainPositions[i * 6 + 3] = p.x - 0.22;
      rainPositions[i * 6 + 4] = p.y - 0.75;
      rainPositions[i * 6 + 5] = p.z + 0.12;
    }

    this.rainGeo = new THREE.BufferGeometry();
    this.rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: '#fda4af',
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(this.rainGeo, this.rainMat);
    this.rainLines.visible = false;
    this.group.add(this.rainLines);

    // 3. Soft pulsing rim ring around slab skirt for Elevated/Panic regimes
    const outerShape = new THREE.Shape();
    const ow = this.cols * 0.5 + 0.56;
    const oh = this.rows * 0.5 + 0.56;
    outerShape.moveTo(-ow, -oh);
    outerShape.lineTo(ow, -oh);
    outerShape.lineTo(ow, oh);
    outerShape.lineTo(-ow, oh);
    outerShape.closePath();

    const innerHole = new THREE.Path();
    const iw = this.cols * 0.5 + 0.36;
    const ih = this.rows * 0.5 + 0.36;
    innerHole.moveTo(-iw, -ih);
    innerHole.lineTo(-iw, ih);
    innerHole.lineTo(iw, ih);
    innerHole.lineTo(iw, -ih);
    innerHole.closePath();
    outerShape.holes.push(innerHole);

    const rimGeo = new THREE.ShapeGeometry(outerShape);
    rimGeo.rotateX(-Math.PI / 2);
    this.panicRimMat = new THREE.MeshBasicMaterial({
      color: '#ff4d6a',
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.panicRimMesh = new THREE.Mesh(rimGeo, this.panicRimMat);
    this.panicRimMesh.position.y = -0.14;
    this.panicRimMesh.visible = false;
    this.group.add(this.panicRimMesh);

    this.applyVisualStyling();
  }

  private randomPerimeterPoint(
    inW: number,
    inH: number,
    outW: number,
    outH: number,
    minY: number,
    maxY: number
  ): THREE.Vector3 {
    const side = Math.floor(Math.random() * 4);
    let x = 0;
    let z = 0;
    if (side === 0) {
      x = THREE.MathUtils.randFloat(-outW, outW);
      z = -THREE.MathUtils.randFloat(inH, outH);
    } else if (side === 1) {
      x = THREE.MathUtils.randFloat(-outW, outW);
      z = THREE.MathUtils.randFloat(inH, outH);
    } else if (side === 2) {
      x = -THREE.MathUtils.randFloat(inW, outW);
      z = THREE.MathUtils.randFloat(-inH, inH);
    } else {
      x = THREE.MathUtils.randFloat(inW, outW);
      z = THREE.MathUtils.randFloat(-inH, inH);
    }
    const y = THREE.MathUtils.randFloat(minY, maxY);
    return new THREE.Vector3(x, y, z);
  }

  private applyVisualStyling(): void {
    if (
      !this.motePoints ||
      !this.moteMat ||
      !this.rainLines ||
      !this.rainGeo ||
      !this.rainMat ||
      !this.panicRimMesh ||
      !this.panicRimMat
    ) {
      return;
    }

    const isHolidaySnow = this.weatherAccent === 'holiday_snow';
    const isNewYearsConfetti = this.weatherAccent === 'new_years_confetti';
    const moteMode = this.atmosphere?.particles.ambientMotes;
    const MOTE_COLORS: Readonly<Record<string, string>> = {
      cool_mist: '#bae6fd',
      dust_cool: '#cbd5e1',
      cyan_sparks: '#22d3ee',
      violet_cyan: '#c084fc',
      warm_gold: '#fbbf24',
      clean_sky: '#7dd3fc',
      gold_dust: '#facc15',
      light_dust: '#e2e8f0',
    };
    const accentTint = isHolidaySnow
      ? '#f8fafc'
      : isNewYearsConfetti
        ? '#f7c468'
      : moteMode && MOTE_COLORS[moteMode]
        ? MOTE_COLORS[moteMode]
      : this.weatherAccent.includes('steam') || this.weatherAccent.includes('cooling')
        ? '#bae6fd'
        : this.weatherAccent.includes('confetti') || this.weatherAccent.includes('sun')
        ? '#fde68a'
        : this.weatherAccent.includes('glitch')
        ? '#67e8f9'
        : this.isNight
        ? '#94a3b8'
        : '#e2e8f0';

    const hideMotesForCleanDaylight =
      !isHolidaySnow &&
      !isNewYearsConfetti &&
      moteMode === 'none' &&
      (this.regime === 'calm' || this.regime === 'normal');
    this.motePoints.visible = !hideMotesForCleanDaylight;

    const weatherFx = this.atmosphere?.particles.weatherFx;
    const rainDensity = this.atmosphere?.particles.rainDensity;

    if (this.regime === 'calm') {
      this.moteMat.color.set(accentTint);
      this.moteMat.opacity = isHolidaySnow ? 0.52 : isNewYearsConfetti ? 0.54 : 0.24;
      this.moteMat.size = isHolidaySnow ? 0.22 : isNewYearsConfetti ? 0.21 : 0.13;
      this.rainLines.visible = false;
      this.panicRimMesh.visible = false;
    } else if (this.regime === 'normal') {
      this.moteMat.color.set(accentTint);
      this.moteMat.opacity = isHolidaySnow ? 0.58 : isNewYearsConfetti ? 0.6 : 0.36;
      this.moteMat.size = isHolidaySnow ? 0.24 : isNewYearsConfetti ? 0.23 : 0.15;
      this.rainLines.visible = false;
      this.panicRimMesh.visible = false;
    } else if (this.regime === 'elevated') {
      this.moteMat.color.set(isHolidaySnow ? '#e0f2fe' : isNewYearsConfetti ? '#fef3c7' : '#f59e0b');
      this.moteMat.opacity = isHolidaySnow ? 0.62 : isNewYearsConfetti ? 0.64 : 0.42;
      this.moteMat.size = isHolidaySnow ? 0.25 : isNewYearsConfetti ? 0.24 : 0.18;
      if (weatherFx === 'light_rain_haze') {
        const activeLines = Math.max(
          1,
          Math.floor(this.rainCount * Math.max(0.2, rainDensity ?? 0.35))
        );
        this.rainGeo.setDrawRange(0, activeLines * 2);
        this.rainLines.visible = true;
        this.rainMat.color.set(isHolidaySnow ? '#e0f2fe' : '#cbd5e1');
        this.rainMat.opacity = 0.2;
      } else {
        this.rainLines.visible = false;
      }
      this.panicRimMesh.visible = true;
      this.panicRimMat.color.set('#f59e0b');
    } else {
      // panic
      this.moteMat.color.set(isHolidaySnow ? '#bae6fd' : isNewYearsConfetti ? '#fde047' : '#ff5277');
      this.moteMat.opacity = isHolidaySnow ? 0.66 : isNewYearsConfetti ? 0.66 : 0.46;
      this.moteMat.size = isHolidaySnow ? 0.26 : isNewYearsConfetti ? 0.25 : 0.17;
      if (weatherFx === 'none' || weatherFx === 'ambient_only') {
        this.rainLines.visible = false;
      } else {
        this.rainGeo.setDrawRange(0, this.rainCount * 2);
        this.rainLines.visible = true;
        this.rainMat.color.set(isHolidaySnow ? '#e0f2fe' : isNewYearsConfetti ? '#fde68a' : '#fca5a5');
        this.rainMat.opacity = 0.38;
      }
      this.panicRimMesh.visible = true;
      this.panicRimMat.color.set('#ff4d6a');
    }
  }

  public update(dt: number, elapsed: number): void {
    const clampedDt = Math.min(Math.max(dt, 0), 0.1);
    const speedMult = this.reducedMotion
      ? 0
      : this.regime === 'calm'
      ? 0.45
      : this.regime === 'normal'
      ? 0.9
      : this.regime === 'elevated'
      ? 1.55
      : 2.3;

    if (this.moteGeo && speedMult > 0) {
      const attr = this.moteGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const fallingSnow = this.weatherAccent === 'holiday_snow';
      for (let i = 0; i < this.moteSpeeds.length; i++) {
        const sp = this.moteSpeeds[i] * speedMult;
        let y = fallingSnow
          ? arr[i * 3 + 1] - sp * clampedDt * 0.55
          : arr[i * 3 + 1] + sp * clampedDt * 0.65;
        let x = arr[i * 3] + Math.sin(elapsed * 0.7 + i) * clampedDt * (fallingSnow ? 0.36 : 0.25) * speedMult;
        if (fallingSnow) {
          if (y < 0.1) y = 5.8;
        } else if (y > 5.8) {
          y = 0.15;
        }
        arr[i * 3] = x;
        arr[i * 3 + 1] = y;
      }
      attr.needsUpdate = true;
    }

    if (this.rainLines && this.rainLines.visible && this.rainGeo && !this.reducedMotion) {
      const attr = this.rainGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const count = this.rainSeeds.length / 4;
      for (let i = 0; i < count; i++) {
        const fall = this.rainSeeds[i * 4 + 3] * clampedDt;
        const baseX = this.rainSeeds[i * 4];
        let y = this.rainSeeds[i * 4 + 1] - fall;
        const z = this.rainSeeds[i * 4 + 2];
        if (y < -0.8) {
          y = 9.5;
        }
        const x = baseX - (9.5 - y) * 0.28;
        this.rainSeeds[i * 4 + 1] = y;
        arr[i * 6] = x;
        arr[i * 6 + 1] = y;
        arr[i * 6 + 2] = z;
        arr[i * 6 + 3] = x - 0.24;
        arr[i * 6 + 4] = y - 0.85;
        arr[i * 6 + 5] = z + 0.14;
      }
      attr.needsUpdate = true;
    }

    if (this.panicRimMesh && this.panicRimMat && this.panicRimMesh.visible) {
      if (this.reducedMotion) {
        this.panicRimMat.opacity = this.regime === 'panic' ? 0.36 : 0.2;
      } else {
        const freq = this.regime === 'panic' ? 3.8 : 1.7;
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * freq);
        this.panicRimMat.opacity =
          this.regime === 'panic' ? 0.22 + pulse * 0.34 : 0.1 + pulse * 0.18;
      }
    }

    // Occasional soft distant amber/crimson lightning reflection in elevated/panic
    if (!this.reducedMotion && (this.regime === 'elevated' || this.regime === 'panic')) {
      const trigger = Math.sin(elapsed * (this.regime === 'panic' ? 1.3 : 0.65));
      const spike = Math.sin(elapsed * 7.3);
      if (trigger > 0.96 && spike > 0.72) {
        this.elevatedFlashOverlay = this.regime === 'panic' ? 0.14 : 0.08;
      } else {
        this.elevatedFlashOverlay = Math.max(0, this.elevatedFlashOverlay - clampedDt * 0.45);
      }
    } else {
      this.elevatedFlashOverlay = 0;
    }
  }

  private disposeChildren(): void {
    if (this.motePoints) {
      this.group.remove(this.motePoints);
      this.motePoints = null;
    }
    this.moteGeo?.dispose();
    this.moteGeo = null;
    this.moteMat?.dispose();
    this.moteMat = null;

    if (this.rainLines) {
      this.group.remove(this.rainLines);
      this.rainLines = null;
    }
    this.rainGeo?.dispose();
    this.rainGeo = null;
    this.rainMat?.dispose();
    this.rainMat = null;

    if (this.panicRimMesh) {
      this.group.remove(this.panicRimMesh);
      this.panicRimMesh.geometry.dispose();
      this.panicRimMesh = null;
    }
    this.panicRimMat?.dispose();
    this.panicRimMat = null;
  }

  public dispose(): void {
    this.disposeChildren();
  }
}
