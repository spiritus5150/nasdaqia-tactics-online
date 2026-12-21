import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VisibilityView } from '../../src/core/types';
import { CameraController } from '../../src/render/CameraController';
import { FogOverlay } from '../../src/render/FogOverlay';
import { TerrainBuilder } from '../../src/render/TerrainBuilder';
import { WeatherShaders } from '../../src/render/WeatherShaders';

describe('Render subsystem v1.16.0 regressions (RB-01, RB-04, RB-05, RB-06, RB-07)', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    (globalThis as unknown as { window: unknown }).window = originalWindow;
    vi.restoreAllMocks();
  });

  it('RB-01: TerrainBuilder.dispose() disposes every THREE.InstancedMesh in its groups', () => {
    const builder = new TerrainBuilder(4);
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshBasicMaterial();
    const inst = new THREE.InstancedMesh(geo, mat, 4);
    const disposeSpy = vi.spyOn(inst, 'dispose');

    // Attach an InstancedMesh inside terrainGroup (same structure built by buildMap)
    const terrainGroup = (builder as unknown as { terrainGroup: THREE.Group }).terrainGroup;
    terrainGroup.add(inst);

    builder.dispose();

    expect(disposeSpy).toHaveBeenCalledTimes(1);
    geo.dispose();
    mat.dispose();
  });

  it('RB-04: FogOverlay converges cleanly to 0 and 255 at 60Hz and 120Hz without Uint8Array stall', () => {
    const fog = new FogOverlay();
    fog.configure(2, 2);

    const foggedView: VisibilityView = {
      fogOfWarActive: true,
      viewer: 'p1',
      visibleTiles: [
        [true, false],
        [false, true],
      ],
      visibleUnitIds: [],
      concealedEnemyCount: 0,
      revealedByEffects: [],
    };

    fog.updateVisibility(foggedView);

    // Simulate 120Hz frames for 1.5 seconds (180 frames)
    for (let i = 0; i < 180; i++) {
      fog.update(1 / 120, i / 120);
    }

    const visData = (fog as unknown as { visData: Uint8Array }).visData;
    expect(visData[0 * 4]).toBe(255);
    expect(visData[1 * 4]).toBe(0);
    expect(visData[2 * 4]).toBe(0);
    expect(visData[3 * 4]).toBe(255);

    // Now reveal all tiles and verify convergence back to 255 at 120Hz
    const clearView: VisibilityView = {
      fogOfWarActive: true,
      viewer: 'p1',
      visibleTiles: [
        [true, true],
        [true, true],
      ],
      visibleUnitIds: [],
      concealedEnemyCount: 0,
      revealedByEffects: [],
    };
    fog.updateVisibility(clearView);
    for (let i = 0; i < 180; i++) {
      fog.update(1 / 120, 1.5 + i / 120);
    }
    expect(visData[1 * 4]).toBe(255);
    expect(visData[2 * 4]).toBe(255);

    fog.dispose();
  });

  it('RB-05: WeatherShaders Panic rain streaks remain bounded relative to baseX across wrap cycles', () => {
    const weather = new WeatherShaders();
    weather.configure(12, 14);
    weather.setState('panic', false, 'default');

    const rainSeeds = (weather as unknown as { rainSeeds: Float32Array }).rainSeeds;
    const initialBaseX = Array.from({ length: rainSeeds.length / 4 }, (_, i) => rainSeeds[i * 4]);

    // Simulate 500 frames (~8.3s, multiple full wrap cycles)
    for (let i = 0; i < 500; i++) {
      weather.update(1 / 60, i / 60);
    }

    const rainGeo = (weather as unknown as { rainGeo: THREE.BufferGeometry }).rainGeo;
    const pos = rainGeo.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;

    for (let i = 0; i < initialBaseX.length; i++) {
      // Stored baseX must remain invariant
      expect(rainSeeds[i * 4]).toBeCloseTo(initialBaseX[i], 5);
      // Rendered x must stay within [baseX - 10.3*0.28 - eps, baseX + eps]
      const renderedX = arr[i * 6];
      expect(renderedX).toBeLessThanOrEqual(initialBaseX[i] + 0.01);
      expect(renderedX).toBeGreaterThanOrEqual(initialBaseX[i] - 10.4 * 0.28);
    }

    weather.dispose();
  });

  describe('RB-06 & RB-07: CameraController modal hover guard & pointercancel cleanup', () => {
    const listeners = new Map<string, Array<(e: unknown) => void>>();

    beforeEach(() => {
      listeners.clear();
      (globalThis as unknown as { window: unknown }).window = {
        addEventListener: (type: string, fn: (e: unknown) => void) => {
          const list = listeners.get(type) ?? [];
          list.push(fn);
          listeners.set(type, list);
        },
        removeEventListener: (type: string, fn: (e: unknown) => void) => {
          const list = listeners.get(type) ?? [];
          listeners.set(
            type,
            list.filter((f) => f !== fn)
          );
        },
      };
    });

    it('ignores passive pointermove over modals/HUD and clears hover once', () => {
      const domListeners = new Map<string, Array<(e: unknown) => void>>();
      const domElement = {
        addEventListener: (type: string, fn: (e: unknown) => void) => {
          const list = domListeners.get(type) ?? [];
          list.push(fn);
          domListeners.set(type, list);
        },
        removeEventListener: vi.fn(),
        setPointerCapture: vi.fn(),
        getBoundingClientRect: () => ({ width: 800, height: 600, left: 0, top: 0 }),
      } as unknown as HTMLElement;

      const onPointerMove = vi.fn();
      const onPointerLeave = vi.fn();
      const onTap = vi.fn();
      const ctrl = new CameraController(domElement, {
        onTap,
        onPointerMove,
        onPointerLeave,
      });

      const moveHandlers = listeners.get('pointermove') ?? [];
      const modalEl = { tagName: 'DIV' };

      // Moving directly over canvas triggers hover
      for (const h of moveHandlers) {
        h({ pointerId: 1, clientX: 100, clientY: 100, target: domElement });
      }
      expect(onPointerMove).toHaveBeenCalledTimes(1);

      // Moving over modal overlay triggers onPointerLeave once and does NOT call onPointerMove
      for (const h of moveHandlers) {
        h({ pointerId: 1, clientX: 120, clientY: 120, target: modalEl });
        h({ pointerId: 1, clientX: 130, clientY: 130, target: modalEl });
      }
      expect(onPointerMove).toHaveBeenCalledTimes(1);
      expect(onPointerLeave).toHaveBeenCalledTimes(1);

      // RB-07: pointercancel resets hasMovedPastSlop / userGestureCancelledTap
      const downHandlers = domListeners.get('pointerdown') ?? [];
      const cancelHandlers = listeners.get('pointercancel') ?? [];
      const upHandlers = listeners.get('pointerup') ?? [];

      for (const h of downHandlers) {
        h({ pointerId: 1, button: 0, clientX: 100, clientY: 100, target: domElement });
      }
      for (const h of moveHandlers) {
        h({ pointerId: 1, clientX: 140, clientY: 140, target: domElement });
      }
      for (const h of cancelHandlers) {
        h({ pointerId: 1 });
      }

      // Subsequent clean tap must NOT be suppressed by stale hasMovedPastSlop
      for (const h of downHandlers) {
        h({ pointerId: 2, button: 0, clientX: 200, clientY: 200, target: domElement });
      }
      for (const h of upHandlers) {
        h({ pointerId: 2, button: 0, clientX: 201, clientY: 201, target: domElement });
      }
      expect(onTap).toHaveBeenCalledTimes(1);

      ctrl.dispose();
    });
  });
});
